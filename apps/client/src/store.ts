// App state. The database (native SQLite on the phone, sql.js + IndexedDB on
// the web, see db.ts) is the source of truth; the in-memory snapshot mirrors it
// so the UI stays fast. Components subscribe via useApp().

import { useSyncExternalStore } from "react";
import {
  type CollectionOrder,
  applyRecitation, applyReview, saveUndo, undoReview, applyStageMode, deleteSimilarPair, saveReciteLines, saveReviews, saveSimilarPair, clampReciteLines, createCollection, DEFAULT_SETTINGS, deleteCollection, exportApkg, loadMeta, loadSettings, loadSnapshot,
  ankiNotetypeLayouts, importAnkiPackage, makeBackup, saveAnkiNotetypes, parseBackup, reactivate, restoreBackup, saveCards, saveCollection, saveCollectionGroup, saveImport, saveMeta,
  saveReview, saveSettings, changeSettings, optimizeFsrs, resetCollection, saveSplit, saveUndoSplit, scheduledReviews, splitSegment, undoSplit, type SplitUndo, AUTO_OPTIMIZE_EVERY, type OptimizeResult, type AnkiImportResult, type AnswerMode, type RecitationMark, type RecitationResult, type SimilarPair, type Card, type NewCollectionInput, type Rating, type ReviewResult, type Settings, type Snapshot, type SqlDriver,
} from "@biblez/core";
import type { RemoteImpulses } from "./impulses";
import { getSqlJs, openDatabase, type DbKind } from "./db";
import type { ProfileList } from "./profiles";
import type { AnkiExportRequest, AnkiExportResponse } from "./ankiExport.worker";
import type { OptimizeRequest, OptimizeResponse } from "./fsrsOptimize.worker";

/** Runs the Anki export in a module worker; rejects if the worker can't start or crashes. */
function exportInWorker(req: AnkiExportRequest): Promise<AnkiExportResponse> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./ankiExport.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<AnkiExportResponse>) => { worker.terminate(); resolve(e.data); };
    worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || "worker error")); };
    worker.onmessageerror = () => { worker.terminate(); reject(new Error("worker message error")); };
    worker.postMessage(req);
  });
}

/** Fits FSRS parameters in a module worker; falls back to the main thread if workers are unavailable. */
function optimizeInWorker(req: OptimizeRequest, onProgress?: (fraction: number) => void): Promise<OptimizeResult> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./fsrsOptimize.worker.ts", import.meta.url), { type: "module" });
    } catch {
      // let a spinner paint before the main thread is busy
      setTimeout(() => {
        try {
          resolve(optimizeFsrs(req.reviews, { current: req.current }));
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)));
        }
      }, 50);
      return;
    }
    worker.onmessage = (e: MessageEvent<OptimizeResponse>) => {
      const msg = e.data;
      if (msg.kind === "progress") return onProgress?.(msg.fraction);
      worker.terminate();
      if (msg.kind === "done") resolve(msg.result);
      else reject(new Error(msg.error));
    };
    worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || "worker error")); };
    worker.onmessageerror = () => { worker.terminate(); reject(new Error("worker message error")); };
    worker.postMessage(req);
  });
}

export type Theme = "auto" | "light" | "dark";
export type FontSize = "s" | "m" | "l";
export type Lang = "de" | "en";

export interface ReminderPrefs {
  enabled: boolean;
  hour: number;
  minute: number;
  /** The suggestion on the "done" screen was dismissed or accepted. */
  suggested: boolean;
}

export interface UiPrefs {
  onboarded: boolean;
  theme: Theme;
  fontSize: FontSize;
  lang: Lang;
  /** Last translation chosen when adding a passage. */
  translation?: string;
  reminder: ReminderPrefs;
  /** Order of the verse list. */
  verseOrder?: CollectionOrder;
  /** Favourite Bibleserver translation per language (code, e.g. "NeÜ"); default DEFAULT_BIBLESERVER. */
  bibleserver?: Partial<Record<Lang, string>>;
}

export interface AccountUser {
  id: string;
  username: string;
  displayName: string;
  role: "admin" | "groupadmin" | "member";
}

