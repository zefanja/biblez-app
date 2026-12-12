import { useState, type FormEvent } from "react";
import { api } from "../api";
import { go, useRoute } from "../App";
import { useT } from "../i18n";
import { ErrorNote, Field } from "../ui";

export function Login({ onDone }: { onDone: () => Promise<void> }) {
  const t = useT();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(username, password);
      await onDone();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <form className="stack" onSubmit={submit}>
      <h1>{t("signInTitle")}</h1>
      <p className="muted">{t("signInIntro")}</p>
      <label className="field">
        {t("username")}
        <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus />
      </label>
      <label className="field">
        {t("password")}
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
      </label>
      <ErrorNote error={error} />
      <button className="btn primary lg" disabled={busy}>
        {t("signIn")}
      </button>
      <a className="btn ghost" href="#/setup">
        {t("haveCode")}
      </a>
      <p className="small muted center">{t("noSignUp")}</p>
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
