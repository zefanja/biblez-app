import { describe, expect, it } from "vitest";
import {
  applyReview,
  undoReview, applyStageMode, buildQueue, cardFace, cardStatus, collectionProgress, createCollection, DEFAULT_SETTINGS, emptySnapshot,
  fallbackCandidate, nextDayStart, overview, reactivate, replay, SAMPLES, REFERENCE_STAGE, referenceCardOf, isReferenceCard, type Snapshot,
} from "../src";

const DAY = 86_400_000;
const T0 = new Date(2026, 10, 20, 9, 0, 0).getTime(); // 20 Nov 2026, 09:00 local

function setup(sampleIndex = 0): Snapshot {
  const snap = emptySnapshot();
  const s = SAMPLES[sampleIndex]!;
  const created = createCollection({ title: s.title, verses: s.verses, translation: s.translation, source: "bundled" }, T0);
  snap.collections.push(created.collection);
  snap.segments.push(...created.segments);
  snap.cards.push(...created.cards);
  return snap;
}

/** Studies everything in the queue at `now`, answering with `rate`. Returns number of answers. */
function studyDay(snap: Snapshot, now: number, rate: (face: ReturnType<typeof cardFace>) => "again" | "good" = () => "good"): number {
  let t = now;
  let answers = 0;
  for (let guard = 0; guard < 200; guard++) {
    const q = buildQueue(snap, t);
    const next = q.now[0] ?? (q.later[0] && q.later[0].due - t < 30 * 60_000 ? q.later[0] : undefined);
    if (!next) break;
    t = Math.max(t, next.due) + 5_000;
    applyReview(snap, next.card.id, rate(cardFace(snap, next.card)), t, 4_000);
    answers++;
  }
  return answers;
}

