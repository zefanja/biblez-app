import { dueForRecitation, segmentsOf, type Rating, type Segment } from "@biblez/core";
import { useMemo, useRef, useState } from "react";
import { go } from "../App";
import { useT } from "../i18n";
import { actions, getState, useApp } from "../store";
import { Icon, Toast, useToast } from "../ui";

/**
 * Answer mode "Abhören" (plan 02, §5): one device, passed to a listener who
 * taps every chunk that was wrong. Afterwards one review per due chunk is
 * written on its active card (answer_mode "partner"); chunks that are not
 * due are shown but not graded.
 */
export function Partner({ collectionId }: { collectionId: string }) {
  const t = useT();
  const { snapshot, settings } = useApp();
  const collection = snapshot.collections.find((c) => c.id === collectionId);
  const segments = useMemo(() => segmentsOf(getState().snapshot, collectionId), [collectionId]);
  const verseNumbers = useMemo(() => [...new Set(segments.map((s) => s.verseNumber))], [segments]);
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(Math.max(0, verseNumbers.length - 1));
  const [wrong, setWrong] = useState<Set<string>>(new Set());
  const [phase, setPhase] = useState<"listen" | "result">("listen");
  const [ratings, setRatings] = useState<Map<string, Rating>>(new Map());
  const [due, setDue] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<number | null>(null);
  const [toast, showToast, hideToast] = useToast();
  const startedAt = useRef(Date.now());
  const finishedAt = useRef(0);

  if (!collection) {
    go("verses", true);
    return null;
  }

  const inRange = new Set(verseNumbers.slice(Math.min(from, to), Math.max(from, to) + 1));
  const shown = segments.filter((s) => inRange.has(s.verseNumber));
  const byVerse = new Map<string, Segment[]>();
  for (const s of shown) byVerse.set(s.verseNumber, [...(byVerse.get(s.verseNumber) ?? []), s]);
  const rangeLabel = collection.kind === "verse" || verseNumbers.length <= 1
    ? collection.title
    : `${collection.title} · ${[...inRange][0]}${inRange.size > 1 ? `–${[...inRange][inRange.size - 1]}` : ""}`;
  const multiVerse = collection.kind === "passage";

  const toggle = (id: string) => setWrong((w) => {
    const next = new Set(w);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const finish = () => {
    finishedAt.current = Date.now();
    const dueMap = dueForRecitation(getState().snapshot, Date.now(), getState().settings);
    setDue(new Set(shown.filter((s) => dueMap.has(s.id)).map((s) => s.id)));
    setRatings(new Map(shown.map((s) => [s.id, wrong.has(s.id) ? "again" : "good"])));
    setPhase("result");
  };
  const apply = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const marks = shown.filter((s) => due.has(s.id)).map((s) => ({ segmentId: s.id, rating: ratings.get(s.id) ?? "good" }));
      const result = await actions.recite(marks, "partner", finishedAt.current - startedAt.current);
      setSaved(result.reviews.length);
    } catch {
      showToast(t("saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const header = (
    <div className="row between">
      <button className="icon-btn" onClick={() => history.back()} aria-label={t("close")} style={{ marginLeft: -10 }}>
        <Icon name="close" />
      </button>
    </div>
  );

  if (phase === "result") {
    const graded = shown.filter((s) => due.has(s.id));
    const counts = settings.countRecitation && graded.length > 0;
    return (
      <>
        {header}
        <div className="stack" style={{ gap: 6 }}>
          <span className="eyebrow">{t("resultTitle")}</span>
          <h1 style={{ fontSize: "1.7rem" }}>{rangeLabel}</h1>
          {counts && <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>{t("resultText")}</p>}
        </div>
        {!settings.countRecitation ? (
          <div className="tip"><Icon name="info" size={20} /><span>{t("resultOff")}</span></div>
        ) : graded.length === 0 ? (
          <div className="tip"><Icon name="info" size={20} /><span>{t("resultNoneDue")}</span></div>
        ) : null}
        <div className="card stack" style={{ gap: 8 }}>
          {shown.map((s) => {
            const isDue = due.has(s.id) && settings.countRecitation;
            const r = ratings.get(s.id) ?? "good";
            return (
              <div key={s.id} className="row" style={{ gap: 10, alignItems: "flex-start" }}>
                <span className="verse-label" style={{ minWidth: 30, paddingTop: 4 }}>{multiVerse ? `${s.verseNumber}${s.part}` : s.part}</span>
                <span className="stack grow" style={{ gap: 2 }}>
                  <span className="verse small" style={{ lineHeight: 1.4 }}>{s.text}</span>
                  {!isDue && <span className="tiny muted">{t("resultNotDue")}</span>}
                </span>
                {isDue && (
                  <button
                    disabled={saved !== null}
                    className={`badge ${r === "again" ? "warn-b" : "ok"}`}
                    style={{ border: "none", cursor: "pointer", minHeight: 32 }}
                    onClick={() => setRatings((m) => new Map(m).set(s.id, r === "again" ? "good" : "again"))}
                  >
                    {r === "again" ? t("again") : t("good")}
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <div className="grow" />
        {saved !== null && <div className="tip" role="status"><Icon name="check" size={20} /><span>{t("resultSaved", { n: saved })}</span></div>}
        {counts && saved === null ? (
          <button className="btn primary lg" onClick={apply} disabled={saving}>
            {graded.length === 1 ? t("resultApplyOne") : t("resultApply", { n: graded.length })}
          </button>
        ) : (
          <button className="btn primary lg" onClick={() => history.back()}>{t("resultFinish")}</button>
        )}
        <Toast message={toast} onDone={hideToast} />
      </>
    );
  }

  const nAgain = shown.filter((s) => wrong.has(s.id)).length;
  return (
    <>
      {header}
      <div className="stack" style={{ gap: 6 }}>
        <span className="eyebrow">{t("partnerEyebrow")}</span>
        <h1 style={{ fontSize: "1.7rem" }}>{rangeLabel}</h1>
        <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>{t("partnerText")}</p>
      </div>
      {verseNumbers.length > 1 && (
        <div className="grid2">
          <label className="stack small" style={{ gap: 4, fontWeight: 600 }}>
            {t("partnerFrom")}
            <select className="field" value={from} onChange={(e) => setFrom(Number(e.target.value))}>
              {verseNumbers.map((v, i) => <option key={v} value={i}>{v}</option>)}
            </select>
          </label>
          <label className="stack small" style={{ gap: 4, fontWeight: 600 }}>
            {t("partnerTo")}
            <select className="field" value={to} onChange={(e) => setTo(Number(e.target.value))}>
              {verseNumbers.map((v, i) => <option key={v} value={i}>{v}</option>)}
            </select>
          </label>
        </div>
      )}
      <div className="card stack" style={{ gap: 8, padding: 16 }}>
        {[...byVerse].map(([verse, segs]) => (
          <div key={verse} className="stack" style={{ gap: 8 }}>
            {multiVerse && <span className="verse-label">{t("partnerVerse", { n: verse })}</span>}
            {segs.map((s) => (
              <button key={s.id} type="button" className="mark" aria-pressed={wrong.has(s.id)} onClick={() => toggle(s.id)}>{s.text}</button>
            ))}
          </div>
        ))}
      </div>
      <div className="tip">
        <Icon name="info" size={20} />
        <span>{t("partnerDevice")}</span>
      </div>
      <div className="grow" />
      <button className="btn primary lg" onClick={finish}>{t("partnerDone", { a: nAgain, g: shown.length - nAgain })}</button>
    </>
  );
}
