// Personal FSRS parameters from the user's own review history, like Anki's
// "Optimize" button. ts-fsrs has no optimizer, so this fits the FSRS-6 model
// itself: the same formulas as ts-fsrs (FSRSAlgorithm.next_state, without its
// rounding), a log loss on every review that comes at least a day after the one
// before (as fsrs-rs does), an L2 pull towards the default parameters (the
// fsrs-rs regularisation, so little data moves them only a little) and Adam with
// numerical gradients. New parameters are only proposed when they predict the
// history better than the current ones.

import { CLAMP_PARAMETERS, dateDiffInDays, default_w, W17_W18_Ceiling } from "ts-fsrs";
import type { Review } from "../model";
import { normalizeFsrsParams, type FsrsParams } from "./fsrs";

/** Fewer long-term reviews than this: too little data, the defaults stay. */
export const MIN_OPTIMIZE_REVIEWS = 100;

/** With automatic optimisation on: optimise again after this many new reviews. */
export const AUTO_OPTIMIZE_EVERY = 500;

/** Spread of each parameter across many users' optimised values (fsrs-rs), for the pull towards the defaults. */
const PARAMS_STDDEV = [6.43, 9.66, 17.58, 27.85, 0.57, 0.28, 0.6, 0.12, 0.39, 0.18, 0.33, 0.3, 0.09, 0.16, 0.57, 0.25, 1.03, 0.31, 0.32, 0.14, 0.27];
const CLAMP = CLAMP_PARAMETERS(W17_W18_Ceiling, true);
const S_MIN = 1e-3;
const S_MAX = 36500;

/** One card's reviews in order: days since the previous review and whether it was remembered. */
interface Sequence {
  delta: Int32Array;
  good: Uint8Array;
  /** reviews with delta ≥ 1 (the ones the loss is computed on) */
  longTerm: number;
}

export interface OptimizeResult {
  /** 21 FSRS-6 parameters; null when there is too little data */
  params: number[] | null;
  /** reviews the loss is computed on (a day or more after the card's previous review) */
  reviews: number;
  /** log loss of the current parameters and of the new ones (lower is better) */
  lossBefore: number;
  lossAfter: number;
  /** the new parameters predict the history better than the current ones */
  improved: boolean;
}

export interface OptimizeOptions {
  /** the parameters in use now (null: FSRS defaults) */
  current?: FsrsParams;
  /** 0..1 while running */
  onProgress?: (fraction: number) => void;
}

function sequences(reviews: readonly Review[]): Sequence[] {
  const byCard = new Map<string, Review[]>();
  for (const r of reviews) {
    let list = byCard.get(r.cardId);
    if (!list) byCard.set(r.cardId, (list = []));
    list.push(r);
  }
  const out: Sequence[] = [];
  // in card order, so the result does not depend on the order the reviews came in
  for (const [, list] of [...byCard].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    list.sort((a, b) => a.reviewedAt - b.reviewedAt || (a.id < b.id ? -1 : 1));
    const delta = new Int32Array(list.length);
    const good = new Uint8Array(list.length);
    let longTerm = 0;
    for (let i = 0; i < list.length; i++) {
      // whole days as the scheduler counts them (ts-fsrs: UTC calendar days)
      delta[i] = i === 0 ? 0 : Math.max(0, dateDiffInDays(new Date(list[i - 1]!.reviewedAt), new Date(list[i]!.reviewedAt)));
      good[i] = list[i]!.rating === "good" ? 1 : 0;
      if (i > 0 && delta[i]! > 0) longTerm++;
    }
    if (longTerm > 0) out.push({ delta, good, longTerm });
  }
  return out;
}

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);

/** Summed log loss over the long-term reviews of `seqs` (FSRS-6 formulas as in ts-fsrs). */
function lossSum(w: readonly number[], seqs: readonly Sequence[]): number {
  const decay = -w[20]!;
  const factor = Math.pow(0.9, 1 / decay) - 1;
  const initD = (g: number) => w[4]! - Math.exp((g - 1) * w[5]!) + 1;
  const dEasy = initD(4);
  let loss = 0;
  for (const seq of seqs) {
    const n = seq.delta.length;
    let g = seq.good[0] ? 3 : 1;
    let s = Math.max(w[g - 1]!, 0.1);
    let d = clamp(initD(g), 1, 10);
    for (let i = 1; i < n; i++) {
      const t = seq.delta[i]!;
      const ok = seq.good[i]!;
      g = ok ? 3 : 1;
      let ns: number;
      if (t === 0) {
        const sinc = Math.pow(s, -w[19]!) * Math.exp(w[17]! * (g - 3 + w[18]!));
        ns = s * (ok ? Math.max(sinc, 1) : sinc);
      } else {
        const r = Math.pow(1 + (factor * t) / s, decay);
        const p = clamp(r, 1e-6, 1 - 1e-6);
        loss -= ok ? Math.log(p) : Math.log(1 - p);
        if (ok) {
          ns = s * (1 + Math.exp(w[8]!) * (11 - d) * Math.pow(s, -w[9]!) * (Math.exp((1 - r) * w[10]!) - 1));
        } else {
          const fail = w[11]! * Math.pow(d, -w[12]!) * (Math.pow(s + 1, w[13]!) - 1) * Math.exp((1 - r) * w[14]!);
          ns = Math.min(s / Math.exp(w[17]! * w[18]!), clamp(fail, S_MIN, S_MAX));
        }
      }
      s = clamp(ns, S_MIN, S_MAX);
      const next = d + (-w[6]! * (g - 3) * (10 - d)) / 9;
      d = clamp(w[7]! * dEasy + (1 - w[7]!) * next, 1, 10);
    }
  }
  return loss;
}

