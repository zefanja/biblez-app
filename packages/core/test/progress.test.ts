import { describe, expect, it, vi } from "vitest";
import {
  applyReview, buildQueue, cardFace, completedDueDays, createCollection, dayStart, DEFAULT_SETTINGS, emptySnapshot, overview,
  progressHistory, effectiveRetirement, SAMPLES, warmProgressHistory, weekRecap, cardStatus, isReferenceCard, nextDayStart, secondsPerCard, minutesFor, DEFAULT_SECONDS_PER_CARD, type Snapshot,
} from "../src";

const DAY = 86_400_000;
const T0 = new Date(2026, 10, 20, 9, 0, 0).getTime(); // 20 Nov 2026, 09:00 local

function setup(): Snapshot {
  const snap = emptySnapshot();
  const s = SAMPLES[0]!;
  const created = createCollection({ title: s.title, verses: s.verses, translation: s.translation, source: "bundled" }, T0);
  snap.collections.push(created.collection);
  snap.segments.push(...created.segments);
  snap.cards.push(...created.cards);
  return snap;
}

/** Studies the queue at `now` (at most `limit` answers), always "good" except every `againEvery`-th answer. */
function studyDay(snap: Snapshot, now: number, limit = 200, againEvery = 0): number {
  let t = now;
  let answers = 0;
  for (; answers < limit; ) {
    const q = buildQueue(snap, t);
    const next = q.now[0] ?? (q.later[0] && q.later[0].due - t < 30 * 60_000 ? q.later[0] : undefined);
    if (!next) break;
    t = Math.max(t, next.due) + 5_000;
    cardFace(snap, next.card);
    answers++;
    applyReview(snap, next.card.id, againEvery && answers % againEvery === 0 ? "again" : "good", t, 4_000);
  }
  return answers;
}

const dayOf = (h: ReturnType<typeof progressHistory>, ts: number) => h.days.find((d) => d.start === dayStart(ts, DEFAULT_SETTINGS.dayStartHour))!;

