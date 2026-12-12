// Learning longer texts (docs/planung/02-lernmodell-lange-texte.md).
// Nothing here creates cards: the daily breakdown only describes the queue,
// recitation answers the cards that are due anyway, transitions are read from
// the stage-3 card ("How does it continue?") and similar passages are notes.

import { applyReview, buildQueue, cardsOfSegment, reviewsOf, type CardStatus, type Queue, type Snapshot } from "./engine";
import { uid } from "./ids";
import { DEFAULT_SETTINGS, isReferenceCard, type AnswerMode, type Card, type Rating, type Review, type Settings, type SimilarPair } from "./model";
import { segmentsOf } from "./render";
import { State } from "./scheduler/fsrs";

// ------------------------------------------------------- daily breakdown

export interface QueueBreakdown {
  /** Stage 1–2, or stage 3 that is not yet safe (Sabqi). */
  consolidate: number;
  /** Stage 3 with stability ≥ safeStabilityDays (Manzil). */
  keep: number;
  /** New chunks, after the reviews (Sabaq). */
  fresh: number;
}

/** Splits today's queue into "consolidate", "keep safe" and "new" (display only). */
export function queueBreakdown(queue: Queue, settings: Settings = DEFAULT_SETTINGS): QueueBreakdown {
  const result: QueueBreakdown = { consolidate: 0, keep: 0, fresh: 0 };
  for (const s of queue.now) {
    if (s.isNew) result.fresh++;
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
  /** False where the word differs from the other passage. */
  same: boolean;
}

/** Normalised form for comparing words: case, punctuation and old spellings (daß/dass) ignored. */
export function normalizeWord(word: string): string {
  return word.toLowerCase().normalize("NFC").replace(/ß/g, "ss").replace(/[^\p{L}\p{N}]/gu, "");
}

/** Word-level difference of two passages (longest common subsequence). */
export function wordDiff(a: string, b: string): { a: DiffWord[]; b: DiffWord[] } {
  const wa = a.split(/\s+/).filter(Boolean);
  const wb = b.split(/\s+/).filter(Boolean);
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
    a: wa.map((text, i) => ({ text, same: sameA[i]! || na[i] === "" })),
    b: wb.map((text, i) => ({ text, same: sameB[i]! || nb[i] === "" })),
  };
}
