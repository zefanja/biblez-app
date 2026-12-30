import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import {
  applyRecitation, applyReview, buildQueue, cardsOfSegment, chunksToMemorize, createCollection, createSimilarPair, DEFAULT_SETTINGS,
  deleteCollection, deleteSimilarPair, dueForRecitation, emptySnapshot, initSchema, introductionPlan, loadSnapshot, makeBackup, overview, parseBackup, queueBreakdown,
  restoreBackup, SAMPLES, saveCollection, saveReview, saveReviews, saveUndo, undoReview, saveSimilarPair, segmentsOf, similarTo, sqlJsDriver, weakTransitions, wordDiff,
  type Review, type Snapshot,
} from "../src";

const DAY = 86_400_000;
const T0 = new Date(2026, 10, 20, 9, 0, 0).getTime();

function setup(sampleIndex = 1): Snapshot {
  const snap = emptySnapshot();
  const s = SAMPLES[sampleIndex]!;
  const created = createCollection({ title: s.title, verses: s.verses, translation: s.translation, source: "bundled" }, T0);
  snap.collections.push(created.collection);
  snap.segments.push(...created.segments);
  snap.cards.push(...created.cards);
  return snap;
}

/** Studies everything due at `now` with "good" (learning steps included). */
function studyDay(snap: Snapshot, now: number, settings = DEFAULT_SETTINGS) {
  let t = now;
  for (let guard = 0; guard < 300; guard++) {
    const q = buildQueue(snap, t, settings);
    const next = q.now[0] ?? (q.later[0] && q.later[0].due - t < 30 * 60_000 ? q.later[0] : undefined);
    if (!next) break;
    t = Math.max(t, next.due) + 5_000;
    applyReview(snap, next.card.id, "good", t, 4_000, settings);
  }
}

describe("today breakdown", () => {
  it("counts new chunks, chunks to consolidate and safe chunks", () => {
    const snap = setup();
    const first = queueBreakdown(buildQueue(snap, T0));
    expect(first).toEqual({ consolidate: 0, keep: 0, stepUp: 0, fresh: DEFAULT_SETTINGS.newSegmentsPerDay });
    studyDay(snap, T0);
    // the first five chunks come back on stage 1, next to five new ones
    const later = buildQueue(snap, T0 + 3 * DAY);
    const b = queueBreakdown(later);
    expect(b.consolidate).toBeGreaterThan(0);
    expect(b.keep).toBe(0);
    expect(b.consolidate + b.keep + b.stepUp + b.fresh).toBe(later.now.length);
  });

  it("a chunk that moved up a stage is no new chunk, and today's forecast is the whole queue", () => {
    const snap = setup();
    const ids = segmentsOf(snap, snap.collections[0]!.id).slice(0, 2).map((s) => s.id);
    for (const id of ids) {
      for (const c of cardsOfSegment(snap, id)) {
        if (c.stage === 1) {
          applyReview(snap, c.id, "good", T0 - 20 * DAY, 1000);
          c.retiredAt = T0 - DAY;
        }
        if (c.stage === 2) c.unlockedAt = T0 - DAY;
      }
    }
    const q = buildQueue(snap, T0);
    expect(queueBreakdown(q)).toEqual({ consolidate: 0, keep: 0, stepUp: 2, fresh: DEFAULT_SETTINGS.newSegmentsPerDay });
    expect(overview(snap, T0).forecast[0]).toBe(q.now.length);
  });

  it("counts stage 3 with enough stability as 'keep safe'", () => {
    const snap = setup(0);
    const settings = { ...DEFAULT_SETTINGS, safeStabilityDays: 0.0001 };
    const seg = snap.segments[0]!;
    const stage3 = cardsOfSegment(snap, seg.id).find((c) => c.stage === 3)!;
    for (const c of cardsOfSegment(snap, seg.id)) {
      c.unlockedAt = T0;
      c.retiredAt = c.stage === 3 ? null : T0;
    }
    // a review a while ago, so it is in Review state and due again
    applyReview(snap, stage3.id, "good", T0, 1000, settings);
    applyReview(snap, stage3.id, "good", T0 + 30 * 60_000, 1000, settings);
    applyReview(snap, stage3.id, "good", T0 + 2 * DAY, 1000, settings);
    const q = buildQueue(snap, T0 + 60 * DAY, settings);
    expect(q.now.find((s) => s.card.id === stage3.id)).toBeDefined();
    expect(queueBreakdown(q, settings).keep).toBe(1);
  });

  it("the brake holds back new chunks when too many reviews lie ahead", () => {
    const snap = setup();
    studyDay(snap, T0);
    const plain = buildQueue(snap, T0 + DAY);
    expect(plain.braked).toBe(false);
    expect(plain.now.some((s) => s.isNew)).toBe(true);
    const braked = buildQueue(snap, T0 + DAY, { ...DEFAULT_SETTINGS, newBrake: 1 });
    expect(braked.braked).toBe(true);
    expect(braked.newLeftToday).toBe(0);
    expect(braked.now.some((s) => s.isNew && s.card.stage === 1)).toBe(false);
    // a high limit changes nothing
    expect(buildQueue(snap, T0 + DAY, { ...DEFAULT_SETTINGS, newBrake: 500 }).braked).toBe(false);
  });
});

