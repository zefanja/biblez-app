// Learning longer texts (docs/planung/02-lernmodell-lange-texte.md).
// Nothing here creates cards: the daily breakdown only describes the queue,
// recitation answers the cards that are due anyway, transitions are read from
// the stage-3 card ("How does it continue?") and similar passages are notes.

import { applyReview, buildQueue, cardStatus, cardsOfSegment, reviewsOf, type CardStatus, type Queue, type Snapshot } from "./engine";
import { uid } from "./ids";
import { DEFAULT_SETTINGS, isReferenceCard, type AnswerMode, type Card, type Rating, type Review, type Settings, type SimilarPair } from "./model";
import { segmentsOf } from "./render";
import { State } from "./scheduler/fsrs";
import { splitWords, wordStarts } from "./text/words";

// ------------------------------------------------------- daily breakdown

export interface QueueBreakdown {
  /** Stage 1–2, or stage 3 that is not yet safe (Sabqi). */
  consolidate: number;
  /** Stage 3 with stability ≥ safeStabilityDays (Manzil). */
  keep: number;
  /** Known chunks that come for the first time on a higher stage (or as reference card). */
  stepUp: number;
  /** New chunks, never studied before (Sabaq). */
  fresh: number;
}

/** Splits today's queue into "consolidate", "keep safe", "one stage up" and "new" (display only); the sum is queue.now. */
export function queueBreakdown(queue: Queue, settings: Settings = DEFAULT_SETTINGS): QueueBreakdown {
  const result: QueueBreakdown = { consolidate: 0, keep: 0, stepUp: 0, fresh: 0 };
  for (const s of queue.now) {
    if (s.isNew && s.card.stage === 1) result.fresh++;
    else if (s.isNew) result.stepUp++;
    else if (isSafeStatus(s, settings)) result.keep++;
    else result.consolidate++;
  }
  return result;
}

function isSafeStatus(s: CardStatus, settings: Settings): boolean {
  return s.card.stage === 3 && s.fsrs.state === State.Review && s.fsrs.stability >= settings.safeStabilityDays;
}

// --------------------------------------------------- memorize and chain

/**
 * The new chunks of a collection that today's session would introduce, in
 * text order: these are the ones worth imprinting before the first card.
 */
export function chunksToMemorize(snapshot: Snapshot, collectionId: string, now: number = Date.now(), settings: Settings = DEFAULT_SETTINGS): string[] {
  const queue = buildQueue(snapshot, now, settings);
  const fresh = new Set(queue.now.filter((s) => s.isNew && s.card.stage === 1).map((s) => s.card.segmentId));
  return segmentsOf(snapshot, collectionId).filter((s) => fresh.has(s.id)).map((s) => s.id);
}

export interface IntroductionPlan {
  /** Segment ids that today's session introduces, in text order (chunksToMemorize). */
  today: string[];
  /** Chunks of the collection that were never studied. */
  unseen: number;
  /** Days until the first unseen chunk comes (0 = today); null when no new chunks are allowed. */
  startsIn: number | null;
  /** Learning days from today until every chunk was introduced (1 = all today); null as above. */
  days: number | null;
  /** The brake holds back new chunks today, so the day of the start is open. */
  braked: boolean;
}

/**
 * When the new chunks of a collection come: the daily limit is shared by all
 * collections and goes to the older ones first (same order as buildQueue).
 * An estimate: it assumes that the learner studies every day.
 */
