import { buildQueue, collectionProgress, minutesFor, overview, queueBreakdown, secondsPerCard, weekRecap } from "@biblez/core";
import { go } from "../App";
import { useT } from "../i18n";
import { impulseOfTheDay, type ImpulseKind } from "../impulses";
import type { Key } from "../i18n-strings";
import { profileName } from "../profiles";
import { useApp } from "../store";
import { duration, Icon, level } from "../ui";
import { useUnlock } from "../unlock";

export function Today() {
  const t = useT();
  const { snapshot, settings, ui } = useApp();
  const unlock = useUnlock();
  const now = Date.now();
  const queue = buildQueue(snapshot, now, settings);
  const reviews = queue.now.filter((s) => !s.isNew).length;
  const fresh = queue.now.length - reviews;
  const parts = queueBreakdown(queue, settings);
  // the learner's own pace of the last weeks (10 s per card until there is enough history)
  const minutes = minutesFor(queue.now.length, secondsPerCard(snapshot, now));
  const ov = overview(snapshot, now, settings);
  // chunks held back by the daily limit: learning goes on without adding a verse
  const newWaiting = queue.now.length === 0 && settings.newSegmentsPerDay > 0 && snapshot.collections.some((c) => collectionProgress(snapshot, c.id, now, settings, queue).newWaiting > 0);
  const maxForecast = Math.max(1, ...ov.forecast);
  const locale = ui.lang === "de" ? "de-DE" : "en-US";
  const dayNames = Array.from({ length: 7 }, (_, i) => new Date(now + i * 86_400_000).toLocaleDateString(locale, { weekday: "short" }).replace(".", ""));

  return (
    <>
      <div className="stack" style={{ gap: 2, paddingTop: 16 }}>
        <span className="muted">{new Date(now).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" })}</span>
        <h1>{t("today")}</h1>
      </div>

      <ProfileChip />

      {(unlock.hint || unlock.locked) && (
        <a className="trial-hint" href="#/unlock">
          <Icon name={unlock.locked ? "lock" : "info"} size={18} />
          <span>{unlock.locked ? t("trialEnded") : unlock.daysLeft === 1 ? t("trialHintOne") : t("trialHint", { n: unlock.daysLeft ?? 0 })}</span>
          <Icon name="chevron" size={16} />
        </a>
      )}

      <div className="today-top">
      <div className="today-main">
      {queue.now.length > 0 ? (
        <div className="hero">
          <div className="stack" style={{ gap: 4 }}>
            <span className="display" style={{ fontSize: "1.5rem" }}>
              {reviews > 0 ? (reviews === 1 ? t("dueOne") : t("dueReviews", { n: reviews })) : t("onlyNew", { n: fresh, m: minutes })}
            </span>
            {reviews > 0 && fresh > 0 && <span className="sub">{t("plusNew", { n: fresh, m: minutes })}</span>}
          </div>
          {reviews > 0 && (
            <ol className="breakdown" aria-label={t("queueOrder")}>
              {parts.consolidate > 0 && <li><span>{t("qConsolidate")}</span><b>{parts.consolidate}</b></li>}
              {parts.keep > 0 && <li><span>{t("qKeep")}</span><b>{parts.keep}</b></li>}
              {parts.fresh > 0 && <li className="sub"><span>{t("qFresh")}</span><b>{parts.fresh}</b></li>}
            </ol>
          )}
          {queue.braked && <span className="sub small">{t("brakeActive")}</span>}
          <button className="btn light lg" onClick={() => go("study")}>{t("letsGo")}</button>
        </div>
      ) : (
        <div className="hero">
          <span className="display" style={{ fontSize: "1.4rem" }}>{t("allDone")}</span>
          {queue.braked && <span className="sub small">{t("brakeActive")}</span>}
          <span className="sub">{ov.forecast[1] === 1 ? t("tomorrowOne") : ov.forecast[1] ? t("tomorrowCount", { n: ov.forecast[1] }) : newWaiting ? t("newInNextDays") : t("nothingTomorrow")}</span>
        </div>
      )}
      <WeekRecapCard now={now} />
      </div>

      <div className="today-side">
      {snapshot.reviews.length > 0 && (
        <div className="card stack" style={{ gap: 10 }}>
          <div className="row between">
            <span style={{ fontWeight: 600 }}>{t("next7")}</span>
          </div>
          <div className="forecast" aria-label={t("next7")}>
            {ov.forecast.map((n, i) => (
              <div key={i}>
                <span className="tiny muted">{n}</span>
                <span className={`bar${i === 0 ? " today" : ""}`} style={{ height: `${Math.round((n / maxForecast) * 44) + 4}px` }} />
                <span className="tiny" style={{ fontWeight: i === 0 ? 700 : 400, color: i === 0 ? "var(--text)" : "var(--muted)" }}>{dayNames[i]}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid2">
        <div className="card stack" style={{ gap: 2 }}>
          <span style={{ fontSize: "1.75rem", fontWeight: 700, color: "var(--accent)" }}>{ov.safeVerses}</span>
          <span className="small" style={{ fontWeight: 600 }}>{t("safe")}</span>
          <span className="tiny muted">{t("safeHint")}</span>
        </div>
        <div className="card stack" style={{ gap: 2 }}>
          <span style={{ fontSize: "1.75rem", fontWeight: 700 }}>{ov.learningVerses}</span>
          <span className="small" style={{ fontWeight: 600 }}>{t("learning")}</span>
          <span className="tiny muted">{t("inCollections", { n: snapshot.collections.length })}</span>
        </div>
      </div>

      <Impulse now={now} />
      </div>
      </div>

      {snapshot.collections.length === 0 && (
        <a className="btn secondary add-inline" href="#/add" style={{ borderStyle: "dashed" }}>
          <Icon name="plus" size={18} />
          {t("addVerse")}
        </a>
      )}
    </>
  );
}

/** Bible words, learning tips and encouragement, spread evenly; one per calendar day. */
const IMPULSES: ({ word: Key; ref: Key } | { tip: Key } | { enc: Key })[] = [
  { word: "word1", ref: "word1Ref" }, { tip: "tip1" }, { enc: "enc1" }, { word: "word2", ref: "word2Ref" },
  { tip: "tip2" }, { word: "word3", ref: "word3Ref" }, { enc: "enc2" }, { tip: "tip3" }, { word: "word4", ref: "word4Ref" },
  { tip: "tip4" }, { word: "word5", ref: "word5Ref" }, { enc: "enc3" }, { word: "word6", ref: "word6Ref" },
  { tip: "tip5" }, { word: "word7", ref: "word7Ref" }, { enc: "enc4" }, { tip: "tip6" }, { word: "word8", ref: "word8Ref" },
  { tip: "tip7" }, { word: "word9", ref: "word9Ref" }, { enc: "enc5" }, { tip: "tip8" }, { word: "word10", ref: "word10Ref" },
  { word: "word11", ref: "word11Ref" }, { tip: "tip9" }, { enc: "enc6" }, { word: "word12", ref: "word12Ref" },
  { tip: "tip10" }, { enc: "enc7" }, { word: "word13", ref: "word13Ref" }, { tip: "tip11" }, { word: "word14", ref: "word14Ref" },
  { tip: "tip12" }, { enc: "enc8" }, { word: "word15", ref: "word15Ref" }, { tip: "tip13" }, { word: "word16", ref: "word16Ref" },
  { enc: "enc9" }, { word: "word17", ref: "word17Ref" }, { tip: "tip14" }, { word: "word18", ref: "word18Ref" },
  { tip: "tip15" }, { enc: "enc10" }, { word: "word19", ref: "word19Ref" }, { tip: "tip16" }, { word: "word20", ref: "word20Ref" },
  { enc: "enc11" }, { tip: "tip17" }, { word: "word21", ref: "word21Ref" },
];

function Impulse({ now }: { now: number }) {
  const t = useT();
  const { ui, account, impulses } = useApp();
  // the church's impulses only while signed in with the account they came from
  const own = impulses && account.session && impulses.server === account.server && impulses.userId === account.session.user.id ? impulses.items : [];
  const shown = impulseOfTheDay(new Date(now), IMPULSES.length, own, ui.lang);
  if (shown.source === "church") return <ImpulseCard kind={shown.kind} text={shown.text} reference={shown.ref} church />;
  const item = IMPULSES[shown.index]!;
  if ("word" in item) return <ImpulseCard kind="word" text={t(item.word)} reference={t(item.ref)} />;
  return "tip" in item ? <ImpulseCard kind="tip" text={t(item.tip)} /> : <ImpulseCard kind="enc" text={t(item.enc)} />;
}

function ImpulseCard({ kind, text, reference, church }: { kind: ImpulseKind; text: string; reference?: string; church?: boolean }) {
  const t = useT();
  const label =
    kind === "word" ? (
      <><Icon name="book" size={16} />{t("impulse")}</>
    ) : kind === "tip" ? (
      <><Icon name="bulb" size={16} />{t("impulseTip")}</>
    ) : (
      <><Icon name="sun" size={16} />{t("impulseEncouragement")}</>
    );
  return (
    <figure className="card impulse" style={{ margin: 0 }} data-testid="impulse">
      <span className="impulse-label">{label}</span>
      {kind === "word" ? (
        <blockquote className="verse" style={{ margin: 0 }}>{text}</blockquote>
      ) : (
        <span style={{ whiteSpace: "pre-line" }}>{text}</span>
      )}
      {(reference || church) && (
        <figcaption className="small muted">
          {[reference, church ? t("impulseFromChurch") : ""].filter(Boolean).join(" · ")}
        </figcaption>
      )}
    </figure>
  );
}

/** Looking back on the last seven days: only what was done, no streak, nothing marked as missed (brief E16). */
function WeekRecapCard({ now }: { now: number }) {
  const t = useT();
  const { snapshot, settings, ui } = useApp();
  const w = weekRecap(snapshot, now, settings);
  if (w.reviews === 0) return null;
  const locale = ui.lang === "de" ? "de-DE" : "en-US";
  const practiced = w.days.filter((d) => d.reviews > 0).length;
  const facts = [
    practiced === 1 ? t("weekPracticedOne") : t("weekPracticed", { n: practiced }),
    w.reviews === 1 ? t("dueOne") : t("dueReviews", { n: w.reviews }),
    w.newChunks > 0 && (w.newChunks === 1 ? t("weekNewOne") : t("weekNew", { n: w.newChunks })),
    w.stepUps > 0 && (w.stepUps === 1 ? t("weekStepUpOne") : t("weekStepUp", { n: w.stepUps })),
  ].filter((f): f is string => !!f);
  return (
    <section className="card stack" style={{ gap: 12 }} aria-labelledby="week-title">
      <div className="row between">
        <span id="week-title" style={{ fontWeight: 600 }}>{t("weekTitle")}</span>
        <span className="small muted">{duration(Math.max(60_000, w.durationMs), t)}</span>
      </div>
      <div className="week-days">
        {w.days.map((d, i) => {
          const today = i === w.days.length - 1;
          const date = new Date(d.start);
          return (
            <div key={d.start} title={t("weekDayTitle", { date: date.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" }), n: d.reviews })}>
              <span className={`hm-cell l${level(d.reviews)}`} />
              <span className="tiny" style={{ fontWeight: today ? 700 : 400, color: today ? "var(--text)" : "var(--muted)" }}>
                {date.toLocaleDateString(locale, { weekday: "short" }).replace(".", "")}
              </span>
            </div>
          );
        })}
      </div>
      <ul className="week-facts">
        {facts.map((f) => <li key={f}>{f}</li>)}
      </ul>
    </section>
  );
}

/** Whose turn it is, when several people learn on this device; tap to switch. */
function ProfileChip() {
  const t = useT();
  const { profiles, profileId } = useApp();
  const profile = profiles?.profiles.find((p) => p.id === profileId);
  if (!profiles || profiles.profiles.length < 2 || !profile) return null;
  const name = profileName(profile, t);
  return (
    <a className="profile-chip" href="#/profiles" aria-label={`${t("profileSwitchLabel")} (${name})`}>
      <span className="avatar" aria-hidden="true">{[...name.trim()][0]?.toUpperCase() ?? "?"}</span>
      {name}
      <Icon name="chevron" size={14} />
    </a>
  );
}
