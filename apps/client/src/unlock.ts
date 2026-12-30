// Trial and full version of the iOS app (packages/core/src/unlock.ts decides, the native
// plugin apps/client/ios/App/App/UnlockPlugin.swift reports StoreKit facts).
// Web and Android never call the plugin: they are always free.
//
// Nothing here is stored in the database or in backups: the trial start and the purchase
// come from the App Store on every launch.

import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { LOCKED_ROUTES, unlockState, type UnlockState } from "@biblez/core";
import { useSyncExternalStore } from "react";

/** What the native plugin reports (see UnlockPlugin.swift). */
export interface NativeUnlockStatus {
  /** start of the trial in ms (signed date of the free "14-day Trial"), null: not started */
  trialStartedAt: number | null;
  purchased: boolean;
  /** "production" | "sandbox" | "xcode" | "unknown" */
  environment: string;
  trialSource?: "appStore" | "developer";
  /** StoreKit failed or data unverified: the app stays open (fail open) */
  error?: string;
}

export type PurchaseOutcome = "purchased" | "pending" | "cancelled" | "unverified";
export type DebugTrialMode = "expired" | "fresh" | "reset";

interface UnlockPlugin {
  status(): Promise<NativeUnlockStatus>;
  product(): Promise<{ id: string; displayPrice: string; displayName: string }>;
  purchase(): Promise<{ result: PurchaseOutcome; status: NativeUnlockStatus }>;
  startTrial(): Promise<{ result: PurchaseOutcome; status: NativeUnlockStatus }>;
  restore(): Promise<NativeUnlockStatus>;
  debugSetTrial(options: { mode: DebugTrialMode }): Promise<NativeUnlockStatus>;
  addListener(event: "unlockChanged", listener: (status: NativeUnlockStatus) => void): Promise<PluginListenerHandle>;
}

const native = registerPlugin<UnlockPlugin>("Unlock");

export interface UnlockInfo extends UnlockState {
  /** the native status, null on web/Android or while loading */
  status: NativeUnlockStatus | null;
  /** localized price from the App Store, null until loaded */
  price: string | null;
  /** the developer switch may be shown (test build outside production) */
  developer: boolean;
}

// E2E: window.biblezSimulateUnlock({...}) makes the browser behave like the iOS app.
// Harmless in production (only in memory, only for this tab).
let simulated: { status: NativeUnlockStatus; price: string } | null = null;

const platform = () => (simulated ? "ios" : Capacitor.getPlatform());
const usesStore = () => simulated !== null || Capacitor.getPlatform() === "ios";

let status: NativeUnlockStatus | null = null;
let price: string | null = null;
/** The App Store could not start the trial: open until the app is started again (fail open). */
let trialFailed = false;
let info: UnlockInfo = compute();
const listeners = new Set<() => void>();
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function compute(now = Date.now()): UnlockInfo {
  const state = unlockState({
    platform: platform(),
    trialStart: status?.trialStartedAt ?? null,
    purchased: status?.purchased ?? false,
    // still loading: open (fail open)
    error: status ? (status.error ?? (trialFailed && status.trialStartedAt === null ? "trialFailed" : null)) : "loading",
    now,
  });
  // App Review also runs in the sandbox: only builds made for testing have the switch
  const developer = (__DEVELOPER_SWITCH__ || simulated !== null) && !!status && (status.environment === "sandbox" || status.environment === "xcode");
  return { ...state, status, price, developer };
}

function emit() {
  info = compute();
  listeners.forEach((l) => l());
}

function setStatus(next: NativeUnlockStatus) {
  status = next;
  emit();
  // StoreKit failed: check again later (and whenever the app comes back)
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = next.error ? setTimeout(() => void refreshUnlock(), 60_000) : null;
}

/** Asks the App Store again (start, return to the app, after errors). */
export async function refreshUnlock(): Promise<void> {
  if (!usesStore()) return;
  if (simulated) return setStatus(simulated.status);
  try {
    setStatus(await native.status());
  } catch {
    setStatus({ trialStartedAt: null, purchased: false, environment: "unknown", error: "bridge" });
  }
}

/** Starts the checks on iOS; does nothing on the web and Android. */
export function startUnlock(): void {
  if (Capacitor.getPlatform() !== "ios") return;
  void native.addListener("unlockChanged", setStatus).catch(() => undefined);
  void refreshUnlock();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void refreshUnlock();
  });
}

/** Localized price of the full version (loaded once, for the unlock screen). */
export async function loadPrice(): Promise<void> {
  if (!usesStore() || price) return;
  if (simulated) {
    price = simulated.price;
    return emit();
  }
  try {
    price = (await native.product()).displayPrice;
    emit();
  } catch {
    // no price: the button is shown without it
  }
}

export async function purchaseFullVersion(): Promise<PurchaseOutcome> {
  if (simulated) {
    simulated.status = { ...simulated.status, purchased: true };
    setStatus(simulated.status);
    return "purchased";
  }
  const { result, status: next } = await native.purchase();
  setStatus(next);
  return result;
}

/**
 * Starts the 14 days: a free in-app purchase the App Store asks to confirm. If the App Store
 * fails (not if the user cancels), the app opens for this session instead of locking people out.
 */
export async function startTrial(): Promise<PurchaseOutcome> {
  if (simulated) {
    simulated.status = { ...simulated.status, trialStartedAt: Date.now(), trialSource: "appStore" };
    setStatus(simulated.status);
    return "purchased";
  }
  try {
    const { result, status: next } = await native.startTrial();
    setStatus(next);
    return result;
  } catch (e) {
    if ((e as { code?: string }).code === "cancelled") return "cancelled";
    trialFailed = true;
    emit();
    throw e;
  }
}

/** "Käufe wiederherstellen". Resolves true if a purchase was found. */
export async function restorePurchases(): Promise<boolean> {
  if (simulated) {
    setStatus(simulated.status);
    return simulated.status.purchased;
  }
  const next = await native.restore();
  setStatus(next);
  return next.purchased;
}

/** Developer switch (TestFlight/sandbox only, the plugin refuses it in production). */
export async function debugSetTrial(mode: DebugTrialMode): Promise<void> {
  if (simulated) {
    const day = 86_400_000;
    simulated.status = { ...simulated.status, trialStartedAt: mode === "expired" ? Date.now() - 15 * day : mode === "fresh" ? Date.now() : null, trialSource: mode === "reset" ? "appStore" : "developer" };
    return setStatus(simulated.status);
  }
  setStatus(await native.debugSetTrial({ mode }));
}

export function getUnlock(): UnlockInfo {
  return info;
}

/** True if this route needs the full version right now. */
export function isLockedRoute(page: string, state: UnlockInfo = info): boolean {
  return state.locked && LOCKED_ROUTES.includes(page);
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  // days left change at midnight without any event: recompute when the app becomes visible
  const onVisible = () => {
    if (document.visibilityState === "visible") emit();
  };
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    listeners.delete(cb);
    document.removeEventListener("visibilitychange", onVisible);
  };
}

export function useUnlock(): UnlockInfo {
  return useSyncExternalStore(subscribe, getUnlock);
}

(window as unknown as { biblezSimulateUnlock: (s: NativeUnlockStatus | null, price?: string) => void }).biblezSimulateUnlock = (s, p = "6,99 €") => {
  simulated = s ? { status: s, price: p } : null;
  status = s;
  price = null;
  emit();
};
