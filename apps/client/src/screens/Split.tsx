import { segmentsOf, splitWords, wordCount, wordStarts, type SplitUndo } from "@biblez/core";
import { Fragment, useState } from "react";
import { go } from "../App";
import { useT } from "../i18n";
import { actions, useApp } from "../store";
import { Icon, Toast, useToast } from "../ui";

/**
 * Splits chunks of an existing collection: tap a chunk, then the word the new chunk
 * starts with. Both parts keep the stage (see splitSegment). Splits made here can be
 * taken back (undoSplit); joining chunks otherwise is not offered: it would throw away
 * one chunk's history.
 */
export function Split({ collectionId }: { collectionId: string }) {
  const t = useT();
  const { snapshot } = useApp();
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // splits made on this screen, the last one first to be taken back
  const [undos, setUndos] = useState<SplitUndo[]>([]);
  const [toast, showToast, hideToast] = useToast();
  const collection = snapshot.collections.find((c) => c.id === collectionId);
  if (!collection) {
    go("verses", true);
    return null;
  }
  const segments = segmentsOf(snapshot, collectionId);
  const multi = new Set(segments.map((s) => s.verseNumber)).size > 1;

  const split = async (segmentId: string, wordIndex: number, text: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const undo = await actions.splitSegment(segmentId, wordIndex);
      if (undo) {
        setUndos((u) => [...u, undo]);
        showToast(t("splitDone", { text }));
      }
      setSelected(null);
    } catch {
      showToast(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    const last = undos[undos.length - 1];
    if (!last || busy) return;
    setBusy(true);
    try {
      const done = await actions.undoSplit(last);
      setUndos((u) => u.slice(0, -1));
      setSelected(null);
      showToast(done ? t("splitUndone") : t("splitUndoBlocked"));
    } catch {
      showToast(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="row between">
        <button className="icon-btn" onClick={() => history.back()} aria-label={t("back")} style={{ marginLeft: -10 }}>
          <Icon name="back" />
        </button>
        {undos.length > 0 && (
          <button className="btn ghost" onClick={() => void undo()} disabled={busy} aria-label={t("splitUndo")} title={t("splitUndo")}>
            <Icon name="undo" size={18} />
            {t("undo")}
          </button>
        )}
      </div>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: "1.7rem" }}>{t("splitButton")}</h1>
        <span className="small muted">{collection.title}</span>
        <p className="small muted" style={{ margin: 0 }}>{t("splitIntro")}</p>
      </div>
      <div className="chunk-editor">
        {segments.map((s, i) => {
          const isSelected = selected === s.id;
          const words = splitWords(s.text);
          const count = wordCount(s.text);
          const newVerse = i === 0 || segments[i - 1]!.verseNumber !== s.verseNumber;
          return (
            <Fragment key={s.id}>
              {newVerse && i > 0 && <div style={{ height: 6 }} />}
              <div className={`chunk-box${isSelected ? " selected" : ""}`}>
                <button className="chunk-main" onClick={() => setSelected(isSelected ? null : s.id)} aria-expanded={isSelected}>
                  <span className="tag">{`${multi ? s.verseNumber : ""}${s.part}`}</span>
                  <span dir="auto" className="verse small" style={{ flex: 1 }}>{s.text}</span>
                  <span className="tiny muted">{count === 1 ? t("oneWord") : t("words", { n: count })}</span>
                </button>
                {isSelected && (
                  <div className="split-area">
                    <span className="tiny muted">{words.length > 1 ? t("splitHint") : t("splitTooShort")}</span>
                    <div dir="auto" className="word-chips">
                      {words.map((w, wi) => (
                        <button
                          key={wi}
                          className="word-chip"
                          disabled={wi === 0 || busy}
                          onClick={() => void split(s.id, wi, s.text.slice(wordStarts(s.text)[wi]))}
                          aria-label={wi === 0 ? w : t("splitBefore", { word: w })}
                        >
                          {w}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </Fragment>
          );
        })}
      </div>
      <Toast message={toast} onDone={hideToast} />
    </>
  );
}
