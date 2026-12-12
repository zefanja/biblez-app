import type { AnkiImportResult } from "@biblez/core";
import { useEffect, useState } from "react";
import { useT } from "../i18n";
import { useApp } from "../store";
import { Icon } from "../ui";

const PREVIEW = 6;

/** Asks before an Anki import: what comes over, what changes on the way, what stays out. */
export function AnkiImportSheet({ result, onCancel, onConfirm }: { result: AnkiImportResult; onCancel: () => void; onConfirm: () => void }) {
  const t = useT();
  const locale = useApp().ui.lang === "de" ? "de-DE" : "en-US";
  const r = result.report;
  const [all, setAll] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const num = (n: number) => n.toLocaleString(locale);
  const infos = [
    r.shortCollections ? t("ankiImportShort", { n: r.shortCollections }) : "",
    r.convertedNotes ? t("ankiImportConverted", { n: r.convertedNotes }) : "",
    r.mergedNotes ? t("ankiImportMerged", { n: r.mergedNotes }) : "",
    r.lpcgLines ? t("ankiImportLpcg", { n: r.lpcgLines }) : "",
    r.fsrs ? t("ankiImportFsrs", { preset: r.fsrs.preset, r: Math.round(r.fsrs.desiredRetention * 100) }) : "",
  ].filter(Boolean);
  const warnings = [
    r.lpcgIncomplete.length
      ? t("ankiImportLpcgIncomplete", { list: r.lpcgIncomplete.map((p) => `${p.title} (${p.lines.join(", ")})`).join("; ") })
      : "",
    r.skippedDuplicates ? t("ankiImportSkipped", { n: r.skippedDuplicates }) : "",
    r.ignoredTableCards ? t("ankiImportTable", { n: r.ignoredTableCards }) : "",
    r.fsrsParamsMissing ? t("ankiImportFsrsMissing") : "",
  ].filter(Boolean);
  const shown = all ? r.collections : r.collections.slice(0, PREVIEW);

  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="anki-import-title">
        <div className="sheet-body">
          <div className="stack" style={{ gap: 4 }}>
            <span className="eyebrow">{t("ankiImportTitle")}</span>
            <h2 id="anki-import-title" className="display" style={{ fontSize: "1.5rem", margin: 0 }}>{t("ankiImportReady")}</h2>
          </div>

          <div className="import-stats">
            <div><span className="stat-value accent">{num(r.collections.length)}</span><span className="tiny muted">{t("ankiImportCollections")}</span></div>
            <div><span className="stat-value">{num(r.segments)}</span><span className="tiny muted">{t("ankiImportSegments")}</span></div>
            <div><span className="stat-value">{num(r.reviews)}</span><span className="tiny muted">{t("ankiImportReviews")}</span></div>
          </div>

          <div className="list import-list">
            {shown.map((c, i) => (
              <div className="list-row" key={i}>
                <span className="import-title">{c.title}</span>
                <span className="badge ok">{t("ankiImportChunks", { n: c.segments })}</span>
              </div>
            ))}
            {r.collections.length > PREVIEW && (
              <button className="list-row import-more" onClick={() => setAll(!all)} aria-expanded={all}>
                {all ? t("ankiImportShowLess") : t("ankiImportShowAll", { n: r.collections.length })}
              </button>
            )}
          </div>

          {warnings.map((m) => <div className="warn" key={m}><Icon name="info" size={18} /><span>{m}</span></div>)}
          {infos.map((m) => <div className="tip" key={m}><Icon name="info" size={18} /><span>{m}</span></div>)}
        </div>

        <div className="sheet-actions">
          <button className="btn secondary" onClick={onCancel}>{t("cancel")}</button>
          <button className="btn primary" onClick={onConfirm}><Icon name="download" size={20} />{t("ankiImportGo")}</button>
        </div>
      </div>
    </div>
  );
}
