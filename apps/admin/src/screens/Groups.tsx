import { useState, type FormEvent } from "react";
import { api, type GroupDetail, type GroupRole } from "../api";
import { go, useRoute, useSession } from "../App";
import { formatBytes, formatDate, useLang, useT } from "../i18n";
import { Avatar, Confirm, Dialog, ErrorNote, Field, Icon, StatusBadge, useLoad } from "../ui";

export function Groups() {
  const t = useT();
  const { me } = useSession();
  const admin = me.role === "admin";
  const { query } = useRoute();
  const creating = admin && query.get("new") === "1";
  const { data, error, reload } = useLoad(() => api.groups(), []);
  const groups = data?.groups ?? [];
  return (
    <div className="page">
      <header className="page-head">
        <h1>{admin ? t("groupsTitle") : t("navMyGroups")}</h1>
        {admin && (
          <button className="btn primary" onClick={() => go("groups?new=1")}>
            <Icon name="plus" /> {t("newGroup")}
          </button>
        )}
      </header>
      <ErrorNote error={error} />
      {data && !groups.length && (
        <p className="empty muted">{admin ? t("noGroups") : me.role === "groupadmin" ? t("groupAdminEmpty") : t("myGroupsEmpty")}</p>
      )}
      <div className="group-grid">
        {groups.map((g) => (
          <a key={g.id} className="group-card" href={`#/groups/${g.id}`}>
            <h2>{g.name}</h2>
            {g.description && <p className="small muted clamp">{g.description}</p>}
            <div className="grow" />
            <div className="row small muted">
              <Icon name="people" size={16} />
              {g.memberCount === 1 ? t("memberCount1") : t("membersCount", { n: g.memberCount })}
              {g.leaderCount === 0 && g.memberCount > 0 && <span className="badge warn-b">{t("noLeader")}</span>}
            </div>
          </a>
        ))}
      </div>
      {creating && (
        <GroupDialog
          onClose={() => go("groups", true)}
          onSaved={(id) => {
            reload();
            go(`groups/${id}`, true);
          }}
        />
      )}
    </div>
  );
}

