import { useEffect, useState, type FormEvent } from "react";
import { AccountError, dismissAccountNotice, isBiblezServer, manageUrl, normalizeServer, setUp, signIn, signOut, suggestedServer } from "../account";
import { go } from "../App";
import { useT, type Key, type T } from "../i18n";
import { useApp } from "../store";
import { chooseSync, syncNow } from "../sync";
import { Icon } from "../ui";

function errorText(t: T, e: unknown): string {
  const code = e instanceof AccountError ? e.code : "internal";
  const key = `accErr.${code}` as Key;
  try {
    const text = t(key);
    return text === undefined || text.startsWith("accErr.") ? t("accErr.internal") : text;
  } catch {
    return t("accErr.internal");
  }
}

function host(server: string): string {
  try {
    return new URL(server).host;
  } catch {
    return server;
  }
}

/** Card at the top of the settings: optional account, never in the way of learning. */
export function AccountCard({ onToast }: { onToast: (m: string) => void }) {
  const t = useT();
  const { account } = useApp();
  const session = account.session;

  if (!session) {
    return (
      <div className="card stack account-card" style={{ gap: 12 }}>
        {account.endedByServer && (
          <div className="warn" role="status">
            <Icon name="info" size={18} />
            <span className="grow">{t("accEnded")}</span>
            <button className="btn ghost" style={{ minHeight: 32, padding: "0 6px", color: "inherit" }} onClick={() => void dismissAccountNotice()}>
              {t("accEndedOk")}
            </button>
          </div>
        )}
        <div className="row" style={{ gap: 12 }}>
          <span className="account-icon"><Icon name="lock" size={20} /></span>
          <span className="stack" style={{ gap: 2 }}>
            <span style={{ fontWeight: 700 }}>{t("accOptionalTitle")}</span>
          </span>
        </div>
        <span className="small" style={{ lineHeight: 1.5 }}>{t("accIntro")}</span>
        <a className="btn secondary" href="#/account">{t("accSignIn")}</a>
      </div>
    );
  }

  const initials = session.user.displayName.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
  return (
    <div className="card stack account-card" style={{ gap: 12 }}>
      <div className="row" style={{ gap: 12 }}>
        <span className="account-icon" aria-hidden="true" style={{ fontWeight: 700 }}>{initials || "?"}</span>
        <span className="stack" style={{ gap: 2, minWidth: 0 }}>
          <span style={{ fontWeight: 700 }} data-testid="account-name">{t("accSignedInAs", { name: session.user.displayName })}</span>
          <span className="small muted" style={{ overflowWrap: "anywhere" }}>@{session.user.username} · {host(account.server)}</span>
        </span>
      </div>
      <SyncPanel />
      <div className="grid2">
        <a className="btn soft" href={manageUrl(account.server)} target="_blank" rel="noopener noreferrer">{t("accManage")}</a>
        <button
          className="btn secondary"
          onClick={async () => {
            if (!window.confirm(t("accSignOutConfirm"))) return;
            await signOut();
            onToast(t("accSignedOutToast"));
          }}
        >
          {t("accSignOut")}
        </button>
      </div>
    </div>
  );
}

