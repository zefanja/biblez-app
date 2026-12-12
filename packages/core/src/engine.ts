// The learning engine: creates collections, applies reviews (with the
// "one stage at a time" rules from product brief 4.3) and builds the daily queue.
// Pure functions over an in-memory snapshot; persistence is the caller's job.

import { ankiGuid, nextAnkiId, uid } from "./ids";
import {
  clampReciteLines,
  DEFAULT_RECITE_LINES,
  DEFAULT_SETTINGS,
  isReferenceCard,
  REFERENCE_STAGE,
  STAGES,
  type AnkiNotetypeLayout,
  type AnswerMode,
  type Card,
  type Collection,
  type Rating,
  type Review,
  type Segment,
  type Settings,
  type SimilarPair,
  type Stage,
} from "./model";
import { dayStart, nextDayStart } from "./scheduler/day";
import { paramsKey, replay, State, type FsrsCard, type FsrsParams } from "./scheduler/fsrs";
import { chunkVerse } from "./text/chunk";
import type { Verse } from "./text/parse";

export interface Snapshot {
  collections: Collection[];
  segments: Segment[];
  cards: Card[];
  reviews: Review[];
  /** Easily confused passages (not cards, not exported to Anki). */
  similarPairs: SimilarPair[];
  /** Note types of the user's Anki collection, by id (see AnkiNotetypeLayout). */
  ankiNotetypes?: AnkiNotetypeLayout[];
}

export function emptySnapshot(): Snapshot {
  return { collections: [], segments: [], cards: [], reviews: [], similarPairs: [], ankiNotetypes: [] };
}

// ---------------------------------------------------------------- creation

export interface NewCollectionInput {
  title: string;
  verses: Verse[];
  translation?: string | null;
  source?: "bundled" | "custom";
  learnReference?: boolean;
  /** Pre-split chunks per verse (from the edit screen); otherwise chunkVerse() is used. */
  chunks?: string[][];
  /** Chunks on stage 3; default Settings.reciteLines. */
  reciteLines?: number;
}

export interface CreatedCollection {
  collection: Collection;
  segments: Segment[];
  cards: Card[];
}

const PART_LETTERS = "abcdefghijklmnopqrstuvwxyz";

export function createCollection(
  input: NewCollectionInput,
  now: number = Date.now(),
  settings: Settings = DEFAULT_SETTINGS,
): CreatedCollection {
  const kind = input.verses.length === 1 ? "verse" : "passage";
  const collection: Collection = {
    id: uid(now),
    title: input.title.trim(),
    kind,
    translation: input.translation ?? null,
    source: input.source ?? "custom",
    learnReference: kind === "verse" ? true : (input.learnReference ?? true),
    createdAt: now,
    ankiDeckId: nextAnkiId(now),
    reciteLines: clampReciteLines(input.reciteLines ?? settings.reciteLines ?? DEFAULT_RECITE_LINES),
    ankiRefNoteId: null,
    ankiRefGuid: null,
  };
  const segments: Segment[] = [];
  const cards: Card[] = [];
  input.verses.forEach((verse, vi) => {
    const parts = input.chunks?.[vi] ?? chunkVerse(verse.text);
    parts.forEach((text, pi) => {
      const segment: Segment = {
        id: uid(now),
        collectionId: collection.id,
        position: segments.length,
        verseNumber: verse.number,
        part: PART_LETTERS[pi % 26]!,
        text,
        ankiNoteId: nextAnkiId(now),
        ankiGuid: ankiGuid(),
      };
      segments.push(segment);
      for (const stage of STAGES) {
        const active = stage === 1 || settings.allStagesAtOnce;
        cards.push({
          id: uid(now),
          segmentId: segment.id,
          stage,
          ankiCardId: nextAnkiId(now),
          unlockedAt: active ? now : null,
          retiredAt: null,
        });
      }
    });
  });
  // single verses also ask the other way round: text → reference
  if (kind === "verse" && collection.learnReference) cards.push(addReferenceCard(collection, segments, now, settings));
  return { collection, segments, cards };
}

