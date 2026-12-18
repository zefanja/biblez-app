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
import type { Rating, Review, SchedulingPeriod, Settings } from "../model";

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

// ------------------------------------------------------- settings over time

/** What replayScheduled needs from the settings. */
export type Scheduling = Pick<Settings, "desiredRetention" | "fsrsParams"> & { schedulingHistory?: readonly SchedulingPeriod[] };

const sameParams = (a: FsrsParams, b: FsrsParams) => paramsKey(a) === paramsKey(b);
const historyKeys = new WeakMap<readonly SchedulingPeriod[], string>();

/** Short stable key of the retention, parameters and their history (for caches). */
export function schedulingKey(s: Scheduling): string {
  const h = s.schedulingHistory ?? [];
  let hk = historyKeys.get(h);
  if (hk === undefined) {
    hk = h.map((p) => `${p.until}:${p.desiredRetention}:${paramsKey(p.fsrsParams)}`).join(";");
    historyKeys.set(h, hk);
  }
  return `${s.desiredRetention}|${paramsKey(s.fsrsParams)}|${hk}`;
}

/**
 * Like replay(), with the settings each review was made under (Anki without
 * "reschedule cards on change"): the memory state (stability, difficulty) comes
 * from the current retention and parameters, as Anki recomputes it; the due date
 * after each review comes from the ones that applied at that review, so a change
 * does not move cards that were already scheduled. `allSteps: false` fixes only
 * the last step (enough for the card's due date, at most one extra replay).
 */
export function replayScheduled(reviews: readonly Review[], createdAt: number, s: Scheduling, allSteps = true): ReplayResult {
  const current = replay(reviews, s.desiredRetention, createdAt, s.fsrsParams);
  const history = s.schedulingHistory ?? [];
  const n = current.steps.length;
  if (!history.length || !n) return current;
  const periodAt = (t: number) => history.find((p) => t < p.until);
  const others = new Map<SchedulingPeriod, ReplayResult>();
  const steps = current.steps.map((step, i) => {
    if (!allSteps && i < n - 1) return step;
    const p = periodAt(step.review.reviewedAt);
    if (!p || (p.desiredRetention === s.desiredRetention && sameParams(p.fsrsParams, s.fsrsParams))) return step;
    let then = others.get(p);
    if (!then) others.set(p, (then = replay(reviews, p.desiredRetention, createdAt, p.fsrsParams)));
    const old = then.steps[i]!.after;
    return { ...step, after: { ...step.after, due: old.due, scheduled_days: old.scheduled_days } };
  });
  const last = steps[n - 1]!.after;
  return { card: { ...current.card, due: last.due, scheduled_days: last.scheduled_days }, steps };
}

/**
 * Applies a settings change. A new retention or new FSRS parameters keep the
 * cards' due dates (the old ones go into the history), unless rescheduleOnChange
 * is set: then every card is planned with the new ones (history cleared).
 */
export function changeSettings(settings: Settings, patch: Partial<Settings>, now: number): Settings {
  const next: Settings = { ...settings, ...patch };
  const changed = next.desiredRetention !== settings.desiredRetention || !sameParams(next.fsrsParams, settings.fsrsParams);
  if (!changed || "schedulingHistory" in patch) return next;
  next.schedulingHistory = next.rescheduleOnChange
    ? []
    : [...(settings.schedulingHistory ?? []), { until: now, desiredRetention: settings.desiredRetention, fsrsParams: settings.fsrsParams }];
  return next;
}