export function introductionPlan(snapshot: Snapshot, collectionId: string, now: number = Date.now(), settings: Settings = DEFAULT_SETTINGS): IntroductionPlan {
  const queue = buildQueue(snapshot, now, settings);
  const today = chunksToMemorize(snapshot, collectionId, now, settings);
  const segById = new Map(snapshot.segments.map((s) => [s.id, s]));
  const createdAt = new Map(snapshot.collections.map((c) => [c.id, c.createdAt]));
  const own = createdAt.get(collectionId) ?? 0;
  let unseen = 0;
  let ahead = 0;
  for (const card of snapshot.cards) {
    const segment = card.stage === 1 ? segById.get(card.segmentId) : undefined;
    if (!segment) continue;
    const mine = segment.collectionId === collectionId;
    if (!mine && (createdAt.get(segment.collectionId) ?? 0) >= own) continue;
    const status = cardStatus(snapshot, card, now, settings);
    if (!status.active || !status.isNew) continue;
    if (mine) unseen++;
    else ahead++;
  }
  /** Day (0 = today) on which the n-th waiting new chunk comes. */
  const dayOf = (n: number): number | null => {
    if (settings.allStagesAtOnce || n <= queue.newLeftToday) return 0;
    if (settings.newSegmentsPerDay <= 0) return null;
    return Math.ceil((n - queue.newLeftToday) / settings.newSegmentsPerDay);
  };
  const last = dayOf(ahead + unseen);
  return { today, unseen, startsIn: dayOf(ahead + 1), days: last === null ? null : last + 1, braked: queue.braked };
}

// ------------------------------------------------------------ recitation

/**
 * The card that a recitation answers, per chunk: the one today's queue would
 * show next, if it is due and has been studied before. New chunks are not
 * introduced by reciting, and chunks that are not due are not graded.
 */
export function dueForRecitation(snapshot: Snapshot, now: number = Date.now(), settings: Settings = DEFAULT_SETTINGS): Map<string, CardStatus> {
  const queue = buildQueue(snapshot, now, settings);
  const map = new Map<string, CardStatus>();
  // reciting says the text, it does not answer the reference card
  for (const s of queue.now) if (!s.isNew && !isReferenceCard(s.card)) map.set(s.card.segmentId, s);
  return map;
}

export interface RecitationMark {
  segmentId: string;
  rating: Rating;
}

export interface RecitationResult {
  reviews: Review[];
  /** Cards whose unlock/retire fields changed (store them with the reviews). */
  changedCards: Card[];
  /** segmentId → graded card id. */
  graded: Map<string, string>;
  /** Chunks that were recited but not due: shown, not written. */
  skipped: string[];
}

/**
 * Writes one review per due chunk onto its active card (mutates the snapshot
 * like applyReview). The session's duration is split evenly over the graded chunks.
 */
export function applyRecitation(
  snapshot: Snapshot,
  marks: RecitationMark[],
  answerMode: AnswerMode,
  now: number = Date.now(),
  totalDurationMs = 0,
  settings: Settings = DEFAULT_SETTINGS,
): RecitationResult {
  const due = dueForRecitation(snapshot, now, settings);
  const toGrade = marks.filter((m) => due.has(m.segmentId));
  const share = toGrade.length ? Math.max(0, totalDurationMs) / toGrade.length : 0;
  const reviews: Review[] = [];
  const changed = new Map<string, Card>();
  const graded = new Map<string, string>();
  for (const m of toGrade) {
    const cardId = due.get(m.segmentId)!.card.id;
    const res = applyReview(snapshot, cardId, m.rating, now, share, settings, answerMode);
    reviews.push(res.review);
    for (const c of res.changedCards) changed.set(c.id, c);
    graded.set(m.segmentId, cardId);
  }
  return { reviews, changedCards: [...changed.values()], graded, skipped: marks.filter((m) => !due.has(m.segmentId)).map((m) => m.segmentId) };
}

// ----------------------------------------------------------- transitions

export interface WeakTransition {
  /** First chunk of the later verse; its stage-3 card checks the transition. */
  segmentId: string;
  cardId: string;
  fromVerse: string;
  toVerse: string;
  againCount: number;
}

export const TRANSITION_WINDOW_DAYS = 30;
export const TRANSITION_MIN_AGAIN = 2;

/**
 * Verse transitions that are shaky: the stage-3 card at the start of the next
 * verse got at least two "again" within the last 30 days.
 */