/**
 * Gives a collection its reference card ("Text → Welche Stelle?") and the Anki
 * ids of its reference note. Locked until every chunk has reached stage 3
 * (in Anki mode active right away).
 */
export function addReferenceCard(collection: Collection, segments: Segment[], now: number, settings: Settings = DEFAULT_SETTINGS): Card {
  const first = segments[0];
  if (!first) throw new Error(`collection ${collection.id} has no segments`);
  collection.ankiRefNoteId = nextAnkiId(now);
  collection.ankiRefGuid = ankiGuid();
  return {
    id: uid(now),
    segmentId: first.id,
    stage: REFERENCE_STAGE,
    ankiCardId: nextAnkiId(now),
    unlockedAt: settings.allStagesAtOnce ? now : null,
    retiredAt: null,
  };
}

/** True when every chunk's stage-3 card has been unlocked: then the reference card may start. */
export function referenceReady(cards: readonly Card[]): boolean {
  const stage3 = new Map<string, boolean>();
  for (const c of cards) {
    if (isReferenceCard(c)) continue;
    if (!stage3.has(c.segmentId)) stage3.set(c.segmentId, false);
    if (c.stage === 3 && c.unlockedAt !== null) stage3.set(c.segmentId, true);
  }
  return stage3.size > 0 && [...stage3.values()].every(Boolean);
}

// ------------------------------------------------------------------ status

export interface CardStatus {
  card: Card;
  /** Shared between calls (cached): read only. */
  fsrs: Readonly<FsrsCard>;
  reviewCount: number;
  isNew: boolean;
  /** Active = unlocked (and available), not retired. */
  active: boolean;
  due: number;
}

// Lookups by card and segment, built once per snapshot instead of scanning all
// reviews for every card (an Anki import easily brings 20 000+ reviews).
interface SnapshotIndex {
  reviews: Review[];
  reviewCount: number;
  reviewsByCard: Map<string, Review[]>;
  cards: Card[];
  cardCount: number;
  cardById: Map<string, Card>;
  cardsBySegment: Map<string, Card[]>;
  /** Built lazily from segments (see cardsOfCollection). */
  segments: Segment[] | null;
  segmentCount: number;
  collectionOfSegment: Map<string, string>;
}
const indexes = new WeakMap<Snapshot, SnapshotIndex>();

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function snapshotIndex(snapshot: Snapshot): SnapshotIndex {
  let idx = indexes.get(snapshot);
  if (!idx) {
    idx = {
      reviews: [], reviewCount: 0, reviewsByCard: new Map(), cards: [], cardCount: 0, cardById: new Map(), cardsBySegment: new Map(),
      segments: null, segmentCount: 0, collectionOfSegment: new Map(),
    };
    indexes.set(snapshot, idx);
  }
  // Reviews are append-only: a grown array only needs its new entries indexed.
  if (idx.reviews !== snapshot.reviews || snapshot.reviews.length < idx.reviewCount) {
    idx.reviews = snapshot.reviews;
    idx.reviewCount = 0;
    idx.reviewsByCard = new Map();
  }
  for (; idx.reviewCount < snapshot.reviews.length; idx.reviewCount++) {
    const r = snapshot.reviews[idx.reviewCount]!;
    push(idx.reviewsByCard, r.cardId, r);
  }
  if (idx.cards !== snapshot.cards || snapshot.cards.length !== idx.cardCount) {
    idx.cards = snapshot.cards;
    idx.cardCount = snapshot.cards.length;
    idx.cardById = new Map(snapshot.cards.map((c) => [c.id, c]));
    idx.cardsBySegment = new Map();
    for (const c of snapshot.cards) push(idx.cardsBySegment, c.segmentId, c);
  }
  if (idx.segments !== snapshot.segments || idx.segmentCount !== snapshot.segments.length) {
    idx.segments = snapshot.segments;
    idx.segmentCount = snapshot.segments.length;
    idx.collectionOfSegment = new Map(snapshot.segments.map((s) => [s.id, s.collectionId]));
  }
  return idx;
}

