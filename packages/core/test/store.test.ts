import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import {
  applyReview, createCollection, deleteCollection, initSchema, isEmpty, loadMeta, loadSettings, loadSnapshot, makeBackup,
  parseBackup, restoreBackup, saveCards, saveCollection, saveMeta, saveReview, saveSettings, SAMPLES, DEFAULT_SETTINGS, sqlJsDriver,
  SCHEMA_VERSION, saveReciteLines, saveCollectionGroup, SHORT_GROUP, type SqlDriver,
} from "../src";

async function driver(): Promise<SqlDriver> {
  const SQL = await initSqlJs();
  const db = sqlJsDriver(new SQL.Database());
  await initSchema(db);
  return db;
}

describe("SQLite store", () => {
  it("round-trips collections, cards, reviews and settings", async () => {
    const db = await driver();
    expect(await isEmpty(db)).toBe(true);
    const created = createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses });
    await saveCollection(db, created);
    expect(await isEmpty(db)).toBe(false);
    let snap = await loadSnapshot(db);
    expect(snap.segments).toHaveLength(created.segments.length);
    expect(snap.cards).toHaveLength(created.cards.length);
    const res = applyReview(snap, snap.cards.find((c) => c.stage === 1)!.id, "good", Date.now(), 1200);
    await saveReview(db, res.review, res.changedCards);
    await saveSettings(db, { ...DEFAULT_SETTINGS, newSegmentsPerDay: 3 });
    snap = await loadSnapshot(db);
    expect(snap.reviews).toHaveLength(1);
    expect(snap.reviews[0]!.durationMs).toBe(1200);
    expect((await loadSettings(db)).newSegmentsPerDay).toBe(3);

    const backup = parseBackup(JSON.stringify(makeBackup(snap, await loadSettings(db))));
    await deleteCollection(db, created.collection.id);
    expect((await loadSnapshot(db)).collections).toHaveLength(0);
    await restoreBackup(db, backup);
    const restored = await loadSnapshot(db);
    expect(restored.cards).toHaveLength(snap.cards.length);
    expect(restored.reviews).toEqual(snap.reviews);
  });

  it("stores and changes a collection's chunks on stage 3", async () => {
    const db = await driver();
    const created = createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses, reciteLines: 3 });
    await saveCollection(db, created);
    const res = applyReview(await loadSnapshot(db), created.cards[0]!.id, "good", Date.now(), 100);
    await saveReview(db, res.review, res.changedCards);
    expect((await loadSnapshot(db)).collections[0]!.reciteLines).toBe(3);
    await saveReciteLines(db, created.collection.id, 1);
    const snap = await loadSnapshot(db);
    expect(snap.collections[0]!.reciteLines).toBe(1);
    expect(snap.reviews).toHaveLength(1); // an UPDATE, nothing cascaded
    // older rows without the column value read as "not set" (default 2)
    await db.run("UPDATE collection SET recite_lines = NULL");
    expect((await loadSnapshot(db)).collections[0]!.reciteLines).toBeUndefined();
  });

  it("moves a collection into a group and out again without touching its reviews", async () => {
    const db = await driver();
    const created = createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses });
    await saveCollection(db, created);
    const res = applyReview(await loadSnapshot(db), created.cards[0]!.id, "good", Date.now(), 100);
    await saveReview(db, res.review, res.changedCards);
    expect((await loadSnapshot(db)).collections[0]!.group).toBeNull();
    await saveCollectionGroup(db, created.collection.id, SHORT_GROUP);
    expect((await loadSnapshot(db)).collections[0]!.group).toBe(SHORT_GROUP);
    await saveCollectionGroup(db, created.collection.id, null);
    const snap = await loadSnapshot(db);
    expect(snap.collections[0]!.group).toBeNull();
    expect(snap.reviews).toHaveLength(1);
  });

  it("stores how a review was answered", async () => {
    const db = await driver();
    const created = createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses });
    await saveCollection(db, created);
    const snap = await loadSnapshot(db);
    const [a, b] = snap.cards.filter((c) => c.stage === 1);
    const first = applyReview(snap, a!.id, "good", 1000, 500);
    const second = applyReview(snap, b!.id, "again", 2000, 800, DEFAULT_SETTINGS, "recite-voice");
    expect(first.review.answerMode).toBe("reveal");
    await saveReview(db, first.review, first.changedCards);
    await saveReview(db, second.review, second.changedCards);
    expect((await loadSnapshot(db)).reviews.map((r) => r.answerMode)).toEqual(["reveal", "recite-voice"]);
  });

  it("adds answer_mode to a v3 database and reads old rows as reveal", async () => {
    const SQL = await initSqlJs();
    const db = sqlJsDriver(new SQL.Database());
    await initSchema(db);
    const created = createCollection({ title: "x", verses: SAMPLES[0]!.verses });
    await saveCollection(db, created);
    // rebuild the review table as schema v3 had it (no answer_mode)
    await db.run("DROP TABLE review");
    await db.run("CREATE TABLE review (id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES card(id) ON DELETE CASCADE, reviewed_at INTEGER NOT NULL, rating TEXT NOT NULL, duration_ms INTEGER NOT NULL)");
    await db.run("INSERT INTO review VALUES ('old', ?, 1, 'good', 10)", [created.cards[0]!.id]);
    await initSchema(db);
    const snap = await loadSnapshot(db);
    expect(snap.reviews).toEqual([{ id: "old", cardId: created.cards[0]!.id, reviewedAt: 1, rating: "good", durationMs: 10, answerMode: "reveal" }]);
    expect(await db.all("SELECT value FROM meta WHERE key = 'schema_version'")).toEqual([{ value: String(SCHEMA_VERSION) }]);
  });

  it("reads backups written before answer modes existed", async () => {
    const snap = await loadSnapshot(await driver());
    snap.reviews = [{ id: "r", cardId: "c", reviewedAt: 1, rating: "good", durationMs: 1 } as never];
    const backup = parseBackup(JSON.stringify(makeBackup(snap, DEFAULT_SETTINGS)));
    expect(backup.snapshot.reviews[0]!.answerMode).toBe("reveal");
  });

  it("keeps a card's reviews when the card is saved again (unlock, rest, help)", async () => {
    const SQL = await initSqlJs();
    const db = sqlJsDriver(new SQL.Database());
    await initSchema(db);
    const created = createCollection({ title: "x", verses: SAMPLES[0]!.verses });
    await saveCollection(db, created);
    const [c1, c2] = [created.cards[0]!, created.cards[1]!];
    await saveReview(db, { id: "r1", cardId: c1.id, reviewedAt: 1, rating: "good", durationMs: 1, answerMode: "reveal" });
    await saveReview(db, { id: "r2", cardId: c1.id, reviewedAt: 2, rating: "good", durationMs: 1, answerMode: "reveal" }, [{ ...c1, retiredAt: 3 }, { ...c2, unlockedAt: 4 }]);
    await saveCards(db, [{ ...c1, retiredAt: null, helpSince: 5 }]);
    const snap = await loadSnapshot(db);
    expect(snap.reviews.map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(snap.cards.find((k) => k.id === c1.id)).toMatchObject({ retiredAt: null, helpSince: 5 });
    expect(snap.cards.find((k) => k.id === c2.id)?.unlockedAt).toBe(4);
    expect(snap.cards).toHaveLength(created.cards.length);
  });

  it("rolls a batch back completely when one statement fails", async () => {
    const db = await driver();
    const created = createCollection({ title: "Joh 3,16", verses: SAMPLES[0]!.verses });
    await saveCollection(db, created);
    // the same collection again violates the primary key in the first statement…
    await expect(saveCollection(db, created)).rejects.toThrow();
    // …and nothing of the second attempt is left behind
    expect((await loadSnapshot(db)).segments).toHaveLength(created.segments.length);
  });

  it("stores arbitrary meta values with defaults", async () => {
    const db = await driver();
    expect(await loadMeta(db, "ui", { theme: "auto", lang: "de" })).toEqual({ theme: "auto", lang: "de" });
    await saveMeta(db, "ui", { theme: "dark" });
    expect(await loadMeta(db, "ui", { theme: "auto", lang: "de" })).toEqual({ theme: "dark", lang: "de" });
  });

  it("rejects foreign files as backup", () => {
    expect(() => parseBackup('{"hello":1}')).toThrow("invalid_backup");
  });
});

