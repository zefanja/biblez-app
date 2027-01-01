// Splitting a chunk after the fact: the first part keeps its cards and history, the
// second part is a new chunk (a new Anki note) on the same stage.
import { unzipSync } from "fflate";
import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import {
  applyReview, buildQueue, cardsOfSegment, collectionProgress, createCollection, emptySnapshot, exportApkg, importAnkiPackage, initSchema,
  isReferenceCard, loadSnapshot, reactivate, referenceCardOf, referenceReady, cardsOfCollection, DEFAULT_SETTINGS, createSimilarPair, saveUndo, saveCollection, saveReview, saveSplit, saveUndoSplit, segmentsOf, splitSegment, undoSplit, sqlJsDriver, joinTexts, SAMPLES, type Snapshot,
} from "../src";

const DAY = 86_400_000;
const T0 = new Date(2026, 10, 2, 9, 0, 0).getTime();

function setup(): Snapshot {
  const snap = emptySnapshot();
  const c = createCollection({ title: SAMPLES[0]!.title, verses: SAMPLES[0]!.verses, translation: SAMPLES[0]!.translation, source: "bundled" }, T0);
  snap.collections.push(c.collection);
  snap.segments.push(...c.segments);
  snap.cards.push(...c.cards);
  return snap;
}

/** Studies every day for `days` days, always "good". */
function study(snap: Snapshot, from: number, days: number) {
  for (let d = 0; d < days; d++) {
    let t = from + d * DAY;
    for (let i = 0; i < 300; i++) {
      const q = buildQueue(snap, t);
      const next = q.now[0] ?? (q.later[0] && q.later[0].due - t < 30 * 60_000 ? q.later[0] : undefined);
      if (!next) break;
      t = Math.max(t, next.due) + 5_000;
      applyReview(snap, next.card.id, "good", t, 3_000);
    }
  }
}

const words = (text: string) => text.split(/\s+/).length;
/** The first chunk with at least two words whose current stage is `stage`. */
function chunkOnStage(snap: Snapshot, stage: number) {
  return snap.segments.find((s) => words(s.text) > 1 && cardsOfSegment(snap, s.id).some((c) => c.stage === stage && c.unlockedAt !== null && c.retiredAt === null && !cardsOfSegment(snap, s.id).some((h) => h.stage > stage && h.unlockedAt !== null)));
}

