import { AnkiImportError, type AnkiImportResult, AUTO_OPTIMIZE_EVERY, BIBLESERVER_TRANSLATIONS, DEFAULT_BIBLESERVER, MAX_RECITE_LINES, MIN_OPTIMIZE_REVIEWS, MIN_RECITE_LINES, parseFsrsParams, type TranslationInfo } from "@biblez/core";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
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

const APP_VERSION = __APP_VERSION__;

function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className={`seg${options.length === 3 ? " three" : ""}`} role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} aria-pressed={value === v} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  );
}

/** Small "i" button that shows or hides an explanation (see Setting). */
function InfoButton({ open, onToggle, controls }: { open: boolean; onToggle: () => void; controls: string }) {
  const t = useT();
  return (
    <button type="button" className="info-btn" onClick={onToggle} aria-expanded={open} aria-controls={controls} aria-label={t("infoShow")}>
      <Icon name="about" size={18} />
    </button>
  );
}

/** Explanation text below a setting, opened with its "i" button. */
function useInfo(): { open: boolean; toggle: () => void; id: string } {
  const [open, setOpen] = useState(false);
  return { open, toggle: () => setOpen((o) => !o), id: useId() };
}

/** One settings row: label with an "i" for its explanation, the control on the right. */
function Setting({ label, info, children }: { label: ReactNode; info: string; children?: ReactNode }) {
  const i = useInfo();
  return (
    <div className="setting">
      <div className="list-row">
        <span className="setting-label">
          {label}
          <InfoButton open={i.open} onToggle={i.toggle} controls={i.id} />
        </span>
        {children}
      </div>
      {i.open && <p id={i.id} className="setting-info tiny muted">{info}</p>}
    </div>
  );
}

/** On/off switch of a Setting (a button, so the whole switch is the touch target). */
function Toggle({ on, label, onClick, disabled }: { on: boolean; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="switch-btn" onClick={onClick} disabled={disabled} aria-pressed={on} aria-label={label}>
      <Switch on={on} />
    </button>
  );
}

