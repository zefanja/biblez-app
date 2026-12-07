import {
  checkParameters,
  createEmptyCard,
  FSRS6_DEFAULT_DECAY,
  fsrs,
  generatorParameters,
  migrateParameters,
  Rating as FsrsRating,
  State,
  type Card as FsrsCard,
  type FSRS,
  type ReviewLog as FsrsLog,
} from "ts-fsrs";
import type { Rating, Review } from "../model";

export { State };
export type { FsrsCard };

export interface ReplayStep {
  review: Review;
  before: FsrsCard;
  after: FsrsCard;
  log: FsrsLog;
}

export interface ReplayResult {
  card: FsrsCard;
  steps: ReplayStep[];
}

export type FsrsParams = readonly number[] | null | undefined;

/**
 * Validates FSRS parameters as Anki shows them (17, 19 or 21 numbers for
 * FSRS-4.5, 5 and 6) and converts them to 21 FSRS-6 values. Throws if invalid.
 */
export function normalizeFsrsParams(params: readonly number[]): number[] {
  return migrateParameters(checkParameters(params), RELEARNING_STEPS.length).map((w) => Math.round(w * 1e4) / 1e4);
}

/** Reads parameters pasted from Anki's deck options ("0.212, 1.2931, …"); null if not valid. */
export function parseFsrsParams(text: string): number[] | null {
  const parts = text.split(/[\s,;]+/).filter(Boolean);
  if (!parts.length) return null;
  const values = parts.map(Number);
  try {
    return normalizeFsrsParams(values);
  } catch {
    return null;
  }
}

/** The decay parameter (w20) Anki stores with each card's memory state. */
export function fsrsDecay(params: FsrsParams): number {
  return params?.length === 21 ? params[20]! : FSRS6_DEFAULT_DECAY;
}

/** Short stable key for caches. */
export const paramsKey = (params: FsrsParams): string => (params?.length ? params.join(",") : "default");

const LEARNING_STEPS = ["1m", "10m"] as const;
const RELEARNING_STEPS = ["10m"] as const;
const schedulers = new Map<string, FSRS>();

/**
 * FSRS scheduler with Anki's default steps: new cards 1m → 10m, relearning 10m.
 * Learning cards that are not yet due are shown at the end of a session
 * (learn-ahead, see buildQueue). No fuzz. `params` = personal FSRS parameters
 * (null: FSRS defaults).
 */
export function scheduler(desiredRetention: number, params?: FsrsParams): FSRS {
  const key = `${desiredRetention}|${paramsKey(params)}`;
  let f = schedulers.get(key);
  if (!f) {
    f = fsrs(
      generatorParameters({
        request_retention: desiredRetention,
        enable_fuzz: false,
        enable_short_term: true,
        learning_steps: [...LEARNING_STEPS],
        relearning_steps: [...RELEARNING_STEPS],
        ...(params?.length ? { w: [...params] } : {}),
      }),
    );
    schedulers.set(key, f);
  }
  return f;
}

export function toFsrsRating(r: Rating): FsrsRating.Again | FsrsRating.Good {
  return r === "again" ? FsrsRating.Again : FsrsRating.Good;
}

/**
 * The card state is never stored as truth: it is derived by replaying the
 * review log. This keeps sync simple and the Anki export complete.
 */
export function replay(reviews: readonly Review[], desiredRetention: number, createdAt: number, params?: FsrsParams): ReplayResult {
  const f = scheduler(desiredRetention, params);
  let card = createEmptyCard(new Date(createdAt));
  const steps: ReplayStep[] = [];
  const sorted = [...reviews].sort((a, b) => a.reviewedAt - b.reviewedAt);
  for (const review of sorted) {
    const before = card;
    const { card: after, log } = f.next(card, new Date(review.reviewedAt), toFsrsRating(review.rating));
    steps.push({ review, before, after, log });
    card = after;
  }
  return { card, steps };
}