describe("collections", () => {
  it("creates a segment per chunk and three cards per segment, only stage 1 active", () => {
    const snap = setup();
    expect(snap.collections[0]!.kind).toBe("verse");
    expect(snap.segments.map((s) => s.part)).toEqual(["a", "b", "c", "d", "e"]);
    // 5 × 3 stage cards + the locked reference card of the single verse
    expect(snap.cards).toHaveLength(16);
    expect(snap.cards.filter((c) => c.stage === REFERENCE_STAGE)).toEqual([expect.objectContaining({ unlockedAt: null, segmentId: snap.segments[0]!.id })]);
    expect(snap.cards.filter((c) => c.unlockedAt !== null).every((c) => c.stage === 1)).toBe(true);
    expect(new Set(snap.cards.map((c) => c.ankiCardId)).size).toBe(16);
  });

  it("renders stage prompts with context", () => {
    const snap = setup();
    const card = snap.cards.find((c) => c.stage === 1 && c.segmentId === snap.segments[2]!.id)!;
    const face = cardFace(snap, card);
    expect(face.reference).toBe("Johannes 3,16c");
    expect(face.context).toEqual(["Also hat Gott die Welt geliebt,", "daß er seinen eingeborenen Sohn gab,"]);
    expect(face.prompt).toBe("auf daß a, die an ihn g,");
    expect(face.answerLines).toEqual(["auf daß alle, die an ihn glauben,"]);
  });

  it("shows more gaps on stage 1 after a good answer, fewer after again", () => {
    const snap = setup();
    const card = snap.cards.find((c) => c.stage === 1 && c.segmentId === snap.segments[0]!.id)!;
    const gaps = () => cardFace(snap, card).prompt!.split(" ").filter((w) => /^\p{L},?$/u.test(w)).length;
    const first = cardFace(snap, card).prompt;
    expect(first).toBe("Also hat G die Welt g,");
    const review = applyReview(snap, card.id, "good", T0).review;
    expect(gaps()).toBe(4);
    undoReview(snap, review.id, [{ ...card }]);
    expect(cardFace(snap, card).prompt).toBe(first);
    applyReview(snap, card.id, "good", T0 + 1_000);
    const second = cardFace(snap, card).prompt;
    applyReview(snap, card.id, "good", T0 + 700_000);
    expect(gaps()).toBe(4);
    expect(cardFace(snap, card).prompt).not.toBe(second);
    applyReview(snap, card.id, "again", T0 + 800_000);
    expect(gaps()).toBe(2);
    // brought back as help, or started over: gentle again
    applyReview(snap, card.id, "good", T0 + 900_000);
    card.helpSince = T0 + 1_000_000;
    expect(gaps()).toBe(2);
    card.helpSince = null;
    card.resetAt = T0 + 1_000_000;
    expect(cardFace(snap, card).prompt).toBe(first);
  });

  it("asks for the next two chunks on stage 3, like the add-on's Card 4", () => {
    const snap = setup();
    const stage3 = (i: number) => cardFace(snap, snap.cards.find((c) => c.stage === 3 && c.segmentId === snap.segments[i]!.id)!);
    const face = stage3(2);
    expect(face.prompt).toBeNull();
    expect(face.answerLines).toEqual(["auf daß alle, die an ihn glauben,", "nicht verloren werden,"]);
    expect(face.answerLabels).toEqual(["c", "d"]);
    // nothing before it: with the verse number
    expect(stage3(0).answerLabels).toEqual(["16a", "b"]);
    expect(face.answer).toBe("auf daß alle, die an ihn glauben, nicht verloren werden,");
    // the last chunk has nothing after it
    expect(stage3(4).answerLines).toEqual(["sondern das ewige Leben haben."]);
    // per collection: three chunks in a row, three before as context
    snap.collections[0]!.reciteLines = 3;
    expect(stage3(1).answerLines).toHaveLength(3);
    expect(stage3(3).context).toHaveLength(3);
    snap.collections[0]!.reciteLines = 1;
    expect(stage3(2).answerLines).toEqual(["auf daß alle, die an ihn glauben,"]);
    expect(stage3(2).context).toEqual(["daß er seinen eingeborenen Sohn gab,"]);
    // collections from before the setting existed behave like the add-on's default
    delete snap.collections[0]!.reciteLines;
    expect(stage3(2).answerLines).toHaveLength(2);
  });

  it("takes the default for new collections from the settings", () => {
    const s = SAMPLES[0]!;
    expect(createCollection({ title: "x", verses: s.verses }, T0, { ...DEFAULT_SETTINGS, reciteLines: 4 }).collection.reciteLines).toBe(4);
    expect(createCollection({ title: "x", verses: s.verses, reciteLines: 9 }, T0).collection.reciteLines).toBe(5);
  });
});

describe("queue", () => {
  it("offers only stage 1 on day one, limited by the new-per-day setting", () => {
    const snap = setup(1); // Psalm 23 → many segments
    const q = buildQueue(snap, T0);
    expect(q.now).toHaveLength(DEFAULT_SETTINGS.newSegmentsPerDay);
    expect(q.now.every((s) => s.card.stage === 1)).toBe(true);
  });

  it("brings an 'again' card back in the same session", () => {
    const snap = setup();
    const first = buildQueue(snap, T0).now[0]!;
    applyReview(snap, first.card.id, "again", T0);
    const q = buildQueue(snap, T0 + 2 * 60_000);
    expect(q.now.some((s) => s.card.id === first.card.id)).toBe(true);
  });
});