/** Heading of a segmented control (appearance) with an "i" for its explanation. */
function SegHead({ label, info }: { label: string; info: string }) {
  const i = useInfo();
  return (
    <>
      <span className="setting-label small muted" style={{ fontWeight: 600 }}>
        {label}
        <InfoButton open={i.open} onToggle={i.toggle} controls={i.id} />
      </span>
      {i.open && <p id={i.id} className="tiny muted" style={{ margin: "-6px 0 0", lineHeight: 1.5 }}>{info}</p>}
    </>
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
  const [optimizing, setOptimizing] = useState<number | null>(null);
  const optimize = async () => {
    if (optimizing !== null) return;
    setOptimizing(0);
    try {
      const res = await actions.optimizeFsrs((f) => setOptimizing(f));
      showToast(!res.params ? t("fsrsOptimizeTooFew", { n: res.reviews, min: MIN_OPTIMIZE_REVIEWS })
        : res.improved ? t("fsrsOptimizeDone", { n: res.reviews }) : t("fsrsOptimizeKept"));
    } catch {
      showToast(t("fsrsOptimizeFailed"));
    } finally {
      setOptimizing(null);
    }
  };
  const [ankiOpen, setAnkiOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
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
        <Setting label={t("newPerDay")} info={t("infoNewPerDay")}>
          <Stepper label={t("newPerDay")} value={settings.newSegmentsPerDay} min={1} max={30} onChange={(newSegmentsPerDay) => actions.updateSettings({ newSegmentsPerDay })} />
        </Setting>
        <Setting label={t("retention")} info={t("infoRetention")}>
          <select value={settings.desiredRetention} onChange={(e) => actions.updateSettings({ desiredRetention: Number(e.target.value) })} aria-label={t("retention")} style={{ border: "none", background: "transparent", fontWeight: 600 }}>
            {retentions.map((r) => <option key={r} value={r}>{Math.round(r * 1000) / 10} %</option>)}
          </select>
        </Setting>
        <Setting label={t("fsrsAuto")} info={t("infoFsrsAuto", { n: AUTO_OPTIMIZE_EVERY })}>
          <Toggle on={settings.fsrsAutoOptimize} label={t("fsrsAuto")} onClick={() => void actions.updateSettings({ fsrsAutoOptimize: !settings.fsrsAutoOptimize })} />
        </Setting>
        <Setting label={t("reciteLinesDefault")} info={t("infoReciteLines")}>
          <Stepper label={t("reciteLinesDefault")} value={settings.reciteLines} min={MIN_RECITE_LINES} max={MAX_RECITE_LINES} onChange={(reciteLines) => actions.updateSettings({ reciteLines })} />
        </Setting>
        <Setting label={t("newBrake")} info={t("newBrakeHint")}>
          <select value={settings.newBrake} onChange={(e) => actions.updateSettings({ newBrake: Number(e.target.value) })} aria-label={t("newBrake")} style={{ border: "none", background: "transparent", fontWeight: 600 }}>
            {[...new Set([0, 50, 100, 150, 200, 300, settings.newBrake])].sort((a, b) => a - b).map((n) => (
              <option key={n} value={n}>{n === 0 ? t("newBrakeOff") : t("newBrakeValue", { n })}</option>
            ))}
          </select>
        </Setting>
        <Setting label={t("countRecitation")} info={t("countRecitationHint")}>
          <Toggle on={settings.countRecitation} label={t("countRecitation")} onClick={() => void actions.updateSettings({ countRecitation: !settings.countRecitation })} />
        </Setting>
        <Setting label={t("allStages")} info={t("infoAllStages")}>
          <Toggle on={settings.allStagesAtOnce} label={t("allStages")} onClick={async () => {
            const on = !settings.allStagesAtOnce;
            await actions.updateSettings({ allStagesAtOnce: on });
            showToast(on ? t("allStagesOn") : t("allStagesOff"));
          }} />
        </Setting>
      </div>

      {/* advanced: FSRS details, folded away so new users are not confused */}
      <div className="list">
        <button className="list-row" onClick={() => setAdvancedOpen(!advancedOpen)} aria-expanded={advancedOpen}>
          {t("sAdvanced")}
          <span className={`group-chevron${advancedOpen ? " open" : ""}`}><Icon name="chevron" size={18} /></span>
        </button>
        {advancedOpen && (
          <>
            <Setting label={t("fsrsParams")} info={t("infoFsrs")}>
              <button type="button" className="value-btn" onClick={openFsrs} aria-expanded={fsrsOpen} aria-label={`${t("fsrsParams")}: ${settings.fsrsParams ? t("fsrsOwn") : t("fsrsDefault")}`}>
                {settings.fsrsParams ? t("fsrsOwn") : t("fsrsDefault")}
                <span className={`group-chevron${fsrsOpen ? " open" : ""}`}><Icon name="chevron" size={16} /></span>
              </button>
            </Setting>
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
            <Setting label={t("fsrsOptimizeLabel")} info={t("infoFsrsOptimize", { min: MIN_OPTIMIZE_REVIEWS })}>
              <button type="button" className="btn soft small-btn" onClick={() => void optimize()} disabled={optimizing !== null} aria-busy={optimizing !== null}>
                {optimizing !== null ? <><span className="spinner" aria-hidden="true" />{t("fsrsOptimizing", { n: Math.round(optimizing * 100) })}</> : t("fsrsOptimize")}
              </button>
            </Setting>
            <Setting label={t("reschedule")} info={t("infoReschedule")}>
              <Toggle on={settings.rescheduleOnChange} label={t("reschedule")} onClick={() => void actions.updateSettings({ rescheduleOnChange: !settings.rescheduleOnChange })} />
            </Setting>
          </>
        )}
      </div>

      <div className="list">
        <Setting label={t("reminder")} info={t("infoReminder")}>
          <Toggle on={reminderOn} label={t("reminder")} onClick={() => void toggleReminder()} disabled={!remindersSupported} />
        </Setting>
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
      {!remindersSupported && <span className="tiny muted" style={{ marginTop: -8 }}>{t("reminderWebOnly")}</span>}

      <span className="label">{t("sAppearance")}</span>
      <div className="stack">
        <SegHead label={t("theme")} info={t("infoTheme")} />
        <Seg<Theme> label={t("theme")} value={ui.theme} onChange={(theme) => actions.updateUi({ theme })} options={[["auto", t("themeAuto")], ["light", t("themeLight")], ["dark", t("themeDark")]]} />
        <SegHead label={t("fontSize")} info={t("infoFontSize")} />
        <Seg<FontSize> label={t("fontSize")} value={ui.fontSize} onChange={(fontSize) => actions.updateUi({ fontSize })} options={[["s", "A"], ["m", "A+"], ["l", "A++"]]} />
        <SegHead label={t("language")} info={t("infoLanguage")} />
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
      <div className="list">
        <Setting label={t("backupSave")} info={t("infoBackup")}>
          <button type="button" className="icon-btn small" disabled={busy} onClick={() => share(() => actions.backup(), `BibleZ-Backup-${stamp}.json`, t("backupSave"))} aria-label={t("backupSave")}>
            <Icon name="download" size={20} />
          </button>
        </Setting>
        <button className="list-row" onClick={() => fileInput.current?.click()}>
          {t("backupRestore")}
          <Icon name="chevron" size={18} />
        </button>
      </div>
      <input ref={fileInput} type="file" accept="application/json,.json" className="visually-hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void restore(f); e.target.value = ""; }} />

      {/* Anki: only for those who use it, folded away */}
      <div className="list">
        <button className="list-row" onClick={() => setAnkiOpen(!ankiOpen)} aria-expanded={ankiOpen}>
          {t("ankiSection")}
          <span className={`group-chevron${ankiOpen ? " open" : ""}`}><Icon name="chevron" size={18} /></span>
        </button>
      </div>
      {ankiOpen && (
        <>
          <span className="tiny muted" style={{ marginTop: -8, lineHeight: 1.5 }}>{t("ankiSectionHint")}</span>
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
        </>
      )}
      {/* outside the folded part: the import can also be started from elsewhere (and by the E2E) */}
      <input ref={ankiInput} type="file" accept=".apkg,.colpkg,application/octet-stream,application/zip" className="visually-hidden" aria-label={t("ankiImportButton")}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void importAnki(f); e.target.value = ""; }} />

      <span className="label">{t("sBibleserver")}</span>
      <div className="list">
        {(["de", "en"] as const).map((lang) => {
          const label = t(lang === "de" ? "bibleserverDe" : "bibleserverEn");
          return (
            <Setting key={lang} label={label} info={t("infoBibleserver")}>
              <select value={ui.bibleserver?.[lang] ?? DEFAULT_BIBLESERVER[lang]} aria-label={label}
                onChange={(e) => void actions.updateUi({ bibleserver: { ...ui.bibleserver, [lang]: e.target.value } })}
                style={{ border: "none", background: "transparent", fontWeight: 600, maxWidth: "55%" }}>
                {BIBLESERVER_TRANSLATIONS.filter((x) => x.language === lang).map((x) => <option key={x.code} value={x.code}>{x.code} · {x.name}</option>)}
              </select>
            </Setting>
          );
        })}
      </div>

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
