// SQLite persistence behind a tiny driver interface, so the same code runs on
// sql.js (web, tests) and the Capacitor SQLite plugin (iOS/Android).

import { collectionDeleteStatements, quietly, syncSchema } from "./sync";
import { emptySnapshot, type CreatedCollection, type Snapshot } from "./engine";
import { clampReciteLines, DEFAULT_SETTINGS, parseAnswerMode, type AnkiNotetypeLayout, type Card, type Collection, type Review, type Segment, type Settings, type SimilarPair } from "./model";

export type SqlValue = string | number | null;

export interface Statement {
  sql: string;
  params?: SqlValue[];
}

/**
 * Asynchronous so that native plugins (one bridge call per operation) fit.
 * `batch` runs all statements in one transaction: all or nothing.
 */
export interface SqlDriver {
  run(sql: string, params?: SqlValue[]): Promise<void>;
  all<T = Record<string, SqlValue>>(sql: string, params?: SqlValue[]): Promise<T[]>;
  batch(statements: Statement[]): Promise<void>;
}

const st = (sql: string, params: SqlValue[] = []): Statement => ({ sql, params });

export const SCHEMA_VERSION = 12;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS collection (id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL, translation TEXT, source TEXT NOT NULL, learn_reference INTEGER NOT NULL, created_at INTEGER NOT NULL, anki_deck_id INTEGER NOT NULL, anki_notetype_id INTEGER, recite_lines INTEGER, anki_ref_note_id INTEGER, anki_ref_guid TEXT, anki_source_guid TEXT, grp TEXT)`,
  `CREATE TABLE IF NOT EXISTS segment (id TEXT PRIMARY KEY, collection_id TEXT NOT NULL REFERENCES collection(id) ON DELETE CASCADE, position INTEGER NOT NULL, verse_number TEXT NOT NULL, part TEXT NOT NULL, text TEXT NOT NULL, anki_note_id INTEGER NOT NULL, anki_guid TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS card (id TEXT PRIMARY KEY, segment_id TEXT NOT NULL REFERENCES segment(id) ON DELETE CASCADE, stage INTEGER NOT NULL, anki_card_id INTEGER NOT NULL, unlocked_at INTEGER, retired_at INTEGER, help_since INTEGER, reset_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS review (id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES card(id) ON DELETE CASCADE, reviewed_at INTEGER NOT NULL, rating TEXT NOT NULL, duration_ms INTEGER NOT NULL, answer_mode TEXT NOT NULL DEFAULT 'reveal')`,
  // v5: easily confused passages with the learner's memory aid (not exported to Anki)
  `CREATE TABLE IF NOT EXISTS similar_pair (id TEXT PRIMARY KEY, segment_a_id TEXT NOT NULL REFERENCES segment(id) ON DELETE CASCADE, segment_b_id TEXT NOT NULL REFERENCES segment(id) ON DELETE CASCADE, note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ix_segment_collection ON segment(collection_id)`,
  `CREATE INDEX IF NOT EXISTS ix_card_segment ON card(segment_id)`,
  `CREATE INDEX IF NOT EXISTS ix_review_card ON review(card_id)`,
  // v7: undo. Reviews stay append-only: an undone review keeps its row and gets a marker here.
  `CREATE TABLE IF NOT EXISTS review_undo (review_id TEXT PRIMARY KEY REFERENCES review(id) ON DELETE CASCADE, undone_at INTEGER NOT NULL)`,
  // v9: shape of the user's Anki note types (JSON), so exports match them exactly
  `CREATE TABLE IF NOT EXISTS anki_notetype (id INTEGER PRIMARY KEY, layout TEXT NOT NULL)`,
  // v11: sync between devices – outbox of changed rows and the triggers that fill it (sync.ts)
  ...syncSchema(),
];

export async function initSchema(db: SqlDriver): Promise<void> {
  await db.run("PRAGMA foreign_keys = ON");
  await db.batch(SCHEMA.map((sql) => st(sql)));
  // v2: databases created by v1 lack collection.anki_notetype_id
  const columns = await db.all<{ name: string }>("PRAGMA table_info(collection)");
  const migrations: Statement[] = [];
  if (!columns.some((c) => c.name === "anki_notetype_id")) migrations.push(st("ALTER TABLE collection ADD COLUMN anki_notetype_id INTEGER"));
  // v6: collection.recite_lines (chunks on stage 3; NULL = the default of 2)
  if (!columns.some((c) => c.name === "recite_lines")) migrations.push(st("ALTER TABLE collection ADD COLUMN recite_lines INTEGER"));
  // v8: reference card ("Text → Stelle", card stage 0) and the simple Anki note a collection came from
  for (const [name, type] of [["anki_ref_note_id", "INTEGER"], ["anki_ref_guid", "TEXT"], ["anki_source_guid", "TEXT"]] as const) {
    if (!columns.some((c) => c.name === name)) migrations.push(st(`ALTER TABLE collection ADD COLUMN ${name} ${type}`));
  }
  // v10: collection.grp (group on the verse list, e.g. short collections from an Anki import)
  if (!columns.some((c) => c.name === "grp")) migrations.push(st("ALTER TABLE collection ADD COLUMN grp TEXT"));
  // v3: card.help_since (a resting stage brought back as help)
  const cardColumns = await db.all<{ name: string }>("PRAGMA table_info(card)");
  if (!cardColumns.some((c) => c.name === "help_since")) migrations.push(st("ALTER TABLE card ADD COLUMN help_since INTEGER"));
  // v12: card.reset_at (the collection was reset to start over)
  if (!cardColumns.some((c) => c.name === "reset_at")) migrations.push(st("ALTER TABLE card ADD COLUMN reset_at INTEGER"));
  // v4: review.answer_mode (all earlier reviews were "uncover and rate")
  const reviewColumns = await db.all<{ name: string }>("PRAGMA table_info(review)");
  if (!reviewColumns.some((c) => c.name === "answer_mode")) migrations.push(st("ALTER TABLE review ADD COLUMN answer_mode TEXT NOT NULL DEFAULT 'reveal'"));
  migrations.push(st("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)", [String(SCHEMA_VERSION)]));
  await db.batch(migrations);
}

type Row = Record<string, SqlValue>;
const num = (v: SqlValue | undefined) => Number(v);
const optNum = (v: SqlValue | undefined) => (v === null || v === undefined ? null : Number(v));
const optStr = (v: SqlValue | undefined) => (v === null || v === undefined ? null : String(v));

export async function loadSnapshot(db: SqlDriver): Promise<Snapshot> {
  const snap = emptySnapshot();
  const [collections, segments, cards, reviews, pairs, notetypes] = await Promise.all([
    db.all<Row>("SELECT * FROM collection ORDER BY created_at"),
    db.all<Row>("SELECT * FROM segment ORDER BY collection_id, position, id"),
    db.all<Row>("SELECT * FROM card"),
    db.all<Row>("SELECT * FROM review WHERE id NOT IN (SELECT review_id FROM review_undo) ORDER BY reviewed_at"),
    db.all<Row>("SELECT * FROM similar_pair ORDER BY created_at"),
    db.all<Row>("SELECT * FROM anki_notetype ORDER BY id"),
  ]);
  snap.collections = collections.map((r) => ({
    id: String(r.id), title: String(r.title), kind: r.kind === "verse" ? "verse" : "passage",
    translation: r.translation === null || r.translation === undefined ? null : String(r.translation), source: r.source === "bundled" ? "bundled" : "custom",
    learnReference: num(r.learn_reference) === 1, createdAt: num(r.created_at), ankiDeckId: num(r.anki_deck_id),
    ankiNotetypeId: optNum(r.anki_notetype_id), reciteLines: optNum(r.recite_lines) ?? undefined,
    ankiRefNoteId: optNum(r.anki_ref_note_id), ankiRefGuid: optStr(r.anki_ref_guid), ankiSourceGuid: optStr(r.anki_source_guid),
    group: optStr(r.grp),
  }));
  snap.segments = segments.map((r) => ({
    id: String(r.id), collectionId: String(r.collection_id), position: num(r.position), verseNumber: String(r.verse_number),
    part: String(r.part), text: String(r.text), ankiNoteId: num(r.anki_note_id), ankiGuid: String(r.anki_guid),
  }));
  snap.cards = cards.map((r) => ({
    id: String(r.id), segmentId: String(r.segment_id), stage: num(r.stage) as Card["stage"], ankiCardId: num(r.anki_card_id),
    unlockedAt: optNum(r.unlocked_at), retiredAt: optNum(r.retired_at), helpSince: optNum(r.help_since), resetAt: optNum(r.reset_at),
  }));
  snap.reviews = reviews.map((r) => ({
    id: String(r.id), cardId: String(r.card_id), reviewedAt: num(r.reviewed_at), rating: r.rating === "again" ? "again" : "good",
    durationMs: num(r.duration_ms), answerMode: parseAnswerMode(r.answer_mode),
  }));
  snap.similarPairs = pairs.map((r) => ({
    id: String(r.id), segmentAId: String(r.segment_a_id), segmentBId: String(r.segment_b_id), note: String(r.note ?? ""), createdAt: num(r.created_at),
  }));
  snap.ankiNotetypes = notetypes.flatMap((r) => {
    try {
      return [{ ...(JSON.parse(String(r.layout)) as AnkiNotetypeLayout), id: num(r.id) }];
    } catch {
      return [];
    }
  });
  return snap;
}

// Nothing references anki_notetype: UPDATE + INSERT OR IGNORE like everywhere else.
const notetypeStatements = (layouts: readonly AnkiNotetypeLayout[]): Statement[] =>
  layouts.flatMap((l) => [
    st("UPDATE anki_notetype SET layout = ? WHERE id = ?", [JSON.stringify(l), l.id]),
    st("INSERT OR IGNORE INTO anki_notetype (id, layout) VALUES (?, ?)", [l.id, JSON.stringify(l)]),
  ]);

/** Remembers the shape of the user's Anki note types (also repairs earlier imports). */
export async function saveAnkiNotetypes(db: SqlDriver, layouts: readonly AnkiNotetypeLayout[]): Promise<void> {
  if (layouts.length) await db.batch(notetypeStatements(layouts));
}

function collectionStatements(created: CreatedCollection): Statement[] {
  const c: Collection = created.collection;
  return [
    st("INSERT INTO collection (id, title, kind, translation, source, learn_reference, created_at, anki_deck_id, anki_notetype_id, recite_lines, anki_ref_note_id, anki_ref_guid, anki_source_guid, grp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [c.id, c.title, c.kind, c.translation, c.source, c.learnReference ? 1 : 0, c.createdAt, c.ankiDeckId, c.ankiNotetypeId ?? null, c.reciteLines ?? null,
        c.ankiRefNoteId ?? null, c.ankiRefGuid ?? null, c.ankiSourceGuid ?? null, c.group ?? null]),
    ...created.segments.map((s: Segment) =>
      st("INSERT INTO segment VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [s.id, s.collectionId, s.position, s.verseNumber, s.part, s.text, s.ankiNoteId, s.ankiGuid])),
    ...cardStatements(created.cards),
  ];
}

// Update, then insert if missing. Not "INSERT OR REPLACE": REPLACE deletes the
// old row first, and ON DELETE CASCADE would take the card's reviews with it.
const cardStatements = (cards: Card[]) =>
  cards.flatMap((k) => {
    const values = [k.segmentId, k.stage, k.ankiCardId, k.unlockedAt, k.retiredAt, k.helpSince ?? null, k.resetAt ?? null];
    return [
      st("UPDATE card SET segment_id = ?, stage = ?, anki_card_id = ?, unlocked_at = ?, retired_at = ?, help_since = ?, reset_at = ? WHERE id = ?", [...values, k.id]),
      st("INSERT OR IGNORE INTO card (id, segment_id, stage, anki_card_id, unlocked_at, retired_at, help_since, reset_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [k.id, ...values]),
    ];
  });
const reviewStatement = (r: Review) =>
  st("INSERT INTO review (id, card_id, reviewed_at, rating, duration_ms, answer_mode) VALUES (?, ?, ?, ?, ?, ?)",
    [r.id, r.cardId, r.reviewedAt, r.rating, r.durationMs, parseAnswerMode(r.answerMode)]);

// Nothing references similar_pair, but stay with UPDATE + INSERT OR IGNORE like everywhere else.
const pairStatements = (p: SimilarPair): Statement[] => [
  st("UPDATE similar_pair SET segment_a_id = ?, segment_b_id = ?, note = ? WHERE id = ?", [p.segmentAId, p.segmentBId, p.note, p.id]),
  st("INSERT OR IGNORE INTO similar_pair (id, segment_a_id, segment_b_id, note, created_at) VALUES (?, ?, ?, ?, ?)", [p.id, p.segmentAId, p.segmentBId, p.note, p.createdAt]),
];

export async function saveSimilarPair(db: SqlDriver, pair: SimilarPair): Promise<void> {
  await db.batch(pairStatements(pair));
}

export async function deleteSimilarPair(db: SqlDriver, id: string): Promise<void> {
  await db.batch([st("DELETE FROM similar_pair WHERE id = ?", [id])]);
}

export async function saveCollection(db: SqlDriver, created: CreatedCollection): Promise<void> {
  await db.batch(collectionStatements(created));
}

/** Changes a collection's chunks on stage 3 (UPDATE only: the collection row is referenced with ON DELETE CASCADE). */
export async function saveReciteLines(db: SqlDriver, collectionId: string, lines: number): Promise<void> {
  await db.batch([st("UPDATE collection SET recite_lines = ? WHERE id = ?", [clampReciteLines(lines), collectionId])]);
}

/** Moves a collection into a group or out of it (UPDATE only, see saveReciteLines). */
export async function saveCollectionGroup(db: SqlDriver, collectionId: string, group: string | null): Promise<void> {
  await db.batch([st("UPDATE collection SET grp = ? WHERE id = ?", [group, collectionId])]);
}

// Update, then insert if missing (segments are referenced with ON DELETE CASCADE).
const segmentStatements = (segments: readonly Segment[]): Statement[] =>
  segments.flatMap((s) => {
    const values = [s.collectionId, s.position, s.verseNumber, s.part, s.text, s.ankiNoteId, s.ankiGuid];
    return [
      st("UPDATE segment SET collection_id = ?, position = ?, verse_number = ?, part = ?, text = ?, anki_note_id = ?, anki_guid = ? WHERE id = ?", [...values, s.id]),
      st("INSERT OR IGNORE INTO segment (collection_id, position, verse_number, part, text, anki_note_id, anki_guid, id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [...values, s.id]),
    ];
  });

/** Stores a split chunk (see splitSegment): changed and new chunks with the new cards, atomically. */
export async function saveSplit(db: SqlDriver, segments: readonly Segment[], cards: Card[]): Promise<void> {
  await db.batch([...segmentStatements(segments), ...cardStatements(cards)]);
}

/**
 * Stores a split taken back (see undoSplit). The deletes are recorded for sync on purpose:
 * the server drops child rows only with their collection. Returns false and writes nothing
 * if a card of the chunk has a review in the database (also one taken back): reviews are
 * never deleted.
 */
export async function saveUndoSplit(db: SqlDriver, segments: readonly Segment[], segmentId: string, cardIds: readonly string[]): Promise<boolean> {
  const reviewed = await db.all<{ n: number }>("SELECT COUNT(*) AS n FROM review r JOIN card c ON c.id = r.card_id WHERE c.segment_id = ?", [segmentId]);
  if (Number(reviewed[0]?.n ?? 0) > 0) return false;
  await db.batch([
    ...segmentStatements(segments),
    ...cardIds.map((id) => st("DELETE FROM card WHERE id = ?", [id])),
    st("DELETE FROM segment WHERE id = ?", [segmentId]),
  ]);
  return true;
}

export async function saveCards(db: SqlDriver, cards: Card[]): Promise<void> {
  if (cards.length) await db.batch(cardStatements(cards));
}

/** Stores a review together with the cards it changed (unlock/retire) atomically. */
export async function saveReview(db: SqlDriver, r: Review, changedCards: Card[] = []): Promise<void> {
  await db.batch([reviewStatement(r), ...cardStatements(changedCards)]);
}

/**
 * Takes back a review: the row stays (append-only), a marker in review_undo
 * hides it from now on, and the cards it changed get their earlier state back.
 */
export async function saveUndo(db: SqlDriver, reviewId: string, restoredCards: Card[] = [], now: number = Date.now()): Promise<void> {
  await db.batch([st("INSERT OR IGNORE INTO review_undo (review_id, undone_at) VALUES (?, ?)", [reviewId, now]), ...cardStatements(restoredCards)]);
}

/** Stores several reviews (one recitation) and the cards they changed in one transaction. */
export async function saveReviews(db: SqlDriver, reviews: Review[], changedCards: Card[] = []): Promise<void> {
  if (reviews.length || changedCards.length) await db.batch([...reviews.map(reviewStatement), ...cardStatements(changedCards)]);
}

/** Stores imported collections, their review history and the Anki note types in one transaction. */
export async function saveImport(db: SqlDriver, created: CreatedCollection[], reviews: Review[], notetypes: readonly AnkiNotetypeLayout[] = []): Promise<void> {
  await db.batch([...created.flatMap(collectionStatements), ...reviews.map(reviewStatement), ...notetypeStatements(notetypes)]);
}

/**
 * Deletes a collection with its chunks, cards and reviews. For sync only the collection's
 * own deletion is recorded (one tombstone); its children go quietly.
 */
export async function deleteCollection(db: SqlDriver, collectionId: string): Promise<void> {
  const all = collectionDeleteStatements(collectionId);
  await db.batch([...quietly(all.slice(0, -1)), all[all.length - 1]!]);
}

export async function loadMeta<T>(db: SqlDriver, key: string, fallback: T): Promise<T> {
  const row = (await db.all<{ value: string }>("SELECT value FROM meta WHERE key = ?", [key]))[0];
  if (!row) return fallback;
  try {
    return { ...fallback, ...(JSON.parse(row.value) as Partial<T>) };
  } catch {
    return fallback;
  }
}

export async function saveMeta(db: SqlDriver, key: string, value: unknown): Promise<void> {
  await db.run("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", [key, JSON.stringify(value)]);
}

export const loadSettings = (db: SqlDriver): Promise<Settings> => loadMeta(db, "settings", { ...DEFAULT_SETTINGS });
/** Stores the settings, together with cards they changed (stage mode) in one transaction. */
export async function saveSettings(db: SqlDriver, settings: Settings, changedCards: Card[] = []): Promise<void> {
  await db.batch([st("INSERT OR REPLACE INTO meta (key, value) VALUES ('settings', ?)", [JSON.stringify(settings)]), ...cardStatements(changedCards)]);
}

// ------------------------------------------------------------------ backup

export interface Backup {
  format: "biblez-backup";
  version: 1;
  exportedAt: number;
  settings: Settings;
  snapshot: Snapshot;
}

export function makeBackup(snapshot: Snapshot, settings: Settings, now: number = Date.now()): Backup {
  return { format: "biblez-backup", version: 1, exportedAt: now, settings, snapshot };
}

export function parseBackup(json: string): Backup {
  const data = JSON.parse(json) as Partial<Backup>;
  if (data.format !== "biblez-backup" || data.version !== 1 || !data.snapshot) throw new Error("invalid_backup");
  // backups written before answer modes existed: every review was "reveal"
  data.snapshot.reviews = (data.snapshot.reviews ?? []).map((r) => ({ ...r, answerMode: parseAnswerMode(r.answerMode) }));
  // backups written before similar passages existed
  data.snapshot.similarPairs = data.snapshot.similarPairs ?? [];
  // backups written before Anki note types were kept
  data.snapshot.ankiNotetypes = data.snapshot.ankiNotetypes ?? [];
  return data as Backup;
}

/** Replaces all data with the backup's content (one transaction). */
export async function restoreBackup(db: SqlDriver, backup: Backup): Promise<void> {
  const snap = backup.snapshot;
  const segOf = new Map(snap.segments.map((s) => [s.id, s.collectionId]));
  const segmentIds = new Set(snap.segments.map((s) => s.id));
  // sync: every row deleted here is recorded; rows that come back with the backup turn
  // into updates again (the outbox keeps one entry per row), the rest stay tombstones
  await db.batch([
    st("DELETE FROM similar_pair"),
    st("DELETE FROM review_undo"),
    st("DELETE FROM review"),
    st("DELETE FROM card"),
    st("DELETE FROM segment"),
    st("DELETE FROM collection"),
    st("DELETE FROM anki_notetype"),
    ...notetypeStatements(snap.ankiNotetypes ?? []),
    ...snap.collections.flatMap((c) =>
      collectionStatements({
        collection: c,
        segments: snap.segments.filter((s) => s.collectionId === c.id),
        cards: snap.cards.filter((k) => segOf.get(k.segmentId) === c.id),
      })),
    ...snap.reviews.map(reviewStatement),
    ...(snap.similarPairs ?? []).filter((p) => segmentIds.has(p.segmentAId) && segmentIds.has(p.segmentBId)).flatMap(pairStatements),
    st("INSERT OR REPLACE INTO meta (key, value) VALUES ('settings', ?)", [JSON.stringify({ ...DEFAULT_SETTINGS, ...backup.settings })]),
  ]);
}

/** True when the database holds no collections (used for one-time migrations). */
export async function isEmpty(db: SqlDriver): Promise<boolean> {
  const rows = await db.all<{ n: number }>("SELECT COUNT(*) AS n FROM collection");
  return Number(rows[0]?.n ?? 0) === 0;
}
