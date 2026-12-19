import { api } from "../api";
import { formatBytes, useLang, useT } from "../i18n";
import { ErrorNote, Icon, useLoad } from "../ui";
import { ActivityList } from "./Activity";

export function Overview() {
  const t = useT();
  const lang = useLang();
  const { data, error } = useLoad(() => api.overview(), []);
  return (
    <div className="page">
      <header className="page-head">
        <h1>{t("overviewTitle")}</h1>
        <div className="row wrap">
          <a className="btn secondary" href="#/groups?new=1">
            <Icon name="plus" /> {t("quickNewGroup")}
          </a>
          <a className="btn primary" href="#/people?new=1">
            <Icon name="plus" /> {t("quickNewPerson")}
          </a>
        </div>
      </header>
      <ErrorNote error={error} />
      {data && (
        <>
          <div className="stats">
            <a className="stat" href="#/people">
              <span className="stat-num" data-testid="stat-people">{data.people}</span>
              <span className="stat-label">{t("statPeople")}</span>
              <span className="small muted">
                {data.active} {t("statActive")}
                {data.disabled > 0 && ` · ${data.disabled} ${t("statDisabled")}`}
              </span>
            </a>
            <a className="stat" href="#/people?status=pending">
              <span className="stat-num" data-testid="stat-pending">{data.pending}</span>
              <span className="stat-label">{t("statPending")}</span>
            </a>
            <a className="stat" href="#/groups">
              <span className="stat-num" data-testid="stat-groups">{data.groups}</span>
              <span className="stat-label">{t("statGroups")}</span>
            </a>
            <div className="stat">
              <span className="stat-num">{data.activeLast30}</span>
              <span className="stat-label">{t("statActive30")}</span>
              <span className="small muted">
                {t("statAdmins")}: {data.admins}
                {data.groupadmins > 0 && ` · ${t("statGroupAdmins")}: ${data.groupadmins}`} · {t("statMinors")}: {data.minors}
              </span>
            </div>
            <div className="stat">
              <span className="stat-num" data-testid="stat-storage">{formatBytes(lang, data.storageBytes)}</span>
              <span className="stat-label">{t("statStorage")}</span>
              <span className="small muted">{t("statStorageHint")}</span>
            </div>
          </div>
          {data.expiredCodes > 0 && (
            <div className="note warn">
              <span>{t("hintExpired", { n: data.expiredCodes })}</span>
              <a href="#/people?status=pending">{t("showThem")}</a>
            </div>
          )}
          {data.unconfirmed > 0 && (
            <div className="note">
              <span>{t("hintUnconfirmed", { n: data.unconfirmed })}</span>
              <a href="#/people?status=unconfirmed">{t("showThem")}</a>
            </div>
          )}
          {data.withoutGroup > 0 && data.groups > 0 && (
            <div className="note">
              <span>{t("hintWithoutGroup", { n: data.withoutGroup })}</span>
              <a href="#/people?group=none">{t("showThem")}</a>
            </div>
          )}
          <section className="panel">
            <div className="panel-head">
              <h2>{t("recentActivity")}</h2>
              <a href="#/activity">{t("allActivity")}</a>
            </div>
            <ActivityList entries={data.recent} />
          </section>
        </>
      )}
    </div>
  );
}