/** Collection a card belongs to (via its segment). */
export function collectionOfCard(snapshot: Snapshot, card: Card): string | undefined {
  return snapshotIndex(snapshot).collectionOfSegment.get(card.segmentId);
}

/** All cards of a collection: the chunks' stage cards and the reference card, if any. */
export function cardsOfCollection(snapshot: Snapshot, collectionId: string): Card[] {
  const idx = snapshotIndex(snapshot);
  return snapshot.segments.filter((s) => s.collectionId === collectionId).flatMap((s) => idx.cardsBySegment.get(s.id) ?? []);
}

/** The collection's reference card ("Text → Welche Stelle?"), if it has one. */
export function referenceCardOf(snapshot: Snapshot, collectionId: string): Card | undefined {
  return cardsOfCollection(snapshot, collectionId).find(isReferenceCard);
}

const NO_REVIEWS: readonly Review[] = [];
const indexedReviews = (snapshot: Snapshot, cardId: string): readonly Review[] =>
  snapshotIndex(snapshot).reviewsByCard.get(cardId) ?? NO_REVIEWS;

export function reviewsOf(snapshot: Snapshot, cardId: string): Review[] {
  return [...indexedReviews(snapshot, cardId)];
}

export function cardsOfSegment(snapshot: Snapshot, segmentId: string): readonly Card[] {
  return snapshotIndex(snapshot).cardsBySegment.get(segmentId) ?? [];
}

// Replaying a card's history through FSRS is the expensive part of every
// screen. The result depends only on the reviews, the start time and the
// retention and FSRS parameters, so it is kept per card until one of them changes.
const replayCache = new Map<string, { key: string; fsrs: FsrsCard }>();

function replayCached(cardId: string, reviews: readonly Review[], retention: number, params: FsrsParams, createdAt: number): FsrsCard {
  const last = reviews[reviews.length - 1];
  const key = `${retention}|${paramsKey(params)}|${createdAt}|${reviews.length}|${reviews[0]?.id ?? ""}|${last?.id ?? ""}|${last?.reviewedAt ?? ""}`;
  const hit = replayCache.get(cardId);
  if (hit?.key === key) return hit.fsrs;
  const { card: fsrs } = replay(reviews, retention, createdAt, params);
  replayCache.set(cardId, { key, fsrs });
  return fsrs;
}

export function cardStatus(snapshot: Snapshot, card: Card, now: number, settings: Settings = DEFAULT_SETTINGS): CardStatus {
  const reviews = indexedReviews(snapshot, card.id);
  const fsrs = replayCached(card.id, reviews, settings.desiredRetention, settings.fsrsParams, card.unlockedAt ?? now);
  const active = card.unlockedAt !== null && card.unlockedAt <= now && card.retiredAt === null;
  // a stage brought back as help is due right away, until it has been answered
  const helpPending = active && helpIsPending(card, reviews);
  return {
    card,
    fsrs,
    reviewCount: reviews.length,
    isNew: reviews.length === 0,
    active,
    due: helpPending ? Math.min(fsrs.due.getTime(), card.helpSince!) : fsrs.due.getTime(),
  };
}

/** True while a stage brought back as help has not been answered since. */
export function helpIsPending(card: Card, reviews: readonly Review[]): boolean {
  const since = card.helpSince;
  return since != null && !reviews.some((r) => r.reviewedAt >= since);
}

// ----------------------------------------------------------------- reviews

export interface ReviewResult {
  review: Review;
  /** Cards whose unlock/retire fields changed and must be persisted. */
  changedCards: Card[];
  status: CardStatus;
  /** Set when the next stage was unlocked by this review. */
  unlockedStage: Stage | null;
}

