// Daily reminders as local notifications (native app only; nothing leaves the device).
// The next days are scheduled individually from planReminders(): each reminder
// says what is due that day, and days without anything due stay quiet.
// Rescheduled whenever data or preferences change.

import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { loadMeta, loadSettings, loadSnapshot, minutesFor, planReminders, REMINDER_DAYS, secondsPerCard, type Settings, type Snapshot } from "@biblez/core";
import { openForReading } from "./db";
import { translate } from "./i18n";
import { whenIdle } from "./idle";
import { chooseProfile, profileName, type Profile } from "./profiles";
import { getState, onDataChange, type AppState, type UiPrefs } from "./store";

export const remindersSupported = Capacitor.isNativePlatform();

const CHANNEL = "daily-reminder";
const BASE_ID = 7100; // ids 7100 … 7100+REMINDER_DAYS-1 belong to us

export type PermissionResult = "granted" | "denied";

export async function requestReminderPermission(): Promise<PermissionResult> {
  if (!remindersSupported) return "denied";
  let { display } = await LocalNotifications.checkPermissions();
  if (display !== "granted") ({ display } = await LocalNotifications.requestPermissions());
  return display === "granted" ? "granted" : "denied";
}

let channelReady = false;
async function ensureChannel(lang: "de" | "en") {
  if (channelReady || Capacitor.getPlatform() !== "android") return;
  const t = translate(lang);
  await LocalNotifications.createChannel({ id: CHANNEL, name: t("reminderChannel"), description: t("reminderChannelDesc"), importance: 3, visibility: 1 });
  channelReady = true;
}

/** Notification ids of a profile's reminders: one block of 100 per profile slot. */
const idsOf = (slot: number) => Array.from({ length: REMINDER_DAYS }, (_, i) => ({ id: BASE_ID + slot * 100 + i }));

interface ReminderSource {
  snapshot: Snapshot;
  settings: Settings;
  ui: Pick<UiPrefs, "reminder" | "lang">;
  profile: Profile;
  /** Name in the title only when several people learn on this device. */
  named: boolean;
}

/** Replaces one profile's scheduled reminders. */
async function scheduleFor(src: ReminderSource): Promise<void> {
  await LocalNotifications.cancel({ notifications: idsOf(src.profile.slot) });
  const { reminder, lang } = src.ui;
  if (!reminder.enabled) return;
  if ((await LocalNotifications.checkPermissions()).display !== "granted") return;
  await ensureChannel(lang);
  const t = translate(lang);
  const plan = planReminders(src.snapshot, { hour: reminder.hour, minute: reminder.minute }, Date.now(), src.settings);
  if (!plan.length) return;
  const pace = secondsPerCard(src.snapshot);
  const title = src.named ? t("reminderTitleFor", { name: profileName(src.profile, t) }) : t("reminderTitle");
  await LocalNotifications.schedule({
    notifications: plan.map((p) => {
      const minutes = minutesFor(p.reviews + p.fresh, pace);
      const body =
        p.reviews > 0
          ? t(p.reviews === 1 ? "reminderBodyOne" : "reminderBody", { n: p.reviews, m: minutes }) + (p.fresh ? ` ${t("reminderPlusNew", { n: p.fresh })}` : "")
          : t("reminderBodyNew", { n: p.fresh });
      return {
        id: BASE_ID + src.profile.slot * 100 + p.day,
        title,
        body,
        schedule: { at: new Date(p.at) },
        // A daily reminder needs no exact alarm. Exact (the plugin default since 8.3) would open
        // the system "Alarms & reminders" screen on every reschedule until the user allows it.
        isExactNotification: false,
        channelId: CHANNEL,
        smallIcon: "ic_stat_biblez",
        iconColor: "#2C6A63",
        // tapping it opens the app with this profile
        extra: { profile: src.profile.id },
      };
    }),
  });
}

/** The open profile's reminders, from its current data. */
export async function syncReminders(state: AppState): Promise<void> {
  if (!remindersSupported || !state.ready || !state.profileId || !state.profiles) return;
  const profile = state.profiles.profiles.find((p) => p.id === state.profileId);
  if (!profile) return;
  await scheduleFor({ snapshot: state.snapshot, settings: state.settings, ui: state.ui, profile, named: state.profiles.profiles.length > 1 });
}

/**
 * The other profiles' reminders are planned from their own databases once per start
 * (their data does not change while another profile is open), so each one keeps
 * reminding about its own verses for the next days.
 */
export function refreshOtherProfilesReminders(): void {
  if (!remindersSupported) return;
  whenIdle(() => {
    void (async () => {
      const { profiles, profileId } = getState();
      if (!profiles || profiles.profiles.length < 2) return;
      for (const profile of profiles.profiles) {
        if (profile.id === profileId) continue;
        const { driver, close } = await openForReading(profile.id);
        try {
          const ui = await loadMeta<Partial<UiPrefs>>(driver, "ui", {});
          if (!ui.reminder?.enabled) {
            await LocalNotifications.cancel({ notifications: idsOf(profile.slot) });
            continue;
          }
          await scheduleFor({
            snapshot: await loadSnapshot(driver), settings: await loadSettings(driver),
            ui: { reminder: ui.reminder, lang: ui.lang ?? getState().ui.lang }, profile, named: true,
          });
        } finally {
          await close();
        }
      }
    })().catch((e) => console.warn("reminders of other profiles", e));
  }, 8000);
}

/** Cancels a removed profile's reminders. */
export async function cancelReminders(slot: number): Promise<void> {
  if (remindersSupported) await LocalNotifications.cancel({ notifications: idsOf(slot) });
}

/** Keeps the scheduled reminders in sync with the data (debounced). */
export function startReminderSync(): void {
  if (!remindersSupported) return;
  // a reminder of another profile opens the app with that profile
  void LocalNotifications.addListener("localNotificationActionPerformed", (action) => {
    const id = (action.notification.extra as { profile?: unknown } | undefined)?.profile;
    const { profiles, profileId } = getState();
    if (typeof id === "string" && id !== profileId && profiles?.profiles.some((p) => p.id === id)) chooseProfile(id);
  });
  let timer: ReturnType<typeof setTimeout> | null = null;
  let cancelIdle: (() => void) | null = null;
  onDataChange(() => {
    if (timer) clearTimeout(timer);
    cancelIdle?.();
    // planning the next days replays the queue several times: only when nothing else is going on
    timer = setTimeout(() => {
      cancelIdle = whenIdle(() => {
        cancelIdle = null;
        syncReminders(getState()).catch((e) => console.warn("reminders", e));
      }, 5000);
    }, 1500);
  });
}
