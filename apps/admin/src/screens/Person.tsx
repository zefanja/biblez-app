import { useEffect, useState, type FormEvent } from "react";
import { api, type Access, type GroupRole, type Role, type User } from "../api";
import { go, useSession } from "../App";
import { formatBytes, formatDate, useLang, useT } from "../i18n";
import { AccessCard, Avatar, Confirm, ErrorNote, Field, Icon, RoleBadge, StatusBadge, useLoad, useServerInfo } from "../ui";

export function PersonScreen({ id }: { id: string }) {
  const t = useT();
  const { data, error, setData } = useLoad(() => api.user(id), [id]);
  const user = data?.user;
  return (
    <div className="page">
      <a className="back" href="#/people">
        <Icon name="back" size={18} /> {t("navPeople")}
      </a>
      <ErrorNote error={error} />
      {user && <PersonBody user={user} onChange={(u) => setData({ user: u })} />}
    </div>
  );
}

function PersonBody({ user, onChange }: { user: User; onChange: (u: User) => void }) {
  const t = useT();
  const lang = useLang();
  const { me, toast, refresh } = useSession();
  const isMe = user.id === me.id;
  const admin = me.role === "admin";
  // a groupadmin manages the members of their groups, not admins, groupadmins or themselves
  const canManage = admin || (me.role === "groupadmin" && user.role === "member" && !isMe);
  const [access, setAccess] = useState<Access | null>(null);
  const [confirm, setConfirm] = useState<null | "reset" | "disable" | "delete">(null);
  const mailOn = useServerInfo()?.passwordReset === true;
  const [invite, setInvite] = useState(true);
  const canInvite = mailOn && !!user.email;

  return (
    <>
      <header className="page-head person-head">
        <div className="row">
          <Avatar name={user.displayName} muted={user.status === "disabled"} />
          <div>
            <h1>
              {user.displayName} {isMe && <span className="badge you">{t("youBadge")}</span>}
            </h1>
            <div className="row wrap small muted">
              <span className="mono">@{user.username}</span>
              <StatusBadge status={user.status} />
              <RoleBadge role={user.role} />
              {user.minor && <span className="badge minor">{t("minorBadge")}</span>}
            </div>
          </div>
        </div>
      </header>

      <div className="columns">
        <div className="col">
          {canManage ? (
            <EditPerson
              user={user}
              isMe={isMe}
              admin={admin}
              onSaved={async (u) => {
                onChange(u);
                toast(t("saved"));
                if (isMe) await refresh();
              }}
            />
          ) : (
            <div className="note">{t("managedByAdmins")}</div>
          )}
          <Usage user={user} />
        </div>
        <div className="col">
          <Memberships user={user} onChange={onChange} editable={canManage} />

          <section className="panel">
            <h2>{t("access")}</h2>
            <p className="small muted">
              {user.selfSignup ? t("signedUpOn", { date: formatDate(lang, user.createdAt) }) : t("created", { date: formatDate(lang, user.createdAt) })}
            </p>
            {user.email && user.emailVerifiedAt && <p className="small muted">{t("emailConfirmedOn", { date: formatDate(lang, user.emailVerifiedAt) })}</p>}
            {user.status === "unconfirmed" && (
              <>
                <p className="small warn-text">{t("unconfirmedHint")}</p>
                {admin && (
                  <button
                    className="btn secondary"
                    onClick={async () => {
                      onChange((await api.confirmSignup(user.id)).user);
                      toast(t("confirmedByAdmin"));
                    }}
                  >
                    {t("confirmByHand")}
                  </button>
                )}
              </>
            )}
            {user.status === "pending" && user.setupExpiresAt && (
              <p className={`small ${user.setupExpiresAt < Date.now() ? "warn-text" : "muted"}`}>
                {user.setupExpiresAt < Date.now()
                  ? t("pendingExpired", { date: formatDate(lang, user.setupExpiresAt) })
                  : t("pendingSince", { date: formatDate(lang, user.setupExpiresAt) })}
              </p>
            )}
            {user.status !== "pending" && user.status !== "unconfirmed" && (
              <p className="small muted">{t("lastLogin", { date: user.lastLoginAt ? formatDate(lang, user.lastLoginAt, true) : t("never") })}</p>
            )}
            {user.minor && user.parentalConsentAt && <p className="small muted">{t("consentGiven", { date: formatDate(lang, user.parentalConsentAt) })}</p>}
            {!isMe && canManage && (
              <>
                <p className="small">{t("resetAccessHint")}</p>
                <button className="btn secondary" onClick={() => setConfirm("reset")}>
                  <Icon name="key" /> {user.status === "pending" ? t("newCode") : t("resetAccess")}
                </button>
              </>
            )}
          </section>

          {!isMe && canManage && (
            <section className="panel">
              <h2>{t("dangerZone")}</h2>
              {user.status === "disabled" ? (
                <button
                  className="btn secondary"
                  onClick={async () => {
                    onChange((await api.enable(user.id)).user);
                  }}
                >
                  {t("enable")}
                </button>
              ) : (
                <>
                  <p className="small muted">{t("disableHint")}</p>
                  <button className="btn secondary" onClick={() => setConfirm("disable")}>
                    {t("disable")}
                  </button>
                </>
              )}
              <p className="small muted">{t("deletePersonHint")}</p>
              <button className="btn danger" onClick={() => setConfirm("delete")}>
                {t("deletePerson")}
              </button>
            </section>
          )}
        </div>
      </div>

      {confirm === "reset" && (
        <Confirm
          text={t("confirmReset", { name: user.displayName })}
          action={user.status === "pending" ? t("newCode") : t("resetAccess")}
          onConfirm={async () => {
            const a = await api.resetAccess(user.id, canInvite && invite, lang);
            onChange(a.user);
            setAccess(a);
          }}
          onClose={() => setConfirm(null)}
        >
          {canInvite && (
            <label className="check">
              <input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} />
              {t("inviteByMailTo", { email: user.email ?? "" })}
            </label>
          )}
        </Confirm>
      )}
      {confirm === "disable" && (
        <Confirm
          text={t("confirmDisable", { name: user.displayName })}
          action={t("disable")}
          onConfirm={async () => onChange((await api.disable(user.id)).user)}
          onClose={() => setConfirm(null)}
        />
      )}
      {confirm === "delete" && (
        <Confirm
          text={t("confirmDelete", { name: user.displayName })}
          action={t("deletePerson")}
          danger
          onConfirm={async () => {
            await api.deleteUser(user.id);
            go("people", true);
          }}
          onClose={() => setConfirm(null)}
        />
      )}
      {access && <AccessCard access={access} onDone={() => setAccess(null)} />}
    </>
  );
}

