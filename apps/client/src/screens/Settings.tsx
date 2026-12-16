import { AnkiImportError, type AnkiImportResult, MAX_RECITE_LINES, MIN_RECITE_LINES, parseFsrsParams, type TranslationInfo } from "@biblez/core";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { loadTranslations } from "../bible";
import { useT } from "../i18n";
import { actions, useApp, type FontSize, type Lang, type Theme } from "../store";
import { remindersSupported, requestReminderPermission } from "../reminders";
import { shareFile } from "../share";
import { Icon, Stepper, Switch, Toast, useToast } from "../ui";
import { AccountCard } from "./Account";
import { AnkiImportSheet } from "./AnkiImportSheet";
import { DeveloperSwitch } from "./Unlock";
import { useUnlock } from "../unlock";

const APP_VERSION = "0.1.0";

function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className={`seg${options.length === 3 ? " three" : ""}`} role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} aria-pressed={value === v} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="list-row">
      <span>{label}</span>
      {children}
    </div>
  );
}

export function SettingsScreen() {
  const t = useT();
  const { settings, ui, snapshot, dbKind, account } = useApp();
  const fileInput = useRef<HTMLInputElement>(null);
  const ankiInput = useRef<HTMLInputElement>(null);
  const [toast, showToast, hideToast] = useToast();
  const unlock = useUnlock();
  // message from the sign-in screen ("Angemeldet als …")
  useEffect(() => {
    const m = sessionStorage.getItem("biblez-toast");
    if (m) {
      sessionStorage.removeItem("biblez-toast");
      showToast(m);
    }
  }, [showToast]);
  const stamp = new Date().toISOString().slice(0, 10);
  const [translations, setTranslations] = useState<TranslationInfo[]>([]);
  useEffect(() => { loadTranslations().then(setTranslations).catch(() => {}); }, []);

  const [busy, setBusy] = useState(false);
  // the switch moves at once; asking Android for the permission and saving take a moment
  const [reminderShown, setReminderShown] = useState<boolean | null>(null);
  const reminderOn = reminderShown ?? ui.reminder.enabled;
  const toggleReminder = async () => {
    if (reminderShown !== null) return; // still busy with the last tap
    const enable = !ui.reminder.enabled;
    setReminderShown(enable);
    try {
      if (!enable) return await actions.updateUi({ reminder: { ...ui.reminder, enabled: false } });
      if ((await requestReminderPermission()) !== "granted") return showToast(t("reminderDenied"));
      await actions.updateUi({ reminder: { ...ui.reminder, enabled: true, suggested: true } });
    } finally {
      setReminderShown(null);
    }
  };
  const share = async (make: () => Blob | Promise<Blob>, filename: string, title: string) => {
    setBusy(true);
    try {
      const result = await shareFile(await make(), filename, title);
      if (result === "downloaded") showToast(t("fileSaved", { name: filename }));
    } catch {
      showToast(t("shareFailed"));
    } finally {
      setBusy(false);
    }
  };
  const [exporting, setExporting] = useState(false);
  const exportAnki = async () => {
    setExporting(true);
    try {
      await share(async () => (await actions.exportAnki()).blob, `BibleZ-${stamp}.apkg`, t("ankiTitle"));
    } finally {
      setExporting(false);
    }
  };
  const [pendingImport, setPendingImport] = useState<AnkiImportResult | null>(null);
  const importAnki = async (file: File) => {
    setBusy(true);
    try {
      setPendingImport(await actions.prepareAnkiImport(new Uint8Array(await file.arrayBuffer())));
    } catch (e) {
      const code = e instanceof AnkiImportError ? e.code : null;
      showToast(code === "not_anki" ? t("ankiImportNotAnki") : code === "no_bible_memorizer_notes" ? t("ankiImportNone") : code === "nothing_new" ? t("ankiImportNothingNew") : t("ankiImportFailed"));
    } finally {
      setBusy(false);
    }
  };
  const commitImport = async () => {
    const result = pendingImport;
    if (!result) return;
    setPendingImport(null);
    setBusy(true);
    try {
      await actions.commitAnkiImport(result);
      showToast(t("ankiImportDone", { s: result.report.segments, r: result.report.reviews }));
    } catch {
      showToast(t("ankiImportFailed"));
    } finally {
      setBusy(false);
    }
  };
  const [fsrsOpen, setFsrsOpen] = useState(false);
  const [fsrsText, setFsrsText] = useState("");
  const openFsrs = () => {
    setFsrsText(settings.fsrsParams?.join(", ") ?? "");
    setFsrsOpen(!fsrsOpen);
  };
  const saveFsrs = async (params: number[] | null) => {
    await actions.updateSettings({ fsrsParams: params });
    setFsrsOpen(false);
    showToast(params ? t("fsrsSaved") : t("fsrsResetDone"));
  };
  const parsedFsrs = parseFsrsParams(fsrsText);
  const retentions = [...new Set([0.8, 0.85, 0.9, 0.95, settings.desiredRetention])].sort((a, b) => a - b);

  const restore = async (file: File) => {
    if (!window.confirm(t("restoreConfirm"))) return;
    try {
      await actions.restore(await file.text());
      showToast(t("restoreDone"));
    } catch {
      showToast(t("restoreFailed"));
    }
  };

  return (
    <>
      <h1 style={{ paddingTop: 16 }}>{t("settings")}</h1>

      <span className="label">{t("sLearning")}</span>
      <div className="list">
        <Row label={t("newPerDay")}>
          <span className="stepper">
            <button aria-label="−" onClick={() => actions.updateSettings({ newSegmentsPerDay: Math.max(1, settings.newSegmentsPerDay - 1) })}>−</button>
            <span>{settings.newSegmentsPerDay}</span>
            <button aria-label="+" onClick={() => actions.updateSettings({ newSegmentsPerDay: Math.min(30, settings.newSegmentsPerDay + 1) })}>+</button>
          </span>
        </Row>
        <Row label={t("retention")}>
          <select value={settings.desiredRetention} onChange={(e) => actions.updateSettings({ desiredRetention: Number(e.target.value) })} style={{ border: "none", background: "transparent", fontWeight: 600 }}>
            {retentions.map((r) => <option key={r} value={r}>{Math.round(r * 1000) / 10} %</option>)}
          </select>
        </Row>
        <button className="list-row" onClick={openFsrs} aria-expanded={fsrsOpen}>
          {t("fsrsParams")}
          <span className="value small">{settings.fsrsParams ? t("fsrsOwn") : t("fsrsDefault")}</span>
        </button>
        {fsrsOpen && (
          <div className="list-row stack" style={{ alignItems: "stretch", gap: 10, padding: "12px 16px" }}>
            <span className="tiny muted" style={{ lineHeight: 1.5 }}>{t("fsrsHint")}</span>
            <textarea
              value={fsrsText}
              onChange={(e) => setFsrsText(e.target.value)}
              rows={5}
              aria-label={t("fsrsParams")}
              placeholder="0.2172, 1.1771, 3.2602, 16.1507, …"
              style={{ width: "100%", fontFamily: "ui-monospace, monospace", fontSize: "0.85rem", borderRadius: 10, border: "1px solid var(--line)", padding: 8, background: "transparent", color: "var(--text)" }}
            />
            {fsrsText.trim() !== "" && !parsedFsrs && <span className="tiny" style={{ color: "var(--warn-text)" }}>{t("fsrsInvalid")}</span>}
            <div className="grid2">
              <button className="btn soft" onClick={() => saveFsrs(null)} disabled={!settings.fsrsParams}>{t("fsrsReset")}</button>
              <button className="btn primary" onClick={() => parsedFsrs && saveFsrs(parsedFsrs)} disabled={!parsedFsrs}>{t("fsrsSave")}</button>
            </div>
          </div>
        )}
        <Row label={t("reciteLinesDefault")}>
          <Stepper label={t("reciteLinesDefault")} value={settings.reciteLines} min={MIN_RECITE_LINES} max={MAX_RECITE_LINES} onChange={(reciteLines) => actions.updateSettings({ reciteLines })} />
        </Row>
        <Row label={t("newBrake")}>
          <select value={settings.newBrake} onChange={(e) => actions.updateSettings({ newBrake: Number(e.target.value) })} aria-label={t("newBrake")} style={{ border: "none", background: "transparent", fontWeight: 600 }}>
            {[...new Set([0, 50, 100, 150, 200, 300, settings.newBrake])].sort((a, b) => a - b).map((n) => (
              <option key={n} value={n}>{n === 0 ? t("newBrakeOff") : t("newBrakeValue", { n })}</option>
            ))}
          </select>
        </Row>
        <button className="list-row" onClick={() => actions.updateSettings({ countRecitation: !settings.countRecitation })} aria-pressed={settings.countRecitation}>
          {t("countRecitation")}
          <Switch on={settings.countRecitation} />
        </button>
        <button className="list-row" onClick={async () => {
          const on = !settings.allStagesAtOnce;
          await actions.updateSettings({ allStagesAtOnce: on });
          showToast(on ? t("allStagesOn") : t("allStagesOff"));
        }} aria-pressed={settings.allStagesAtOnce}>
          {t("allStages")}
          <Switch on={settings.allStagesAtOnce} />
        </button>
      </div>
      <span className="tiny muted" style={{ marginTop: -8, lineHeight: 1.5 }}>{t("reciteLinesHint")} {t("newBrakeHint")} {t("countRecitationHint")}</span>

      <div className="list">
        <button className="list-row" onClick={() => void toggleReminder()} disabled={!remindersSupported} aria-pressed={reminderOn}>
          {t("reminder")}
          <Switch on={reminderOn} />
        </button>
        {reminderOn && (
          <label className="list-row">
            {t("reminderTime")}
            <input
              type="time"
              value={`${String(ui.reminder.hour).padStart(2, "0")}:${String(ui.reminder.minute).padStart(2, "0")}`}
              onChange={(e) => {
                const [h, m] = e.target.value.split(":").map(Number);
                if (Number.isFinite(h) && Number.isFinite(m)) void actions.updateUi({ reminder: { ...ui.reminder, hour: h!, minute: m! } });
              }}
              style={{ border: "none", background: "transparent", fontWeight: 600, fontSize: "1rem", color: "var(--text)" }}
            />
          </label>
        )}
      </div>
      <span className="tiny muted" style={{ marginTop: -8 }}>{remindersSupported ? t("reminderHint") : t("reminderWebOnly")}</span>

      <span className="label">{t("sAppearance")}</span>
      <div className="stack">
        <span className="small muted" style={{ fontWeight: 600 }}>{t("theme")}</span>
        <Seg<Theme> label={t("theme")} value={ui.theme} onChange={(theme) => actions.updateUi({ theme })} options={[["auto", t("themeAuto")], ["light", t("themeLight")], ["dark", t("themeDark")]]} />
        <span className="small muted" style={{ fontWeight: 600 }}>{t("fontSize")}</span>
        <Seg<FontSize> label={t("fontSize")} value={ui.fontSize} onChange={(fontSize) => actions.updateUi({ fontSize })} options={[["s", "A"], ["m", "A+"], ["l", "A++"]]} />
        <span className="small muted" style={{ fontWeight: 600 }}>{t("language")}</span>
        <Seg<Lang> label={t("language")} value={ui.lang} onChange={(lang) => actions.updateUi({ lang })} options={[["de", "Deutsch"], ["en", "English"]]} />
      </div>

      {unlock.reason !== "free" && (
        <>
          <span className="label">{t("unlockTitle")}</span>
          <div className="list">
            <a className="list-row" href="#/unlock">
              {unlock.reason === "purchased" ? t("unlockRowPurchased") : unlock.reason === "expired" ? t("unlockRowExpired")
                : unlock.reason === "trial" ? (unlock.daysLeft === 1 ? t("trialHintOne") : t("trialHint", { n: unlock.daysLeft ?? 0 })) : t("unlockRowUnknown")}
              <Icon name="chevron" size={18} />
            </a>
          </div>
          {unlock.developer && <DeveloperSwitch onDone={showToast} />}
        </>
      )}

      <span className="label">{t("accTitle")}</span>
      <AccountCard onToast={showToast} />

      <span className="label">{t("sData")}</span>
      <div className="card stack" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 12 }}>
          <span style={{ width: 40, height: 40, borderRadius: 12, background: "var(--accent-soft)", color: "var(--accent)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Icon name="download" size={20} />
          </span>
          <span className="stack" style={{ gap: 2 }}>
            <span style={{ fontWeight: 700 }}>{t("ankiTitle")}</span>
            <span className="small muted">{t("ankiStats", { v: snapshot.segments.length, r: snapshot.reviews.length })}</span>
          </span>
        </div>
        <span className="small" style={{ lineHeight: 1.5 }}>{t("ankiText")}</span>
        <div className="warn"><Icon name="info" size={18} /><span>{t("ankiWarning")}</span></div>
        <button className="btn primary" onClick={() => void exportAnki()} disabled={busy || snapshot.segments.length === 0} aria-busy={exporting}>
          {exporting ? <><span className="spinner" aria-hidden="true" />{t("ankiExporting")}</> : t("ankiButton")}
        </button>
        {exporting && <span className="tiny muted center" role="status">{t("ankiExportingHint")}</span>}
      </div>
      <div className="card stack" style={{ gap: 10 }}>
        <span style={{ fontWeight: 700 }}>{t("ankiImportTitle")}</span>
        <span className="small" style={{ lineHeight: 1.5 }}>{t("ankiImportText")}</span>
        <span className="tiny muted" style={{ lineHeight: 1.5 }}>{t("ankiImportHowTo")}</span>
        <button className="btn secondary" disabled={busy} onClick={() => ankiInput.current?.click()}>{t("ankiImportButton")}</button>
      </div>
      <input ref={ankiInput} type="file" accept=".apkg,.colpkg,application/octet-stream,application/zip" className="visually-hidden" aria-label={t("ankiImportButton")}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void importAnki(f); e.target.value = ""; }} />
      <div className="list">
        <button className="list-row" disabled={busy} onClick={() => share(() => actions.backup(), `BibleZ-Backup-${stamp}.json`, t("backupSave"))}>
          {t("backupSave")}
          <Icon name="chevron" size={18} />
        </button>
        <button className="list-row" onClick={() => fileInput.current?.click()}>
          {t("backupRestore")}
          <Icon name="chevron" size={18} />
        </button>
      </div>
      <input ref={fileInput} type="file" accept="application/json,.json" className="visually-hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void restore(f); e.target.value = ""; }} />

      {translations.length > 0 && (
        <>
          <span className="label">{t("sTexts")}</span>
          <div className="list">
            {translations.map((x) => (
              <div key={x.id} className="list-row" style={{ alignItems: "flex-start", padding: "10px 16px" }}>
                <span className="stack" style={{ gap: 2 }}>
                  <span>{x.name}</span>
                  {x.licenseNote && <span className="tiny muted" style={{ fontWeight: 400 }}>{x.licenseNote}</span>}
                </span>
                <span className="value tiny">{x.license === "Public Domain" ? t("publicDomain") : x.license}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="row small muted" style={{ justifyContent: "center", gap: 8 }}>
        <Icon name="lock" size={16} />
        {account.session ? t("privacySignedIn") : t("privacy")}
      </div>
      {dbKind === "native" && <span className="tiny muted center" style={{ marginTop: -10 }}>{t("storageNative")}</span>}
      <span className="tiny muted center">{t("version", { v: APP_VERSION })}</span>
      {pendingImport && <AnkiImportSheet result={pendingImport} onCancel={() => setPendingImport(null)} onConfirm={commitImport} />}
      <Toast message={toast} onDone={hideToast} />
    </>
  );
}