function syncTime(at: number, lang: string): string {
  const d = new Date(at);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" }) : d.toLocaleString(lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** Sync status, the "sync now" button, and the choice after the first sign-in. */
function SyncPanel() {
  const t = useT();
  const { sync, ui } = useApp();
  const [busy, setBusy] = useState<"merge" | "account" | null>(null);

  if (sync.status === "choice") {
    const choose = async (mode: "merge" | "account") => {
      if (mode === "account" && !window.confirm(t("syncTakeConfirm"))) return;
      setBusy(mode);
      try {
        await chooseSync(mode);
      } finally {
        setBusy(null);
      }
    };
    const label = (mode: "merge" | "account", text: string) =>
      busy === mode ? <><span className="spinner" aria-hidden="true" />{t("syncSyncing")}</> : text;
    return (
      <div className="stack sync-choice" style={{ gap: 10 }} data-testid="sync-choice">
        <span style={{ fontWeight: 700 }}>{t("syncChoiceTitle")}</span>
        <span className="small" style={{ lineHeight: 1.5 }}>{t("syncChoiceText")}</span>
        <button className="btn primary" disabled={busy !== null} aria-busy={busy === "merge"} onClick={() => void choose("merge")} aria-describedby="sync-merge-hint">{label("merge", t("syncMerge"))}</button>
        <span id="sync-merge-hint" className="tiny muted" style={{ marginTop: -4 }}>{t("syncMergeHint")}</span>
        <button className="btn secondary" disabled={busy !== null} aria-busy={busy === "account"} onClick={() => void choose("account")} aria-describedby="sync-take-hint">{label("account", t("syncTakeAccount"))}</button>
        <span id="sync-take-hint" className="tiny muted" style={{ marginTop: -4 }}>{t("syncTakeAccountHint")}</span>
      </div>
    );
  }

  const syncing = sync.status === "syncing";
  const line =
    syncing
      ? sync.progress ? t("syncProgress", { n: sync.progress.toLocaleString(ui.lang) }) : t("syncSyncing")
      : sync.status === "error"
        ? t("syncFailed", { reason: errorText(t, new AccountError(sync.error ?? "internal")) })
        : sync.lastSyncAt
          ? t("syncLast", { time: syncTime(sync.lastSyncAt, ui.lang) })
          : t("syncNever");
  return (
    <div className="stack" style={{ gap: 4 }}>
      <div className="row between" style={{ gap: 8 }}>
        <span className="small muted row" role="status" data-testid="sync-status" style={{ lineHeight: 1.5, gap: 8 }}>
          {syncing && <span className="spinner small" aria-hidden="true" />}
          {line}
        </span>
        <button className="btn ghost" style={{ minHeight: 36, padding: "0 4px", flexShrink: 0 }} disabled={syncing} onClick={() => void syncNow()}>
          {t("syncNow")}
        </button>
      </div>
      {syncing && !sync.lastSyncAt && <span className="tiny muted" style={{ lineHeight: 1.5 }}>{t("syncFirstHint")}</span>}
    </div>
  );
}

/** Sign in, or set up the account with the one-time code (route #/account). */
export function AccountScreen() {
  const t = useT();
  const { account } = useApp();
  const suggested = suggestedServer();
  const [mode, setMode] = useState<"password" | "code">("password");
  const [server, setServer] = useState(account.server || suggested);
  // the server field is shown when there is no known BibleZ server at the suggested address
  const [showServer, setShowServer] = useState(!account.server && !suggested);
  const [username, setUsername] = useState(account.username);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (account.server || !suggested) return;
    let live = true;
    void isBiblezServer(suggested).then((ok) => live && !ok && setShowServer(true));
    return () => {
      live = false;
    };
  }, [account.server, suggested]);

  // already signed in (e.g. back button after signing in)
  useEffect(() => {
    if (account.session) go("settings", true);
  }, [account.session]);

  const differ = mode === "code" && repeat.length > 0 && repeat !== password;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (differ) return;
    setBusy(true);
    setError(null);
    try {
      const user = mode === "code" ? await setUp(server, username, code, password) : await signIn(server, username, password);
      sessionStorage.setItem("biblez-toast", t("accSignedInToast", { name: user.displayName }));
      go("settings", true);
    } catch (err) {
      setError(errorText(t, err));
      if (err instanceof AccountError && (err.code === "offline" || err.code === "notBiblez")) setShowServer(true);
      setBusy(false);
    }
  };

  return (
    <form className="stack" style={{ gap: 18 }} onSubmit={submit}>
      <div className="row">
        <button type="button" className="icon-btn" onClick={() => history.back()} aria-label={t("back")} style={{ marginLeft: -10 }}>
          <Icon name="back" />
        </button>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <h1>{mode === "code" ? t("accSetupTitle") : t("accSignInTitle")}</h1>
        <span className="muted" style={{ lineHeight: 1.5 }}>{mode === "code" ? t("accSetupIntro") : t("accSignInIntro")}</span>
      </div>

      {showServer ? (
        <label className="field">
          {t("accServer")}
          <input
            value={server}
            onChange={(e) => setServer(e.target.value)}
            onBlur={() => setServer(normalizeServer(server))}
            type="url"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="https://"
            required
            aria-describedby="acc-server-hint"
          />
          <span id="acc-server-hint" className="tiny muted" style={{ fontWeight: 400 }}>{t("accServerHint")}</span>
        </label>
      ) : (
        <div className="row between small muted">
          <span>{t("accServer")}: <strong>{host(server)}</strong></span>
          <button type="button" className="btn ghost" style={{ minHeight: 36, padding: 0 }} onClick={() => setShowServer(true)}>{t("accServerOther")}</button>
        </div>
      )}

      <label className="field">
        {t("accUsername")}
        <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
      </label>
      {mode === "code" && (
        <label className="field">
          {t("accSetupCode")}
          <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXX-XXXX-XXXX" autoComplete="one-time-code" autoCapitalize="characters" autoCorrect="off" spellCheck={false} required style={{ fontFamily: "ui-monospace, monospace", letterSpacing: 1 }} />
        </label>
      )}
      <label className="field">
        {mode === "code" ? t("accNewPassword") : t("accPassword")}
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "code" ? "new-password" : "current-password"} minLength={mode === "code" ? 8 : undefined} required aria-describedby={mode === "code" ? "acc-pw-hint" : undefined} />
        {mode === "code" && <span id="acc-pw-hint" className="tiny muted" style={{ fontWeight: 400 }}>{t("accPasswordHint")}</span>}
      </label>
      {mode === "code" && (
        <label className="field">
          {t("accRepeatPassword")}
          <input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" required aria-invalid={differ} />
        </label>
      )}
      {differ && <span className="small" style={{ color: "var(--warn-text)" }}>{t("accPasswordsDiffer")}</span>}
      {error && <div className="warn" role="alert"><Icon name="info" size={18} /><span>{error}</span></div>}

      <button className="btn primary lg" disabled={busy || differ}>{mode === "code" ? t("accSetupSubmit") : t("accSignIn")}</button>
      <button
        type="button"
        className="btn ghost"
        onClick={() => {
          setMode(mode === "code" ? "password" : "code");
          setError(null);
          setPassword("");
          setRepeat("");
        }}
      >
        {mode === "code" ? t("accHavePassword") : t("accHaveCode")}
      </button>
      <span className="small muted center" style={{ lineHeight: 1.5 }}>{t("accNoAccount")}</span>
    </form>
  );
}