describe("memorize step", () => {
  it("lists the new chunks today's session introduces, in text order", () => {
    const snap = setup();
    const ids = chunksToMemorize(snap, snap.collections[0]!.id, T0);
    expect(ids).toEqual(segmentsOf(snap, snap.collections[0]!.id).slice(0, DEFAULT_SETTINGS.newSegmentsPerDay).map((s) => s.id));
    studyDay(snap, T0);
    expect(chunksToMemorize(snap, snap.collections[0]!.id, T0 + 60_000)).toEqual([]);
  });
});

describe("recitation (partner)", () => {
  it("writes one review per due chunk on its active card, nothing for the rest", () => {
    const snap = setup();
    const col = snap.collections[0]!.id;
    studyDay(snap, T0);
    const now = T0 + 5 * DAY;
    const due = dueForRecitation(snap, now);
    const segs = segmentsOf(snap, col);
    expect(due.size).toBeGreaterThan(0);
    const marks = segs.map((s, i) => ({ segmentId: s.id, rating: i === 0 ? ("again" as const) : ("good" as const) }));
    const before = snap.reviews.length;
    const res = applyRecitation(snap, marks, "partner", now, 60_000);
    expect(res.reviews).toHaveLength(due.size);
    expect(snap.reviews.length).toBe(before + due.size);
    expect(res.skipped).toHaveLength(segs.length - due.size);
    expect(res.reviews.every((r) => r.answerMode === "partner")).toBe(true);
    expect(res.reviews[0]!.durationMs).toBe(Math.round(60_000 / due.size));
    expect(res.reviews.find((r) => r.cardId === due.get(segs[0]!.id)?.card.id)?.rating).toBe("again");
    // only cards that were studied before: new chunks are not introduced by reciting
    for (const r of res.reviews) expect(snap.reviews.filter((x) => x.cardId === r.cardId).length).toBeGreaterThan(1);
  });

  it("grades nothing when nothing is due", () => {
    const snap = setup();
    const marks = snap.segments.map((s) => ({ segmentId: s.id, rating: "good" as const }));
    const res = applyRecitation(snap, marks, "partner", T0);
    expect(res.reviews).toHaveLength(0);
    expect(res.skipped).toHaveLength(snap.segments.length);
  });
});

describe("transitions", () => {
  it("flags a verse start whose stage-3 card got two 'again' within 30 days", () => {
    const snap = setup();
    const col = snap.collections[0]!.id;
    const segs = segmentsOf(snap, col);
    const start = segs.find((s) => s.verseNumber === "3")!;
    const card = cardsOfSegment(snap, start.id).find((c) => c.stage === 3)!;
    const review = (at: number, rating: Review["rating"]): Review => ({ id: `r${at}`, cardId: card.id, reviewedAt: at, rating, durationMs: 0, answerMode: "reveal" });
    snap.reviews.push(review(T0, "again"));
    expect(weakTransitions(snap, col, T0 + DAY)).toEqual([]);
    snap.reviews.push(review(T0 + DAY, "again"), review(T0 + 2 * DAY, "good"));
    expect(weakTransitions(snap, col, T0 + 3 * DAY)).toEqual([{ segmentId: start.id, cardId: card.id, fromVerse: "2", toVerse: "3", againCount: 2 }]);
    // older than 30 days: no longer shaky
    expect(weakTransitions(snap, col, T0 + 40 * DAY)).toEqual([]);
  });
});

