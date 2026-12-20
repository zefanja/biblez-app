// Looking back: what was learned on which day, and how the number of safely
// memorized verses grew. Everything is derived from the append-only review log
// (replayed through FSRS), so nothing new has to be stored.

import { countsForSchedule, indexedReviews, type Snapshot } from "./engine";
import { DEFAULT_SETTINGS, isReferenceCard, type Card, type Review, type Settings } from "./model";
import { dayStart, nextDayStart } from "./scheduler/day";
import { replayScheduled, schedulingKey } from "./scheduler/fsrs";

/** One learning day (starts at `settings.dayStartHour`). */
export interface ProgressDay {
  /** Start of the learning day (ms). */
  start: number;
  /** Reviews written on this day. */
  reviews: number;
  /** At least one review was due on this day (new chunks do not count). */
  due: boolean;
  /**
   * Nothing due was left over at the end of the day (for today: right now).
   * A day without anything due is complete too.
   */
  complete: boolean;
  /** Before the first review ever, or after today: not part of the history. */
  outside: boolean;
}

export interface SafePoint {
  /** End of the month (ms), the last point is `now`. */
  at: number;
  safe: number;
}

export interface ProgressHistory {
  firstReviewAt: number | null;
  /** Learning days from `from` up to and including today, oldest first. */
  days: ProgressDay[];
  /** Safely memorized verses at the end of each month since the first review. */
  safeByMonth: SafePoint[];
  /** Reviews from `from` until now. */
  reviews: number;
  /** Of these, answered with "good". */
  good: number;
  /** Time spent on these reviews. */
  durationMs: number;
}

const QUARTER_HOUR = 15 * 60_000;

/** Longest history shown, in days. */
const MAX_DAYS = 800;

/** A stretch in which a card waited to be reviewed: from its due date until it was reviewed (or retired). */
interface Waiting {
  from: number;
  until: number;
}

interface CardHistory {
  card: Card;
  /** Review times and the stability after each one, oldest first. */
  times: number[];
  stability: number[];
  waiting: Waiting[];
  /** When the card stopped being studied: see `retiredAt`. Infinity = still active. */
  retired: number;
}

/**
 * When a resting stage really stopped: its retiredAt, or the first review of a higher
 * stage of the same chunk if that came earlier. Imports from Anki retire the lower
 * stages at the time of the import, although the chunk was studied on a higher
 * stage long before; without this, history charts would count those stages as
 * active (and the chunk as not safe) for the whole time. Never before the card's own
 * last review, so a stage brought back as help counts as active while it was studied.
 */
export function effectiveRetirement(snapshot: Snapshot): Map<string, number> {
  const firstReview = new Map<string, number>();
  const lastReview = new Map<string, number>();
  for (const r of snapshot.reviews) {
    if (!countsForSchedule(snapshot, r)) continue; // from before a reset
    const f = firstReview.get(r.cardId);
    if (f === undefined || r.reviewedAt < f) firstReview.set(r.cardId, r.reviewedAt);
    if (r.reviewedAt > (lastReview.get(r.cardId) ?? -Infinity)) lastReview.set(r.cardId, r.reviewedAt);
  }
  const bySegment = new Map<string, Card[]>();
  for (const c of snapshot.cards) if (!isReferenceCard(c)) bySegment.set(c.segmentId, [...(bySegment.get(c.segmentId) ?? []), c]);
  const out = new Map<string, number>();
  for (const cards of bySegment.values()) {
    for (const c of cards) {
      if (c.retiredAt === null) continue;
      let at = c.retiredAt;
      for (const h of cards) if (h.stage > c.stage) at = Math.min(at, firstReview.get(h.id) ?? Infinity);
      // not before its own last review (a stage brought back as help was studied again)
      out.set(c.id, Math.max(at, lastReview.get(c.id) ?? -Infinity));
    }
  }
  return out;
}

/** A card's history replayed through FSRS: review times, stability and due date after each. */
interface Replayed {
  key: string;
  times: number[];
  stability: number[];
  due: number[];
}

// Replaying every card is the expensive part of the progress screen. Like the
// replay cache in engine.ts, the result is kept per card until its reviews, start
// time, retention or FSRS parameters change (reviews are append-only; an undo
// changes the last one, and so the key).
const replayedCache = new Map<string, Replayed>();

