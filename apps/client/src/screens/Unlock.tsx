import { useEffect, useState } from "react";
import { go } from "../App";
import { TRIAL_DAYS } from "@biblez/core";
import { useT } from "../i18n";
import { Icon, Logo } from "../ui";
import { debugSetTrial, loadPrice, purchaseFullVersion, restorePurchases, startTrial, useUnlock, type DebugTrialMode } from "../unlock";

/**
 * Full version of the iOS app (route #/unlock, and in place of a locked screen).
 * Honest and short: the free trial (started here), price, days left, why it costs money on iOS, buy, restore.
 * No link to the web app (App Store rules).
 */
export function UnlockScreen() {
  const t = useT();
  const unlock = useUnlock();
  const [busy, setBusy] = useState<"trial" | "buy" | "restore" | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    void loadPrice();
  }, []);
  // web and Android: nothing to unlock
  useEffect(() => {
    if (unlock.reason === "free") go("", true);
  }, [unlock.reason]);
  if (unlock.reason === "free") return null;

  const buy = async () => {
    setBusy("buy");
    setMessage(null);
    try {
      const result = await purchaseFullVersion();
      if (result === "pending") setMessage(t("unlockPending"));
      else if (result === "unverified") setMessage(t("unlockFailed"));
    } catch {
      setMessage(t("unlockFailed"));
    } finally {
      setBusy(null);
    }
  };
  // the locked screen opens by itself once the trial runs
  const begin = async () => {
    setBusy("trial");
    setMessage(null);
    try {
      const result = await startTrial();
      if (result === "pending") setMessage(t("trialPending"));
      else if (result === "unverified") setMessage(t("trialFailed"));
    } catch {
      setMessage(t("trialFailed"));
    } finally {
      setBusy(null);
    }
  };
  const restore = async () => {
    setBusy("restore");
    setMessage(null);
    try {
      if (!(await restorePurchases())) setMessage(t("unlockNothingToRestore"));
    } catch {
      setMessage(t("unlockRestoreFailed"));
    } finally {
      setBusy(null);
    }
  };

  const purchased = unlock.reason === "purchased";
  const notStarted = unlock.reason === "notStarted";
  const status =
    notStarted ? t("trialIntroTitle", { n: TRIAL_DAYS })
      : purchased ? t("unlockPurchased")
      : unlock.reason === "expired" ? t("unlockExpired")
        : unlock.reason === "trial" ? (unlock.daysLeft === 1 ? t("unlockTrialOne") : t("unlockTrialLeft", { n: unlock.daysLeft ?? 0 }))
          : t("unlockUnknown");

  return (
    <div className="unlock">
      <div className="row between">
        <button className="icon-btn" onClick={() => (history.length > 1 ? history.back() : go("", true))} aria-label={t("back")} style={{ marginLeft: -10 }}>
          <Icon name="back" />
        </button>
      </div>

      <div className="unlock-head stack">
        <Logo />
        <h1>{t("unlockTitle")}</h1>
        <span className={`badge ${unlock.reason === "expired" ? "warn-b" : "ok"}`} role="status">{status}</span>
      </div>

      {purchased ? (
        <div className="card stack" style={{ gap: 12 }}>
          <span style={{ lineHeight: 1.5 }}>{t("unlockThanks")}</span>
          <button className="btn primary lg" onClick={() => (history.length > 1 ? history.back() : go("", true))}>{t("unlockContinue")}</button>
        </div>
      ) : (
        <>
          {notStarted && (
            <div className="card stack" style={{ gap: 12 }}>
              <span style={{ lineHeight: 1.5 }}>
                {unlock.price ? t("trialIntroPrice", { n: TRIAL_DAYS, price: unlock.price }) : t("trialIntro", { n: TRIAL_DAYS })}
              </span>
              <button className="btn primary lg" onClick={begin} disabled={busy !== null}>
                {busy === "trial" ? t("trialStarting") : t("trialStart")}
              </button>
              <span className="small muted">{t("trialStartHint")}</span>
            </div>
          )}
          <div className="card stack" style={{ gap: 12 }}>
            <span className="display" style={{ fontSize: "1.25rem" }}>{t("unlockOnce")}</span>
            <ul className="unlock-list">
              <li><Icon name="check" size={18} /><span>{t("unlockIncludes")}</span></li>
              <li><Icon name="check" size={18} /><span>{t("unlockFree")}</span></li>
            </ul>
            <button className={`btn ${notStarted ? "secondary" : "primary lg"}`} onClick={buy} disabled={busy !== null}>
              {busy === "buy" ? t("unlockBuying") : unlock.price ? t("unlockBuyPrice", { price: unlock.price }) : t("unlockBuy")}
            </button>
            <button className="btn ghost" onClick={restore} disabled={busy !== null}>
              {busy === "restore" ? t("unlockRestoring") : t("unlockRestore")}
            </button>
            {message && <div className="warn" role="alert"><Icon name="info" size={18} /><span>{message}</span></div>}
          </div>
          <span className="small muted unlock-why">{t("unlockWhy")}</span>
        </>
      )}

    </div>
  );
}

/** Settings, only in TestFlight/sandbox and Xcode builds: simulate the end or a fresh start of the trial. */
export function DeveloperSwitch({ onDone }: { onDone: (message: string) => void }) {
  const t = useT();
  const set = async (mode: DebugTrialMode) => {
    try {
      await debugSetTrial(mode);
      onDone(t("unlockDevDone"));
    } catch {
      onDone(t("unlockFailed"));
    }
  };
  return (
    <div className="card stack unlock-dev" style={{ gap: 10 }}>
      <span className="label">{t("unlockDevTitle")}</span>
      <span className="tiny muted" style={{ lineHeight: 1.5 }}>{t("unlockDevHint")}</span>
      <div className="grid2">
        <button className="btn soft" onClick={() => void set("expired")}>{t("unlockDevExpired")}</button>
        <button className="btn soft" onClick={() => void set("fresh")}>{t("unlockDevFresh")}</button>
      </div>
      <button className="btn ghost" onClick={() => void set("reset")}>{t("unlockDevReset")}</button>
    </div>
  );
}
