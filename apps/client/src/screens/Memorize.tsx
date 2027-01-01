import { chunksToMemorize, segmentsOf, type Segment } from "@biblez/core";
import { useMemo, useState } from "react";
import { go } from "../App";
import { useT } from "../i18n";
import { getState, useApp } from "../store";
import { Icon } from "../ui";

/** Times a new chunk is said without mistakes before the chain. */
const REPEATS = 3;

type Phase = "imprint" | "chain" | "done";

/**
 * "Memorize and chain" (plan 02, §2): say each new chunk aloud until it sits
 * REPEATS times, then the chain from the start once. Writes no reviews and
 * keeps its state in memory only; afterwards stage 1 continues as usual.
 */
export function Memorize({ collectionId }: { collectionId: string }) {
  const t = useT();
  const { snapshot } = useApp();
  const collection = snapshot.collections.find((c) => c.id === collectionId);
  // fixed for the visit: which chunks today's session introduces
  const chunks = useMemo<Segment[]>(() => {
    const { snapshot: snap, settings } = getState();
    const ids = new Set(chunksToMemorize(snap, collectionId, Date.now(), settings));
    return segmentsOf(snap, collectionId).filter((s) => ids.has(s.id));
  }, [collectionId]);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>(chunks.length ? "imprint" : "done");
  const [count, setCount] = useState(0);
  const [covered, setCovered] = useState(false);

  if (!collection) {
    go("verses", true);
    return null;
  }

  const multiVerse = collection.kind === "passage";
  const tag = (s: Segment) => (multiVerse ? `${s.verseNumber}${s.part}` : s.part);
  const chainLabel = chunks.slice(0, index + 1).map(tag).join(" → ");
  const current = chunks[index];

  const nextChunk = () => {
    if (index + 1 >= chunks.length) setPhase("done");
    else {
      setIndex(index + 1);
      setPhase("imprint");
    }
    setCount(0);
    setCovered(false);
  };
  const sits = () => {
    if (phase === "chain") return nextChunk();
    const n = count + 1;
    if (n < REPEATS) {
      setCount(n);
      setCovered(true);
    } else if (index === 0) nextChunk(); // a chain of one is the chunk itself
    else {
      setCount(n);
      setPhase("chain");
      setCovered(true);
    }
  };
  const again = () => setCovered(false);

  if (phase === "done" || !current) {
    return (
      <>
        <div className="grow" style={{ maxHeight: 60 }} />
        <div style={{ width: 72, height: 72, borderRadius: 36, background: "var(--accent-soft)", color: "var(--accent)", display: "flex", alignItems: "center", justifyContent: "center", alignSelf: "center" }}>
          <Icon name="check" size={34} />
        </div>
        <div className="stack center" style={{ gap: 8 }}>
          <h2 className="display" style={{ fontSize: "1.9rem" }}>{chunks.length ? t("memorizeDone") : collection.title}</h2>
          <p className="muted" style={{ margin: 0 }}>{chunks.length ? t("memorizeDoneText") : t("memorizeNothing")}</p>
        </div>
        <div className="grow" />
        <button className="btn primary lg" onClick={() => go(`study/${collectionId}`, true)}>{t("memorizeContinue")}</button>
      </>
    );
  }

  const textOf = (s: Segment, i: number) => {
    const hide = covered && (phase === "chain" ? i <= index : i === index);
    return hide ? <span className="muted" aria-label={t("memorizeHidden")}>· · · · · · ·</span> : s.text;
  };

  return (
    <>
      <div className="row between">
        <button className="icon-btn" onClick={() => history.back()} aria-label={t("back")} style={{ marginLeft: -10 }}>
          <Icon name="back" />
        </button>
        <button className="btn ghost" onClick={() => setCovered(!covered)} aria-pressed={covered}>
          {covered ? t("memorizeShow") : t("memorizeHide")}
        </button>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <span className="eyebrow">{t("memorizeEyebrow", { n: phase === "chain" ? 3 : 2 })}</span>
        <h2 style={{ fontSize: "1.6rem" }}>{t("memorizeTitle")}</h2>
        <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>{phase === "chain" ? t("memorizeChainText") : t("memorizeText")}</p>
      </div>

      <div className="card stack" style={{ gap: 10 }} aria-live="polite">
        <span className="small muted" style={{ fontWeight: 600 }}>{collection.title}</span>
        {chunks.map((s, i) => {
          const state = phase === "chain" ? (i <= index ? "current" : "upcoming") : i < index ? "done" : i === index ? "current" : "upcoming";
          return (
            <div key={s.id} className={`chunk-row${state === "done" ? "" : ` ${state}`}`}>
              <span className={`tag${state === "done" ? " done" : ""}`}>{tag(s)}{state === "done" ? " ✓" : ""}</span>
              <span dir="auto" className="verse small" style={{ lineHeight: 1.4 }}>{textOf(s, i)}</span>
            </div>
          );
        })}
      </div>

      {phase === "imprint" ? (
        <div className="stack" style={{ gap: 8 }}>
          <div className="row between small">
            <span style={{ fontWeight: 600 }}>{t("memorizeSay", { p: tag(current) })}</span>
            <span className="muted">{t("memorizeCount", { n: count, k: REPEATS })}</span>
          </div>
          <div className="steps" aria-hidden="true">
            {Array.from({ length: REPEATS }, (_, i) => <span key={i} className={i < count ? "on" : ""} />)}
          </div>
          {index > 0 && <span className="small muted">{t("memorizeChainNext", { chain: chainLabel })}</span>}
        </div>
      ) : (
        <span style={{ fontWeight: 600 }}>{t("memorizeChain", { chain: chainLabel })}</span>
      )}

      <div className="tip">
        <Icon name="bulb" size={20} />
        <span>{t("memorizeNote")}</span>
      </div>
      <div className="grow" />
      <div className="grid2">
        <button className="btn secondary lg" onClick={again}>{t("again")}</button>
        <button className="btn primary lg" onClick={sits}>{t("sits")}</button>
      </div>
    </>
  );
}