describe("similar passages", () => {
  it("marks differing words, ignoring case, punctuation and old spellings", () => {
    const d = wordDiff("Unser täglich Brot gib uns heute.", "Gib uns unser täglich Brot immerdar.");
    expect(d.a.filter((w) => !w.same).map((w) => w.text)).toEqual(["gib", "uns", "heute."].map((w) => d.a.find((x) => x.text.toLowerCase() === w)!.text));
    expect(d.b.filter((w) => !w.same).map((w) => w.text)).toEqual(["Gib", "uns", "immerdar."]);
    expect(wordDiff("daß er gab", "dass er gab,").a.every((w) => w.same)).toBe(true);
  });

  it("round-trips pairs through SQLite and backups; deleting a collection removes its pairs", async () => {
    const SQL = await initSqlJs();
    const db = sqlJsDriver(new SQL.Database());
    await initSchema(db);
    const a = createCollection({ title: "Joh 3,16", verses: SAMPLES[0]!.verses });
    const b = createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses });
    await saveCollection(db, a);
    await saveCollection(db, b);
    const pair = createSimilarPair(a.segments[0]!.id, b.segments[1]!.id, "  Merkhilfe  ");
    expect(pair.note).toBe("Merkhilfe");
    await saveSimilarPair(db, pair);
    await saveSimilarPair(db, { ...pair, note: "Neu" });
    let snap = await loadSnapshot(db);
    expect(snap.similarPairs).toEqual([{ ...pair, note: "Neu" }]);
    expect(similarTo(snap, b.segments[1]!.id)).toEqual([{ pair: snap.similarPairs[0], otherId: a.segments[0]!.id }]);

    const backup = parseBackup(JSON.stringify(makeBackup(snap, DEFAULT_SETTINGS)));
    await deleteCollection(db, b.collection.id);
    expect((await loadSnapshot(db)).similarPairs).toEqual([]);
    await restoreBackup(db, backup);
    snap = await loadSnapshot(db);
    expect(snap.similarPairs).toHaveLength(1);
    await deleteSimilarPair(db, pair.id);
    expect((await loadSnapshot(db)).similarPairs).toEqual([]);

    // backups from before similar passages existed
    const old = JSON.parse(JSON.stringify(backup));
    delete old.snapshot.similarPairs;
    expect(parseBackup(JSON.stringify(old)).snapshot.similarPairs).toEqual([]);
    expect(() => createSimilarPair("x", "x")).toThrow();
  });

  it("stores a recitation's reviews and card changes in one batch", async () => {
    const SQL = await initSqlJs();
    const db = sqlJsDriver(new SQL.Database());
    await initSchema(db);
    const created = createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses }, T0);
    await saveCollection(db, created);
    const snap = await loadSnapshot(db);
    studyDay(snap, T0);
    await saveReviews(db, snap.reviews);
    const res = applyRecitation(snap, snap.segments.map((s) => ({ segmentId: s.id, rating: "good" as const })), "partner", T0 + 5 * DAY, 10_000);
    await saveReviews(db, res.reviews, res.changedCards);
    const loaded = await loadSnapshot(db);
    expect(loaded.reviews.filter((r) => r.answerMode === "partner")).toHaveLength(res.reviews.length);
  });
});