describe("one stage at a time", () => {
  it("unlocks stage 2 only on a later day and retires stage 1", () => {
    const snap = setup();
    let day = 0;
    let unlockedOn = -1;
    while (day < 60 && unlockedOn < 0) {
      studyDay(snap, T0 + day * DAY);
      if (snap.cards.some((c) => c.stage === 2 && c.unlockedAt !== null)) unlockedOn = day;
      day++;
    }
    expect(unlockedOn).toBeGreaterThan(0);
    const stage2 = snap.cards.filter((c) => c.stage === 2 && c.unlockedAt !== null);
    for (const c2 of stage2) {
      const c1 = snap.cards.find((c) => c.segmentId === c2.segmentId && c.stage === 1)!;
      expect(c1.retiredAt).not.toBeNull();
      expect(c2.unlockedAt).toBe(nextDayStart(c1.retiredAt!, DEFAULT_SETTINGS.dayStartHour));
    }
  });

  it("never schedules two stages of the same segment on one day", () => {
    const snap = setup(1);
    for (let day = 0; day < 120; day++) {
      const q = buildQueue(snap, T0 + day * DAY);
      const segs = q.now.map((s) => s.card.segmentId);
      expect(new Set(segs).size).toBe(segs.length);
      studyDay(snap, T0 + day * DAY);
    }
    // after four months of daily "good", John-style progression reaches stage 3 everywhere
    const prog = collectionProgress(snap, snap.collections[0]!.id, T0 + 120 * DAY);
    expect(prog.verses.every((v) => v.stage === 3)).toBe(true);
    expect(overview(snap, T0 + 120 * DAY).safeVerses).toBeGreaterThan(0);
  });

  it("offers the previous stage as help after two 'again' in a row", () => {
    const snap = setup();
    for (let day = 0; day < 60 && !snap.cards.some((c) => c.stage === 2 && c.unlockedAt !== null); day++) studyDay(snap, T0 + day * DAY);
    const c2 = snap.cards.find((c) => c.stage === 2 && c.unlockedAt !== null)!;
    const t = c2.unlockedAt! + 3_600_000;
    applyReview(snap, c2.id, "again", t);
    expect(fallbackCandidate(snap, c2.id)).toBeNull();
    applyReview(snap, c2.id, "again", t + 11 * 60_000);
    expect(fallbackCandidate(snap, c2.id)?.stage).toBe(1);
  });

  it("brings the help stage up right away and lets it rest again once it sits", () => {
    const snap = setup();
    for (let day = 0; day < 60 && !snap.cards.some((c) => c.stage === 2 && c.unlockedAt !== null); day++) studyDay(snap, T0 + day * DAY);
    const c2 = snap.cards.find((c) => c.stage === 2 && c.unlockedAt !== null)!;
    let t = c2.unlockedAt! + 3_600_000;
    applyReview(snap, c2.id, "again", t);
    applyReview(snap, c2.id, "again", (t += 11 * 60_000));
    const help = reactivate(fallbackCandidate(snap, c2.id)!, (t += 1_000));
    // stage 1 still has a schedule weeks ahead, yet it comes up now, before stage 2 again
    expect(buildQueue(snap, t).now[0]?.card.id).toBe(help.id);
    // "again" on the help: it stays active while it does not sit yet
    applyReview(snap, help.id, "again", (t += 5_000));
    expect(help.retiredAt).toBeNull();
    // learned again over the next days → rests again, stage 2 stays active
    for (let day = 1; day < 40 && help.retiredAt === null; day++) studyDay(snap, t + day * DAY);
    expect(help.retiredAt).not.toBeNull();
    expect(help.helpSince).toBeNull();
    expect(c2.retiredAt).toBeNull();
    const active = snap.cards.filter((c) => c.segmentId === c2.segmentId && c.unlockedAt !== null && c.retiredAt === null);
    expect(active.map((c) => c.stage)).toEqual([2]);
  });
});

