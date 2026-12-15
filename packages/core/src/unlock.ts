// Trial and one-time unlock – iOS only (brief §0, E27). Android and the web stay free.
//
// The native side (apps/client/ios/App/App/UnlockPlugin.swift) reports facts from StoreKit:
// when the trial started (Apple-signed date of the first download, or the first launch
// outside production), whether the full version was bought, and whether anything failed.
// This function turns those facts into a decision. It never locks on doubt: unknown
// dates, StoreKit errors and unverified data all leave the app open (fail open).

export const TRIAL_DAYS = 14;
/** The hint "X days left" on Today shows from this many days before the end. */
export const TRIAL_HINT_DAYS = 3;
/** Non-consumable in-app purchase in App Store Connect. */
export const FULL_VERSION_PRODUCT_ID = "de.biblez.app.full";

const DAY_MS = 86_400_000;

export interface UnlockInput {
  /** Capacitor platform: "ios", "android" or "web". */
  platform: string;
  /** Start of the trial in ms, null while unknown. */
  trialStart: number | null;
  /** Verified, not revoked purchase of the full version. */
  purchased: boolean;
  /** StoreKit failed or returned unverified data (error code), null if all went well. */
  error?: string | null;
  now: number;
}

export type UnlockReason =
  /** Android and web: always free. */
  | "free"
  /** The full version was bought. */
  | "purchased"
  /** Within the 14 days. */
  | "trial"
  /** The trial is over and nothing was bought: locked. */
  | "expired"
  /** StoreKit failed, data unverified or no date yet: open, checked again later. */
  | "unknown";

export interface UnlockState {
  locked: boolean;
  reason: UnlockReason;
  /** Whole days left in the trial (14 … 1), 0 when over; null when not applicable. */
  daysLeft: number | null;
  /** End of the trial in ms, null when not applicable. */
  trialEndsAt: number | null;
  /** Show the gentle "X days left" hint (last days of the trial). */
  hint: boolean;
}

export function unlockState(input: UnlockInput): UnlockState {
  const open = (reason: UnlockReason, daysLeft: number | null = null, trialEndsAt: number | null = null): UnlockState =>
    ({ locked: false, reason, daysLeft, trialEndsAt, hint: false });

  if (input.platform !== "ios") return open("free");
  if (input.purchased) return open("purchased");
  if (input.error) return open("unknown");
  const start = input.trialStart;
  if (start === null || !Number.isFinite(start) || start <= 0 || !Number.isFinite(input.now)) return open("unknown");

  const end = start + TRIAL_DAYS * DAY_MS;
  if (input.now >= end) return { locked: true, reason: "expired", daysLeft: 0, trialEndsAt: end, hint: false };
  // a start in the future (clock changed) counts as a fresh trial, never more than 14 days
  const daysLeft = Math.min(TRIAL_DAYS, Math.ceil((end - input.now) / DAY_MS));
  return { locked: false, reason: "trial", daysLeft, trialEndsAt: end, hint: daysLeft <= TRIAL_HINT_DAYS };
}

/** Screens that need the full version once the trial is over (route names in the app). */
export const LOCKED_ROUTES: readonly string[] = ["study", "recite", "memorize", "partner", "add"];
