import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, type Access, type Group, type GroupRole, type Role } from "../api";
import { go, useRoute, useSession } from "../App";
import { formatBytes, formatDate, useLang, useT } from "../i18n";
import { AccessCard, Avatar, Dialog, ErrorNote, Field, Icon, RoleBadge, StatusBadge, suggestUsername, useLoad, useServerInfo } from "../ui";

const FILTERS = [
  ["", "filterAll"],
  ["active", "filterActive"],
  ["pending", "filterPending"],
  ["unconfirmed", "filterUnconfirmed"],
  ["disabled", "filterDisabled"],
  ["admin", "filterAdmins"],
] as const;

export function People() {
  const t = useT();
  const lang = useLang();
  const { me } = useSession();
  const admin = me.role === "admin";
  const { query } = useRoute();
  const status = query.get("status") ?? "";
  const group = query.get("group") ?? "";
  const creating = query.get("new") === "1";
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setDebounced(q), 200);
    return () => clearTimeout(id);
  }, [q]);
  const people = useLoad(() => api.users({ q: debounced, status, group }), [debounced, status, group]);
  const groups = useLoad(() => api.groups(), []);
  const [access, setAccess] = useState<Access | null>(null);

  const setQuery = (k: string, v: string) => {
    const next = new URLSearchParams(query);
    if (v) next.set(k, v);
    else next.delete(k);
    next.delete("new");
    const s = next.toString();
    go(`people${s ? `?${s}` : ""}`, true);
  };

  const list = people.data?.users ?? [];
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{t("peopleTitle")}</h1>
          {people.data && <p className="muted">{list.length === 1 ? t("personCount1") : t("peopleCount", { n: list.length })}</p>}
        </div>
        <button className="btn primary" onClick={() => go("people?new=1")}>
          <Icon name="plus" /> {t("newPerson")}
        </button>
      </header>

      <div className="toolbar">
        <label className="search">
          <Icon name="search" size={18} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("searchPeople")} aria-label={t("search")} />
        </label>
        <div className="chips" role="group" aria-label={t("colStatus")}>
          {FILTERS.map(([v, k]) => (
            <button key={v} className="chip" aria-pressed={status === v} onClick={() => setQuery("status", v)}>
              {t(k)}
            </button>
          ))}
        </div>
        <select className="select" value={group} onChange={(e) => setQuery("group", e.target.value)} aria-label={t("colGroups")}>
          <option value="">{t("allGroups")}</option>
          {admin && <option value="none">{t("noGroup")}</option>}
          {groups.data?.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </div>

      <ErrorNote error={people.error} />
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t("colName")}</th>
              <th className="hide-sm">{t("colGroups")}</th>
              <th>{t("colStatus")}</th>
              <th className="hide-sm">{t("colLastActive")}</th>
              <th className="hide-sm num">{t("colStorage")}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((u) => (
              <tr key={u.id} onClick={() => go(`people/${u.id}`)} className="clickable">
                <td>
                  <div className="person-cell">
                    <Avatar name={u.displayName} muted={u.status === "disabled"} />
                    <div>
                      <a href={`#/people/${u.id}`} className="person-name" onClick={(e) => e.stopPropagation()}>
                        {u.displayName}
                      </a>
                      {u.id === me.id && <span className="badge you">{t("youBadge")}</span>}
                      <div className="small muted">
                        @{u.username} <RoleBadge role={u.role} /> {u.minor && <span className="badge minor">{t("minorBadge")}</span>}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="hide-sm">
                  <div className="tags">
                    {u.groups.map((g) => (
                      <span key={g.id} className={`tag${g.role === "leader" ? " leader" : ""}`}>
                        {g.name}
                        {g.role === "leader" && ` · ${t("roleLeader")}`}
                      </span>
                    ))}
                  </div>
                </td>
                <td>
                  <StatusBadge status={u.status} />
                </td>
                <td className="hide-sm small muted">{u.lastActiveAt ? formatDate(lang, u.lastActiveAt) : t("never")}</td>
                <td className="hide-sm small muted num" title={t("storageDetail", { collections: u.storage.collections, rows: u.storage.rows })}>
                  {u.storage.bytes ? formatBytes(lang, u.storage.bytes) : "–"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {people.data && !list.length && <p className="empty muted">{t("noPeople")}</p>}
      </div>

      {creating && (
        <NewPersonDialog
          admin={admin}
          groups={groups.data?.groups ?? []}
          presetGroup={group && group !== "none" ? group : undefined}
          onClose={() => setQuery("new", "")}
          onCreated={(a) => {
            setQuery("new", "");
            setAccess(a);
            people.reload();
          }}
        />
      )}
      {access && <AccessCard access={access} onDone={() => setAccess(null)} />}
    </div>
  );
}

function NewPersonDialog({
  admin,
  groups,
  presetGroup,
  onClose,
  onCreated,
}: {
  /** a groupadmin creates members of their own groups only */
  admin: boolean;
  groups: Group[];
  presetGroup?: string;
  onClose: () => void;
  onCreated: (a: Access) => void;
}) {
  const t = useT();
  const lang = useLang();
  // invitations need a mail server; the box is ticked as soon as there is an address
  const mailOn = useServerInfo()?.passwordReset === true;
  const [invite, setInvite] = useState(true);
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [minor, setMinor] = useState(false);
  const [consent, setConsent] = useState(false);
  const [note, setNote] = useState("");
  const preset = presetGroup ?? (!admin && groups.length === 1 ? groups[0]!.id : undefined);
  const [picked, setPicked] = useState<Record<string, GroupRole>>(preset ? { [preset]: "member" } : {});
  // opened before the groups had loaded (e.g. straight from #/people?new=1): preselect once they arrive
  const presetDone = useRef(!!preset);
  useEffect(() => {
    if (presetDone.current || !preset) return;
    presetDone.current = true;
    setPicked((p) => (Object.keys(p).length ? p : { [preset]: "member" }));
  }, [preset]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const a = await api.createUser({
        displayName,
        username,
        email,
        role,
        minor,
        parentalConsent: consent,
        note,
        groups: Object.entries(picked).map(([id, r]) => ({ id, role: r })),
        invite: mailOn && invite && email.trim() !== "",
        lang,
      });
      onCreated(a);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <Dialog title={t("newPersonTitle")} onClose={onClose} wide>
      <form className="form" onSubmit={submit}>
        <p className="muted">{t("newPersonIntro")}</p>
        <div className="form-grid">
          <Field label={t("displayName")} hint={t("displayNameHint")}>
            <input
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
                if (!usernameTouched) setUsername(suggestUsername(e.target.value));
              }}
              required
              maxLength={80}
              autoFocus
            />
          </Field>
          <Field label={t("username")} hint={t("usernameHint")}>
            <input
              value={username}
              onChange={(e) => {
                setUsername(e.target.value.toLowerCase());
                setUsernameTouched(true);
              }}
              required
              maxLength={32}
              autoCapitalize="none"
              spellCheck={false}
              className="mono"
            />
          </Field>
          <Field label={t("email")} hint={t("emailHint")} optional>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} />
          </Field>
          {mailOn && email.trim() !== "" && (
            <div className="field">
              <label className="check">
                <input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} />
                {t("inviteByMail")}
              </label>
              <span className="hint">{t("inviteByMailHint")}</span>
            </div>
          )}
          {admin && (
            <fieldset className="field">
              <legend>{t("role")}</legend>
              {(
                [
                  ["member", "roleMember", "roleMemberHint"],
                  ["groupadmin", "roleGroupAdmin", "roleGroupAdminHint"],
                  ["admin", "roleAdmin", "roleAdminHint"],
                ] as const
              ).map(([r, label, hint]) => (
                <label key={r} className="radio">
                  <input type="radio" name="role" checked={role === r} onChange={() => setRole(r)} />
                  <span>
                    <strong>{t(label)}</strong> <span className="hint">{t(hint)}</span>
                  </span>
                </label>
              ))}
              {role === "groupadmin" && <span className="hint">{t("roleGroupAdminNote")}</span>}
            </fieldset>
          )}
        </div>

        <fieldset className="field">
          <legend>{t("groups")}</legend>
          {groups.length === 0 && <span className="hint">{t("noGroupsYet")}</span>}
          <div className="group-picks">
            {groups.map((g) => {
              const on = g.id in picked;
              return (
                <div key={g.id} className={`group-pick${on ? " on" : ""}`}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={(e) => {
                        const next = { ...picked };
                        if (e.target.checked) next[g.id] = "member";
                        else delete next[g.id];
                        setPicked(next);
                      }}
                    />
                    {g.name}
                  </label>
                  {on && (
                    <select className="select small" value={picked[g.id]} onChange={(e) => setPicked({ ...picked, [g.id]: e.target.value as GroupRole })} aria-label={`${t("groupRole")}: ${g.name}`}>
                      <option value="member">{t("roleMember")}</option>
                      <option value="leader">{t("roleLeader")}</option>
                    </select>
                  )}
                </div>
              );
            })}
          </div>
        </fieldset>

        <div className="field">
          <label className="check">
            <input
              type="checkbox"
              checked={minor}
              onChange={(e) => {
                setMinor(e.target.checked);
                if (!e.target.checked) setConsent(false);
              }}
            />
            {t("minor")}
          </label>
          {minor && (
            <div className="consent">
              <label className="check">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
                {t("parentalConsent")}
              </label>
              <span className="hint">{t("parentalConsentHint")}</span>
            </div>
          )}
        </div>

        <Field label={t("note")} hint={t("noteHint")} optional>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} />
        </Field>

        <ErrorNote error={error} />
        <div className="actions">
          <button type="button" className="btn secondary" onClick={onClose}>
            {t("cancel")}
          </button>
          <button className="btn primary" disabled={busy}>
            {t("create")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