describe("switching the stage mode", () => {
  const activeStages = (snap: Snapshot, segId: string) =>
    snap.cards.filter((c) => c.segmentId === segId && c.unlockedAt !== null && c.retiredAt === null).map((c) => c.stage).sort();

  it("activates every stage, and back to the highest studied stage per segment", () => {
    const snap = setup(1);
    for (let day = 0; day < 4; day++) studyDay(snap, T0 + day * DAY);
    const now = T0 + 4 * DAY;
    const before = new Map(snap.segments.map((s) => [s.id, activeStages(snap, s.id)]));
    const stages = new Set([...before.values()].map((st) => st[0]));
    expect(stages.size).toBeGreaterThan(1); // segments on different stages

    const on = applyStageMode(snap, { ...DEFAULT_SETTINGS, allStagesAtOnce: true }, now);
    expect(on.length).toBeGreaterThan(0);
    for (const s of snap.segments) expect(activeStages(snap, s.id)).toEqual([1, 2, 3]);
    const settings = { ...DEFAULT_SETTINGS, allStagesAtOnce: true };
    const q = buildQueue(snap, now, settings).now.map((x) => x.card.segmentId);
    expect(new Set(q).size).toBe(q.length); // still one card per segment and day

    applyStageMode(snap, DEFAULT_SETTINGS, now);
    for (const s of snap.segments) expect(activeStages(snap, s.id)).toEqual(before.get(s.id));
    expect(applyStageMode(snap, DEFAULT_SETTINGS, now)).toEqual([]); // nothing left to change
  });
});

describe("session behaviour", () => {
  it("new cards keep the second learning step and come back after the other cards", () => {
    const snap = setup();
    const order: string[] = [];
    let t = T0;
    for (let i = 0; i < 30; i++) {
      const q = buildQueue(snap, t);
      const next = q.now[0];
      if (!next) break;
      order.push(`${cardFace(snap, next.card).segment.part}${next.isNew ? "" : "'"}`);
      t += 20_000;
      applyReview(snap, next.card.id, "good", t);
    }
    // a..e once as new, then each again in its 10-minute step (learn-ahead at the end)
    expect(order).toEqual(["a", "b", "c", "d", "e", "a'", "b'", "c'", "d'", "e'"]);
  });

  it("shuffles due reviews but keeps the order stable within a day", () => {
    const snap = setup(1);
    for (let day = 0; day < 4; day++) studyDay(snap, T0 + day * DAY);
    const at = T0 + 6 * DAY;
    const a = buildQueue(snap, at).now.filter((s) => !s.isNew).map((s) => s.card.id);
    const b = buildQueue(snap, at + 3_600_000).now.filter((s) => !s.isNew).map((s) => s.card.id);
    expect(a.length).toBeGreaterThan(3);
    expect(b).toEqual(a);
    const positions = a.map((id) => snap.segments.findIndex((s) => s.id === snap.cards.find((c) => c.id === id)!.segmentId));
    expect(positions).not.toEqual([...positions].sort((x, y) => x - y));
  });
});

describe("cached card state", () => {
  const fresh = (snap: Snapshot, now: number) =>
    snap.cards.map((c) => {
      const reviews = snap.reviews.filter((r) => r.cardId === c.id);
      const { card } = replay(reviews, DEFAULT_SETTINGS.desiredRetention, c.unlockedAt ?? now);
      return [reviews.length, card.due.getTime(), card.stability];
    });
  const cached = (snap: Snapshot, now: number) =>
    snap.cards.map((c) => {
      const s = cardStatus(snap, c, now);
      return [s.reviewCount, s.due, s.fsrs.stability];
    });

  it("matches a fresh replay after in-place reviews, copies and replaced histories", () => {
    let snap = setup(1);
    for (let day = 0; day < 3; day++) {
      studyDay(snap, T0 + day * DAY);
      expect(cached(snap, T0 + day * DAY)).toEqual(fresh(snap, T0 + day * DAY));
    }
    // the app copies the snapshot before every review
    snap = { ...snap, cards: snap.cards.map((c) => ({ ...c })), reviews: [...snap.reviews] };
    studyDay(snap, T0 + 5 * DAY, () => "again");
    expect(cached(snap, T0 + 5 * DAY)).toEqual(fresh(snap, T0 + 5 * DAY));
    // a restored backup can hold a shorter history for the same cards
    snap.reviews = snap.reviews.slice(0, Math.floor(snap.reviews.length / 2));
    expect(cached(snap, T0 + 5 * DAY)).toEqual(fresh(snap, T0 + 5 * DAY));
    // other retention, other schedule
    const settings = { ...DEFAULT_SETTINGS, desiredRetention: 0.8 };
    const c = snap.cards.find((k) => snap.reviews.some((r) => r.cardId === k.id))!;
    const expected = replay(snap.reviews.filter((r) => r.cardId === c.id), 0.8, c.unlockedAt!).card.due.getTime();
    expect(cardStatus(snap, c, T0 + 5 * DAY, settings).due).toBe(expected);
    // personal FSRS parameters change the schedule as well
    const params = [0.1446, 0.321, 9.2285, 23.2285, 6.0656, 0.4788, 3.527, 0.0013, 1.9091, 0.143, 0.8815, 1.5598, 0.0459, 0.3181, 1.7952, 0.061, 1.9672, 0.6818, 0.1176, 0.2559, 0.2041];
    const own = replay(snap.reviews.filter((r) => r.cardId === c.id), 0.9, c.unlockedAt!, params).card.due.getTime();
    expect(cardStatus(snap, c, T0 + 5 * DAY, { ...DEFAULT_SETTINGS, fsrsParams: params }).due).toBe(own);
    expect(own).not.toBe(cardStatus(snap, c, T0 + 5 * DAY).due);
  });
});

