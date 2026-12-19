import { api, type AuditEntry } from "../api";
import { formatDate, useLang, useT, type TKey } from "../i18n";
import { ErrorNote, useLoad } from "../ui";

export function ActivityList({ entries }: { entries: AuditEntry[] }) {
  const t = useT();
  const lang = useLang();
  if (!entries.length) return <p className="muted">{t("noActivity")}</p>;
  return (
    <ul className="activity">
      {entries.map((e) => {
        const key = `act.${e.action}` as TKey;
        const target =
          e.targetType === "user" && !e.action.startsWith("user.delete") ? (
            <a href={`#/people/${e.targetId}`}>{e.targetName}</a>
          ) : e.targetType === "group" && e.action !== "group.delete" ? (
            <a href={`#/groups/${e.targetId}`}>{e.targetName}</a>
          ) : (
            <strong>{e.targetName}</strong>
          );
        // "{actor} hat {target} angelegt" → text with the target as a link
        const detail = e.detail.split(":")[0] ?? "";
        const parts = t(key, { actor: e.actorName ?? t("system"), detail }).split("{target}");
        return (
          <li key={e.id}>
            <span>
              {parts[0]}
              {parts.length > 1 && target}
              {parts[1]}
            </span>
            <time className="small muted" dateTime={new Date(e.at).toISOString()}>
              {formatDate(lang, e.at, true)}
            </time>
          </li>
        );
      })}
    </ul>
  );
}

export function Activity() {
  const t = useT();
  const { data, error } = useLoad(() => api.audit(300), []);
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{t("activityTitle")}</h1>
          <p className="muted">{t("activityIntro")}</p>
        </div>
      </header>
      <ErrorNote error={error} />
      <section className="panel">{data ? <ActivityList entries={data.entries} /> : <p className="muted">{t("loading")}</p>}</section>
    </div>
  );
}