/**
 * The optional account (for sync and community features later). Stored in the
 * meta table, not in backups: the token stays on this device.
 */
export interface AccountState {
  /** last server and user name used (kept after signing out) */
  server: string;
  username: string;
  session: { token: string; user: AccountUser; signedInAt: number; checkedAt: number } | null;
  /** the server ended the session (access reset or account disabled) */
  endedByServer?: boolean;
}

/**
 * Sync with the account (only while signed in). "choice": both the account and this
 * device have learning data; the person decides how to combine them.
 */
export interface SyncUi {
  status: "off" | "choice" | "idle" | "syncing" | "error";
  lastSyncAt: number | null;
  /** error code (accErr.*) of the last attempt */
  error?: string;
  /** rows sent + received so far by the running sync (shown on long syncs, e.g. the first one) */
  progress?: number;
}

export const SYNC_OFF: SyncUi = { status: "off", lastSyncAt: null };

export const NO_ACCOUNT: AccountState = { server: "", username: "", session: null };

export interface AppState {
  ready: boolean;
  error: string | null;
  dbKind: DbKind | null;
  snapshot: Snapshot;
  settings: Settings;
  ui: UiPrefs;
  account: AccountState;
  sync: SyncUi;
  /** impulses of the day from the church's server (only with an account; meta table, not in backups) */
  impulses: RemoteImpulses | null;
  /** The profiles on this device (profiles.ts) and the one open; null = not chosen yet. */
  profiles: ProfileList | null;
  profileId: string | null;
  /** More than one profile and none chosen yet: the app asks "Who is learning?". */
  choosingProfile: boolean;
  /** Bumped on every change so React re-renders. */
  version: number;
}

function defaultLang(): Lang {
  return typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("de") ? "de" : "en";
}

const DEFAULT_UI: UiPrefs = {
  onboarded: false,
  theme: "auto",
  fontSize: "m",
  lang: defaultLang(),
  reminder: { enabled: false, hour: 19, minute: 0, suggested: false },
};

let driver: SqlDriver | null = null;
let flushDb: () => Promise<void> = async () => undefined;
let state: AppState = {
  ready: false,
  error: null,
  dbKind: null,
  snapshot: { collections: [], segments: [], cards: [], reviews: [], similarPairs: [] },
  settings: { ...DEFAULT_SETTINGS },
  ui: DEFAULT_UI,
  account: NO_ACCOUNT,
  sync: SYNC_OFF,
  impulses: null,
  profiles: null,
  profileId: null,
  choosingProfile: false,
  version: 0,
};

const listeners = new Set<() => void>();
const changeHooks = new Set<(s: AppState) => void>();

function emit(patch: Partial<AppState>, notifyHooks = true) {
  state = { ...state, ...patch, version: state.version + 1 };
  listeners.forEach((l) => l());
  if (notifyHooks) changeHooks.forEach((h) => h(state));
}

/** Called after data or preference changes (used to reschedule reminders). */
export function onDataChange(hook: (s: AppState) => void): () => void {
  changeHooks.add(hook);
  return () => changeHooks.delete(hook);
}

function db(): SqlDriver {
  if (!driver) throw new Error("store not ready");
  return driver;
}

const cloneSnapshot = (s: Snapshot): Snapshot => ({
  collections: s.collections.map((c) => ({ ...c })),
  segments: s.segments.map((x) => ({ ...x })),
  cards: s.cards.map((k) => ({ ...k })),
  reviews: [...s.reviews],
  similarPairs: s.similarPairs.map((p) => ({ ...p })),
});

/** Reloads everything from the database (after bulk changes or an error). */
async function reload(notifyHooks = true) {
  emit({ snapshot: await loadSnapshot(db()), settings: await loadSettings(db()) }, notifyHooks);
}

/** For the sync module (sync.ts): the database and a reload after rows came in. */
export function database(): SqlDriver {
  return db();
}
export const reloadData = () => reload();

/** Before a profile is opened: the list, and whether to ask who is learning. */
export function showProfiles(profiles: ProfileList, choosing: boolean) {
  emit({ profiles, choosingProfile: choosing, ready: choosing ? true : state.ready }, false);
}