export function applyReview(
  snapshot: Snapshot,
  cardId: string,
  rating: Rating,
  now: number = Date.now(),
  durationMs = 0,
  settings: Settings = DEFAULT_SETTINGS,
  answerMode: AnswerMode = "reveal",
): ReviewResult {
  const card = snapshotIndex(snapshot).cardById.get(cardId);
  if (!card) throw new Error(`unknown card ${cardId}`);
  const review: Review = { id: uid(now), cardId, reviewedAt: now, rating, durationMs: Math.max(0, Math.round(durationMs)), answerMode };
  snapshot.reviews.push(review);
  const status = cardStatus(snapshot, card, now, settings);
  const changedCards: Card[] = [];
  let unlockedStage: Stage | null = null;

  if (!settings.allStagesAtOnce && !isReferenceCard(card) && card.stage < 3 && card.retiredAt === null) {
    const graduated = status.fsrs.state === State.Review && status.fsrs.stability >= settings.unlockStabilityDays;
    if (graduated) {
      const next = cardsOfSegment(snapshot, card.segmentId).find((c) => c.stage === card.stage + 1);
      if (next && next.unlockedAt === null) {
        next.unlockedAt = nextDayStart(now, settings.dayStartHour); // never the same day as its sibling
        card.retiredAt = now;
        card.helpSince = null;
        changedCards.push(next, card);
        unlockedStage = next.stage as Stage;
        // the last chunk reaching stage 3 lets the reference card start (tomorrow, like a stage)
        const collectionId = collectionOfCard(snapshot, card);
        const ref = collectionId ? referenceCardOf(snapshot, collectionId) : undefined;
        if (ref && ref.unlockedAt === null && next.stage === 3 && referenceReady(cardsOfCollection(snapshot, collectionId!))) {
          ref.unlockedAt = next.unlockedAt;
          changedCards.push(ref);
        }
      } else if (next && next.retiredAt === null) {
        // a stage brought back as help: it sits again, so it rests again
        card.retiredAt = now;
        card.helpSince = null;
        changedCards.push(card);
      }
    }
  }
  return { review, changedCards, status, unlockedStage };
}

/**
 * Takes back a review in memory: removes it from the snapshot and gives the
 * cards their state from before (`previous`, copies taken before applyReview).
 * Returns the cards that changed back (to be stored with saveUndo).
 */
export function undoReview(snapshot: Snapshot, reviewId: string, previous: readonly Card[]): Card[] {
  snapshot.reviews = snapshot.reviews.filter((r) => r.id !== reviewId);
  const restored: Card[] = [];
  for (const before of previous) {
    const card = snapshot.cards.find((c) => c.id === before.id);
    if (!card) continue;
    const changed = card.unlockedAt !== before.unlockedAt || card.retiredAt !== before.retiredAt || (card.helpSince ?? null) !== (before.helpSince ?? null);
    card.unlockedAt = before.unlockedAt;
    card.retiredAt = before.retiredAt;
    card.helpSince = before.helpSince ?? null;
    if (changed) restored.push(card);
  }
  return restored;
}

/**
 * After two "again" in a row on stage 2 or 3, the app offers to bring back
 * the previous stage as help. Returns that resting card, if any.
 */
export function fallbackCandidate(snapshot: Snapshot, cardId: string): Card | null {
  const card = snapshotIndex(snapshot).cardById.get(cardId);
  if (!card || card.stage === 1 || isReferenceCard(card)) return null;
  const reviews = reviewsOf(snapshot, cardId).sort((a, b) => a.reviewedAt - b.reviewedAt);
  const lastTwo = reviews.slice(-2);
  if (lastTwo.length < 2 || lastTwo.some((r) => r.rating !== "again")) return null;
  const prev = cardsOfSegment(snapshot, card.segmentId).find((c) => c.stage === card.stage - 1);
  return prev && prev.retiredAt !== null ? prev : null;
}

/** Brings a resting stage back as help: active again and due right away. */
export function reactivate(card: Card, now: number = Date.now()): Card {
  card.retiredAt = null;
  card.helpSince = now;
  return card;
}

/**
 * Applies the stage mode to existing cards when the setting changes. Returns
 * the cards whose unlock/retire fields changed (to be stored).
 *  - all stages at once: every stage becomes active (like Anki)
 *  - one stage at a time: per segment the highest stage already studied stays
 *    active – or the next one, if that stage already sits (as after a normal
 *    unlock) –, lower stages rest and unstudied higher ones lock again
 */
