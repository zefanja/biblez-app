import { introductionPlan, SAMPLES, segmentsOf, TRIAL_DAYS, type Segment } from "@biblez/core";
import { useEffect, useState } from "react";
import { go } from "../App";
import { useT } from "../i18n";
import { actions, useApp } from "../store";
import { Icon, Logo } from "../ui";
import { loadPrice, useUnlock } from "../unlock";

/**
 * iOS only: says before the first use how long the trial is, what needs the full version
 * afterwards and what it costs (App Review Guideline 3.1.1).
 */
function TrialIntro() {
  const t = useT();
  const { reason, price } = useUnlock();
  const paid = reason !== "free" && reason !== "purchased" && reason !== "trial";
  useEffect(() => {
    if (paid) void loadPrice();
  }, [paid]);
  if (!paid) return null;
  // installed again after the trial
  if (reason === "expired") return <div className="tip"><Icon name="info" size={20} /><span>{t("trialEnded")}</span></div>;
  return (
    <div className="tip" data-testid="trial-intro">
      <Icon name="info" size={20} />
      <span>
        <b>{t("trialIntroTitle", { n: TRIAL_DAYS })}</b>
        <br />
        {price ? t("trialIntroPrice", { n: TRIAL_DAYS, price }) : t("trialIntro", { n: TRIAL_DAYS })}
      </span>
    </div>
  );
}

export function Welcome() {
  const t = useT();
  const { ui } = useApp();
  const sample = SAMPLES.find((s) => s.language === ui.lang && s.verses.length === 1) ?? SAMPLES[0]!;
  const preview = sample.verses[0]!.text.split(" ").slice(0, 10).join(" ");

  const [starting, setStarting] = useState(false);
  const start = async () => {
    if (starting) return;
    setStarting(true);
    const id = await actions.addCollection({ title: sample.title, verses: sample.verses, translation: sample.translation, source: "bundled" });
    await actions.updateUi({ onboarded: true });
    go(`read/${id}`);
  };
  // straight to the (empty) start page, without a first verse
  const skip = async () => {
    await actions.updateUi({ onboarded: true });
    go("", true);
  };

  return (
    <>
      <div className="row" style={{ paddingTop: 20, justifyContent: "space-between" }}>
        <Logo />
        <button className="btn ghost small-btn" onClick={skip} disabled={starting}>{t("skip")}</button>
      </div>
      <div className="stack" style={{ marginTop: 20, gap: 12 }}>
        <h1 className="display" style={{ fontSize: "2.1rem", lineHeight: 1.2 }}>{t("appTagline")}</h1>
        <p className="muted" style={{ margin: 0, fontSize: "1.05rem", lineHeight: 1.5 }}>{t("appIntro")}</p>
      </div>
      <div className="card stack">
        <span className="eyebrow">{t("firstVerse")}</span>
        <span className="verse small">»{preview} …«</span>
        <span className="small muted">{sample.title} · {sample.translation}</span>
      </div>
      <TrialIntro />
      <div className="grow" />
      <div className="stack">
        <button className="btn primary lg" onClick={start} disabled={starting}>{t("startWith", { title: sample.title })}</button>
        <button className="btn ghost" onClick={async () => { await actions.updateUi({ onboarded: true }); go("add"); }}>{t("chooseOther")}</button>
        <p className="small muted center" style={{ margin: 0 }}>{t("privacyShort")}</p>
      </div>
    </>
  );
}

/** Texts up to this many chunks are always shown in full. */
const SHOW_ALL_UP_TO = 10;

/**
 * Shown before a new collection is studied for the first time. A short text is read calmly;
 * a long one is read once, with today's chunks in front; when nothing new is left for today,
 * it says when the text starts.
 */
export function Read({ collectionId }: { collectionId: string }) {
  const t = useT();
  const { snapshot, settings } = useApp();
  const [showAll, setShowAll] = useState(false);
  const collection = snapshot.collections.find((c) => c.id === collectionId);
  if (!collection) {
    go("", true);
    return null;
  }
  const segments = segmentsOf(snapshot, collectionId);
  const multiVerse = collection.kind === "passage";
  const plan = introductionPlan(snapshot, collectionId, Date.now(), settings);
  const waiting = plan.unseen > 0 && plan.today.length === 0;
  const long = !waiting && plan.today.length < plan.unseen;
  // longer texts: imprint each new chunk and chain them before stage 1
  const canMemorize = plan.today.length > 1;

  const tag = (s: Segment) => (multiVerse ? `${s.verseNumber}${s.part}` : s.part);
  const todayIds = new Set(plan.today);
  const todays = segments.filter((s) => todayIds.has(s.id));
  const foldable = segments.length > SHOW_ALL_UP_TO;
  const folded = long ? todays : segments.slice(0, SHOW_ALL_UP_TO);
  const shown = foldable && !showAll ? folded : segments;
  const first = todays[0];
  const last = todays[todays.length - 1];
  const range = first && last ? (first === last ? tag(first) : `${tag(first)} – ${tag(last)}`) : "";

  const waitText =
    plan.startsIn === null ? t("readWaitOff")
    : plan.braked ? t("readWaitBraked")
    : plan.startsIn <= 1 ? t("readWaitTomorrow")
    : t("readWaitDays", { n: plan.startsIn });

  return (
    <>
      <div className="row">
        <button className="icon-btn" onClick={() => history.back()} aria-label={t("back")} style={{ marginLeft: -10 }}>
          <Icon name="back" />
        </button>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <h2 style={{ fontSize: "1.6rem" }}>{waiting ? t("readWaitTitle", { title: collection.title }) : long ? t("readLongTitle") : t("readTitle")}</h2>
        <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>{waiting ? waitText : long ? t("readLongText") : t("readText")}</p>
      </div>
      {long && plan.days !== null && (
        <div className="tip"><Icon name="bulb" size={20} /><span>{t("readPlan", { n: segments.length, d: plan.days })}</span></div>
      )}
      <div className="card stack" style={{ gap: 14, padding: 22 }}>
        <span className="small muted" style={{ fontWeight: 600 }}>{collection.title}</span>
        {long && <span className="eyebrow" style={{ textTransform: "none", letterSpacing: 0 }}>{t("readToday", { range })}</span>}
        <div className="chunk-list">
          {shown.map((s) => (
            <div className={`chunk${long && !todayIds.has(s.id) ? " later" : ""}`} key={s.id}>
              <span className="tag">{tag(s)}</span>
              <span dir="auto" className="verse" style={{ lineHeight: 1.45 }}>{s.text}</span>
            </div>
          ))}
        </div>
        {foldable && (
          <button className="btn soft" onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>{showAll ? t("readShowLess") : t("readShowAll")}</button>
        )}
        {collection.translation && <span className="tiny muted">{collection.translation}</span>}
      </div>
      {!waiting && !long && <div className="tip"><Icon name="bulb" size={20} /><span>{t("readTip")}</span></div>}
      <div className="grow" />
      <div className="stack sticky-actions">
        {waiting ? (
          <button className="btn primary lg" onClick={() => go("", true)}>{t("readWaitOk")}</button>
        ) : (
          <>
            <button className="btn primary lg" onClick={() => go(`study/${collectionId}`, true)}>{t("ready")}</button>
            {canMemorize && <button className="btn ghost" onClick={() => go(`memorize/${collectionId}`, true)}>{t("memorizeOffer")}</button>}
          </>
        )}
      </div>
    </>
  );
}