function replayedSteps(cardId: string, reviews: readonly Review[], createdAt: number, settings: Settings): Replayed {
  const last = reviews[reviews.length - 1];
  const key = `${schedulingKey(settings)}|${createdAt}|${reviews.length}|${reviews[0]?.id ?? ""}|${last?.id ?? ""}|${last?.reviewedAt ?? ""}`;
  const hit = replayedCache.get(cardId);
  if (hit?.key === key) return hit;
  const { steps } = replayScheduled(reviews, createdAt, settings);
  const out: Replayed = {
    key,
    times: steps.map((s) => s.review.reviewedAt),
    stability: steps.map((s) => s.after.stability),
    due: steps.map((s) => s.after.due.getTime()),
  };
  replayedCache.set(cardId, out);
  return out;
}

/**
 * Replays cards for the progress screen ahead of time (in idle moments), so opening it
 * does not stall. Stops as soon as `shouldStop` says so; returns true once every card
 * is replayed. Call it again later to go on.
 */
export function warmProgressHistory(snapshot: Snapshot, settings: Settings, shouldStop: () => boolean): boolean {
  for (const card of snapshot.cards) {
    if (shouldStop()) return false;
    const reviews = indexedReviews(snapshot, card.id);
    replayedSteps(card.id, reviews, card.unlockedAt ?? reviews[0]?.reviewedAt ?? 0, settings);
  }
  return true;
}

function cardHistories(snapshot: Snapshot, settings: Settings): Map<string, CardHistory> {
  const out = new Map<string, CardHistory>();
  const retirement = effectiveRetirement(snapshot);
  for (const card of snapshot.cards) {
    const reviews = indexedReviews(snapshot, card.id);
    const { times, stability, due } = replayedSteps(card.id, reviews, card.unlockedAt ?? reviews[0]?.reviewedAt ?? 0, settings);
    const waiting: Waiting[] = [];
    const retired = retirement.get(card.id) ?? card.retiredAt ?? Infinity;
    due.forEach((from, i) => {
      const until = Math.min(times[i + 1] ?? Infinity, retired);
      if (from < until) waiting.push({ from, until });
    });
    out.set(card.id, { card, times, stability, waiting, retired });
  }
  return out;
}

function stabilityAt(h: CardHistory, at: number): number {
  let s = 0;
  for (let i = 0; i < h.times.length && h.times[i]! <= at; i++) s = h.stability[i]!;
  return s;
}

function bySegment(histories: Map<string, CardHistory>): Map<string, CardHistory[]> {
  const cardsBySegment = new Map<string, CardHistory[]>();
  for (const h of histories.values()) {
    const list = cardsBySegment.get(h.card.segmentId);
    if (list) list.push(h);
    else cardsBySegment.set(h.card.segmentId, [h]);
  }
  return cardsBySegment;
}

/**
 * Safely memorized verses at `at`, by the same rule as collectionProgress: every
 * chunk on stage 3 and stable enough (the reference card does not count here).
 */
function safeVersesAt(segments: readonly SegmentCards[], at: number, settings: Settings): number {
  const verses = new Map<string, boolean>();
  for (const { verse, cards } of segments) {
    // cards are sorted by stage: the first active one is the current stage
    const active = cards.find((h) => h.card.unlockedAt !== null && h.card.unlockedAt <= at && h.retired > at);
    const ok = active?.card.stage === 3 && stabilityAt(active, at) >= settings.safeStabilityDays;
    verses.set(verse, (verses.get(verse) ?? true) && ok);
  }
  let n = 0;
  for (const ok of verses.values()) if (ok) n++;
  return n;
}

/** A segment's verse (collection + verse number) and its stage cards, lowest stage first. */
interface SegmentCards {
  verse: string;
  cards: CardHistory[];
}

function segmentCards(snapshot: Snapshot, cardsBySegment: Map<string, CardHistory[]>): SegmentCards[] {
  return snapshot.segments.map((seg) => ({
    verse: `${seg.collectionId}|${seg.verseNumber}`,
    cards: (cardsBySegment.get(seg.id) ?? []).filter((h) => !isReferenceCard(h.card)).sort((a, b) => a.card.stage - b.card.stage),
  }));
}

/**
 * The learning history from `from` (default: one year back) up to today.
 * Days are learning days (they start at `settings.dayStartHour`).
 */
