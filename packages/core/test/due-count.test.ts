// "n due" per collection matches what the start page still offers; chunks held back by the
// daily limit count as waiting, not as due.
import { describe, expect, it } from "vitest";
import { applyReview, buildQueue, collectionProgress, createCollection, DEFAULT_SETTINGS, emptySnapshot, type Snapshot } from "../src";

const T0 = new Date(2026, 11, 29, 9, 0, 0).getTime();
const DAY = 86_400_000;
const settings = { ...DEFAULT_SETTINGS, newSegmentsPerDay: 5 };

function make(...sizes: number[]): Snapshot {
  const snap = emptySnapshot();
  sizes.forEach((n, i) => {
    const words = Array.from({ length: n }, (_, k) => `Abschnitt Nummer ${k},`);
    const c = createCollection({ title: `S${i}`, verses: [{ number: "1", text: words.join(" ") }], chunks: [words] }, T0 - 10 + i);
    snap.collections.push(c.collection);
    snap.segments.push(...c.segments);
    snap.cards.push(...c.cards);
  });
  return snap;
}
const counts = (snap: Snapshot, now: number) => snap.collections.map((c) => {
  const p = collectionProgress(snap, c.id, now, settings);
  return [p.dueToday, p.newWaiting];
});
/** Studies until the queue is empty; returns the time after. */
function studyAll(snap: Snapshot, from: number): number {
  let now = from;
  for (let i = 0; i < 200; i++) {
    const q = buildQueue(snap, now, settings);
    const next = q.now[0] ?? q.later[0];
    if (!next) return now;
    now = Math.max(now + 5_000, next.isNew ? 0 : next.due);
    applyReview(snap, next.card.id, "good", now, 0, settings);
  }
  throw new Error("queue never empty");
}

describe("due and waiting chunks per collection", () => {
  it("counts only today's new chunks as due, the rest as waiting", () => {
    expect(counts(make(12), T0)).toEqual([[5, 7]]);
    // the limit is shared: the second collection has its turn later
    expect(counts(make(12, 3), T0)).toEqual([[5, 7], [0, 3]]);
  });

  it("shows nothing due once everything for today is done", () => {
    const snap = make(12);
    const now = studyAll(snap, T0);
    expect(counts(snap, now)).toEqual([[0, 7]]);
    // tomorrow: the next five, and the sum always matches the queue
    const q = buildQueue(snap, T0 + DAY, settings);
    const [due, waiting] = counts(snap, T0 + DAY)[0]!;
    expect(due).toBe(q.now.length + q.later.length);
    expect(waiting).toBe(2);
  });
});