function penalty(w: readonly number[], init: readonly number[]): number {
  let p = 0;
  for (let i = 0; i < w.length; i++) p += ((w[i]! - init[i]!) / PARAMS_STDDEV[i]!) ** 2;
  return p;
}

const clip = (w: number[]) => w.map((x, i) => clamp(x, CLAMP[i]![0]!, CLAMP[i]![1]!));

/** Deterministic shuffle (the same history gives the same parameters on every device). */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let x = seed >>> 0 || 1;
  for (let i = out.length - 1; i > 0; i--) {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    const j = (x >>> 0) % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Number of reviews the optimiser can learn from (a day or more after the card's previous review). */
export function optimizableReviews(reviews: readonly Review[]): number {
  return sequences(reviews).reduce((n, s) => n + s.longTerm, 0);
}

/**
 * Fits FSRS-6 parameters to the review history (all cards together, like one
 * Anki preset). Pure and deterministic; takes a moment for large histories, so
 * the app runs it in a worker.
 */
export function optimizeFsrs(reviews: readonly Review[], options: OptimizeOptions = {}): OptimizeResult {
  const seqs = sequences(reviews);
  const total = seqs.reduce((n, s) => n + s.longTerm, 0);
  const current = options.current?.length ? [...options.current] : [...default_w];
  const lossBefore = total ? lossSum(current, seqs) / total : 0;
  if (total < MIN_OPTIMIZE_REVIEWS) return { params: null, reviews: total, lossBefore, lossAfter: lossBefore, improved: false };

  const init = [...default_w];
  // batches of whole cards with about 512 loss terms, like fsrs-rs
  const batches: Sequence[][] = [];
  let batch: Sequence[] = [];
  let size = 0;
  for (const seq of shuffled(seqs, total)) {
    batch.push(seq);
    size += seq.longTerm;
    if (size >= 512) {
      batches.push(batch);
      batch = [];
      size = 0;
    }
  }
  if (batch.length) batches.push(batch);

  const steps = Math.max(5 * batches.length, 200);
  const lr = 4e-2;
  const [b1, b2, eps] = [0.9, 0.999, 1e-8];
  let w = clip([...init]);
  const m = new Array<number>(w.length).fill(0);
  const v = new Array<number>(w.length).fill(0);
  // objective of one batch: mean log loss + pull towards the defaults, scaled to the batch's share
  const objective = (x: readonly number[], b: readonly Sequence[], n: number) => (lossSum(x, b) + (penalty(x, init) * n) / total) / n;

  for (let step = 0; step < steps; step++) {
    const b = batches[step % batches.length]!;
    const n = b.reduce((k, s) => k + s.longTerm, 0);
    const grad = w.map((wi, i) => {
      const h = 1e-4 * Math.max(1, Math.abs(wi));
      const up = [...w];
      const down = [...w];
      up[i] = wi + h;
      down[i] = wi - h;
      return (objective(up, b, n) - objective(down, b, n)) / (2 * h);
    });
    // cosine annealing of the learning rate (fsrs-rs)
    const rate = (lr * (1 + Math.cos((Math.PI * step) / steps))) / 2;
    w = clip(w.map((wi, i) => {
      const gi = Number.isFinite(grad[i]) ? grad[i]! : 0;
      m[i] = b1 * m[i]! + (1 - b1) * gi;
      v[i] = b2 * v[i]! + (1 - b2) * gi * gi;
      const mh = m[i]! / (1 - b1 ** (step + 1));
      const vh = v[i]! / (1 - b2 ** (step + 1));
      return wi - (rate * mh) / (Math.sqrt(vh) + eps);
    }));
    if (options.onProgress && step % 10 === 0) options.onProgress(step / steps);
  }
  options.onProgress?.(1);

  const params = normalizeFsrsParams(w);
  const lossAfter = lossSum(params, seqs) / total;
  return { params, reviews: total, lossBefore, lossAfter, improved: lossAfter < lossBefore - 1e-6 };
}
