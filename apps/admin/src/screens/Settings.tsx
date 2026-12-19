import { useEffect, useState, type FormEvent } from "react";
import { api, type Settings as S } from "../api";
import { useSession } from "../App";
import { useT } from "../i18n";
import { ErrorNote, Field, serverInfoChanged, useLoad } from "../ui";

/** Settings of this server or church: name, self sign-up, privacy link (admins). */
export function Settings() {
  const t = useT();
  const { data, error } = useLoad(() => api.settings(), []);
  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>{t("settingsTitle")}</h1>
      </header>
      <ErrorNote error={error} />
      {data && <SettingsForm initial={data} />}
    </div>
  );
}

function SettingsForm({ initial }: { initial: S }) {
  const t = useT();
  const { toast } = useSession();
  const [name, setName] = useState(initial.name);
  const [signup, setSignup] = useState(initial.signup ?? initial.signupDefault);
  const [privacyUrl, setPrivacyUrl] = useState(initial.privacyUrl);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => setError(null), [name, signup, privacyUrl]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.saveSettings({ name, signup, privacyUrl });
      serverInfoChanged();
      toast(t("saved"));
    } catch (err) {
      setError(err);
    }
    setBusy(false);
  };

  return (
    <form className="panel form" onSubmit={submit}>
      <Field label={t("churchName")} hint={t("churchNameHint")} optional>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      </Field>
      <div className="field">
        <label className="check">
          <input type="checkbox" checked={signup && initial.mail} disabled={!initial.mail} onChange={(e) => setSignup(e.target.checked)} />
          {t("signupAllow")}
        </label>
        <span className="hint">{initial.mail ? t("signupAllowHint") : t("signupNeedsMail")}</span>
      </div>
      <Field label={t("privacyUrlLabel")} hint={t("privacyUrlHint")} optional>
        <input type="url" value={privacyUrl} onChange={(e) => setPrivacyUrl(e.target.value)} placeholder={initial.privacyUrlDefault || "https://"} maxLength={300} />
      </Field>
      <ErrorNote error={error} />
      <div className="actions">
        <button className="btn primary" disabled={busy}>
          {t("save")}
        </button>
      </div>
    </form>
  );
}
