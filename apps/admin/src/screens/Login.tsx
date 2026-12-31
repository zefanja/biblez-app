import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "../api";
import { go, TOAST_KEY, useRoute } from "../App";
import { useLang, useT } from "../i18n";
import { ErrorNote, Field, suggestUsername, useServerInfo, WithTermsLink } from "../ui";

/**
 * Sign-in in the web app of this server (apps/client, route #/account/here/<user name>): people who
 * signed up themselves want to learn, not the dashboard. Without a web app the server leads
 * "/" to /admin/, and the browser keeps the route: then Login below fills in the user name.
 */
const appSignIn = (username = "") => `/#/account/here/${encodeURIComponent(username)}`;

export function Login({ onDone }: { onDone: () => Promise<void> }) {
  const t = useT();
  const lang = useLang();
  const info = useServerInfo();
  const { query, parts } = useRoute();
  const [username, setUsername] = useState(query.get("user") ?? (parts[1] === "here" ? (parts[2] ?? "") : ""));
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [resent, setResent] = useState(false);
  const unconfirmed = error instanceof ApiError && error.code === "emailNotConfirmed";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResent(false);
    try {
      await api.login(username, password);
      await onDone();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  const resend = async () => {
    try {
      await api.resend(username, password, lang);
      setResent(true);
    } catch (err) {
      setError(err);
    }
  };
  return (
    <form className="stack" onSubmit={submit}>
      <h1>{t("signInTitle")}</h1>
      <p className="muted">{t("signInIntro")}</p>
      <label className="field">
        {t("username")}
        <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus={!username} />
      </label>
      <label className="field">
        {t("password")}
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required autoFocus={!!username} />
      </label>
      <ErrorNote error={error} />
      {unconfirmed && !resent && (
        <button type="button" className="btn secondary" onClick={() => void resend()}>
          {t("resendConfirmation")}
        </button>
      )}
      {resent && (
        <p className="note" role="status">
          {t("resentConfirmation")}
        </p>
      )}
      <button className="btn primary lg" disabled={busy}>
        {t("signIn")}
      </button>
      {info?.passwordReset && (
        <a className="btn ghost" href="#/forgot">
          {t("forgotPassword")}
        </a>
      )}
      <a className="btn ghost" href="#/setup">
        {t("haveCode")}
      </a>
      {info?.signup ? (
        <a className="btn secondary" href="#/signup">
          {t("signUpLink")}
        </a>
      ) : (
        info && <p className="small muted center">{t("noSignUp")}</p>
      )}
      <a className="small muted center" href="#/delete-account">
        {t("deleteAccountLink")}
      </a>
    </form>
  );
}

export function SignUp() {
  const t = useT();
  const lang = useLang();
  const info = useServerInfo();
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [adult, setAdult] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  // the user name follows the name until it is edited by hand
  const typedUsername = useRef(false);
  const differ = repeat.length > 0 && repeat !== password;
  const trap = useRef<HTMLInputElement>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== repeat) return;
    setBusy(true);
    setError(null);
    try {
      await api.signup({ username, displayName, email, password, adult, consent, terms: adult && !!info?.termsUrl, lang, subject: trap.current?.value ?? "" });
      setSentTo(email.trim());
    } catch (err) {
      setError(err);
    }
    setBusy(false);
  };

  if (sentTo)
    return (
      <div className="stack">
        <h1>{t("checkMailTitle")}</h1>
        <p>{t("checkMailText", { email: sentTo })}</p>
        <p className="small muted">{t("checkMailHint")}</p>
        <a className="btn secondary" href={appSignIn(username)}>
          {t("toSignIn")}
        </a>
      </div>
    );

  if (info && !info.signup)
    return (
      <div className="stack">
        <h1>{t("signUpTitle")}</h1>
        <p className="muted">{t("noSignUp")}</p>
        <a className="btn secondary" href="#/">
          {t("toSignIn")}
        </a>
      </div>
    );

  return (
    <form className="stack" onSubmit={submit}>
      <h1>{t("signUpTitle")}</h1>
      <p className="muted">{t("signUpIntro")}</p>
      {/* trap for bots: out of sight, not reachable by keyboard or screen reader */}
      <div aria-hidden="true" style={{ position: "absolute", left: -9999, width: 1, height: 1, overflow: "hidden" }}>
        <input ref={trap} name="subject" tabIndex={-1} autoComplete="off" />
      </div>
      <Field label={t("displayName")} hint={t("signUpNameHint")}>
        <input
          value={displayName}
          onChange={(e) => {
            setDisplayName(e.target.value);
            if (!typedUsername.current) setUsername(suggestUsername(e.target.value));
          }}
          autoComplete="name"
          maxLength={80}
          required
          autoFocus
        />
      </Field>
      <Field label={t("username")} hint={t("usernameHint")}>
        <input
          value={username}
          onChange={(e) => {
            typedUsername.current = true;
            setUsername(e.target.value.toLowerCase());
          }}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          minLength={2}
          maxLength={32}
          pattern="[a-zA-Z0-9][a-zA-Z0-9._\-]{1,31}"
          required
        />
      </Field>
      <Field label={t("email")} hint={t("signUpEmailHint")}>
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" spellCheck={false} required />
      </Field>
      <Field label={t("password")} hint={t("passwordHint")}>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} required />
      </Field>
      <label className="field">
        {t("repeatPassword")}
        <input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" required aria-invalid={differ} />
      </label>
      {differ && <p className="error">{t("passwordsDiffer")}</p>}
      <label className="check">
        <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} required />
        <span>{info?.termsUrl ? <WithTermsLink text={t("signUpAdultTerms")} url={info.termsUrl} label={t("termsOfUse")} /> : t("signUpAdult")}</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
        <span>{t("signUpConsent")}</span>
      </label>
      <p className="small muted">
        {t("signUpPrivacy")}
        {info?.privacyUrl && (
          <>
            {" "}
            <a href={info.privacyUrl} target="_blank" rel="noopener noreferrer">
              {t("privacyPolicy")}
            </a>
          </>
        )}
      </p>
      <ErrorNote error={error} />
      <button className="btn primary lg" disabled={busy || differ}>
        {t("signUpSubmit")}
      </button>
      <a className="btn ghost" href="#/">
        {t("haveAccount")}
      </a>
    </form>
  );
}