describe("splitSegment", () => {
  it("keeps the first part's cards, history and Anki ids and adds a new chunk on the same stage", () => {
    const snap = setup();
    study(snap, T0, 60);
    const seg = chunkOnStage(snap, 3)!;
    expect(seg).toBeDefined();
    const before = segmentsOf(snap, seg.collectionId).map((s) => ({ ...s }));
    const oldCards = cardsOfSegment(snap, seg.id).map((c) => ({ ...c }));
    const reviews = snap.reviews.length;
    const text = seg.text;
    const now = T0 + 61 * DAY;

    const r = splitSegment(snap, seg.id, 1, now)!;
    expect(r).not.toBeNull();
    const after = segmentsOf(snap, seg.collectionId);
    expect(after).toHaveLength(before.length + 1);
    // the words are all still there, in the same order
    expect(after.map((s) => s.text).join(" ")).toBe(before.map((s) => s.text).join(" "));
    expect(`${seg.text} ${r.segment.text}`).toBe(text);
    expect(after.map((s) => s.position)).toEqual(after.map((_, i) => i));
    expect(r.segment.position).toBe(seg.position + 1);
    // Anki ids of the existing chunks and cards never change; the new ones are new
    for (const b of before) {
      const s = snap.segments.find((x) => x.id === b.id)!;
      expect([s.ankiNoteId, s.ankiGuid]).toEqual([b.ankiNoteId, b.ankiGuid]);
    }
    expect(before.some((b) => b.ankiNoteId === r.segment.ankiNoteId || b.ankiGuid === r.segment.ankiGuid)).toBe(false);
    expect(cardsOfSegment(snap, seg.id).map((c) => ({ ...c }))).toEqual(oldCards);
    expect(snap.reviews).toHaveLength(reviews);
    // parts of the verse lettered a, b, c, …
    const verse = after.filter((s) => s.verseNumber === seg.verseNumber);
    expect(verse.map((s) => s.part)).toEqual(verse.map((_, i) => "abcdefghijklmnopqrstuvwxyz"[i]));
    // the new chunk: stages 1 and 2 rest, stage 3 starts as a new card today
    const fresh = cardsOfSegment(snap, r.segment.id);
    expect(fresh.map((c) => c.stage).sort()).toEqual([1, 2, 3]);
    expect(fresh.every((c) => c.unlockedAt === now)).toBe(true);
    expect(fresh.filter((c) => c.retiredAt !== null).map((c) => c.stage).sort()).toEqual([1, 2]);
    expect(new Set(snap.cards.map((c) => c.ankiCardId)).size).toBe(snap.cards.length);
    expect(r.cards).toEqual(fresh);
    expect(buildQueue(snap, now).now.some((s) => s.card.segmentId === r.segment.id && s.card.stage === 3)).toBe(true);
    // the verse counts as learning again until the new part sits
    expect(collectionProgress(snap, seg.collectionId, now).verses.find((v) => v.verseNumber === seg.verseNumber)!.safe).toBe(false);
  });

  it("starts a chunk on stage 1 as a new stage-1 chunk, and higher stages stay locked", () => {
    const snap = setup();
    const seg = snap.segments.find((s) => words(s.text) > 1)!;
    const r = splitSegment(snap, seg.id, 1, T0 + 1000)!;
    const fresh = [...cardsOfSegment(snap, r.segment.id)].sort((a, b) => a.stage - b.stage);
    expect(fresh.map((c) => [c.stage, c.unlockedAt !== null, c.retiredAt !== null])).toEqual([[1, true, false], [2, false, false], [3, false, false]]);
  });

  it("does nothing for a one-word chunk or a split at the edge", () => {
    const snap = setup();
    const seg = snap.segments.find((s) => words(s.text) > 1)!;
    const n = snap.segments.length;
    expect(splitSegment(snap, seg.id, 0)).toBeNull();
    expect(splitSegment(snap, seg.id, words(seg.text))).toBeNull();
    expect(splitSegment(snap, "missing", 1)).toBeNull();
    expect(snap.segments).toHaveLength(n);
  });

  it("is stored atomically and loads back the same", async () => {
    const SQL = await initSqlJs();
    const db = sqlJsDriver(new SQL.Database());
    await initSchema(db);
    const c = createCollection({ title: SAMPLES[0]!.title, verses: SAMPLES[0]!.verses }, T0);
    await saveCollection(db, c);
    let snap = await loadSnapshot(db);
    const res = applyReview(snap, snap.cards.find((k) => k.stage === 1)!.id, "good", T0 + 1000, 1000);
    await saveReview(db, res.review, res.changedCards);
    snap = await loadSnapshot(db);
    const seg = segmentsOf(snap, c.collection.id).find((s) => words(s.text) > 2)!;
    const r = splitSegment(snap, seg.id, 2, T0 + DAY)!;
    await saveSplit(db, r.segments, r.cards);
    const loaded = await loadSnapshot(db);
    expect(segmentsOf(loaded, c.collection.id)).toEqual(segmentsOf(snap, c.collection.id));
    expect(loaded.cards.length).toBe(snap.cards.length);
    expect(loaded.reviews.length).toBe(snap.reviews.length);
  });

  it("exports the new chunk as a new note; the existing notes and cards keep their ids", async () => {
    const SQL = await initSqlJs();
    const snap = setup();
    study(snap, T0, 20);
    const now = T0 + 21 * DAY;
    const before = new SQL.Database(unzipSync(exportApkg(SQL, snap, { now }).bytes)["collection.anki2"]);
    const notesBefore = before.exec("select id, guid from notes")[0]!.values;
    const cardsBefore = before.exec("select id, nid from cards")[0]!.values;
    const revlogBefore = before.exec("select count(*) from revlog")[0]!.values[0]![0];

    const seg = snap.segments.find((s) => words(s.text) > 1)!;
    const r = splitSegment(snap, seg.id, 1, now)!;
    const out = exportApkg(SQL, snap, { now });
    const db = new SQL.Database(unzipSync(out.bytes)["collection.anki2"]);
    const notes = db.exec("select id, guid from notes")[0]!.values;
    expect(notes).toEqual(expect.arrayContaining(notesBefore));
    expect(notes).toContainEqual([r.segment.ankiNoteId, r.segment.ankiGuid]);
    expect(notes).toHaveLength(notesBefore.length + 1);
    expect(db.exec("select id, nid from cards")[0]!.values).toEqual(expect.arrayContaining(cardsBefore));
    expect(db.exec("select count(*) from revlog")[0]!.values[0]![0]).toBe(revlogBefore);

    // and back into BibleZ: the same chunks
    const again = importAnkiPackage(SQL, out.bytes, { now });
    const imported = again.created[0]!;
    expect(imported.segments.map((s) => s.text)).toEqual(segmentsOf(snap, seg.collectionId).map((s) => s.text));
    expect(imported.cards.filter((c) => !isReferenceCard(c))).toHaveLength(snap.cards.filter((c) => !isReferenceCard(c)).length);
  });

  it("keeps line breaks and spacing inside both parts", () => {
    const snap = setup();
    const seg = snap.segments[0]!;
    seg.text = "Denn also hat\nGott  die Welt";
    const r = splitSegment(snap, seg.id, 3)!;
    expect(seg.text).toBe("Denn also hat");
    expect(r.segment.text).toBe("Gott  die Welt");
  });

  it("letters only a verse whose parts read a, b, c; imported chunks keep their parts", () => {
    const snap = setup();
    const segs = segmentsOf(snap, snap.collections[0]!.id);
    // like an import where every note has verse "1" and part "a"
    for (const s of segs) Object.assign(s, { verseNumber: "1", part: "a" });
    const target = segs.find((s) => words(s.text) > 1 && s.position > 0)!;
    const r = splitSegment(snap, target.id, 1)!;
    expect(r.segment.part).toBe("b");
    expect(segs.every((s) => s.part === "a")).toBe(true);
    expect(r.segments.filter((s) => s !== target && s !== r.segment).every((s) => s.position > target.position)).toBe(true);
  });

  it("puts equal positions (splits on two devices at once) back in a fixed, dense order", () => {
    const snap = setup();
    const segs = segmentsOf(snap, snap.collections[0]!.id);
    segs[2]!.position = segs[1]!.position;
    const order = segmentsOf(snap, snap.collections[0]!.id).map((s) => s.id);
    const target = segs.find((s) => words(s.text) > 1)!;
    const r = splitSegment(snap, target.id, 1)!;
    const after = segmentsOf(snap, snap.collections[0]!.id);
    expect(after.map((s) => s.position)).toEqual(after.map((_, i) => i));
    expect(after.filter((s) => s !== r.segment).map((s) => s.id)).toEqual(order);
  });

  it("keeps the reference card on the first chunk", () => {
    const snap = setup();
    study(snap, T0, 80);
    const col = snap.collections[0]!.id;
    const ref = referenceCardOf(snap, col)!;
    const first = segmentsOf(snap, col)[0]!;
    expect(ref.segmentId).toBe(first.id);
    const ready = referenceReady(cardsOfCollection(snap, col));
    splitSegment(snap, first.id, 1, T0 + 81 * DAY);
    expect(segmentsOf(snap, col)[0]!.id).toBe(first.id);
    expect(referenceCardOf(snap, col)!.segmentId).toBe(first.id);
    expect(cardsOfSegment(snap, segmentsOf(snap, col)[1]!.id).some(isReferenceCard)).toBe(false);
    expect(referenceReady(cardsOfCollection(snap, col))).toBe(ready);
  });

  it("does not bring a stage back as help on the new chunk", () => {
    const snap = setup();
    study(snap, T0, 40);
    const seg = chunkOnStage(snap, 2) ?? chunkOnStage(snap, 3)!;
    const lower = cardsOfSegment(snap, seg.id).find((c) => c.retiredAt !== null)!;
    reactivate(lower, T0 + 41 * DAY);
    const r = splitSegment(snap, seg.id, 1, T0 + 41 * DAY)!;
    const twin = cardsOfSegment(snap, r.segment.id).find((c) => c.stage === lower.stage)!;
    expect(twin.retiredAt).not.toBeNull();
    expect(twin.helpSince).toBeNull();
  });

  it("in Anki mode (all stages at once) every stage of the new chunk is active", () => {
    const snap = emptySnapshot();
    const settings = { ...DEFAULT_SETTINGS, allStagesAtOnce: true };
    const c = createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses }, T0, settings);
    snap.collections.push(c.collection);
    snap.segments.push(...c.segments);
    snap.cards.push(...c.cards);
    const seg = snap.segments.find((s) => words(s.text) > 1)!;
    const r = splitSegment(snap, seg.id, 1, T0 + DAY)!;
    expect(r.cards.every((k) => k.unlockedAt !== null && k.retiredAt === null)).toBe(true);
  });

  it("re-importing an export from before the split adds nothing", async () => {
    const SQL = await initSqlJs();
    const snap = setup();
    study(snap, T0, 10);
    const old = exportApkg(SQL, snap, { now: T0 + 11 * DAY }).bytes;
    splitSegment(snap, snap.segments.find((s) => words(s.text) > 1)!.id, 1, T0 + 11 * DAY);
    const existingGuids = new Set([...snap.segments.map((s) => s.ankiGuid), ...snap.collections.map((c) => c.ankiRefGuid ?? "")]);
    expect(() => importAnkiPackage(SQL, old, { now: T0 + 12 * DAY, existingGuids })).toThrow("nothing_new");
  });

  it("undo gives back exactly what was there, the last split first", () => {
    const snap = setup();
    study(snap, T0, 20);
    const col = snap.collections[0]!.id;
    const segsBefore = structuredClone(segmentsOf(snap, col));
    const cardsBefore = structuredClone(snap.cards);
    const a = splitSegment(snap, segmentsOf(snap, col).find((s) => words(s.text) > 2)!.id, 1, T0 + 21 * DAY)!;
    const b = splitSegment(snap, a.segment.id, 1, T0 + 21 * DAY)!;
    expect(undoSplit(snap, b.undo)).not.toBeNull();
    expect(undoSplit(snap, a.undo)).not.toBeNull();
    expect(segmentsOf(snap, col)).toEqual(segsBefore);
    expect(snap.cards).toEqual(cardsBefore);
  });

  it("undo is refused once the new chunk was studied", () => {
    const snap = setup();
    const r = splitSegment(snap, snap.segments.find((s) => words(s.text) > 1)!.id, 1, T0)!;
    const card = r.cards.find((c) => c.unlockedAt !== null && c.retiredAt === null)!;
    applyReview(snap, card.id, "good", T0 + 1000, 1000);
    const n = snap.segments.length;
    expect(undoSplit(snap, r.undo)).toBeNull();
    expect(snap.segments).toHaveLength(n);
  });

  it("undo is stored: the new chunk and its cards are gone from the database", async () => {
    const SQL = await initSqlJs();
    const db = sqlJsDriver(new SQL.Database());
    await initSchema(db);
    const c = createCollection({ title: SAMPLES[0]!.title, verses: SAMPLES[0]!.verses }, T0);
    await saveCollection(db, c);
    const original = await loadSnapshot(db);
    const snap = await loadSnapshot(db);
    const r = splitSegment(snap, segmentsOf(snap, c.collection.id).find((s) => words(s.text) > 2)!.id, 2, T0 + DAY)!;
    await saveSplit(db, r.segments, r.cards);
    const u = undoSplit(snap, r.undo)!;
    await saveUndoSplit(db, u.segments, u.segmentId, u.cardIds);
    const loaded = await loadSnapshot(db);
    expect(segmentsOf(loaded, c.collection.id)).toEqual(segmentsOf(original, c.collection.id));
    expect(loaded.cards.length).toBe(original.cards.length);
  });

  it("undo is refused while a similar passage points at the new chunk", () => {
    const snap = setup();
    const r = splitSegment(snap, snap.segments.find((s) => words(s.text) > 1)!.id, 1, T0)!;
    snap.similarPairs.push(createSimilarPair(r.segment.id, snap.segments[0]!.id, "", T0));
    expect(undoSplit(snap, r.undo)).toBeNull();
  });

  it("undo is refused once the collection's chunks changed since the split", () => {
    const snap = setup();
    const col = snap.collections[0]!.id;
    const r = splitSegment(snap, segmentsOf(snap, col).find((s) => words(s.text) > 2)!.id, 1, T0)!;
    // e.g. another device split the new chunk again (arrived through sync)
    splitSegment(snap, r.segment.id, 1, T0 + 1000);
    expect(undoSplit(snap, r.undo)).toBeNull();
  });

  it("the database refuses to drop a chunk with a review, also one taken back", async () => {
    const SQL = await initSqlJs();
    const db = sqlJsDriver(new SQL.Database());
    await initSchema(db);
    const c = createCollection({ title: SAMPLES[0]!.title, verses: SAMPLES[0]!.verses }, T0);
    await saveCollection(db, c);
    let snap = await loadSnapshot(db);
    const r = splitSegment(snap, segmentsOf(snap, c.collection.id).find((s) => words(s.text) > 2)!.id, 1, T0 + 1000)!;
    await saveSplit(db, r.segments, r.cards);
    const res = applyReview(snap, r.cards.find((k) => k.unlockedAt !== null && k.retiredAt === null)!.id, "good", T0 + 2000, 1000);
    await saveReview(db, res.review, res.changedCards);
    await saveUndo(db, res.review.id, [], T0 + 3000);
    snap = await loadSnapshot(db); // the answer taken back is hidden here
    const u = undoSplit(snap, r.undo)!;
    expect(u).not.toBeNull();
    expect(await saveUndoSplit(db, u.segments, u.segmentId, u.cardIds)).toBe(false);
    expect((await loadSnapshot(db)).segments.some((s) => s.id === r.segment.id)).toBe(true);
  });
});


describe("text without spaces between words", () => {
  const TEXT = "神爱世人，甚至将他的独生子赐给他们，叫一切信他的，不至灭亡，反得永生。";
  it("is joined without a space, undone, exported and imported again unchanged", async () => {
    const SQL = await initSqlJs();
    const snap = emptySnapshot();
    const c = createCollection({ title: "John 3:16", verses: [{ number: "16", text: TEXT }] }, T0);
    snap.collections.push(c.collection);
    snap.segments.push(...c.segments);
    snap.cards.push(...c.cards);
    const before = snap.segments.map((s) => s.text);
    const texts = () => segmentsOf(snap, c.collection.id).map((s) => s.text);
    const { undo } = splitSegment(snap, snap.segments[0]!.id, 3, T0)!;
    const split = texts();
    expect(split[0]!.endsWith("\u200B")).toBe(true);
    expect(joinTexts(split)).toBe(TEXT);
    const { bytes } = exportApkg(SQL, snap, { now: T0 });
    expect(importAnkiPackage(SQL, bytes, { now: T0 }).created[0]!.segments.map((s) => s.text)).toEqual(split);
    expect(undoSplit(snap, undo)).not.toBeNull();
    expect(texts()).toEqual(before);
  });
});
