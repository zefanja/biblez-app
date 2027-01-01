import { createSimilarPair, segmentReference, segmentsOf, wordDiff, wordStarts, type DiffWord, type Segment, type SimilarPair, type Snapshot } from "@biblez/core";
import { useState } from "react";
import { go } from "../App";
import { useT } from "../i18n";
import { actions, useApp } from "../store";
import { Icon, Toast, useToast } from "../ui";

/** "Psalm 23 · 3a" for any chunk. */
export function chunkLabel(snapshot: Snapshot, segment: Segment): string {
  const collection = snapshot.collections.find((c) => c.id === segment.collectionId);
  if (!collection) return segment.text;
  return segmentReference(collection, segment, segmentsOf(snapshot, collection.id).length);
}

function Words({ words }: { words: DiffWord[] }) {
  return (
    <span dir="auto" className="verse small" style={{ lineHeight: 1.5 }}>
      {words.map((w, i) => (
        <span key={i}>
          {w.space && " "}
          {w.same ? w.text : <mark className="diff">{w.text}</mark>}
        </span>
      ))}
    </span>
  );
}

/**
 * Similar passages (plan 02, §6): pairs of easily confused chunks with the
 * differences marked and the learner's memory aid. No cards, no Anki export.
 */
export function Similar({ collectionId }: { collectionId: string }) {
  const t = useT();
  const { snapshot } = useApp();
  const collection = snapshot.collections.find((c) => c.id === collectionId);
  const [editing, setEditing] = useState<SimilarPair | "new" | null>(null);
  const [toast, showToast, hideToast] = useToast();
  if (!collection) {
    go("verses", true);
    return null;
  }
  const own = new Set(segmentsOf(snapshot, collectionId).map((s) => s.id));
  const pairs = snapshot.similarPairs.filter((p) => own.has(p.segmentAId) || own.has(p.segmentBId));
  const segById = new Map(snapshot.segments.map((s) => [s.id, s]));

  if (editing) {
    return (
      <PairEditor
        collectionId={collectionId}
        pair={editing === "new" ? null : editing}
        onDone={(message) => {
          setEditing(null);
          if (message) showToast(message);
        }}
      />
    );
  }

  return (
    <>
      <div className="row">
        <button className="icon-btn" onClick={() => history.back()} aria-label={t("back")} style={{ marginLeft: -10 }}>
          <Icon name="back" />
        </button>
      </div>
      <div className="stack" style={{ gap: 2 }}>
        <h1 style={{ fontSize: "1.7rem" }}>{t("similarTitle")}</h1>
        <span className="small muted">{collection.title}</span>
      </div>
      {pairs.length === 0 && <p className="muted" style={{ margin: 0 }}>{t("similarEmpty")}</p>}
      {pairs.map((p) => {
        const a = segById.get(p.segmentAId);
        const b = segById.get(p.segmentBId);
        if (!a || !b) return null;
        const d = wordDiff(a.text, b.text);
        return (
          <button key={p.id} className="card stack" style={{ gap: 10, textAlign: "left", cursor: "pointer", font: "inherit", color: "inherit" }} onClick={() => setEditing(p)}>
            <span className="stack" style={{ gap: 2 }}>
              <span className="small" style={{ fontWeight: 700 }}>{chunkLabel(snapshot, a)}</span>
              <Words words={d.a} />
            </span>
            <span className="stack" style={{ gap: 2 }}>
              <span className="small" style={{ fontWeight: 700 }}>{chunkLabel(snapshot, b)}</span>
              <Words words={d.b} />
            </span>
            {p.note && <span className="tip" style={{ fontSize: "0.9rem" }}><Icon name="bulb" size={18} /><span>{p.note}</span></span>}
          </button>
        );
      })}
      <div className="tip">
        <Icon name="info" size={20} />
        <span>{t("similarHint")}</span>
      </div>
      <div className="grow" />
      <button className="btn primary lg" onClick={() => setEditing("new")} disabled={snapshot.segments.length < 2}>
        <Icon name="plus" size={18} />
        {t("similarAdd")}
      </button>
      <Toast message={toast} onDone={hideToast} />
    </>
  );
}