export async function initStore(profileId?: string): Promise<void> {
  try {
    emit({ choosingProfile: false, ready: false, profileId: profileId ?? null }, false);
    const opened = await openDatabase(profileId);
    driver = opened.driver;
    flushDb = opened.flush;
    const stored = await loadMeta<Partial<UiPrefs>>(driver, "ui", {});
    const ui: UiPrefs = { ...DEFAULT_UI, ...stored, reminder: { ...DEFAULT_UI.reminder, ...(stored.reminder ?? {}) } };
    const account = { ...NO_ACCOUNT, ...(await loadMeta<Partial<AccountState>>(driver, "account", {})) };
    const impulses = await loadMeta<RemoteImpulses | null>(driver, "impulses", null);
    emit({ ready: true, dbKind: opened.kind, snapshot: await loadSnapshot(driver), settings: await loadSettings(driver), ui, account, impulses });
    // after the first screen is up
    setTimeout(autoOptimize, 3000);
  } catch (e) {
    emit({ ready: true, error: String(e) });
  }
}

let optimizing = false;

/**
 * Automatic optimisation: once AUTO_OPTIMIZE_EVERY reviews came in since the last one.
 * Runs at start (not in the middle of a study session, where new parameters would
 * move the due cards around).
 */
function autoOptimize() {
  const { settings, snapshot } = state;
  if (!settings.fsrsAutoOptimize || optimizing) return;
  if (snapshot.reviews.length - settings.fsrsOptimizedReviews < AUTO_OPTIMIZE_EVERY) return;
  void actions.optimizeFsrs().catch((e: unknown) => console.warn("FSRS optimisation failed", e));
}

