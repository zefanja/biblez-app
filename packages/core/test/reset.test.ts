// Resetting a collection ("start over", like Anki's Forget): reviews stay stored,
// but only those after the reset schedule the cards; the export writes a forget entry.
import { unzipSync } from "fflate";
import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import {
  applyReview, buildQueue, cardStatus, collectionProgress, createCollection, DEFAULT_SETTINGS, emptySnapshot, exportApkg, importAnkiPackage,
  initSchema, loadSnapshot, progressHistory, resetCollection, saveCards, saveCollection, saveReview, scheduledReviews, sqlJsDriver,
  SAMPLES, SYNC_TABLES, weekRecap, type Snapshot,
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
    for (let i = 0; i < 200; i++) {
      const q = buildQueue(snap, t);
      const next = q.now[0] ?? (q.later[0] && q.later[0].due - t < 30 * 60_000 ? q.later[0] : undefined);
      if (!next) break;
      t = Math.max(t, next.due) + 5_000;
      applyReview(snap, next.card.id, "good", t, 3_000);
    }
  }
}

describe("resetCollection", () => {
  it("starts every card over without deleting a review", () => {
    const snap = setup();
    study(snap, T0, 40);
    const id = snap.collections[0]!.id;
    expect(snap.cards.some((c) => c.stage > 1 && c.unlockedAt !== null)).toBe(true);
    const reviewsBefore = snap.reviews.length;
    const ankiIds = snap.cards.map((c) => c.ankiCardId);
    const now = T0 + 40 * DAY;

    const changed = resetCollection(snap, id, now);
    expect(changed).toHaveLength(snap.cards.length);
    expect(snap.reviews).toHaveLength(reviewsBefore); // append-only
    expect(snap.cards.map((c) => c.ankiCardId)).toEqual(ankiIds);
    for (const card of snap.cards) {
      expect(card.resetAt).toBe(now);
      expect(card.retiredAt).toBeNull();
      expect(card.unlockedAt).toBe(card.stage === 1 ? now : null);
      expect(cardStatus(snap, card, now).isNew).toBe(true);
    }
    // the learning plan starts from scratch: new chunks again, nothing safe
    const p = collectionProgress(snap, id, now);
    expect(p.verses.every((v) => !v.safe && v.stage === 1)).toBe(true);
    const q = buildQueue(snap, now + 1000);
    expect(q.now.length).toBe(Math.min(DEFAULT_SETTINGS.newSegmentsPerDay, snap.segments.length));
    expect(q.now.every((s) => s.isNew && s.card.stage === 1)).toBe(true);
    // the statistics keep what was done
    expect(progressHistory(snap, now).reviews).toBe(reviewsBefore);
    const week = weekRecap(snap, now);
    expect(week.reviews).toBe(snap.reviews.filter((r) => r.reviewedAt >= week.days[0]!.start).length);
    expect(scheduledReviews(snap)).toHaveLength(0);
  });

  it("schedules again from the reviews after the reset", () => {
    const snap = setup();
    study(snap, T0, 20);
    const id = snap.collections[0]!.id;
    resetCollection(snap, id, T0 + 20 * DAY);
    study(snap, T0 + 21 * DAY, 30);
    expect(snap.cards.some((c) => c.stage > 1 && c.unlockedAt !== null && c.unlockedAt > T0 + 20 * DAY)).toBe(true);
    const after = scheduledReviews(snap);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((r) => r.reviewedAt > T0 + 20 * DAY)).toBe(true);
    // a chunk started anew counts as new in the week it was started again
    expect(weekRecap(snap, T0 + 22 * DAY).newChunks).toBeGreaterThan(0);
  });

  it("is stored and loaded, and travels in the card's sync columns", async () => {
    const SQL = await initSqlJs();
    const db = sqlJsDriver(new SQL.Database());
    await initSchema(db);
    const c = createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses }, T0);
    await saveCollection(db, c);
    let snap = await loadSnapshot(db);
    const res = applyReview(snap, snap.cards.find((k) => k.stage === 1)!.id, "good", T0 + 1000, 1000);
    await saveReview(db, res.review, res.changedCards);
    snap = await loadSnapshot(db);
    await saveCards(db, resetCollection(snap, c.collection.id, T0 + DAY));
    snap = await loadSnapshot(db);
    expect(snap.reviews).toHaveLength(1);
    expect(snap.cards.every((k) => k.resetAt === T0 + DAY)).toBe(true);
    expect(snap.cards.every((k) => cardStatus(snap, k, T0 + DAY).isNew)).toBe(true);
    expect(SYNC_TABLES.card.cols.at(-1)).toBe("reset_at");
  });

  it("exports Anki's forget entry, and the import starts the cards over too", async () => {
    const SQL = await initSqlJs();
    const snap = setup();
    study(snap, T0, 15);
    const resetAt = T0 + 15 * DAY;
    resetCollection(snap, snap.collections[0]!.id, resetAt);
    study(snap, T0 + 16 * DAY, 2);
    const now = T0 + 18 * DAY;
    const out = exportApkg(SQL, snap, { now });
    const db = new SQL.Database(unzipSync(out.bytes)["collection.anki2"]);
    const forget = db.exec("select count() from revlog where type = 4 and ease = 0 and ivl = 0")[0]!.values[0]![0];
    expect(forget).toBe(snap.cards.length);
    const after = scheduledReviews(snap);
    expect(db.exec("select count() from revlog where ease > 0")[0]!.values[0]![0]).toBe(after.length);
    // exporting again, with another collection added, writes the same forget ids
    const forgetIds = (bytes: Uint8Array) =>
      new SQL.Database(unzipSync(bytes)["collection.anki2"]).exec("select id, cid from revlog where type = 4 order by cid")[0]!.values;
    const more = createCollection({ title: SAMPLES[1]!.title, verses: SAMPLES[1]!.verses }, T0);
    const bigger: Snapshot = { ...snap, collections: [more.collection, ...snap.collections], segments: [...more.segments, ...snap.segments], cards: [...more.cards, ...snap.cards] };
    study(bigger, T0 + 15 * DAY + 3600_000, 1);
    const ids = forgetIds(out.bytes);
    expect(new Set(ids.map((r) => r[0])).size).toBe(ids.length);
    expect(forgetIds(exportApkg(SQL, bigger, { now }).bytes)).toEqual(ids);
    const again = importAnkiPackage(SQL, out.bytes, { now });
    const times = (rs: { reviewedAt: number }[]) => rs.map((r) => r.reviewedAt).sort((a, b) => a - b);
    expect(times(again.reviews)).toEqual(times(after));
  });
});