export function progressHistory(
  snapshot: Snapshot,
  now: number = Date.now(),
  settings: Settings = DEFAULT_SETTINGS,
  from: number = now - 365 * 86_400_000,
): ProgressHistory {
  const histories = cardHistories(snapshot, settings);
  const firstReviewAt = snapshot.reviews.reduce<number | null>((m, r) => (m === null || r.reviewedAt < m ? r.reviewedAt : m), null);
  const today = dayStart(now, settings.dayStartHour);
  const firstDay = firstReviewAt === null ? Infinity : dayStart(firstReviewAt, settings.dayStartHour);

  // learning days from `from` until today
  const starts: number[] = [];
  const earliest = dayStart(Math.max(from, now - MAX_DAYS * 86_400_000), settings.dayStartHour);
  for (let s = earliest; s <= today; s = nextDayStart(s, settings.dayStartHour)) starts.push(s);

  const index = new Map(starts.map((s, i) => [s, i]));
  const days: ProgressDay[] = starts.map((start) => ({ start, reviews: 0, due: false, complete: true, outside: start < firstDay }));

  let reviews = 0;
  let good = 0;
  let durationMs = 0;
  // dayStart builds Date objects; within one quarter of an hour (all UTC offsets and
  // DST switches fall on those) the learning day is the same, so it is looked up once
  const dayOf = new Map<number, number>();
  const learningDay = (ts: number) => {
    const q = Math.floor(ts / QUARTER_HOUR);
    let d = dayOf.get(q);
    if (d === undefined) dayOf.set(q, (d = dayStart(ts, settings.dayStartHour)));
    return d;
  };
  // The reference card waits for a day on which no chunk of its collection is studied or
  // due (see buildQueue); until then it is not offered, so it does not count as due.
  const collectionOfSegment = new Map(snapshot.segments.map((s) => [s.id, s.collectionId]));
  const cardById = new Map(snapshot.cards.map((c) => [c.id, c]));
  const busy = new Map<string, Set<number>>();
  const markBusy = (card: Card | undefined, i: number) => {
    if (!card || isReferenceCard(card)) return;
    const col = collectionOfSegment.get(card.segmentId);
    if (col === undefined) return;
    const set = busy.get(col);
    if (set) set.add(i);
    else busy.set(col, new Set([i]));
  };
  for (const r of snapshot.reviews) {
    if (r.reviewedAt > now) continue;
    const i = index.get(learningDay(r.reviewedAt));
    if (i !== undefined) {
      days[i]!.reviews++;
      markBusy(cardById.get(r.cardId), i);
    }
    if (r.reviewedAt >= from) {
      reviews++;
      if (r.rating === "good") good++;
      durationMs += r.durationMs;
    }
  }

  // due / complete: walk each waiting stretch over the days it touches
  // (chunks first: they decide which days their collection is busy)
  const first = starts[0] ?? today;
  const ordered = [...histories.values()].sort((a, b) => Number(isReferenceCard(a.card)) - Number(isReferenceCard(b.card)));
  for (const h of ordered) {
    const reference = isReferenceCard(h.card);
    const busyDays = reference ? busy.get(collectionOfSegment.get(h.card.segmentId) ?? "") : undefined;
    for (const w of h.waiting) {
      if (w.until <= first || w.from > now) continue;
      for (let i = Math.max(0, index.get(dayStart(Math.max(w.from, first), settings.dayStartHour)) ?? 0); i < days.length; i++) {
        const day = days[i]!;
        const end = i === days.length - 1 ? now : nextDayStart(day.start, settings.dayStartHour);
        if (w.from >= end) break;
        if (w.until <= day.start) break;
        if (busyDays?.has(i)) continue;
        if (!reference) markBusy(h.card, i);
        day.due = true;
        if (w.until > end) day.complete = false;
      }
    }
  }
  for (const d of days) if (d.outside) Object.assign(d, { due: false, complete: true });

  // safe verses at the end of each month since the first review (the last point: now)
  const safeByMonth: SafePoint[] = [];
  if (firstReviewAt !== null) {
    const segments = segmentCards(snapshot, bySegment(histories));
    const f = new Date(firstReviewAt);
    for (let m = new Date(f.getFullYear(), f.getMonth() + 1, 1); m.getTime() <= now; m.setMonth(m.getMonth() + 1)) {
      const at = m.getTime() - 1;
      safeByMonth.push({ at, safe: safeVersesAt(segments, at, settings) });
    }
    safeByMonth.push({ at: now, safe: safeVersesAt(segments, now, settings) });
  }

  return { firstReviewAt, days, safeByMonth, reviews, good, durationMs };
}