describe("schema migration", () => {
  it("adds anki_notetype_id to a version-1 database and keeps its data", async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    raw.run("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    raw.run("CREATE TABLE collection (id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL, translation TEXT, source TEXT NOT NULL, learn_reference INTEGER NOT NULL, created_at INTEGER NOT NULL, anki_deck_id INTEGER NOT NULL)");
    raw.run("INSERT INTO collection VALUES ('c1', 'Alt', 'verse', NULL, 'custom', 1, 1, 2)");
    const db = sqlJsDriver(raw);
    await initSchema(db);
    const snap = await loadSnapshot(db);
    expect(snap.collections).toEqual([expect.objectContaining({ id: "c1", title: "Alt", ankiNotetypeId: null })]);
    const created = createCollection({ title: "Neu", verses: SAMPLES[0]!.verses });
    created.collection.ankiNotetypeId = 1234;
    await saveCollection(db, created);
    expect((await loadSnapshot(db)).collections.find((c) => c.title === "Neu")?.ankiNotetypeId).toBe(1234);
    await initSchema(db); // idempotent
  });

  it("adds card.help_since to a version-2 database and keeps its cards", async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    raw.run("CREATE TABLE card (id TEXT PRIMARY KEY, segment_id TEXT NOT NULL, stage INTEGER NOT NULL, anki_card_id INTEGER NOT NULL, unlocked_at INTEGER, retired_at INTEGER)");
    raw.run("INSERT INTO card VALUES ('k1', 's1', 2, 99, 5, NULL)");
    const db = sqlJsDriver(raw);
    await initSchema(db);
    const rows = await db.all<{ id: string; help_since: number | null }>("SELECT id, help_since FROM card");
    expect(rows).toEqual([{ id: "k1", help_since: null }]);
    await saveCards(db, [{ id: "k1", segmentId: "s1", stage: 2, ankiCardId: 99, unlockedAt: 5, retiredAt: null, helpSince: 77 }]);
    expect(await db.all("SELECT help_since FROM card")).toEqual([{ help_since: 77 }]);
    await initSchema(db); // idempotent
  });
});