describe("undo", () => {
  it("takes back the last review in memory, including an unlocked stage", () => {
    const snap = setup(0);
    const settings = { ...DEFAULT_SETTINGS, unlockStabilityDays: 0.0001 };
    const seg = snap.segments[0]!;
    const stage1 = cardsOfSegment(snap, seg.id).find((c) => c.stage === 1)!;
    applyReview(snap, stage1.id, "good", T0, 1000, settings);
    const before = cardsOfSegment(snap, seg.id).map((c) => ({ ...c }));
    const res = applyReview(snap, stage1.id, "good", T0 + 30 * 60_000, 1000, settings);
    expect(res.unlockedStage).toBe(2);
    const restored = undoReview(snap, res.review.id, before);
    expect(snap.reviews.map((r) => r.id)).not.toContain(res.review.id);
    expect(restored.map((c) => c.stage).sort()).toEqual([1, 2]);
    const cards = cardsOfSegment(snap, seg.id);
    expect(cards.find((c) => c.stage === 1)!.retiredAt).toBeNull();
    expect(cards.find((c) => c.stage === 2)!.unlockedAt).toBeNull();
  });

  it("keeps the review row in SQLite and hides it from then on (also in backups)", async () => {
    const SQL = await initSqlJs();
    const db = sqlJsDriver(new SQL.Database());
    await initSchema(db);
    const created = createCollection({ title: "Joh 3,16", verses: SAMPLES[0]!.verses }, T0);
    await saveCollection(db, created);
    let snap = await loadSnapshot(db);
    const card = snap.cards.find((c) => c.stage === 1)!;
    const keep = applyReview(snap, card.id, "good", T0, 500);
    await saveReview(db, keep.review, keep.changedCards);
    const before = cardsOfSegment(snap, card.segmentId).map((c) => ({ ...c }));
    const wrong = applyReview(snap, card.id, "again", T0 + 60_000, 500);
    await saveReview(db, wrong.review, wrong.changedCards);
    await saveUndo(db, wrong.review.id, undoReview(snap, wrong.review.id, before), T0 + 70_000);
    snap = await loadSnapshot(db);
    expect(snap.reviews.map((r) => r.id)).toEqual([keep.review.id]);
    expect(await db.all("SELECT COUNT(*) AS n FROM review")).toEqual([{ n: 2 }]); // append-only
    const backup = parseBackup(JSON.stringify(makeBackup(snap, DEFAULT_SETTINGS)));
    await restoreBackup(db, backup);
    expect((await loadSnapshot(db)).reviews.map((r) => r.id)).toEqual([keep.review.id]);
    await deleteCollection(db, created.collection.id);
    expect(await db.all("SELECT COUNT(*) AS n FROM review_undo")).toEqual([{ n: 0 }]);
  });
});

describe("introduction plan", () => {
  const add = (snap: Snapshot, words: number, at: number) => {
    const chunks = [Array.from({ length: words }, (_, i) => `Abschnitt ${i}`)];
    const c = createCollection({ title: `T${at}`, verses: [{ number: "1", text: chunks[0]!.join(" ") }], chunks, source: "custom" }, at);
    snap.collections.push(c.collection);
    snap.segments.push(...c.segments);
    snap.cards.push(...c.cards);
    return c.collection.id;
  };

  it("a short text comes completely today", () => {
    const snap = emptySnapshot();
    const id = add(snap, 5, T0);
    expect(introductionPlan(snap, id, T0)).toMatchObject({ unseen: 5, startsIn: 0, days: 1 });
    expect(introductionPlan(snap, id, T0).today).toHaveLength(5);
  });

  it("a long text is spread by the daily limit", () => {
    const snap = emptySnapshot();
    const id = add(snap, 21, T0);
    const plan = introductionPlan(snap, id, T0);
    expect(plan).toMatchObject({ unseen: 21, startsIn: 0, days: 5 });
    expect(plan.today).toHaveLength(5);
  });

  it("older collections go first, and the forecast matches the queue", () => {
    const snap = emptySnapshot();
    add(snap, 12, T0);
    const id = add(snap, 4, T0 + 1);
    const plan = introductionPlan(snap, id, T0 + 2);
    expect(plan).toMatchObject({ today: [], unseen: 4, startsIn: 2, days: 4 });
    for (let d = 0; d < 4; d++) {
      expect(chunksToMemorize(snap, id, T0 + d * DAY + 2).length > 0).toBe(d >= plan.startsIn!);
      studyDay(snap, T0 + d * DAY + 2);
    }
    expect(introductionPlan(snap, id, T0 + 3 * DAY + 3 * 3_600_000).unseen).toBe(0);
  });

  it("a used-up daily limit moves the start to tomorrow; a limit of 0 leaves it open", () => {
    const snap = emptySnapshot();
    add(snap, 5, T0);
    studyDay(snap, T0);
    const later = T0 + 3 * 3_600_000;
    const id = add(snap, 3, later);
    expect(introductionPlan(snap, id, later)).toMatchObject({ today: [], startsIn: 1, days: 2 });
    expect(introductionPlan(snap, id, later, { ...DEFAULT_SETTINGS, newSegmentsPerDay: 0 })).toMatchObject({ startsIn: null, days: null });
    expect(introductionPlan(snap, id, T0 + DAY, { ...DEFAULT_SETTINGS, newBrake: 1 })).toMatchObject({ today: [], braked: true });
  });
});