describe("progress history", () => {
  it("is empty before the first review", () => {
    const h = progressHistory(setup(), T0);
    expect(h.firstReviewAt).toBeNull();
    expect(h.days.every((d) => d.outside && d.reviews === 0)).toBe(true);
    expect(h.safeByMonth).toEqual([]);
    expect(h.reviews).toBe(0);
  });

  it("counts reviews per learning day and tells done, missed and nothing-due days apart", () => {
    const snap = setup();
    const first = studyDay(snap, T0);
    expect(first).toBeGreaterThan(0);
    studyDay(snap, T0 + DAY); // day 2: everything due is done
    // day 3 and 4: nothing studied although reviews are due
    const now = T0 + 4 * DAY + 3 * 3_600_000;
    const h = progressHistory(snap, now);

    const d1 = dayOf(h, T0);
    expect(d1.reviews).toBe(first);
    expect(d1.due).toBe(true); // learning steps were due within the day
    expect(d1.complete).toBe(true);
    expect(d1.outside).toBe(false);
    expect(dayOf(h, T0 - DAY).outside).toBe(true);

    const missed = h.days.filter((d) => !d.outside && d.reviews === 0 && d.due);
    expect(missed.length).toBeGreaterThan(0);
    expect(missed.every((d) => !d.complete)).toBe(true);

    expect(h.reviews).toBe(snap.reviews.length);
    expect(h.durationMs).toBe(snap.reviews.length * 4_000);
    expect(h.good).toBe(snap.reviews.length);
  });

  it("marks today as open while due reviews are left and complete once they are done", () => {
    const snap = setup();
    studyDay(snap, T0);
    const morning = T0 + 3 * DAY;
    const q = buildQueue(snap, morning);
    expect(q.now.some((s) => !s.isNew)).toBe(true);
    studyDay(snap, morning, 1);
    const open = progressHistory(snap, morning + 60_000);
    expect(open.days.at(-1)!.due).toBe(true);
    expect(open.days.at(-1)!.complete).toBe(false);
    studyDay(snap, morning + 120_000);
    const done = progressHistory(snap, morning + 3 * 3_600_000);
    expect(done.days.at(-1)!.complete).toBe(true);
  });

  it("does not count a day with nothing due as a gap", () => {
    const snap = setup();
    // learn everything for two weeks, then look at a day on which nothing was due
    for (let d = 0; d < 14; d++) studyDay(snap, T0 + d * DAY);
    const h = progressHistory(snap, T0 + 14 * DAY);
    const quiet = h.days.filter((d) => !d.outside && d.reviews === 0);
    for (const d of quiet) expect(d.due && !d.complete).toBe(false);
    expect(completedDueDays(h.days).complete).toBe(completedDueDays(h.days).due);
  });

  it("counts answers with 'again' and only reviews since `from`", () => {
    const snap = setup();
    studyDay(snap, T0, 200, 3);
    studyDay(snap, T0 + 2 * DAY, 200, 3);
    const all = progressHistory(snap, T0 + 3 * DAY);
    expect(all.good).toBeLessThan(all.reviews);
    expect(all.good).toBe(snap.reviews.filter((r) => r.rating === "good").length);
    const recent = progressHistory(snap, T0 + 3 * DAY, DEFAULT_SETTINGS, T0 + DAY);
    expect(recent.reviews).toBe(snap.reviews.filter((r) => r.reviewedAt >= T0 + DAY).length);
    expect(recent.days[0]!.start).toBe(dayStart(T0 + DAY, DEFAULT_SETTINGS.dayStartHour));
  });

  it("tracks safely memorized verses per month, ending with today's number", () => {
    const snap = setup();
    for (let d = 0; d < 150; d++) studyDay(snap, T0 + d * DAY);
    const now = T0 + 150 * DAY;
    const h = progressHistory(snap, now);
    expect(h.safeByMonth.length).toBeGreaterThanOrEqual(5);
    expect(h.safeByMonth.at(-1)!.at).toBe(now);
    expect(h.safeByMonth.at(-1)!.safe).toBe(overview(snap, now).safeVerses);
    expect(h.safeByMonth.at(-1)!.safe).toBeGreaterThan(0);
    expect(h.safeByMonth[0]!.safe).toBe(0);
    const values = h.safeByMonth.map((p) => p.safe);
    expect([...values].sort((a, b) => a - b)).toEqual(values); // only "good": never falls back
  });

  it("counts a verse as safe from when it was safe, even if its lower stages were retired later (Anki import)", () => {
    const snap = setup();
    for (let d = 0; d < 150; d++) studyDay(snap, T0 + d * DAY);
    const now = T0 + 150 * DAY;
    const before = progressHistory(snap, now).safeByMonth.map((p) => p.safe);
    // an import retires the resting stages at the time of the import, long after stage 3 began
    for (const c of snap.cards) if (c.retiredAt !== null) c.retiredAt = now;
    expect(progressHistory(snap, now).safeByMonth.map((p) => p.safe)).toEqual(before);
  });

  it("counts a stage brought back as help as active while it was studied", () => {
    const snap = setup();
    for (let d = 0; d < 150; d++) studyDay(snap, T0 + d * DAY);
    const stage1 = snap.cards.find((c) => c.stage === 1 && c.retiredAt !== null)!;
    const lastOwn = Math.max(...snap.reviews.filter((r) => r.cardId === stage1.id).map((r) => r.reviewedAt));
    // a later help review of stage 1: it was active (again) until then
    const help = T0 + 140 * DAY;
    snap.reviews.push({ id: "help", cardId: stage1.id, reviewedAt: help, rating: "good", durationMs: 1000, answerMode: "reveal" });
    stage1.retiredAt = help + DAY;
    expect(lastOwn).toBeLessThan(help);
    expect(effectiveRetirement(snap).get(stage1.id)).toBe(help);
  });
});