export function applyStageMode(snapshot: Snapshot, settings: Settings, now: number = Date.now()): Card[] {
  const changed: Card[] = [];
  const idx = snapshotIndex(snapshot);
  const references: Card[] = [];
  for (const segmentCards of idx.cardsBySegment.values()) {
    const cards = segmentCards.filter((c) => !isReferenceCard(c));
    references.push(...segmentCards.filter(isReferenceCard));
    const reviewed = (c: Card) => (idx.reviewsByCard.get(c.id)?.length ?? 0) > 0;
    const studied = cards.filter(reviewed).sort((a, b) => b.stage - a.stage)[0];
    let active = (studied?.stage ?? 1) as Stage;
    if (studied && active < 3) {
      const st = cardStatus(snapshot, studied, now, settings);
      if (st.fsrs.state === State.Review && st.fsrs.stability >= settings.unlockStabilityDays) active = (active + 1) as Stage;
    }
    for (const card of cards) {
      const before = [card.unlockedAt, card.retiredAt, card.helpSince ?? null].join();
      const first = idx.reviewsByCard.get(card.id)?.reduce((m, r) => Math.min(m, r.reviewedAt), Infinity);
      const started = first !== undefined && Number.isFinite(first) ? first : null;
      if (settings.allStagesAtOnce) {
        card.unlockedAt ??= now;
        card.retiredAt = null;
      } else if (card.stage < active) {
        card.unlockedAt ??= started ?? now;
        card.retiredAt ??= now;
      } else if (card.stage === active) {
        // a stage that was never shown starts tomorrow, like a regular unlock
        card.unlockedAt ??= started ?? (active === 1 ? now : nextDayStart(now, settings.dayStartHour));
        card.retiredAt = null;
      } else {
        card.unlockedAt = null;
        card.retiredAt = null;
      }
      card.helpSince = null;
      if ([card.unlockedAt, card.retiredAt, card.helpSince].join() !== before) changed.push(card);
    }
  }
  // reference cards: active in Anki mode, once studied, or once every chunk has reached stage 3
  for (const ref of references) {
    const before = [ref.unlockedAt, ref.retiredAt].join();
    const collectionId = collectionOfCard(snapshot, ref);
    const first = idx.reviewsByCard.get(ref.id)?.reduce((m, r) => Math.min(m, r.reviewedAt), Infinity);
    ref.retiredAt = null;
    ref.helpSince = null;
    if (settings.allStagesAtOnce) ref.unlockedAt ??= now;
    else if (first !== undefined && Number.isFinite(first)) ref.unlockedAt ??= first;
    else if (collectionId && referenceReady(cardsOfCollection(snapshot, collectionId))) ref.unlockedAt ??= nextDayStart(now, settings.dayStartHour);
    else ref.unlockedAt = null;
    if ([ref.unlockedAt, ref.retiredAt].join() !== before) changed.push(ref);
  }
  return changed;
}

// ------------------------------------------------------------------- queue

export interface Queue {
  /** Cards to study now, in order. */
  now: CardStatus[];
  /** Learning cards due later today (shown once their step has passed). */
  later: CardStatus[];
  newLeftToday: number;
  /** True when the brake for new chunks held back new chunks today (Settings.newBrake). */
  braked: boolean;
}

const LEARN_AHEAD_MS = 20 * 60_000;

