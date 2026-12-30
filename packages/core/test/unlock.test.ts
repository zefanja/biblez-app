import { describe, expect, it } from "vitest";
import { LOCKED_ROUTES, TRIAL_DAYS, unlockState } from "../src/unlock";

const DAY = 86_400_000;
const start = Date.UTC(2026, 11, 1, 10, 0, 0);
const ios = (over: Partial<Parameters<typeof unlockState>[0]> = {}) =>
  unlockState({ platform: "ios", trialStart: start, purchased: false, error: null, now: start, ...over });

describe("unlockState", () => {
  it("never locks Android or the web, whatever the dates say", () => {
    for (const platform of ["android", "web", ""]) {
      const s = unlockState({ platform, trialStart: start, purchased: false, now: start + 400 * DAY });
      expect(s).toEqual({ locked: false, reason: "free", daysLeft: null, trialEndsAt: null, hint: false });
    }
  });

  it("starts with 14 days on the day of the download", () => {
    const s = ios();
    expect(s.locked).toBe(false);
    expect(s.reason).toBe("trial");
    expect(s.daysLeft).toBe(TRIAL_DAYS);
    expect(s.trialEndsAt).toBe(start + 14 * DAY);
    expect(s.hint).toBe(false);
  });

  it("counts down whole days and shows the hint in the last three", () => {
    expect(ios({ now: start + 1 }).daysLeft).toBe(14);
    expect(ios({ now: start + DAY }).daysLeft).toBe(13);
    expect(ios({ now: start + 10 * DAY }).daysLeft).toBe(4);
    expect(ios({ now: start + 10 * DAY }).hint).toBe(false);
    expect(ios({ now: start + 11 * DAY }).daysLeft).toBe(3);
    expect(ios({ now: start + 11 * DAY }).hint).toBe(true);
    expect(ios({ now: start + 13 * DAY + 1 }).daysLeft).toBe(1);
  });

  it("is open until the last millisecond of day 14 and locked from then on", () => {
    const last = ios({ now: start + 14 * DAY - 1 });
    expect(last).toMatchObject({ locked: false, reason: "trial", daysLeft: 1, hint: true });
    const over = ios({ now: start + 14 * DAY });
    expect(over).toEqual({ locked: true, reason: "expired", daysLeft: 0, trialEndsAt: start + 14 * DAY, hint: false });
    expect(ios({ now: start + 300 * DAY }).locked).toBe(true);
  });

  it("never locks after a purchase", () => {
    expect(ios({ purchased: true, now: start + 100 * DAY })).toEqual({ locked: false, reason: "purchased", daysLeft: null, trialEndsAt: null, hint: false });
    expect(ios({ purchased: true, now: start })).toMatchObject({ locked: false, reason: "purchased" });
  });

  it("locks again after a refund once the trial is over (revoked purchases arrive as not purchased)", () => {
    expect(ios({ purchased: false, now: start + 30 * DAY })).toMatchObject({ locked: true, reason: "expired" });
    // refunded within the trial: the remaining days still count
    expect(ios({ purchased: false, now: start + 2 * DAY })).toMatchObject({ locked: false, reason: "trial", daysLeft: 12 });
  });

  it("fails open on StoreKit errors and unverified data", () => {
    for (const error of ["unknown", "unverified", "network", "unsupported"]) {
      expect(ios({ error, now: start + 30 * DAY })).toEqual({ locked: false, reason: "unknown", daysLeft: null, trialEndsAt: null, hint: false });
    }
    // a purchase still wins over an error elsewhere
    expect(ios({ error: "unknown", purchased: true }).reason).toBe("purchased");
  });

  it("is locked until the trial is started, but not on errors or after a purchase", () => {
    expect(ios({ trialStart: null })).toEqual({ locked: true, reason: "notStarted", daysLeft: null, trialEndsAt: null, hint: false });
    expect(ios({ trialStart: null, error: "network" })).toMatchObject({ locked: false, reason: "unknown" });
    expect(ios({ trialStart: null, purchased: true })).toMatchObject({ locked: false, reason: "purchased" });
  });

  it("fails open while the start of the trial is invalid", () => {
    for (const trialStart of [Number.NaN, 0, -5, Number.POSITIVE_INFINITY]) {
      expect(ios({ trialStart, now: start + 30 * DAY })).toMatchObject({ locked: false, reason: "unknown" });
    }
  });

  it("treats a start in the future (clock changed) as a fresh trial of at most 14 days", () => {
    expect(ios({ now: start - 5 * DAY })).toMatchObject({ locked: false, reason: "trial", daysLeft: 14 });
  });

  it("locks only the learning screens and adding verses", () => {
    expect([...LOCKED_ROUTES].sort()).toEqual(["add", "memorize", "partner", "recite", "study"]);
    for (const free of ["", "verses", "verse", "progress", "settings", "account", "read", "unlock", "similar"]) {
      expect(LOCKED_ROUTES).not.toContain(free);
    }
  });
});