describe("completedDueDays", () => {
  const day = (due: boolean, complete: boolean) => ({ start: 0, reviews: 0, due, complete, outside: false });
  it("skips days without anything due and an unfinished today", () => {
    const days = [day(true, true), day(false, true), day(true, false), day(true, true), day(true, false)];
    expect(completedDueDays(days)).toEqual({ complete: 2, due: 3 });
  });
});

describe("progress history cache", () => {
  // a fresh copy of the core has an empty cache: what a first computation gives
  async function cold(snap: Snapshot, now: number, settings = DEFAULT_SETTINGS) {
    vi.resetModules();
    const fresh = await import("../src");
    return fresh.progressHistory(structuredClone(snap), now, settings);
  }

  it("gives the same result as a first computation after new reviews, an undo and other settings", async () => {
    const snap = setup();
    for (let d = 0; d < 20; d++) studyDay(snap, T0 + d * DAY, 200, 7);
    let now = T0 + 20 * DAY;
    expect(progressHistory(snap, now)).toEqual(await cold(snap, now));

    // more reviews (the log grows in place, like in the app)
    studyDay(snap, now, 200, 3);
    now += 3_600_000;
    expect(progressHistory(snap, now)).toEqual(await cold(snap, now));

    // undo: the last review disappears from the snapshot
    const undone = { ...snap, reviews: snap.reviews.slice(0, -1) };
    expect(progressHistory(undone, now)).toEqual(await cold(undone, now));

    // other retention and FSRS parameters
    const settings = { ...DEFAULT_SETTINGS, desiredRetention: 0.8 };
    expect(progressHistory(snap, now, settings)).toEqual(await cold(snap, now, settings));
  });

  it("warming ahead of time stops when asked and finishes later", () => {
    const snap = setup();
    for (let d = 0; d < 5; d++) studyDay(snap, T0 + d * DAY);
    let calls = 0;
    expect(warmProgressHistory(snap, DEFAULT_SETTINGS, () => ++calls > 2)).toBe(false);
    expect(warmProgressHistory(snap, DEFAULT_SETTINGS, () => false)).toBe(true);
    const now = T0 + 5 * DAY;
    expect(progressHistory(snap, now)).toEqual(progressHistory(structuredClone(snap), now));
  });
});

describe("weekRecap", () => {
  it("counts the last seven learning days, today last", () => {
    const snap = setup();
    const answers = studyDay(snap, T0);
    const w = weekRecap(snap, T0 + 3_600_000);
    expect(w.days).toHaveLength(7);
    expect(w.days.at(-1)!.start).toBe(dayStart(T0, DEFAULT_SETTINGS.dayStartHour));
    expect(w.days.at(-1)!.reviews).toBe(answers);
    expect(w.days.slice(0, 6).every((d) => d.reviews === 0)).toBe(true);
    expect(w.reviews).toBe(answers);
    expect(w.durationMs).toBe(answers * 4_000);
    expect(w.newChunks).toBe(new Set(snap.cards.filter((c) => c.stage === 1 && snap.reviews.some((r) => r.cardId === c.id)).map((c) => c.id)).size);
    expect(w.newChunks).toBeGreaterThan(0);
    expect(w.stepUps).toBe(0);
  });

  it("forgets what is older than a week, and counts stage step-ups", () => {
    const snap = setup();
    for (let d = 0; d < 30; d++) studyDay(snap, T0 + d * DAY);
    const now = T0 + 29 * DAY + 3_600_000;
    const w = weekRecap(snap, now);
    const from = w.days[0]!.start;
    expect(w.reviews).toBe(snap.reviews.filter((r) => r.reviewedAt >= from && r.reviewedAt <= now).length);
    expect(w.days.reduce((s, d) => s + d.reviews, 0)).toBe(w.reviews);
    // every stage studied over the month shows up in exactly one week
    let stepUps = 0;
    for (let d = 29; d >= 0; d -= 7) stepUps += weekRecap(snap, T0 + d * DAY + 3_600_000).stepUps;
    const studied = new Set(snap.reviews.map((r) => r.cardId));
    expect(stepUps).toBe(snap.cards.filter((c) => c.stage > 1 && studied.has(c.id)).length);
    expect(stepUps).toBeGreaterThan(0);
  });

  it("is empty without reviews", () => {
    const w = weekRecap(setup(), T0);
    expect(w).toMatchObject({ reviews: 0, durationMs: 0, newChunks: 0, stepUps: 0 });
  });
});