/** When the person was last active and how much learning data they keep on the server. */
function Usage({ user }: { user: User }) {
  const t = useT();
  const lang = useLang();
  const s = user.storage;
  return (
    <section className="panel" data-testid="usage">
      <h2>{t("usage")}</h2>
      <p className="small">{t("lastActive", { date: user.lastActiveAt ? formatDate(lang, user.lastActiveAt, true) : t("never") })}</p>
      {s.rows > 0 || s.bytes > 0 ? (
        <>
          <p className="small">{t("storageLine", { size: formatBytes(lang, s.bytes) })}</p>
          <p className="small muted">{t("storageDetail", { collections: s.collections, rows: s.rows })}</p>
        </>
      ) : (
        <p className="small muted">{t("storageNone")}</p>
      )}
    </section>
  );
}

function EditPerson({ user, isMe, admin, onSaved }: { user: User; isMe: boolean; admin: boolean; onSaved: (u: User) => void }) {
  const t = useT();
  const [displayName, setDisplayName] = useState(user.displayName);
  const [username, setUsername] = useState(user.username);
  const [email, setEmail] = useState(user.email ?? "");
  const [role, setRole] = useState<Role>(user.role);
  const [minor, setMinor] = useState(user.minor);
  const [consent, setConsent] = useState(false);
  const [note, setNote] = useState(user.note);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    setDisplayName(user.displayName);
    setUsername(user.username);
    setEmail(user.email ?? "");
    setRole(user.role);
    setMinor(user.minor);
    setNote(user.note);
  }, [user]);
  const dirty =
    displayName !== user.displayName || username !== user.username || email !== (user.email ?? "") || role !== user.role || minor !== user.minor || note !== user.note;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.updateUser(user.id, { displayName, username, email, ...(admin ? { role } : {}), minor, parentalConsent: consent, note });
      onSaved(r.user);
      setConsent(false);
    } catch (err) {
      setError(err);
    }
    setBusy(false);
  };

  return (
    <form className="panel form" onSubmit={submit}>
      <h2>{t("details")}</h2>
      <label className="field">
        {t("displayName")}
        <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} required maxLength={80} />
      </label>
      <label className="field">
        {t("username")}
        <input value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} required maxLength={32} className="mono" autoCapitalize="none" spellCheck={false} />
      </label>
      <Field label={t("email")} optional>
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} />
      </Field>
      {admin && (
        <label className="field">
          {t("role")}
          <select className="select" value={role} onChange={(e) => setRole(e.target.value as Role)} disabled={isMe}>
            <option value="member">{t("roleMember")}</option>
            <option value="groupadmin">{t("roleGroupAdmin")}</option>
            <option value="admin">{t("roleAdmin")}</option>
          </select>
          {role === "groupadmin" && <span className="hint">{t("roleGroupAdminHint")}</span>}
        </label>
      )}
      <div className="field">
        <label className="check">
          <input type="checkbox" checked={minor} onChange={(e) => setMinor(e.target.checked)} />
          {t("minor")}
        </label>
        {minor && !user.minor && (
          <div className="consent">
            <label className="check">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
              {t("parentalConsent")}
            </label>
            <span className="hint">{t("parentalConsentHint")}</span>
          </div>
        )}
      </div>
      <Field label={t("note")} hint={t("noteHint")}>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3} />
      </Field>
      <ErrorNote error={error} />
      <div className="actions">
        <button className="btn primary" disabled={busy || !dirty}>
          {t("save")}
        </button>
      </div>
    </form>
  );
}

