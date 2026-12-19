import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, type ServerInfo } from "../api";
import { go, TOAST_KEY, useRoute } from "../App";
import { useLang, useT } from "../i18n";
import { ErrorNote, Field, suggestUsername } from "../ui";

/** What the server offers (sign-up, reset by e-mail); null while loading or offline. */
function useServerInfo(): ServerInfo | null {
  const [info, setInfo] = useState<ServerInfo | null>(null);
  useEffect(() => {
    let live = true;
    api.health().then(
      (r) => live && setInfo(r),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  return info;
}

export function Login({ onDone }: { onDone: () => Promise<void> }) {
  const t = useT();
  const lang = useLang();
  const info = useServerInfo();
  const { query } = useRoute();
  const [username, setUsername] = useState(query.get("user") ?? "");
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  // the user name follows the name until it is edited by hand
  const typedUsername = useRef(false);
  const differ = repeat.length > 0 && repeat !== password;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== repeat) return;
    setBusy(true);
    setError(null);
    try {
      await api.signup({ username, displayName, email, password, adult, lang });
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
        <a className="btn secondary" href="#/">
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
        <span>{t("signUpAdult")}</span>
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
        <a className="btn secondary" href="#/">
          {t("toSignIn")}
        </a>
      </div>
    );
  return (
    <div className="stack">
      <h1>{t("confirmedTitle")}</h1>
      <p>{t("confirmedText", { name: state.name, username: state.username })}</p>
      <a className="btn primary lg" href={`#/?user=${encodeURIComponent(state.username)}`}>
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
  const { query } = useRoute();
  const [username, setUsername] = useState(query.get("user") ?? "");
  const [code, setCode] = useState("");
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
          autoFocus={!!username}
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