/** Stable pseudo-random number per card and day, so the shuffled order does not jump between renders. */
function dailyRank(cardId: string, day: number): number {
  let h = 2166136261 ^ day;
  for (let i = 0; i < cardId.length; i++) {
    h ^= cardId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function buildQueue(snapshot: Snapshot, now: number = Date.now(), settings: Settings = DEFAULT_SETTINGS): Queue {
  const todayStart = dayStart(now, settings.dayStartHour);
  const tomorrow = nextDayStart(now, settings.dayStartHour);
  const segById = new Map(snapshot.segments.map((s) => [s.id, s]));
  const colById = new Map(snapshot.collections.map((c) => [c.id, c]));

  // New stage-1 segments already introduced today count against the daily limit.
  const firstReview = new Map<string, number>();
  for (const r of snapshot.reviews) {
    const prev = firstReview.get(r.cardId);
    if (prev === undefined || r.reviewedAt < prev) firstReview.set(r.cardId, r.reviewedAt);
  }
  const introducedToday = snapshot.cards.filter((c) => {
    const t = firstReview.get(c.id);
    return c.stage === 1 && t !== undefined && t >= todayStart;
  }).length;
  let newLeftToday = Math.max(0, settings.newSegmentsPerDay - introducedToday);

  const statuses = snapshot.cards
    .filter((c) => segById.has(c.segmentId))
    .map((c) => cardStatus(snapshot, c, now, settings))
    .filter((s) => s.active);

  // Brake for new chunks: too many reviews ahead in the next 7 days → nothing new today.
  let braked = false;
  if (settings.newBrake > 0 && newLeftToday > 0) {
    const weekEnd = todayStart + 7 * 86_400_000;
    const ahead = statuses.filter((s) => !s.isNew && s.due < weekEnd).length;
    if (ahead > settings.newBrake) {
      newLeftToday = 0;
      braked = true;
    }
  }

  const dueReviews: CardStatus[] = [];
  const learningNow: CardStatus[] = [];
  const learnAhead: CardStatus[] = [];
  const later: CardStatus[] = [];
  const fresh: CardStatus[] = [];
  for (const s of statuses) {
    if (s.isNew) fresh.push(s);
    else if (s.fsrs.state === State.Learning || s.fsrs.state === State.Relearning) {
      if (s.due <= now) learningNow.push(s);
      else if (s.due <= now + LEARN_AHEAD_MS) learnAhead.push(s); // shown after everything else
      else if (s.due < tomorrow) later.push(s);
    } else if (s.due < tomorrow) dueReviews.push(s);
  }

  const order = (s: CardStatus) => {
    const seg = segById.get(s.card.segmentId)!;
    const col = colById.get(seg.collectionId);
    return [col?.createdAt ?? 0, seg.position, s.card.stage] as const;
  };
  const byOrder = (a: CardStatus, b: CardStatus) => {
    const x = order(a);
    const y = order(b);
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
  };
  learningNow.sort((a, b) => a.due - b.due);
  learnAhead.sort((a, b) => a.due - b.due);
  // Reviews in mixed order (stable for the day); new chunks keep their text order.
  dueReviews.sort((a, b) => dailyRank(a.card.id, todayStart) - dailyRank(b.card.id, todayStart));
  later.sort((a, b) => a.due - b.due);
  fresh.sort(byOrder);

  // Stage-1 new cards are limited per day; newly unlocked higher stages (and reference cards) are not.
  let budget = newLeftToday;
  const newCards = fresh.filter((s) => {
    if (s.card.stage !== 1 || settings.allStagesAtOnce) return true;
    if (budget <= 0) return false;
    budget--;
    return true;
  });

  // At most one card per segment per day (no siblings), lower stage first.
  const seen = new Set<string>();
  const cardById = snapshotIndex(snapshot).cardById;
  const todaysCards = snapshot.reviews.filter((r) => r.reviewedAt >= todayStart).map((r) => cardById.get(r.cardId)).filter((c): c is Card => !!c);
  const reviewedToday = new Set(todaysCards.filter((c) => !isReferenceCard(c)).map((c) => c.segmentId));
  const pick = (list: CardStatus[], allowReviewedToday: boolean) =>
    list.filter((s) => {
      const key = isReferenceCard(s.card) ? s.card.id : s.card.segmentId;
      if (seen.has(key)) return false;
      if (!allowReviewedToday && reviewedToday.has(key) && s.isNew) return false;
      seen.add(key);
      return true;
    });

  const nowList = [...pick(learningNow, true), ...pick(dueReviews, true), ...pick(newCards, false), ...pick(learnAhead, true)];
  const laterList = pick(later, true);

  // The reference card shows the whole text: it waits for a day on which no chunk
  // of its collection is studied (or was studied), so it never gives the answer away.
  const collectionOf = (c: Card) => segById.get(c.segmentId)?.collectionId;
  const busy = new Set<string | undefined>([
    ...todaysCards.filter((c) => !isReferenceCard(c)).map(collectionOf),
    ...[...nowList, ...laterList].filter((s) => !isReferenceCard(s.card)).map((s) => collectionOf(s.card)),
  ]);
  const refReviewedToday = new Set(todaysCards.filter(isReferenceCard).map((c) => c.id));
  const free = (s: CardStatus) => !isReferenceCard(s.card) || refReviewedToday.has(s.card.id) || !busy.has(collectionOf(s.card));
  return { now: nowList.filter(free), later: laterList.filter(free), newLeftToday, braked };
}

// ---------------------------------------------------------------- progress

export interface VerseProgress {
  verseNumber: string;
  /** Lowest active stage over the verse's segments (1–3). */
  stage: Stage;
  /** All segments on stage 3 with stability ≥ safeStabilityDays. */
  safe: boolean;
  /** 0..1 for progress bars: stage plus stability within it. */
  progress: number;
}

export interface CollectionProgress {
  collection: Collection;
  verses: VerseProgress[];
  dueToday: number;
  nextDue: number | null;
  /** The reference card ("Text → Welche Stelle?"): null = the collection has none. */
  reference: { active: boolean; safe: boolean } | null;
}

export function collectionProgress(
  snapshot: Snapshot,
  collectionId: string,
  now: number = Date.now(),
  settings: Settings = DEFAULT_SETTINGS,
): CollectionProgress {
  const collection = snapshot.collections.find((c) => c.id === collectionId);
  if (!collection) throw new Error(`unknown collection ${collectionId}`);
  const segments = snapshot.segments.filter((s) => s.collectionId === collectionId).sort((a, b) => a.position - b.position);
  const tomorrow = nextDayStart(now, settings.dayStartHour);
  const byVerse = new Map<string, Segment[]>();
  for (const s of segments) byVerse.set(s.verseNumber, [...(byVerse.get(s.verseNumber) ?? []), s]);

  let dueToday = 0;
  let nextDue: number | null = null;
  const verses: VerseProgress[] = [];
  for (const [verseNumber, segs] of byVerse) {
    let minStage: Stage = 3;
    let safe = true;
    let progressSum = 0;
    for (const seg of segs) {
      const cards = cardsOfSegment(snapshot, seg.id).filter((c) => !isReferenceCard(c) && c.unlockedAt !== null && c.retiredAt === null);
      const current = cards.sort((a, b) => a.stage - b.stage)[0];
      if (!current) continue;
      const st = cardStatus(snapshot, current, now, settings);
      if (current.stage < minStage) minStage = current.stage as Stage;
      const stability = st.isNew ? 0 : st.fsrs.stability;
      const target = current.stage === 3 ? settings.safeStabilityDays : settings.unlockStabilityDays;
      if (current.stage < 3 || stability < settings.safeStabilityDays) safe = false;
      progressSum += (current.stage - 1 + Math.min(1, stability / target)) / 3;
      if (st.active) {
        if (st.isNew || st.due < tomorrow) dueToday++;
        else nextDue = nextDue === null ? st.due : Math.min(nextDue, st.due);
      }
    }
    verses.push({ verseNumber, stage: minStage, safe, progress: progressSum / segs.length });
  }
  const ref = referenceCardOf(snapshot, collectionId);
  let reference: CollectionProgress["reference"] = null;
  if (ref) {
    const st = cardStatus(snapshot, ref, now, settings);
    reference = { active: st.active, safe: !st.isNew && st.fsrs.state === State.Review && st.fsrs.stability >= settings.safeStabilityDays };
    if (st.active) {
      if (st.isNew || st.due < tomorrow) dueToday++;
      else nextDue = nextDue === null ? st.due : Math.min(nextDue, st.due);
    }
  }
  return { collection, verses, dueToday, nextDue, reference };
}

export interface Overview {
  safeVerses: number;
  learningVerses: number;
  /** Number of cards due on each of the next 7 learning days (index 0 = today). */
  forecast: number[];
}

export function overview(snapshot: Snapshot, now: number = Date.now(), settings: Settings = DEFAULT_SETTINGS): Overview {
  let safeVerses = 0;
  let learningVerses = 0;
  for (const c of snapshot.collections) {
    for (const v of collectionProgress(snapshot, c.id, now, settings).verses) {
      if (v.safe) safeVerses++;
      else learningVerses++;
    }
  }
  const forecast = new Array<number>(7).fill(0);
  const todayStart = dayStart(now, settings.dayStartHour);
  for (const card of snapshot.cards) {
    if (card.unlockedAt === null || card.retiredAt !== null) continue;
    const st = cardStatus(snapshot, card, now, settings);
    if (st.isNew) continue;
    const idx = Math.max(0, Math.floor((dayStart(st.due, settings.dayStartHour) - todayStart) / 86_400_000));
    if (idx < 7) forecast[idx]!++;
  }
  return { safeVerses, learningVerses, forecast };
}

// ---------------------------------------------------------------------------
// Correcting verse numbers: a verse number the text parser missed ("14d" is really "15a")

export interface VerseEdit {
  /** Segments with their new verse number and part (ids, text, cards and Anki ids stay). */
  segments: Segment[];
  /** "verse" or "passage", after the change. */
  kind: Collection["kind"];
}

function ordered(snapshot: Snapshot, collectionId: string): Segment[] {
  return snapshot.segments.filter((s) => s.collectionId === collectionId).sort((a, b) => a.position - b.position);
}

/** Letters a, b, c … within each verse, in text order. */
function reletter(segments: Segment[]): Segment[] {
  const count = new Map<string, number>();
  return segments.map((s) => {
    const i = count.get(s.verseNumber) ?? 0;
    count.set(s.verseNumber, i + 1);
    return { ...s, part: PART_LETTERS[i % 26]! };
  });
}

function edit(before: Segment[], after: Segment[]): VerseEdit {
  const changed = after.filter((s, i) => s.verseNumber !== before[i]!.verseNumber || s.part !== before[i]!.part);
  return { segments: changed, kind: new Set(after.map((s) => s.verseNumber)).size > 1 ? "passage" : "verse" };
}

/**
 * The verse number a new verse starting at this segment would get, or null when that is
 * not possible: the segment starts its verse already, the verse number is not a plain
 * number, or the next number is used in the collection already.
 */
export function verseStartNumber(snapshot: Snapshot, segmentId: string): string | null {
  const seg = snapshot.segments.find((s) => s.id === segmentId);
  if (!seg || !/^\d+$/.test(seg.verseNumber)) return null;
  const segs = ordered(snapshot, seg.collectionId);
  const i = segs.findIndex((s) => s.id === segmentId);
  if (i <= 0 || segs[i - 1]!.verseNumber !== seg.verseNumber) return null;
  const next = String(Number(seg.verseNumber) + 1);
  return segs.some((s) => s.verseNumber === next) ? null : next;
}

/** A new verse begins at this segment: it and the rest of its verse get the next verse number. */
export function startVerseAt(snapshot: Snapshot, segmentId: string): VerseEdit | null {
  const next = verseStartNumber(snapshot, segmentId);
  if (next === null) return null;
  const seg = snapshot.segments.find((s) => s.id === segmentId)!;
  const before = ordered(snapshot, seg.collectionId);
  const from = before.findIndex((s) => s.id === segmentId);
  const after = reletter(before.map((s, i) => (i >= from && s.verseNumber === seg.verseNumber ? { ...s, verseNumber: next } : s)));
  return edit(before, after);
}

/** Undo of startVerseAt: the verse starting at this segment becomes part of the verse before it. */
export function joinVerseWithPrevious(snapshot: Snapshot, segmentId: string): VerseEdit | null {
  const seg = snapshot.segments.find((s) => s.id === segmentId);
  if (!seg) return null;
  const before = ordered(snapshot, seg.collectionId);
  const i = before.findIndex((s) => s.id === segmentId);
  const prev = before[i - 1];
  if (!prev || prev.verseNumber === seg.verseNumber) return null;
  const after = reletter(before.map((s) => (s.verseNumber === seg.verseNumber ? { ...s, verseNumber: prev.verseNumber } : s)));
  return edit(before, after);
}