export const actions = {
  async addCollection(input: NewCollectionInput): Promise<string> {
    const created = createCollection(input, Date.now(), state.settings);
    await saveCollection(db(), created);
    const snapshot = cloneSnapshot(state.snapshot);
    snapshot.collections.push(created.collection);
    snapshot.segments.push(...created.segments);
    snapshot.cards.push(...created.cards);
    emit({ snapshot });
    return created.collection.id;
  },

  async review(cardId: string, rating: Rating, durationMs: number, answerMode: AnswerMode = "reveal"): Promise<ReviewResult> {
    const snapshot = cloneSnapshot(state.snapshot);
    const result = applyReview(snapshot, cardId, rating, Date.now(), durationMs, state.settings, answerMode);
    try {
      await saveReview(db(), result.review, result.changedCards);
    } catch (e) {
      await reload();
      throw e;
    }
    emit({ snapshot });
    return result;
  },

  /**
   * Takes back a review (wrong rating): the row stays (append-only) and gets
   * an undo marker; the cards it changed get their earlier state back.
   */
  async undoReview(reviewId: string, previousCards: Card[]) {
    const snapshot = cloneSnapshot(state.snapshot);
    const restored = undoReview(snapshot, reviewId, previousCards);
    try {
      await saveUndo(db(), reviewId, restored);
    } catch (e) {
      await reload();
      throw e;
    }
    emit({ snapshot });
  },

  /** Recitation (partner): one review per due chunk, stored in one transaction. */
  async recite(marks: RecitationMark[], answerMode: AnswerMode, durationMs: number): Promise<RecitationResult> {
    const snapshot = cloneSnapshot(state.snapshot);
    const result = applyRecitation(snapshot, marks, answerMode, Date.now(), durationMs, state.settings);
    try {
      await saveReviews(db(), result.reviews, result.changedCards);
    } catch (e) {
      await reload();
      throw e;
    }
    emit({ snapshot });
    return result;
  },

  /** Chunks on stage 3 for one collection (the next Anki export updates its notes). */
  async setCollectionGroup(collectionId: string, group: string | null) {
    await saveCollectionGroup(db(), collectionId, group);
    const snapshot = cloneSnapshot(state.snapshot);
    const c = snapshot.collections.find((x) => x.id === collectionId);
    if (c) c.group = group;
    emit({ snapshot });
  },

  async setReciteLines(collectionId: string, lines: number) {
    const value = clampReciteLines(lines);
    await saveReciteLines(db(), collectionId, value);
    const snapshot = cloneSnapshot(state.snapshot);
    const c = snapshot.collections.find((x) => x.id === collectionId);
    if (c) c.reciteLines = value;
    emit({ snapshot });
  },

  async saveSimilarPair(pair: SimilarPair) {
    await saveSimilarPair(db(), pair);
    const snapshot = cloneSnapshot(state.snapshot);
    const i = snapshot.similarPairs.findIndex((p) => p.id === pair.id);
    if (i >= 0) snapshot.similarPairs[i] = { ...pair };
    else snapshot.similarPairs.push({ ...pair });
    emit({ snapshot });
  },

  async deleteSimilarPair(id: string) {
    await deleteSimilarPair(db(), id);
    const snapshot = cloneSnapshot(state.snapshot);
    snapshot.similarPairs = snapshot.similarPairs.filter((p) => p.id !== id);
    emit({ snapshot });
  },

  /** Brings a resting stage back as help (due right away, rests again once it sits). */
  async reactivate(card: Card) {
    // Only this card changes: update it in memory instead of reloading the whole
    // database (slow with a large imported review history).
    const snapshot = cloneSnapshot(state.snapshot);
    const target = snapshot.cards.find((c) => c.id === card.id);
    if (!target) return;
    reactivate(target, Date.now());
    try {
      await saveCards(db(), [target]);
    } catch (e) {
      await reload();
      throw e;
    }
    emit({ snapshot });
  },

  /** Starts a collection over (like Anki's "Forget"): reviews stay, the schedule starts anew. */
  async resetCollection(id: string) {
    const snapshot = cloneSnapshot(state.snapshot);
    const changed = resetCollection(snapshot, id, Date.now(), state.settings);
    try {
      await saveCards(db(), changed);
    } catch (e) {
      await reload();
      throw e;
    }
    emit({ snapshot });
  },

  /** Splits a chunk before word `wordIndex` (both parts keep the stage). Null if nothing to split. */
  async splitSegment(segmentId: string, wordIndex: number): Promise<SplitUndo | null> {
    const snapshot = cloneSnapshot(state.snapshot);
    const result = splitSegment(snapshot, segmentId, wordIndex, Date.now());
    if (!result) return null;
    try {
      await saveSplit(db(), result.segments, result.cards);
    } catch (e) {
      await reload();
      throw e;
    }
    emit({ snapshot });
    return result.undo;
  },

  /** Takes back a split; false once the new chunk was studied or the chunks changed (see undoSplit). */
  async undoSplit(undo: SplitUndo): Promise<boolean> {
    const snapshot = cloneSnapshot(state.snapshot);
    const result = undoSplit(snapshot, undo);
    if (!result) return false;
    try {
      if (!(await saveUndoSplit(db(), result.segments, result.segmentId, result.cardIds))) return false;
    } catch (e) {
      await reload();
      throw e;
    }
    emit({ snapshot });
    return true;
  },

  async deleteCollection(id: string) {
    await deleteCollection(db(), id);
    await reload();
  },

  /** Changing the stage mode also (re)activates or rests existing stages, stored atomically. */
  async updateSettings(patch: Partial<Settings>) {
    // new retention / FSRS parameters keep the due dates unless "reschedule cards" is on (like Anki)
    const settings = changeSettings(state.settings, patch, Date.now());
    if (settings.allStagesAtOnce === state.settings.allStagesAtOnce) {
      await saveSettings(db(), settings);
      return emit({ settings });
    }
    const snapshot = cloneSnapshot(state.snapshot);
    const changed = applyStageMode(snapshot, settings, Date.now());
    try {
      await saveSettings(db(), settings, changed);
    } catch (e) {
      await reload();
      throw e;
    }
    emit({ settings, snapshot });
  },

  async updateUi(patch: Partial<UiPrefs>) {
    const ui = { ...state.ui, ...patch };
    await saveMeta(db(), "ui", ui);
    emit({ ui });
  },

  async setAccount(account: AccountState) {
    await saveMeta(db(), "account", account);
    emit({ account }, false);
  },

  /** The church's impulses of the day (null: none, e.g. after signing out). */
  async setImpulses(impulses: RemoteImpulses | null) {
    if (impulses) await saveMeta(db(), "impulses", impulses);
    else await db().run("DELETE FROM meta WHERE key = 'impulses'");
    emit({ impulses }, false);
  },

  /**
   * Fits personal FSRS parameters to the review history (like Anki's "Optimize").
   * They are only taken when they predict the history better than the current ones.
   */
  async optimizeFsrs(onProgress?: (fraction: number) => void): Promise<OptimizeResult> {
    if (optimizing) throw new Error("already optimizing");
    optimizing = true;
    try {
      // reviews from before a reset do not belong to the card's current history
      const reviews = scheduledReviews(state.snapshot);
      const result = await optimizeInWorker({ reviews, current: state.settings.fsrsParams }, onProgress);
      const patch: Partial<Settings> = { fsrsOptimizedReviews: state.snapshot.reviews.length };
      if (result.improved && result.params) patch.fsrsParams = result.params;
      await actions.updateSettings(patch);
      return result;
    } finally {
      optimizing = false;
    }
  },

  /** After a profile was added, renamed or removed (profiles.ts stores it). */
  setProfiles(profiles: ProfileList) {
    emit({ profiles }); // hooks: the reminder title names the profile once there are several
  },

  setSync(patch: Partial<SyncUi>) {
    emit({ sync: { ...state.sync, ...patch } }, false);
  },

  /** Builds the .apkg in a Web Worker so the UI stays responsive; falls back to the main thread. */
  async exportAnki(): Promise<{ blob: Blob; notes: number; reviews: number }> {
    const toBlob = (bytes: Uint8Array) => new Blob([bytes as BlobPart], { type: "application/octet-stream" });
    let worked: AnkiExportResponse | null = null;
    try {
      worked = await exportInWorker({ snapshot: state.snapshot, settings: state.settings });
    } catch (e) {
      console.warn("Anki export worker unavailable, exporting on the main thread", e);
    }
    if (worked?.ok) return { blob: toBlob(worked.bytes), notes: worked.notes, reviews: worked.reviews };
    if (worked && !worked.ok) throw new Error(worked.error);
    // let the spinner paint before the main thread is blocked
    await new Promise((r) => setTimeout(r, 50));
    const res = exportApkg(await getSqlJs(), state.snapshot, { settings: state.settings });
    return { blob: toBlob(res.bytes), notes: res.noteCount, reviews: res.reviewCount };
  },

  backup(): Blob {
    return new Blob([JSON.stringify(makeBackup(state.snapshot, state.settings))], { type: "application/json" });
  },

  async restore(json: string) {
    await restoreBackup(db(), parseBackup(json));
    await reload();
  },

  /** Reads an Anki export; nothing is stored yet (see commitAnkiImport). */
  async prepareAnkiImport(bytes: Uint8Array): Promise<AnkiImportResult> {
    // chunk notes, reference notes and the simple notes collections were converted from
    const existingGuids = new Set([
      ...state.snapshot.segments.map((s) => s.ankiGuid),
      ...state.snapshot.collections.flatMap((c) => [c.ankiRefGuid, c.ankiSourceGuid].filter((g): g is string => !!g)),
    ]);
    const SQL = await getSqlJs();
    // remember the exact shape of the user's note types right away: this also repairs
    // collections imported before (their export then matches Anki's note type again)
    const layouts = ankiNotetypeLayouts(SQL, bytes);
    if (layouts.length) {
      await saveAnkiNotetypes(db(), layouts);
      await reload();
    }
    return importAnkiPackage(SQL, bytes, { existingGuids, settings: state.settings });
  },

  /**
   * Stores the import; Anki's personal FSRS parameters (if any) become the scheduling
   * settings for all cards (history cleared): the imported cards' due dates came from them.
   */
  async commitAnkiImport(result: AnkiImportResult) {
    await saveImport(db(), result.created, result.reviews, result.notetypes);
    const fsrs = result.report.fsrs;
    if (fsrs) await saveSettings(db(), { ...state.settings, fsrsParams: fsrs.params, desiredRetention: fsrs.desiredRetention, schedulingHistory: [] });
    await reload();
  },

  /** Resolves when every change is stored durably (web: IndexedDB write finished). */
  flush: () => flushDb(),
};

export function useApp(): AppState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

export function getState(): AppState {
  return state;
}