/** The link from the confirmation mail (#/confirm?token=…). */
export function ConfirmEmail() {
  const t = useT();
  const { query } = useRoute();
  const token = query.get("token") ?? "";
  const [state, setState] = useState<{ name: string; username: string } | { error: unknown } | null>(null);
  const started = useRef<string | null>(null);
  useEffect(() => {
    // once per link (StrictMode runs effects twice; a link works only once)
    if (started.current === token) return;
    started.current = token;
    setState(null);
    api.confirmEmail(token).then(
      (r) => started.current === token && setState({ name: r.user.displayName, username: r.user.username }),
      (error: unknown) => started.current === token && setState({ error }),
    );
  }, [token]);
  if (!state) return <p className="muted">{t("loading")}</p>;
  if ("error" in state)
    return (
      <div className="stack">
        <h1>{t("confirmFailedTitle")}</h1>
        <ErrorNote error={state.error} />
        {state.error instanceof ApiError && state.error.code === "invalidLink" && <p className="muted">{t("confirmFailedHint")}</p>}
        <a className="btn secondary" href={appSignIn()}>
          {t("toSignIn")}
        </a>
      </div>
    );
  return (
    <div className="stack">
      <h1>{t("confirmedTitle")}</h1>
      <p>{t("confirmedText", { name: state.name, username: state.username })}</p>
      <a className="btn primary lg" href={appSignIn(state.username)}>
        {t("toSignIn")}
      </a>
    </div>
  );
}

export function Forgot() {
  const t = useT();
  const lang = useLang();
  const [login, setLogin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sent, setSent] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.forgot(login, lang);
      setSent(true);
    } catch (err) {
      setError(err);
    }
    setBusy(false);
  };
  if (sent)
    return (
      <div className="stack">
        <h1>{t("checkMailTitle")}</h1>
        <p>{t("forgotSent")}</p>
        <a className="btn secondary" href="#/">
          {t("toSignIn")}
        </a>
      </div>
    );
  return (
    <form className="stack" onSubmit={submit}>
      <h1>{t("forgotTitle")}</h1>
      <p className="muted">{t("forgotIntro")}</p>
      <label className="field">
        {t("forgotLogin")}
        <input value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus />
      </label>
      <ErrorNote error={error} />
      <button className="btn primary lg" disabled={busy}>
        {t("forgotSubmit")}
      </button>
      <a className="btn ghost" href="#/">
        {t("toSignIn")}
      </a>
    </form>
  );
}

/** The link from the reset mail (#/reset?token=…): new password, then signed in. */
export function ResetPassword({ onDone }: { onDone: () => Promise<void> }) {
  const t = useT();
  const { query } = useRoute();
  const token = query.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const differ = repeat.length > 0 && repeat !== password;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== repeat) return;
    setBusy(true);
    setError(null);
    try {
      await api.resetPassword(token, password);
      sessionStorage.setItem(TOAST_KEY, t("passwordReset"));
      go("account", true);
      await onDone();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <form className="stack" onSubmit={submit}>
      <h1>{t("resetTitle")}</h1>
      <p className="muted">{t("resetIntro")}</p>
      <Field label={t("newPassword")} hint={t("passwordHint")}>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} required autoFocus />
      </Field>
      <label className="field">
        {t("repeatPassword")}
        <input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" required aria-invalid={differ} />
      </label>
      {differ && <p className="error">{t("passwordsDiffer")}</p>}
      <ErrorNote error={error} />
      <button className="btn primary lg" disabled={busy || differ}>
        {t("resetSubmit")}
      </button>
      <a className="btn ghost" href="#/forgot">
        {t("resetNewLink")}
      </a>
    </form>
  );
}