export function weakTransitions(snapshot: Snapshot, collectionId: string, now: number = Date.now()): WeakTransition[] {
  const since = now - TRANSITION_WINDOW_DAYS * 86_400_000;
  const segments = segmentsOf(snapshot, collectionId);
  const result: WeakTransition[] = [];
  for (let i = 1; i < segments.length; i++) {
    const prev = segments[i - 1]!;
    const seg = segments[i]!;
    if (seg.verseNumber === prev.verseNumber) continue;
    const card = cardsOfSegment(snapshot, seg.id).find((c) => c.stage === 3);
    if (!card) continue;
    const againCount = reviewsOf(snapshot, card.id).filter((r) => r.rating === "again" && r.reviewedAt >= since && r.reviewedAt <= now).length;
    if (againCount >= TRANSITION_MIN_AGAIN) result.push({ segmentId: seg.id, cardId: card.id, fromVerse: prev.verseNumber, toVerse: seg.verseNumber, againCount });
  }
  return result;
}

// ------------------------------------------------------ similar passages

export function createSimilarPair(segmentAId: string, segmentBId: string, note = "", now: number = Date.now()): SimilarPair {
  if (segmentAId === segmentBId) throw new Error("a passage cannot be similar to itself");
  return { id: uid(now), segmentAId, segmentBId, note: note.trim(), createdAt: now };
}

/** Pairs a chunk belongs to, with the other chunk of each pair. */
export function similarTo(snapshot: Snapshot, segmentId: string): { pair: SimilarPair; otherId: string }[] {
  return snapshot.similarPairs.flatMap((pair) =>
    pair.segmentAId === segmentId ? [{ pair, otherId: pair.segmentBId }] : pair.segmentBId === segmentId ? [{ pair, otherId: pair.segmentAId }] : []);
}

export interface DiffWord {
  text: string;
  /** Whether a space separates it from the word before. */
  space: boolean;
  /** False where the word differs from the other passage. */
  same: boolean;
}

/** Hebrew and Arabic vowel points and accents: optional in writing, unlike the vowel signs of e.g. Hindi. */
const OPTIONAL_MARKS_RE = /[\u0591-\u05C7\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;

/** Normalised form for comparing words: case, punctuation, optional vowel points and old spellings (daß/dass) ignored. */
export function normalizeWord(word: string): string {
  return word.toLowerCase().normalize("NFC").replace(/ß/g, "ss").replace(OPTIONAL_MARKS_RE, "").replace(/[^\p{L}\p{N}\p{M}]/gu, "");
}

/** Word-level difference of two passages (longest common subsequence). */
export function wordDiff(a: string, b: string): { a: DiffWord[]; b: DiffWord[] } {
  const wa = splitWords(a);
  const wb = splitWords(b);
  const spaces = (text: string) => wordStarts(text).map((at, i) => i > 0 && /\s/.test(text[at - 1]!));
  const spaceA = spaces(a);
  const spaceB = spaces(b);
  const na = wa.map(normalizeWord);
  const nb = wb.map(normalizeWord);
  const lcs: number[][] = Array.from({ length: wa.length + 1 }, () => new Array<number>(wb.length + 1).fill(0));
  for (let i = wa.length - 1; i >= 0; i--) {
    for (let j = wb.length - 1; j >= 0; j--) {
      lcs[i]![j] = na[i] === nb[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const sameA = new Array<boolean>(wa.length).fill(false);
  const sameB = new Array<boolean>(wb.length).fill(false);
  for (let i = 0, j = 0; i < wa.length && j < wb.length; ) {
    if (na[i] === nb[j]) {
      sameA[i++] = true;
      sameB[j++] = true;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) i++;
    else j++;
  }
    // a lone dash or similar has nothing to compare
  return {
    a: wa.map((text, i) => ({ text, space: spaceA[i]!, same: sameA[i]! || na[i] === "" })),
    b: wb.map((text, i) => ({ text, space: spaceB[i]!, same: sameB[i]! || nb[i] === "" })),
  };
}