function PairEditor({ collectionId, pair, onDone }: { collectionId: string; pair: SimilarPair | null; onDone: (message?: string) => void }) {
  const t = useT();
  const { snapshot } = useApp();
  const ownSegments = segmentsOf(snapshot, collectionId);
  const [a, setA] = useState(pair?.segmentAId ?? "");
  const [b, setB] = useState(pair?.segmentBId ?? "");
  const [note, setNote] = useState(pair?.note ?? "");
  const segA = snapshot.segments.find((s) => s.id === a);
  const segB = snapshot.segments.find((s) => s.id === b);
  const d = segA && segB ? wordDiff(segA.text, segB.text) : null;
  const preview = (s: Segment) => {
    const starts = wordStarts(s.text);
    return `${chunkLabel(snapshot, s)} – ${s.text.slice(0, starts[6]).trimEnd()}${starts.length > 6 ? " …" : ""}`;
  };

  const save = async () => {
    if (!a || !b || a === b) return;
    const next = pair ? { ...pair, segmentAId: a, segmentBId: b, note: note.trim() } : createSimilarPair(a, b, note);
    await actions.saveSimilarPair(next);
    onDone(t("similarSaved"));
  };
  const remove = async () => {
    if (!pair || !window.confirm(t("similarDeleteConfirm"))) return;
    await actions.deleteSimilarPair(pair.id);
    onDone();
  };

  return (
    <>
      <div className="row between">
        <button className="icon-btn" onClick={() => onDone()} aria-label={t("back")} style={{ marginLeft: -10 }}>
          <Icon name="back" />
        </button>
        {pair && <button className="btn danger" onClick={remove}>{t("similarDelete")}</button>}
      </div>
      <h1 style={{ fontSize: "1.7rem" }}>{t("similarTitle")}</h1>
      <label className="stack small" style={{ gap: 6, fontWeight: 600 }}>
        {t("similarFirst")}
        <select className="field" value={a} onChange={(e) => setA(e.target.value)}>
          <option value="">{t("similarChoose")}</option>
          {ownSegments.map((s) => <option key={s.id} value={s.id}>{preview(s)}</option>)}
        </select>
      </label>
      <label className="stack small" style={{ gap: 6, fontWeight: 600 }}>
        {t("similarSecond")}
        <select className="field" value={b} onChange={(e) => setB(e.target.value)}>
          <option value="">{t("similarChoose")}</option>
          {snapshot.collections.map((c) => (
            <optgroup key={c.id} label={c.title}>
              {segmentsOf(snapshot, c.id).filter((s) => s.id !== a).map((s) => <option key={s.id} value={s.id}>{preview(s)}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      {d && segA && segB && (
        <div className="card stack" style={{ gap: 10 }}>
          <span className="stack" style={{ gap: 2 }}>
            <span className="small" style={{ fontWeight: 700 }}>{chunkLabel(snapshot, segA)}</span>
            <Words words={d.a} />
          </span>
          <span className="stack" style={{ gap: 2 }}>
            <span className="small" style={{ fontWeight: 700 }}>{chunkLabel(snapshot, segB)}</span>
            <Words words={d.b} />
          </span>
          <span className="tiny muted">{t("similarDiff")}</span>
        </div>
      )}
      <label className="stack small" style={{ gap: 6, fontWeight: 600 }}>
        {t("similarNote")}
        <textarea dir="auto" className="field" rows={3} value={note} placeholder={t("similarNotePlaceholder")} onChange={(e) => setNote(e.target.value)} />
      </label>
      <span className="tiny muted">{t("similarHint")}</span>
      <div className="grow" />
      <button className="btn primary lg" onClick={save} disabled={!a || !b || a === b}>{t("similarSave")}</button>
    </>
  );
}
