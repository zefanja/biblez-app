import { describe, expect, it } from "vitest";
import {
  applyReview, cardStatus, changeSettings, createCollection, DEFAULT_SETTINGS, emptySnapshot, replay, replayScheduled, SAMPLES,
  type Review, type Settings, type Snapshot,
} from "../src";

const DAY = 86_400_000;
const T0 = new Date(2026, 0, 5, 9, 0, 0).getTime();

/** Parameters that forget much faster than the defaults (much shorter intervals). */
const FORGETFUL = [0.2, 1.2, 1.0, 8.3, 6.4, 0.83, 3.0, 0.001, 0.9, 0.17, 0.5, 1.48, 0.06, 0.26, 1.65, 0.6, 1.87, 0.54, 0.09, 0.07, 0.15];

function history(cards: number, days: number): Review[] {
  const reviews: Review[] = [];
  for (let c = 0; c < cards; c++) {
    let t = T0 + (c % 20) * DAY;
    for (let i = 0; t < T0 + days * DAY && i < 30; i++) {
      const r: Review = { id: `r${c}-${i}`, cardId: `c${c}`, reviewedAt: t, rating: i % 7 === 3 ? "again" : "good", durationMs: 2000, answerMode: "reveal" };
      reviews.push(r);
      // studied when due (with the default parameters)
      const { card } = replay(reviews.filter((x) => x.cardId === r.cardId), 0.9, reviews[0]!.reviewedAt);
      t = Math.max(card.due.getTime(), t + 60_000);
    }
  }
  return reviews;
}

function setup(): Snapshot {
  const snap = emptySnapshot();
  const s = SAMPLES[0]!;
  const created = createCollection({ title: s.title, verses: s.verses, translation: s.translation, source: "bundled" }, T0);
  snap.collections.push(created.collection);
  snap.segments.push(...created.segments);
  snap.cards.push(...created.cards);
  return snap;
}

describe("settings changes keep due dates (like Anki)", () => {
  it("records the old retention and parameters, unless rescheduling is on", () => {
    const now = T0 + 10 * DAY;
    const kept = changeSettings(DEFAULT_SETTINGS, { fsrsParams: FORGETFUL }, now);
    expect(kept.schedulingHistory).toEqual([{ until: now, desiredRetention: 0.9, fsrsParams: null }]);
    const twice = changeSettings(kept, { desiredRetention: 0.85 }, now + DAY);
    expect(twice.schedulingHistory).toEqual([
      { until: now, desiredRetention: 0.9, fsrsParams: null },
      { until: now + DAY, desiredRetention: 0.9, fsrsParams: FORGETFUL },
    ]);
    // other settings and unchanged values leave the history alone
    expect(changeSettings(twice, { newSegmentsPerDay: 7, fsrsParams: [...FORGETFUL] }, now + 2 * DAY).schedulingHistory).toBe(twice.schedulingHistory);
    // "reschedule cards": everything is planned with the new values
    const resched = changeSettings({ ...twice, rescheduleOnChange: true }, { fsrsParams: null }, now + 3 * DAY);
    expect(resched.schedulingHistory).toEqual([]);
  });

  it("is the plain replay without a history", () => {
    const reviews = history(3, 120).filter((r) => r.cardId === "c1");
    const plain = replay(reviews, 0.9, T0, FORGETFUL);
    const scheduled = replayScheduled(reviews, T0, { desiredRetention: 0.9, fsrsParams: FORGETFUL, schedulingHistory: [] });
    expect(scheduled.card).toEqual(plain.card);
    expect(scheduled.steps).toEqual(plain.steps);
  });

  it("new parameters do not make already scheduled cards due; with rescheduling they do", () => {
    const reviews = history(60, 200);
    const now = T0 + 200 * DAY;
    const dueCount = (settings: Settings) => {
      const byCard = new Map<string, Review[]>();
      for (const r of reviews) byCard.set(r.cardId, [...(byCard.get(r.cardId) ?? []), r]);
      let n = 0;
      for (const list of byCard.values()) if (replayScheduled(list, list[0]!.reviewedAt, settings, false).card.due.getTime() <= now) n++;
      return n;
    };
    const before = dueCount(DEFAULT_SETTINGS);
    const kept = changeSettings(DEFAULT_SETTINGS, { fsrsParams: FORGETFUL }, now);
    const resched = changeSettings({ ...DEFAULT_SETTINGS, rescheduleOnChange: true }, { fsrsParams: FORGETFUL }, now);
    expect(dueCount(kept)).toBe(before);
    expect(dueCount(resched)).toBeGreaterThan(before + 10);
  });

  it("the memory state uses the new parameters, and the next review is planned with them", () => {
    const snap = setup();
    const card = snap.cards.find((c) => c.stage === 1)!;
    let t = T0;
    for (let i = 0; i < 4; i++) {
      t = Math.max(t, cardStatus(snap, card, t).due) + 60_000;
      applyReview(snap, card.id, "good", t, 2000);
    }
    const before = cardStatus(snap, card, t);
    const settings = changeSettings(DEFAULT_SETTINGS, { fsrsParams: FORGETFUL }, t + 1000);
    const after = cardStatus(snap, card, t + 2000, settings);
    expect(after.due).toBe(before.due);
    expect(after.fsrs.stability).toBeLessThan(before.fsrs.stability);
    // answered on its due day: the new interval comes from the new parameters
    const at = before.due + 60_000;
    applyReview(snap, card.id, "good", at, 2000, settings);
    const next = cardStatus(snap, card, at + 1000, settings);
    const allNew = cardStatus(snap, card, at + 1000, { ...settings, schedulingHistory: [] });
    expect(next.due).toBe(allNew.due);
  });
});
