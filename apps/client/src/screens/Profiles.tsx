// "Who is learning?" (at start with several profiles, and to switch) and the
// profile list in the settings. Profiles: see profiles.ts.

import { Fragment, useState } from "react";
import { openProfile } from "../boot";
import { useT } from "../i18n";
import { addProfile, chooseProfile, loadProfiles, MAIN_PROFILE, MAX_PROFILES, profileName, removeProfile, renameProfile, type Profile } from "../profiles";
import { cancelReminders } from "../reminders";
import { actions, useApp } from "../store";
import { Icon, Logo, Toast, useToast } from "../ui";

function Avatar({ name }: { name: string }) {
  return <span className="avatar" aria-hidden="true">{[...name.trim()][0]?.toUpperCase() ?? "?"}</span>;
}

/**
 * The profiles as big buttons. At start the choice opens the profile right away;
 * later (switching) the app reloads with it.
 */
export function ProfilePicker({ atStart }: { atStart: boolean }) {
  const t = useT();
  const { profiles, profileId } = useApp();
  const list = profiles?.profiles ?? [];
  const pick = (id: string) => {
    if (atStart) void openProfile(id);
    else if (id !== profileId) chooseProfile(id);
    else history.back();
  };
  return (
    <div className="stack profile-picker" style={{ gap: 20, paddingTop: 24 }}>
      {atStart ? <Logo /> : (
        <button className="icon-btn" onClick={() => history.back()} aria-label={t("back")} style={{ marginLeft: -10 }}>
          <Icon name="back" />
        </button>
      )}
      <h1>{t("profilesWho")}</h1>
      <div className="stack" style={{ gap: 10 }}>
        {list.map((p) => {
          const name = profileName(p, t);
          return (
            <button key={p.id} className="profile-choice" onClick={() => pick(p.id)} aria-current={p.id === profileId ? "true" : undefined}>
              <Avatar name={name} />
              <span>{name}</span>
              {p.id === profileId && <span className="badge ok">{t("profileActive")}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Settings: add, rename, switch and delete profiles. */
export function ProfilesSection() {
  const t = useT();
  const { profiles, profileId } = useApp();
  const [toast, showToast, hideToast] = useToast();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const list = profiles?.profiles ?? [];

  const refresh = async () => actions.setProfiles(await loadProfiles());
  const create = async () => {
    if (!name.trim()) return;
    if (list.length >= MAX_PROFILES) return showToast(t("profileMax", { n: MAX_PROFILES }));
    try {
      await addProfile(name);
      setName("");
      setAdding(false);
      await refresh();
    } catch {
      showToast(t("profileFailed"));
    }
  };
  const rename = async (p: Profile) => {
    try {
      await renameProfile(p.id, name);
    } catch {
      return showToast(t("profileFailed"));
    }
    setEditing(null);
    setName("");
    await refresh();
  };
  const remove = async (p: Profile) => {
    if (!window.confirm(t("profileDeleteConfirm", { name: profileName(p, t) }))) return;
    try {
      await removeProfile(p.id, profileId);
    } catch {
      return showToast(t("profileFailed"));
    }
    await cancelReminders(p.slot);
    await refresh();
  };
  const nameInput = (onEnter: () => void) => (
    <input
      className="text-input"
      value={name}
      onChange={(e) => setName(e.target.value)}
      onKeyDown={(e) => e.key === "Enter" && onEnter()}
      placeholder={t("profileNamePlaceholder")}
      aria-label={t("profileNamePlaceholder")}
      maxLength={30}
      autoFocus
    />
  );

  return (
    <>
      <span className="label">{t("profiles")}</span>
      <div className="list">
        {list.length > 1 && list.map((p) => {
          const current = p.id === profileId;
          const shown = profileName(p, t);
          return editing === p.id ? (
            <div key={p.id} className="list-row" style={{ gap: 8 }}>
              {nameInput(() => void rename(p))}
              <button className="btn soft small-btn" onClick={() => setEditing(null)}>{t("cancel")}</button>
              <button className="btn primary small-btn" onClick={() => void rename(p)} disabled={!name.trim()}>{t("profileSave")}</button>
            </div>
          ) : (
            <Fragment key={p.id}>
              <div className="list-row">
                <button className="profile-name" onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id}>
                  <Avatar name={shown} />
                  <span className="profile-name-text">{shown}</span>
                  {current && <span className="badge ok">{t("profileActive")}</span>}
                </button>
                {!current && <button className="btn soft small-btn" onClick={() => chooseProfile(p.id)} aria-label={`${t("profileSwitch")}: ${shown}`}>{t("profileSwitch")}</button>}
              </div>
              {open === p.id && (
                <div className="list-row" style={{ justifyContent: "flex-end", gap: 8 }}>
                  <button className="btn soft small-btn" onClick={() => { setEditing(p.id); setName(p.name); setAdding(false); setOpen(null); }} aria-label={`${t("profileRename")}: ${shown}`}>{t("profileRename")}</button>
                  {!current && p.id !== MAIN_PROFILE && (
                    <button className="btn danger small-btn" onClick={() => void remove(p)} aria-label={`${t("profileDelete")}: ${shown}`}>{t("profileDelete")}</button>
                  )}
                </div>
              )}
            </Fragment>
          );
        })}
        {adding ? (
          <div className="list-row" style={{ gap: 8 }}>
            {nameInput(() => void create())}
            <button className="btn soft small-btn" onClick={() => { setAdding(false); setName(""); }}>{t("cancel")}</button>
            <button className="btn primary small-btn" onClick={() => void create()} disabled={!name.trim()}>{t("profileCreate")}</button>
          </div>
        ) : list.length < MAX_PROFILES && (
          <button className="list-row" onClick={() => { setAdding(true); setEditing(null); setName(""); }}>
            {t("profileAdd")}
            <Icon name="plus" size={18} />
          </button>
        )}
      </div>
      <span className="tiny muted" style={{ marginTop: -8, lineHeight: 1.5 }}>{t("profilesHint")}</span>
      <Toast message={toast} onDone={hideToast} />
    </>
  );
}