describe("secondsPerCard", () => {
  const withReviews = (times: number[], at = T0) => {
    const snap = setup();
    const card = snap.cards[0]!.id;
    times.forEach((ms, i) => snap.reviews.push({ id: `r${i}`, cardId: card, reviewedAt: at - i * 60_000, rating: "good", durationMs: ms, answerMode: "reveal" }));
    return snap;
  };

  it("uses the default until there are 20 timed reviews", () => {
    expect(secondsPerCard(setup(), T0)).toBe(DEFAULT_SECONDS_PER_CARD);
    expect(secondsPerCard(withReviews(Array(19).fill(4_000)), T0)).toBe(DEFAULT_SECONDS_PER_CARD);
    expect(secondsPerCard(withReviews(Array(20).fill(4_000)), T0)).toBe(4);
  });

  it("averages the recent answer times, each capped at a minute", () => {
    expect(secondsPerCard(withReviews([...Array(19).fill(6_000), 10 * 60_000]), T0)).toBeCloseTo((19 * 6 + 60) / 20, 5);
    // untimed reviews (0 ms) do not count
    expect(secondsPerCard(withReviews([...Array(20).fill(5_000), ...Array(30).fill(0)]), T0)).toBe(5);
  });

  it("looks at the last four weeks and the newest 500 reviews only", () => {
    const snap = withReviews(Array(30).fill(20_000), T0 - 40 * DAY); // old and slow
    const card = snap.cards[0]!.id;
    for (let i = 0; i < 600; i++) snap.reviews.push({ id: `n${i}`, cardId: card, reviewedAt: T0 - i * 60_000, rating: "good", durationMs: i < 500 ? 3_000 : 30_000, answerMode: "reveal" });
    expect(secondsPerCard(snap, T0)).toBe(3);
  });

  it("gives whole minutes, at least one", () => {
    expect(minutesFor(0, 10)).toBe(1);
    expect(minutesFor(30, 4)).toBe(2);
    expect(minutesFor(45, 12)).toBe(9);
  });
});

describe("the reference card waiting for a free day", () => {
  // It is only offered on a day without its collection's chunks (buildQueue), so while it
  // waits it neither makes a day incomplete nor shows up in today's forecast.
  it("does not count as due on days its collection is studied", () => {
    const snap = setup();
    // the reference card already answered once: from now on it is due now and then
    const ref = snap.cards.find(isReferenceCard)!;
    ref.unlockedAt = T0 - 3 * DAY;
    cardFace(snap, ref);
    applyReview(snap, ref.id, "good", T0 - 3 * DAY, 4_000);
    let waited = 0;
    for (let d = 0; d < 60; d++) {
      const done = T0 + d * DAY + 3 * 3_600_000;
      studyDay(snap, T0 + d * DAY);
      const st = cardStatus(snap, ref, done);
      if (st.active && !st.isNew && st.due < nextDayStart(done, DEFAULT_SETTINGS.dayStartHour)) waited++;
      expect(buildQueue(snap, done).now).toEqual([]);
      if (!st.isNew && st.due < done) expect(buildQueue(snap, done).now.some((x) => x.card.id === ref.id)).toBe(false);
      expect(overview(snap, done).forecast[0]).toBe(0);
    }
    expect(waited).toBeGreaterThan(0);
    const h = progressHistory(snap, T0 + 59 * DAY + 3 * 3_600_000);
    const r = completedDueDays(h.days, 60);
    expect(r.due).toBeGreaterThan(5);
    expect(r.complete).toBe(r.due);
  });
});