describe("reference card (text → reference)", () => {
  it("starts the day after the last chunk reached stage 3, and only once no chunk is studied that day", () => {
    const snap = setup();
    const ref = referenceCardOf(snap, snap.collections[0]!.id)!;
    expect(ref).toBeDefined();
    expect(fallbackCandidate(snap, ref.id)).toBeNull();
    let unlockedOn: number | null = null;
    for (let d = 0; d < 120 && ref.unlockedAt === null; d++) {
      studyDay(snap, T0 + d * DAY);
      if (ref.unlockedAt !== null) unlockedOn = d;
    }
    expect(unlockedOn).not.toBeNull();
    // unlocked together with the last stage 3, so the chunks all sit on stage 3
    expect(snap.cards.filter((c) => c.stage === 3).every((c) => c.unlockedAt !== null)).toBe(true);
    // … from the same (next) day on as the last chunk's stage 3
    expect(ref.unlockedAt).toBe(Math.max(...snap.cards.filter((c) => c.stage === 3).map((c) => c.unlockedAt!)));
    expect(ref.unlockedAt).toBeGreaterThan(T0 + unlockedOn! * DAY);
    // it is studied on some later day, never on a day with chunk reviews of the verse
    let studied = false;
    for (let d = unlockedOn! + 1; d < unlockedOn! + 60 && !studied; d++) {
      const day = T0 + d * DAY;
      const q = buildQueue(snap, day);
      const withRef = q.now.some((s) => s.card.id === ref.id);
      if (withRef) {
        expect(q.now.some((s) => !isReferenceCard(s.card))).toBe(false);
        studied = true;
      }
      studyDay(snap, day);
    }
    expect(studied).toBe(true);
    // it counts as due in the collection's progress, not as a stage of a verse
    const progress = collectionProgress(snap, snap.collections[0]!.id, T0 + 200 * DAY);
    expect(progress.reference).toMatchObject({ active: true });
    expect(progress.verses.every((v) => v.stage === 3)).toBe(true);
  });

  it("follows the stage mode: active in Anki mode, locked again before stage 3", () => {
    const snap = setup();
    const ref = referenceCardOf(snap, snap.collections[0]!.id)!;
    applyStageMode(snap, { ...DEFAULT_SETTINGS, allStagesAtOnce: true }, T0);
    expect(ref.unlockedAt).toBe(T0);
    applyStageMode(snap, DEFAULT_SETTINGS, T0);
    expect(ref.unlockedAt).toBeNull();
  });

  it("only single verses get one; passages don't", () => {
    const passage = createCollection({ title: "Ps 23,1-2", verses: [{ number: "1", text: "Der HERR ist mein Hirte, mir wird nichts mangeln." }, { number: "2", text: "Er weidet mich auf grüner Aue." }] }, T0);
    expect(passage.cards.some(isReferenceCard)).toBe(false);
    expect(passage.collection.ankiRefNoteId).toBeNull();
  });
});