export function Setup({ onDone }: { onDone: () => Promise<void> }) {
  const t = useT();
  const info = useServerInfo();
  const { query } = useRoute();
  const [username, setUsername] = useState(query.get("user") ?? "");
  // the link in an invitation mail fills in user name and code
  const [code, setCode] = useState(query.get("code") ?? "");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const differ = repeat.length > 0 && repeat !== password;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== repeat) return;
    setBusy(true);
    setError(null);
    try {
      await api.setup(username, code, password);
      go("", true);
      await onDone();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <form className="stack" onSubmit={submit}>
      <h1>{t("setupTitle")}</h1>
      <p className="muted">{t("setupIntro")}</p>
      <label className="field">
        {t("username")}
        <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus={!username} />
      </label>
      <label className="field">
        {t("setupCode")}
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          className="mono"
          placeholder="XXXX-XXXX-XXXX"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          required
          autoFocus={!!username && !code}
        />
      </label>
      <Field label={t("newPassword")} hint={t("passwordHint")}>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} required />
      </Field>
      <label className="field">
        {t("repeatPassword")}
        <input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" required aria-invalid={differ} />
      </label>
      {differ && <p className="error">{t("passwordsDiffer")}</p>}
      {info?.termsUrl && (
        <p className="small muted">
          <WithTermsLink text={t("setupTerms")} url={info.termsUrl} label={t("termsOfUse")} />
        </p>
      )}
      <ErrorNote error={error} />
      <button className="btn primary lg" disabled={busy || differ}>
        {t("setupSubmit")}
      </button>
      <a className="btn ghost" href="#/">
        {t("toSignIn")}
      </a>
    </form>
  );
}

/** "gemeinde-a", "gemeinde-a.biblez.de" or its URL → that church's address, by the template. */
export function churchAddress(template: string, input: string): string | null {
  const m = /^https?:\/\/([^/]*)$/i.exec(template.trim().replace(/\/+$/, ""));
  if (!m) return null;
  const [before = "", after = ""] = m[1]!.toLowerCase().split("{tenant}");
  let host = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "");
  if (after && host.endsWith(after)) host = host.slice(0, -after.length);
  if (before && host.startsWith(before)) host = host.slice(before.length);
  return /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(host) ? template.trim().replace(/\/+$/, "").replace("{tenant}", host) : null;
}

/**
 * Deleting one's own account (/delete-account → #/delete-account): the address the app
 * stores link to. Username + password; on the main server of a multi-church setup it leads to
 * the church's own page first.
 */
export function DeleteAccount() {
  const t = useT();
  const info = useServerInfo();
  const [church, setChurch] = useState("");
  const [churchError, setChurchError] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount(username, password);
      setDone(true);
    } catch (err) {
      setError(err);
    }
    setBusy(false);
  };
  const toChurch = (e: FormEvent) => {
    e.preventDefault();
    const url = info?.churchUrl ? churchAddress(info.churchUrl, church) : null;
    setChurchError(!url);
    if (url) window.location.assign(`${url}/admin/#/delete-account`);
  };
  if (done)
    return (
      <div className="stack" role="status">
        <h1>{t("deleteAccountDoneTitle")}</h1>
        <p>{t("deleteAccountDone")}</p>
        <a className="btn secondary" href="#/">
          {t("toSignIn")}
        </a>
      </div>
    );
  return (
    <div className="stack">
      <h1>{t("deleteAccountTitle")}</h1>
      <p>{t("deleteAccountIntro")}</p>
      <p className="muted">{t("deleteAccountInApp")}</p>
      {info?.churchUrl && !info.tenant && (
        <form className="stack note" onSubmit={toChurch}>
          <p>{t("deleteAccountChurch")}</p>
          <label className="field">
            {t("deleteAccountChurchField")}
            <input value={church} onChange={(e) => (setChurch(e.target.value), setChurchError(false))} placeholder={info.churchUrl.replace("{tenant}", "gemeinde").replace(/^https?:\/\//, "")} autoCapitalize="none" spellCheck={false} required />
          </label>
          {churchError && (
            <p className="error" role="alert">
              {t("deleteAccountChurchInvalid")}
            </p>
          )}
          <button className="btn secondary">{t("deleteAccountChurchGo")}</button>
        </form>
      )}
      <form className="stack" onSubmit={submit}>
        <label className="field">
          {t("username")}
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} required />
        </label>
        <label className="field">
          {t("password")}
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        <label className="check">
          <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} required />
          <span>{t("deleteAccountSure")}</span>
        </label>
        <ErrorNote error={error} />
        <button className="btn danger-fill lg" disabled={busy || !sure}>
          {t("deleteAccountSubmit")}
        </button>
        <p className="small muted">{info?.passwordReset ? t("deleteAccountNoPasswordReset") : t("deleteAccountNoPassword")}</p>
        {info?.passwordReset && (
          <a className="btn ghost" href="#/forgot">
            {t("forgotPassword")}
          </a>
        )}
        <a className="btn ghost" href="#/">
          {t("toSignIn")}
        </a>
      </form>
    </div>
  );
}
