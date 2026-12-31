import { Capacitor } from "@capacitor/core";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  AccountError,
  defaultServer,
  deleteAccount,
  dismissAccountNotice,
  manageUrl,
  normalizeServer,
  requestPasswordReset,
  resendConfirmation,
  serverInfo,
  setUp,
  signIn,
  signOut,
  signUp,
  type ServerInfo,
} from "../account";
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

/** The server's host name, as the account settings show it. */
export function host(server: string): string {
  try {
    return new URL(server).host;
  } catch {
    return server;
  }
}

/** A text with "{terms}" in it: the terms of use as a link there (opens outside the app). */
function WithTermsLink({ text, url, label }: { text: string; url: string; label: string }) {
  const [before, after = ""] = text.split("{terms}");
  return (
    <>
      {before}
      <a href={url} target="_blank" rel="noopener noreferrer">{label}</a>
      {after}
    </>
  );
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
      <DeleteAccount onToast={onToast} />
    </div>
  );
}

/** "Delete account": password again, then the account is gone on the server (data stays here). */
function DeleteAccount({ onToast }: { onToast: (m: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (!open)
    return (
      <button className="btn danger small-btn" style={{ alignSelf: "center" }} onClick={() => setOpen(true)}>
        {t("accDelete")}
      </button>
    );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!window.confirm(t("accDeleteConfirm"))) return;
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(password);
      onToast(t("accDeletedToast"));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <form className="stack" style={{ gap: 10 }} onSubmit={submit} aria-label={t("accDelete")}>
      <span className="small" style={{ lineHeight: 1.5 }}>{t("accDeleteIntro")}</span>
      <label className="field">
        <span>{t("accPassword")}</span>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
      </label>
      {!!error && <div className="warn" role="alert"><Icon name="info" size={18} /><span>{errorText(t, error)}</span></div>}
      <div className="grid2">
        <button type="button" className="btn secondary" onClick={() => (setOpen(false), setPassword(""), setError(null))}>
          {t("cancel")}
        </button>
        <button className="btn danger" disabled={busy}>{t("accDeleteSubmit")}</button>
      </div>
    </form>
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

type Mode = "password" | "code" | "signup" | "forgot";

/**
 * Sign in, set up the account with the one-time code, sign up or ask for a new password (route #/account).
 * #/account/here/<user name> comes from the server's pages (e.g. e-mail confirmed): the account is
 * on the server this web app was opened from, which for a church is not the default one. In the
 * installed app the link names the server (`from`, checked in deepLink.ts).
 */
export function AccountScreen({ here = false, user, from }: { here?: boolean; user?: string; from?: string }) {
  const t = useT();
  const { account, ui } = useApp();
  const standard = defaultServer();
  const [mode, setModeState] = useState<Mode>("password");
  // the server of the last sign-in, else the default one; the field only for a server of one's own
  const [server, setServer] = useState(() => {
    if (here && !Capacitor.isNativePlatform()) return window.location.origin;
    return (here && from) || account.server || standard;
  });
  const [showServer, setShowServer] = useState(false);
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const [username, setUsername] = useState(user || account.username);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [adult, setAdult] = useState(false);
  const [consent, setConsent] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; code: string } | null>(null);
  const [done, setDone] = useState<null | { kind: "signup"; email: string } | { kind: "forgot" } | { kind: "resent" }>(null);

  // what the server offers (sign-up, reset by e-mail), checked shortly after the address changes
  useEffect(() => {
    let live = true;
    setInfo(null);
    const id = setTimeout(() => void serverInfo(server).then((r) => live && setInfo(r)), 400);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [server]);

  // already signed in (e.g. back button after signing in)
  // "open BibleZ" on the server's account page: straight to today's cards
  const [signedInBefore] = useState(!!account.session);
  useEffect(() => {
    if (account.session) go(here && signedInBefore ? "" : "settings", true);
  }, [account.session, here, signedInBefore]);

  const setMode = (m: Mode) => {
    setModeState(m);
    setError(null);
    setDone(null);
    setPassword("");
    setRepeat("");
  };
  const trap = useRef<HTMLInputElement>(null);
  const newPassword = mode === "code" || mode === "signup";
  const differ = newPassword && repeat.length > 0 && repeat !== password;
  const fail = (err: unknown) => {
    setError({ text: errorText(t, err), code: err instanceof AccountError ? err.code : "internal" });
    // a server of one's own that does not answer: show its address so it can be corrected
    if (err instanceof AccountError && (err.code === "offline" || err.code === "notBiblez") && server !== standard) setShowServer(true);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (differ) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === "signup") {
        await signUp(server, { username, displayName, email, password, adult, consent, terms: adult && !!info?.termsUrl, lang: ui.lang, subject: trap.current?.value ?? "" });
        setDone({ kind: "signup", email: email.trim() });
      } else if (mode === "forgot") {
        await requestPasswordReset(server, username, ui.lang);
        setDone({ kind: "forgot" });
      } else {
        const user = mode === "code" ? await setUp(server, username, code, password) : await signIn(server, username, password);
        sessionStorage.setItem("biblez-toast", t("accSignedInToast", { name: user.displayName }));
        go("settings", true);
        return;
      }
    } catch (err) {
      fail(err);
    }
    setBusy(false);
  };
  const resend = async () => {
    setBusy(true);
    try {
      await resendConfirmation(server, username, password, ui.lang);
      setError(null);
      setDone({ kind: "resent" });
    } catch (err) {
      fail(err);
    }
    setBusy(false);
  };

  const back = (
    <div className="row">
      <button type="button" className="icon-btn" onClick={() => history.back()} aria-label={t("back")} style={{ marginLeft: -10 }}>
        <Icon name="back" />
      </button>
    </div>
  );

  if (done && done.kind !== "resent")
    return (
      <div className="stack" style={{ gap: 18 }}>
        {back}
        <div className="stack" style={{ gap: 8 }}>
          <h1>{t("accCheckMailTitle")}</h1>
          <span style={{ lineHeight: 1.5 }} data-testid="acc-check-mail">
            {done.kind === "signup" ? t("accCheckMailText", { email: done.email }) : t("accForgotSent")}
          </span>
          {done.kind === "signup" && <span className="small muted" style={{ lineHeight: 1.5 }}>{t("accCheckMailHint")}</span>}
        </div>
        <button type="button" className="btn primary lg" onClick={() => setMode("password")}>{t("accToSignIn")}</button>
      </div>
    );

  const title = { password: t("accSignInTitle"), code: t("accSetupTitle"), signup: t("accSignUpTitle"), forgot: t("accForgotTitle") }[mode];
  const intro = {
    password: info?.signup ? t("accSignInIntroOpen") : t("accSignInIntro"),
    code: t("accSetupIntro"),
    signup: t("accSignUpIntro"),
    forgot: t("accForgotIntro"),
  }[mode];
  const submitLabel = { password: t("accSignIn"), code: t("accSetupSubmit"), signup: t("accSignUpSubmit"), forgot: t("accForgotSubmit") }[mode];

  return (
    <form className="stack" style={{ gap: 18 }} onSubmit={submit}>
      {back}
      <div className="stack" style={{ gap: 8 }}>
        <h1>{title}</h1>
        <span className="muted" style={{ lineHeight: 1.5 }}>{intro}</span>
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
          <button
            type="button"
            className="btn ghost"
            style={{ minHeight: 36, padding: 0, alignSelf: "flex-start" }}
            onClick={() => {
              setServer(standard);
              setShowServer(false);
            }}
          >
            {t("accServerDefault", { host: host(standard) })}
          </button>
        </label>
      ) : (
        <div className="stack" style={{ gap: 2 }}>
          <div className="row between small muted">
            <span>{t("accServer")}: <strong>{host(server)}</strong></span>
            <button
              type="button"
              className="btn ghost"
              style={{ minHeight: 36, padding: 0 }}
              onClick={() => {
                if (server === standard) setServer("");
                setShowServer(true);
              }}
            >
              {t("accServerOther")}
            </button>
          </div>
          {server !== standard && (
            <button type="button" className="btn ghost small" style={{ minHeight: 36, padding: 0, alignSelf: "flex-start" }} onClick={() => setServer(standard)}>
              {t("accServerDefault", { host: host(standard) })}
            </button>
          )}
        </div>
      )}

      {/* trap for bots: out of sight, not reachable by keyboard or screen reader */}
      {mode === "signup" && (
        <div className="visually-hidden" aria-hidden="true">
          <input ref={trap} name="subject" tabIndex={-1} autoComplete="off" />
        </div>
      )}
      {mode === "signup" && (
        <label className="field">
          {t("accDisplayName")}
          <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} autoComplete="name" maxLength={80} required aria-describedby="acc-name-hint" />
          <span id="acc-name-hint" className="tiny muted" style={{ fontWeight: 400 }}>{t("accDisplayNameHint")}</span>
        </label>
      )}
      <label className="field">
        {mode === "forgot" ? t("accForgotLogin") : t("accUsername")}
        <input
          value={username}
          onChange={(e) => setUsername(mode === "signup" ? e.target.value.toLowerCase() : e.target.value)}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          {...(mode === "signup" ? { minLength: 2, maxLength: 32, pattern: "[a-zA-Z0-9][a-zA-Z0-9._\\-]{1,31}", "aria-describedby": "acc-user-hint" } : {})}
        />
        {mode === "signup" && <span id="acc-user-hint" className="tiny muted" style={{ fontWeight: 400 }}>{t("accUsernameHint")}</span>}
      </label>
      {mode === "signup" && (
        <label className="field">
          {t("accEmail")}
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} required aria-describedby="acc-email-hint" />
          <span id="acc-email-hint" className="tiny muted" style={{ fontWeight: 400 }}>{t("accEmailHint")}</span>
        </label>
      )}
      {mode === "code" && (
        <label className="field">
          {t("accSetupCode")}
          <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXX-XXXX-XXXX" autoComplete="one-time-code" autoCapitalize="characters" autoCorrect="off" spellCheck={false} required style={{ fontFamily: "ui-monospace, monospace", letterSpacing: 1 }} />
        </label>
      )}
      {mode !== "forgot" && (
        <label className="field">
          {mode === "code" ? t("accNewPassword") : t("accPassword")}
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={newPassword ? "new-password" : "current-password"} minLength={newPassword ? 8 : undefined} required aria-describedby={newPassword ? "acc-pw-hint" : undefined} />
          {newPassword && <span id="acc-pw-hint" className="tiny muted" style={{ fontWeight: 400 }}>{t("accPasswordHint")}</span>}
        </label>
      )}
      {newPassword && (
        <label className="field">
          {t("accRepeatPassword")}
          <input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" required aria-invalid={differ} />
        </label>
      )}
      {differ && <span className="small" style={{ color: "var(--warn-text)" }}>{t("accPasswordsDiffer")}</span>}
      {mode === "signup" && (
        <>
          <label className="row" style={{ gap: 10, alignItems: "flex-start", lineHeight: 1.5 }}>
            <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} required style={{ width: 20, height: 20, marginTop: 2, flexShrink: 0, accentColor: "var(--accent)" }} />
            <span>{info?.termsUrl ? <WithTermsLink text={t("accAdultTerms")} url={info.termsUrl} label={t("accTermsOfUse")} /> : t("accAdult")}</span>
          </label>
          <label className="row" style={{ gap: 10, alignItems: "flex-start", lineHeight: 1.5 }}>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required style={{ width: 20, height: 20, marginTop: 2, flexShrink: 0, accentColor: "var(--accent)" }} />
            <span>{t("accConsent")}</span>
          </label>
          <span className="small muted" style={{ lineHeight: 1.5 }}>
            {t("accSignUpPrivacy")}
            {" "}
            {info?.privacyUrl ? (
              <a href={info.privacyUrl} target="_blank" rel="noopener noreferrer">{t("accPrivacyPolicy")}</a>
            ) : (
              <a href="#/privacy">{t("accPrivacyPolicy")}</a>
            )}
          </span>
        </>
      )}
      {mode === "code" && info?.termsUrl && (
        <span className="small muted" style={{ lineHeight: 1.5 }}>
          <WithTermsLink text={t("accSetupTerms")} url={info.termsUrl} label={t("accTermsOfUse")} />
        </span>
      )}
      {error && <div className="warn" role="alert"><Icon name="info" size={18} /><span>{error.text}</span></div>}
      {mode === "password" && error?.code === "emailNotConfirmed" && (
        <button type="button" className="btn secondary" disabled={busy} onClick={() => void resend()}>{t("accResend")}</button>
      )}
      {done?.kind === "resent" && <div className="tip" role="status"><Icon name="info" size={20} /><span>{t("accResent")}</span></div>}

      <button className="btn primary lg" disabled={busy || differ}>{submitLabel}</button>
      {mode === "password" && info?.passwordReset && (
        <button type="button" className="btn ghost" onClick={() => setMode("forgot")}>{t("accForgot")}</button>
      )}
      {mode === "password" || mode === "code" ? (
        <button type="button" className="btn ghost" onClick={() => setMode(mode === "code" ? "password" : "code")}>
          {mode === "code" ? t("accHavePassword") : t("accHaveCode")}
        </button>
      ) : (
        <button type="button" className="btn ghost" onClick={() => setMode("password")}>{t("accHaveAccount")}</button>
      )}
      {mode === "password" && info?.signup && (
        <button type="button" className="btn secondary" onClick={() => setMode("signup")}>{t("accSignUp")}</button>
      )}
      <span className="small muted center" style={{ lineHeight: 1.5 }}>{t("accNoAccount")}</span>
    </form>
  );
}