function Memberships({ user, onChange, editable }: { user: User; onChange: (u: User) => void; editable: boolean }) {
  const t = useT();
  // admins get every group, a groupadmin the groups they lead: only those can be changed here
  const { me } = useSession();
  const groups = useLoad(() => api.groups(), []);
  const led = new Set((groups.data?.groups ?? []).map((g) => g.id));
  const own = (id: string) => me.role === "admin" || led.has(id);
  const [pick, setPick] = useState("");
  const [pickRole, setPickRole] = useState<GroupRole>("member");
  const [error, setError] = useState<unknown>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      onChange((await api.user(user.id)).user);
    } catch (e) {
      setError(e);
    }
  };
  const available = (groups.data?.groups ?? []).filter((g) => !user.groups.some((m) => m.id === g.id));
  return (
    <section className="panel">
      <h2>{t("memberships")}</h2>
      {user.groups.length === 0 ? (
        <p className="small muted">{t("notInGroup")}</p>
      ) : (
        <ul className="member-list">
          {user.groups.map((g) =>
            !own(g.id) || !editable ? (
              <li key={g.id}>
                {own(g.id) ? <a href={`#/groups/${g.id}`}>{g.name}</a> : <span>{g.name}</span>}
                <span className="grow" />
                {!own(g.id) && <span className="small muted">{t("otherGroup")}</span>}
                {g.role === "leader" && <span className="badge role-leader">{t("roleLeader")}</span>}
              </li>
            ) : (
              <li key={g.id}>
                <a href={`#/groups/${g.id}`}>{g.name}</a>
                <span className="grow" />
                <select className="select small" value={g.role} onChange={(e) => run(() => api.setMember(g.id, user.id, e.target.value as GroupRole))} aria-label={`${t("groupRole")}: ${g.name}`}>
                  <option value="member">{t("roleMember")}</option>
                  <option value="leader">{t("roleLeader")}</option>
                </select>
                <button className="icon-btn" onClick={() => run(() => api.removeMember(g.id, user.id))} aria-label={`${t("remove")}: ${g.name}`} title={t("remove")}>
                  <Icon name="close" size={18} />
                </button>
              </li>
            ),
          )}
        </ul>
      )}
      {editable && available.length > 0 && (
        <div className="add-row">
          <select className="select" value={pick} onChange={(e) => setPick(e.target.value)} aria-label={t("addToGroup")}>
            <option value="">{t("chooseGroup")}</option>
            {available.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <select className="select" value={pickRole} onChange={(e) => setPickRole(e.target.value as GroupRole)} aria-label={t("groupRole")}>
            <option value="member">{t("roleMember")}</option>
            <option value="leader">{t("roleLeader")}</option>
          </select>
          <button
            className="btn soft"
            disabled={!pick}
            onClick={() =>
              run(async () => {
                await api.setMember(pick, user.id, pickRole);
                setPick("");
                setPickRole("member");
              })
            }
          >
            {t("add")}
          </button>
        </div>
      )}
      <ErrorNote error={error} />
    </section>
  );
}