function GroupDialog({ group, onClose, onSaved }: { group?: GroupDetail; onClose: () => void; onSaved: (id: string) => void }) {
  const t = useT();
  const [name, setName] = useState(group?.name ?? "");
  const [description, setDescription] = useState(group?.description ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = group ? await api.updateGroup(group.id, { name, description }) : await api.createGroup(name, description);
      onSaved(r.group.id);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <Dialog title={group ? t("edit") : t("newGroup")} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label className="field">
          {t("groupName")}
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoFocus placeholder={t("groupNameHint")} />
        </label>
        <Field label={t("description")} optional>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={3} />
        </Field>
        <ErrorNote error={error} />
        <div className="actions">
          <button type="button" className="btn secondary" onClick={onClose}>
            {t("cancel")}
          </button>
          <button className="btn primary" disabled={busy}>
            {group ? t("save") : t("create")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function GroupDetailScreen({ id }: { id: string }) {
  const t = useT();
  const lang = useLang();
  const { me, leads } = useSession();
  const admin = me.role === "admin";
  // admins manage every group, groupadmins the ones they lead; other leaders only look
  const manage = admin || (me.role === "groupadmin" && leads.some((g) => g.id === id));
  const { data, error, setData, reload } = useLoad(() => api.group(id), [id]);
  const people = useLoad(() => (manage ? api.users() : Promise.resolve({ users: [] })), [manage]);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pick, setPick] = useState("");
  const [pickRole, setPickRole] = useState<GroupRole>("member");
  const [actionError, setActionError] = useState<unknown>(null);
  const group = data?.group;

  const run = async (fn: () => Promise<{ group: GroupDetail }>) => {
    setActionError(null);
    try {
      setData(await fn());
    } catch (e) {
      setActionError(e);
    }
  };

  const roleOf = new Map((people.data?.users ?? []).map((u) => [u.id, u.role]));
  // a groupadmin moves members (not admins, other groupadmins or themselves)
  const canChange = (userId: string) => admin || (manage && userId !== me.id && roleOf.get(userId) === "member");
  const available = (people.data?.users ?? []).filter((u) => !group?.members.some((m) => m.id === u.id) && (admin || u.role === "member"));
  return (
    <div className="page">
      <a className="back" href="#/groups">
        <Icon name="back" size={18} /> {admin ? t("navGroups") : t("navMyGroups")}
      </a>
      <ErrorNote error={error} />
      {group && (
        <>
          <header className="page-head">
            <div>
              <h1>{group.name}</h1>
              {group.description && <p className="muted pre">{group.description}</p>}
            </div>
            {manage && (
              <div className="row wrap">
                <button className="btn secondary" onClick={() => setEditing(true)}>
                  {t("edit")}
                </button>
                {admin && (
                  <button className="btn danger" onClick={() => setDeleting(true)}>
                    {t("deleteGroup")}
                  </button>
                )}
              </div>
            )}
          </header>
          {!admin && <div className="note">{manage ? t("groupAdminLead") : t("readOnlyLeader")}</div>}

          <section className="panel">
            <div className="panel-head">
              <h2>
                {t("members")} <span className="muted">({group.memberCount})</span>
              </h2>
              {manage && (
                <a className="small" href={`#/people?group=${group.id}&new=1`}>
                  <Icon name="plus" size={16} /> {t("newPerson")}
                </a>
              )}
            </div>
            {group.members.length === 0 && <p className="small muted">{t("noMembers")}</p>}
            <ul className="member-list">
              {group.members.map((m) => (
                <li key={m.id}>
                  <Avatar name={m.displayName} muted={m.status === "disabled"} />
                  <div>
                    {manage ? <a href={`#/people/${m.id}`}>{m.displayName}</a> : <strong>{m.displayName}</strong>}
                    <div className="small muted">@{m.username}</div>
                  </div>
                  <span className="grow" />
                  {m.status !== "active" && <StatusBadge status={m.status} />}
                  {m.storageBytes !== null && (
                    <div className="small muted member-meta hide-sm">
                      <div title={t("colLastActive")}>{m.lastActiveAt ? formatDate(lang, m.lastActiveAt) : t("never")}</div>
                      <div title={t("colStorage")}>{formatBytes(lang, m.storageBytes)}</div>
                    </div>
                  )}
                  {canChange(m.id) ? (
                    <>
                      <select className="select small" value={m.role} onChange={(e) => run(() => api.setMember(group.id, m.id, e.target.value as GroupRole))} aria-label={`${t("groupRole")}: ${m.displayName}`}>
                        <option value="member">{t("roleMember")}</option>
                        <option value="leader">{t("roleLeader")}</option>
                      </select>
                      <button className="icon-btn" onClick={() => run(() => api.removeMember(group.id, m.id))} aria-label={`${t("remove")}: ${m.displayName}`} title={t("remove")}>
                        <Icon name="close" size={18} />
                      </button>
                    </>
                  ) : (
                    m.role === "leader" && <span className="badge role-leader">{t("roleLeader")}</span>
                  )}
                </li>
              ))}
            </ul>
            {manage && available.length > 0 && (
              <div className="add-row">
                <select className="select" value={pick} onChange={(e) => setPick(e.target.value)} aria-label={t("addMember")}>
                  <option value="">{t("choosePerson")}</option>
                  {available.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName} (@{u.username})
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
                      const r = await api.setMember(group.id, pick, pickRole);
                      setPick("");
                      setPickRole("member");
                      return r;
                    })
                  }
                >
                  {t("add")}
                </button>
              </div>
            )}
            <ErrorNote error={actionError} />
          </section>
        </>
      )}
      {editing && group && (
        <GroupDialog
          group={group}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            reload();
          }}
        />
      )}
      {deleting && group && (
        <Confirm
          text={`${t("confirmDeleteGroup", { name: group.name })} ${t("deleteGroupHint")}`}
          action={t("deleteGroup")}
          danger
          onConfirm={async () => {
            await api.deleteGroup(group.id);
            go("groups", true);
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </div>
  );
}