/** Of the last `n` days with something due (today only once it is done), how many were completed. */
export function completedDueDays(days: readonly ProgressDay[], n = 28): { complete: number; due: number } {
  const window = days.slice(-n);
  const last = window[window.length - 1];
  const counted = window.filter((d) => d.due && !(d === last && !d.complete));
  return { complete: counted.filter((d) => d.complete).length, due: counted.length };
}

/** What happened on the last seven learning days (today included). Cheap: no FSRS replay. */
export interface WeekRecap {
  /** The seven learning days, oldest first; the last one is today. */
  days: { start: number; reviews: number }[];
  /** Reviews in these days. */
  reviews: number;
  /** Time spent on them. */
  durationMs: number;
  /** Chunks studied for the first time (first review of their stage-1 card). */
  newChunks: number;
  /** Stages 2 and 3 studied for the first time: a chunk moved up a stage. */
  stepUps: number;
}

export function weekRecap(snapshot: Snapshot, now: number = Date.now(), settings: Settings = DEFAULT_SETTINGS): WeekRecap {
  const h = settings.dayStartHour;
  const starts = [dayStart(now, h)];
  while (starts.length < 7) starts.unshift(dayStart(starts[0]! - 1, h));
  const from = starts[0]!;
  const days = starts.map((start) => ({ start, reviews: 0 }));

  let reviews = 0;
  let durationMs = 0;
  const firstReview = new Map<string, number>();
  for (const r of snapshot.reviews) {
    if (r.reviewedAt > now) continue;
    const f = firstReview.get(r.cardId);
    // a reset collection starts its chunks anew
    if ((f === undefined || r.reviewedAt < f) && countsForSchedule(snapshot, r)) firstReview.set(r.cardId, r.reviewedAt);
    if (r.reviewedAt < from) continue;
    reviews++;
    durationMs += r.durationMs;
    let i = days.length - 1;
    while (i > 0 && r.reviewedAt < days[i]!.start) i--;
    days[i]!.reviews++;
  }

  let newChunks = 0;
  let stepUps = 0;
  for (const card of snapshot.cards) {
    const f = firstReview.get(card.id);
    if (f === undefined || f < from || isReferenceCard(card)) continue;
    if (card.stage === 1) newChunks++;
    else stepUps++;
  }
  return { days, reviews, durationMs, newChunks, stepUps };
}

/** Estimate before there is enough history of one's own. */
export const DEFAULT_SECONDS_PER_CARD = 10;
/** Reviews needed before the own pace is used. */
const PACE_MIN_REVIEWS = 20;
/** At most this many recent reviews, from at most this many days back. */
const PACE_MAX_REVIEWS = 500;
const PACE_DAYS = 28;
/** A single answer counts with at most this long (a card left open is not the pace; Anki caps at 60 s too). */
const PACE_CAP_MS = 60_000;

/**
 * How long one card takes this learner: the average answer time of the recent
 * reviews (last 4 weeks, at most 500), each capped at a minute. Falls back to
 * DEFAULT_SECONDS_PER_CARD while there are fewer than 20 such reviews.
 */
export function secondsPerCard(snapshot: Snapshot, now: number = Date.now()): number {
  const from = now - PACE_DAYS * 86_400_000;
  // the newest ones (an import can add older reviews to the end of the list)
  const recent = snapshot.reviews
    .filter((r) => r.reviewedAt >= from && r.reviewedAt <= now && r.durationMs > 0) // 0: no time recorded
    .sort((a, b) => b.reviewedAt - a.reviewedAt)
    .slice(0, PACE_MAX_REVIEWS);
  if (recent.length < PACE_MIN_REVIEWS) return DEFAULT_SECONDS_PER_CARD;
  const total = recent.reduce((sum, r) => sum + Math.min(PACE_CAP_MS, r.durationMs), 0);
  return Math.max(2, total / recent.length / 1000);
}

/** Minutes for `cards` cards at this pace, at least 1. */
export function minutesFor(cards: number, seconds: number): number {
  return Math.max(1, Math.round((cards * seconds) / 60));
}
