import { useState, type FormEvent } from "react";
import { api } from "../api";
import { LangSwitch, SignOutButton, useSession } from "../App";
import { useT } from "../i18n";
import { Avatar, ErrorNote, Field, OpenApp, RoleBadge } from "../ui";

export function Account() {
  const t = useT();
  const { me, toast } = useSession();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const differ = repeat.length > 0 && repeat !== next;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next !== repeat) return;
    setBusy(true);
    setError(null);
    try {
      await api.changePassword(current, next);
      setCurrent("");
      setNext("");
      setRepeat("");
      toast(t("passwordChanged"));
    } catch (err) {
      setError(err);
    }
    setBusy(false);
  };

  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>{t("accountTitle")}</h1>
      </header>
      <section className="panel">
        <div className="row">
          <Avatar name={me.displayName} />
          <div>
            <strong>{me.displayName}</strong> <RoleBadge role={me.role} />
            <div className="small muted">{t("signedInAs", { name: me.displayName, username: me.username })}</div>
          </div>
        </div>
        {me.role !== "admin" && <p className="small muted">{t("memberIntro")}</p>}
        {/* people who came here from a mail (password reset, invitation) want to go on learning */}
        <div className="row" style={{ flexWrap: "wrap" }}>
          <OpenApp username={me.username} label={t("openApp")} className={`btn ${me.role === "admin" ? "secondary" : "primary"}`} />
        </div>
        {me.groups.length > 0 && (
          <div className="tags">
            {me.groups.map((g) => (
              <span key={g.id} className={`tag${g.role === "leader" ? " leader" : ""}`}>
                {g.name}
                {g.role === "leader" && ` · ${t("roleLeader")}`}
              </span>
            ))}
          </div>
        )}
      </section>
      <form className="panel form" onSubmit={submit}>
        <h2>{t("changePassword")}</h2>
        <input type="text" name="username" autoComplete="username" value={me.username} readOnly hidden />
        <label className="field">
          {t("currentPassword")}
          <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
        </label>
        <Field label={t("newPassword")} hint={t("passwordHint")}>
          <input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={8} required />
        </Field>
        <label className="field">
          {t("repeatPassword")}
          <input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" required aria-invalid={differ} />
        </label>
        {differ && <p className="error">{t("passwordsDiffer")}</p>}
        <ErrorNote error={error} />
        <div className="actions">
          <button className="btn primary" disabled={busy || differ}>
            {t("changePassword")}
          </button>
        </div>
      </form>
      <div className="mobile-only">
        <div className="row">
          <LangSwitch />
          <SignOutButton />
        </div>
      </div>
    </div>
  );
}
