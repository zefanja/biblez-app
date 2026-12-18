import { createEmptyCard, default_w, fsrs, generatorParameters, Rating, type Card as FsrsCard } from "ts-fsrs";
import { describe, expect, it } from "vitest";
import { MIN_OPTIMIZE_REVIEWS, normalizeFsrsParams, optimizableReviews, optimizeFsrs, type Review } from "../src";

const DAY = 86_400_000;
const T0 = Date.UTC(2025, 0, 1, 9);

/** Seeded random numbers in [0, 1). */
function rng(seed: number) {
  let x = seed;
  return () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return (x >>> 0) / 2 ** 32;
  };
}

/**
 * Review history of a learner whose memory follows `truth`, scheduled with the
 * default parameters (as the app does before optimising): each answer is
 * remembered with the probability the true model gives.
 */
function simulate(truth: number[], cards: number, days: number, seed = 7): Review[] {
  const real = fsrs(generatorParameters({ w: truth, enable_fuzz: false, enable_short_term: false }));
  const sched = fsrs(generatorParameters({ enable_fuzz: false, enable_short_term: false }));
  const random = rng(seed);
  const reviews: Review[] = [];
  for (let c = 0; c < cards; c++) {
    let mem: FsrsCard = createEmptyCard(new Date(T0));
    let plan: FsrsCard = createEmptyCard(new Date(T0));
    let t = T0 + (c % 30) * DAY;
    for (let i = 0; t < T0 + days * DAY && i < 40; i++) {
      const r = i === 0 ? 1 : real.get_retrievability(mem, new Date(t), false);
      const good = i === 0 || random() < r;
      const grade = good ? Rating.Good : Rating.Again;
      mem = real.next(mem, new Date(t), grade).card;
      plan = sched.next(plan, new Date(t), grade).card;
      reviews.push({ id: `r${c}-${i}`, cardId: `c${c}`, reviewedAt: t, rating: good ? "good" : "again", durationMs: 3000, answerMode: "reveal" });
      t = Math.max(plan.due.getTime(), t + DAY);
    }
  }
  return reviews;
}

describe("FSRS optimisation", () => {
  it("keeps the defaults when there is too little data", () => {
    const reviews = simulate([...default_w], 5, 60);
    expect(optimizableReviews(reviews)).toBeLessThan(MIN_OPTIMIZE_REVIEWS);
    const res = optimizeFsrs(reviews);
    expect(res.params).toBeNull();
    expect(res.improved).toBe(false);
  });

  it("finds parameters that predict a learner's history better than the defaults", () => {
    // remembers much better than average: stability grows faster after each success
    const truth = [...default_w];
    truth[8] = 2.6;
    truth[10] = 1.3;
    const reviews = simulate(truth, 400, 365);
    const res = optimizeFsrs(reviews);
    expect(res.reviews).toBeGreaterThanOrEqual(MIN_OPTIMIZE_REVIEWS);
    expect(res.improved).toBe(true);
    expect(res.lossAfter).toBeLessThan(res.lossBefore);
    expect(res.params).toHaveLength(21);
    // valid FSRS-6 parameters (as stored in settings and exported to Anki)
    expect(normalizeFsrsParams(res.params!)).toEqual(res.params);
    // moved in the right direction
    expect(res.params![8]).toBeGreaterThan(default_w[8]!);
  });

  it("is deterministic (every device computes the same parameters)", () => {
    const reviews = simulate([...default_w], 150, 200, 3);
    const a = optimizeFsrs(reviews);
    const b = optimizeFsrs([...reviews].reverse());
    expect(a.params).toEqual(b.params);
  });

  it("does not propose new parameters when the current ones are already better", () => {
    const truth = [...default_w];
    truth[8] = 2.6;
    truth[10] = 1.3;
    const reviews = simulate(truth, 300, 365, 11);
    const first = optimizeFsrs(reviews);
    const again = optimizeFsrs(reviews, { current: first.params });
    expect(again.lossBefore).toBeCloseTo(first.lossAfter, 10);
    expect(again.improved).toBe(false);
  });
});
