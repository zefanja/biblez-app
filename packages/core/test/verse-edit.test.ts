import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import {
  applyReview, createCollection, emptySnapshot, exportApkg, initSchema, joinVerseWithPrevious, loadSnapshot, noteFields, saveCollection, saveReview,
  saveVerseEdit, sqlJsDriver, startVerseAt, verseStartNumber, type Snapshot,
} from "../src";

// Eph 2,14-16 pasted with the number 15 lost: verse 14 holds the start of verse 15
function setup(): Snapshot {
  const snap = emptySnapshot();
  const made = createCollection({
    title: "Epheser 2,14-16",
    verses: [{ number: "14", text: "" }, { number: "16", text: "" }],
    chunks: [
      ["Denn er ist unser Friede,", "der aus beiden eins gemacht hat.", "Er hat die Mauer niedergerissen.", "Denn durch die Hingabe seines Lebens", "hat er das Gesetz außer Kraft gesetzt."],
      ["Und er hat die beiden versöhnt."],
    ],
  });
  snap.collections.push(made.collection);
  snap.segments.push(...made.segments);
  snap.cards.push(...made.cards);
  return snap;
}
const apply = (snap: Snapshot, e: ReturnType<typeof startVerseAt>) => {
  for (const s of e!.segments) Object.assign(snap.segments.find((x) => x.id === s.id)!, s);
  snap.collections[0]!.kind = e!.kind;
};
const tags = (snap: Snapshot) => snap.segments.map((s) => s.verseNumber + s.part);

describe("correcting verse numbers", () => {
  it("starts a missed verse at a chunk and joins it back", () => {
    const snap = setup();
    expect(tags(snap)).toEqual(["14a", "14b", "14c", "14d", "14e", "16a"]);
    const fourth = snap.segments[3]!;
    expect(verseStartNumber(snap, fourth.id)).toBe("15");
    expect(verseStartNumber(snap, snap.segments[0]!.id)).toBeNull(); // starts its verse already
    const e = startVerseAt(snap, fourth.id)!;
    expect(e.segments.map((s) => s.id)).toEqual([snap.segments[3]!.id, snap.segments[4]!.id]); // only what changes
    apply(snap, e);
    expect(tags(snap)).toEqual(["14a", "14b", "14c", "15a", "15b", "16a"]);
    expect(verseStartNumber(snap, snap.segments[2]!.id)).toBeNull(); // 15 is taken now
    apply(snap, joinVerseWithPrevious(snap, fourth.id)!);
    expect(tags(snap)).toEqual(["14a", "14b", "14c", "14d", "14e", "16a"]);
  });

  it("makes a single verse a passage when it is split", () => {
    const snap = emptySnapshot();
    const made = createCollection({ title: "Joh 3,16", verses: [{ number: "16", text: "" }], chunks: [["Denn also hat Gott die Welt geliebt,", "17 Denn Gott hat seinen Sohn nicht gesandt."]] });
    snap.collections.push(made.collection);
    snap.segments.push(...made.segments);
    expect(made.collection.kind).toBe("verse");
    const e = startVerseAt(snap, made.segments[1]!.id)!;
    expect(e.kind).toBe("passage");
  });

  it("stores the change without touching cards, reviews or Anki ids, and exports the new numbers", async () => {
    const SQL = await initSqlJs();
    const db = sqlJsDriver(new SQL.Database());
    await initSchema(db);
    const snap = setup();
    await saveCollection(db, { collection: snap.collections[0]!, segments: snap.segments, cards: snap.cards });
    const res = applyReview(await loadSnapshot(db), snap.cards[0]!.id, "good", Date.now(), 100);
    await saveReview(db, res.review, res.changedCards);
    const loaded = await loadSnapshot(db);
    await saveVerseEdit(db, loaded.collections[0]!.id, startVerseAt(loaded, loaded.segments[3]!.id)!);
    const after = await loadSnapshot(db);
    expect(tags(after)).toEqual(["14a", "14b", "14c", "15a", "15b", "16a"]);
    expect(after.collections[0]!.kind).toBe("passage");
    expect(after.reviews).toHaveLength(1);
    expect(after.cards.map((c) => c.ankiCardId)).toEqual(loaded.cards.map((c) => c.ankiCardId));
    expect(after.segments.map((s) => [s.id, s.ankiNoteId, s.ankiGuid])).toEqual(loaded.segments.map((s) => [s.id, s.ankiNoteId, s.ankiGuid]));
    const f = noteFields(after.collections[0]!, after.segments, 3);
    expect([f.verse_number, f.verse_part, f.answer]).toEqual(["15", "a", "15 Denn durch die Hingabe seines Lebens"]);
    expect(exportApkg(SQL, after).noteCount).toBeGreaterThan(0);
  });
});
