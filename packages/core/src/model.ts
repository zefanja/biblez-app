// Domain model (product brief, section 3 and 7).
// Every scheduled Card maps 1:1 to an Anki card; Reviews are append-only.

export type Rating = "again" | "good";

/** 1 = some words shortened, more after each "good" (Anki Card 1, which masks the last letters there), 2 = first letters (Card 2), 3 = context/reference only (Card 4). */
export type Stage = 1 | 2 | 3;
export const STAGES: readonly Stage[] = [1, 2, 3];

/**
 * The reference card of a collection ("Text → Welche Stelle?"): the whole text
 * is shown, the reference is asked. It is not part of the stage ladder, belongs
 * to the collection (stored on its first segment) and is exported to Anki as a
 * note of its own note type ("BibleZ Stelle"). Stored as stage 0.
 */
export const REFERENCE_STAGE = 0;
export type CardStage = Stage | typeof REFERENCE_STAGE;

export function isReferenceCard(card: Pick<Card, "stage">): boolean {
  return card.stage === REFERENCE_STAGE;
}

export interface Collection {
  id: string;
  title: string;
  /** "verse" = a single verse, "passage" = several verses. */
  kind: "verse" | "passage";
  translation: string | null;
  source: "bundled" | "custom";
  /** Show the reference prominently on stage 3 (always true for single verses). */
  learnReference: boolean;
  createdAt: number;
  ankiDeckId: number;
  /**
   * Note type id in the user's Anki collection when the collection was imported
   * from Anki; exports reuse it so Anki updates the existing notes. null = BibleZ's own.
   */
  ankiNotetypeId?: number | null;
  /**
   * Chunks said in a row on stage 3 ("How does it continue?"); as many come
   * before as context. Same as "Lines to recite" in the Anki add-on.
   * Missing = DEFAULT_RECITE_LINES.
   */
  reciteLines?: number;
  /** Anki note of the reference card (note type "BibleZ Stelle"); null = no reference card. */
  ankiRefNoteId?: number | null;
  ankiRefGuid?: string | null;
  /**
   * GUID of the simple Anki note (front/back) this collection was converted
   * from, so a second import does not duplicate it. The note itself is not
   * exported again: BibleZ exports chunks and a reference note instead.
   */
  ankiSourceGuid?: string | null;
  /**
   * Group the collection is shown in on the verse list; null = on its own.
   * SHORT_GROUP holds short collections from an Anki import ("Single verses").
   */
  group?: string | null;
}

/** Group of short collections (fewer than SHORT_COLLECTION_SEGMENTS chunks) from an Anki import. */
export const SHORT_GROUP = "short";
export const SHORT_COLLECTION_SEGMENTS = 5;

export const DEFAULT_RECITE_LINES = 2;
export const MIN_RECITE_LINES = 1;
export const MAX_RECITE_LINES = 5;

export function clampReciteLines(n: number): number {
  return Number.isFinite(n) ? Math.min(MAX_RECITE_LINES, Math.max(MIN_RECITE_LINES, Math.round(n))) : DEFAULT_RECITE_LINES;
}

export function reciteLinesOf(collection: Pick<Collection, "reciteLines">): number {
  return collection.reciteLines == null ? DEFAULT_RECITE_LINES : clampReciteLines(collection.reciteLines);
}

export interface Segment {
  id: string;
  collectionId: string;
  /** Order within the collection, starting at 0. */
  position: number;
  verseNumber: string;
  /** "a", "b", … within the verse. */
  part: string;
  text: string;
  ankiNoteId: number;
  ankiGuid: string;
}

export interface Card {
  id: string;
  segmentId: string;
  /** 1–3 = stage of the chunk; REFERENCE_STAGE (0) = the collection's reference card. */
  stage: CardStage;
  ankiCardId: number;
  /** When this stage became active; null = still locked. */
  unlockedAt: number | null;
  /** When the next stage took over; the card then rests (suspended in Anki). */
  retiredAt: number | null;
  /**
   * When a resting stage was brought back as help (after two "again" on the
   * stage above). It is due from then on and rests again once it sits.
   */
  helpSince?: number | null;
  /**
   * When the learner reset the collection to start over (like Anki's "Forget").
   * Reviews before it stay stored (append-only, they still count in the statistics)
   * but no longer shape the card's schedule; the export writes a "forget" entry.
   */
  resetAt?: number | null;
}

/**
 * How a review was answered. Only the app knows this; Anki has no such field,
 * so it never changes which card is reviewed or how it is scheduled.
 * - reveal: shown, uncovered and rated by the learner (Nochmal / Gut)
 * - type-initials: first letters typed as a help, rated by the learner
 * - order-words: words put in order as a help, rated by the learner
 * - recite-voice: recited aloud, rating suggested by speech recognition
 * - partner: recited to someone who marked what was wrong
 * - anki: imported from Anki's review log (how it was answered is unknown)
 */
export const ANSWER_MODES = ["reveal", "type-initials", "order-words", "recite-voice", "partner", "anki"] as const;
export type AnswerMode = (typeof ANSWER_MODES)[number];

/** Unknown or missing values (older databases and backups) count as "reveal". */
export function parseAnswerMode(value: unknown): AnswerMode {
  return typeof value === "string" && (ANSWER_MODES as readonly string[]).includes(value) ? (value as AnswerMode) : "reveal";
}

export interface Review {
  id: string;
  cardId: string;
  reviewedAt: number;
  rating: Rating;
  durationMs: number;
  answerMode: AnswerMode;
}

/** Retention and FSRS parameters that applied to reviews before `until` (see Settings.schedulingHistory). */
export interface SchedulingPeriod {
  until: number;
  desiredRetention: number;
  fsrsParams: number[] | null;
}

export interface Settings {
  newSegmentsPerDay: number;
  desiredRetention: number;
  /** Stability (days) a stage needs before the next one unlocks. */
  unlockStabilityDays: number;
  /** Stability (days) on stage 3 for a verse to count as "safe". */
  safeStabilityDays: number;
  /** Hour at which a new learning day starts (like Anki's rollover). */
  dayStartHour: number;
  /** Advanced: all stages active at once (classic Anki behaviour). */
  allStagesAtOnce: boolean;
  /**
   * Personal FSRS parameters (21 values, FSRS-6), e.g. optimised in Anki and
   * taken over on import. null = the FSRS default parameters.
   */
  fsrsParams: number[] | null;
  /**
   * Earlier retention/FSRS parameters and until when they applied, oldest first.
   * Like Anki without "reschedule cards on change": a review keeps the due date
   * the settings of its time gave it; new settings apply from the next review on.
   */
  schedulingHistory: SchedulingPeriod[];
  /** Changing retention or FSRS parameters reschedules every card at once (Anki: "Reschedule cards on change"). */
  rescheduleOnChange: boolean;
  /** Optimise the FSRS parameters on their own every AUTO_OPTIMIZE_EVERY reviews. */
  fsrsAutoOptimize: boolean;
  /** Number of reviews at the last optimisation (also when it kept the parameters). */
  fsrsOptimizedReviews: number;
  /**
   * Brake for new chunks: when more than this many reviews are due over the
   * next 7 days, no new chunks are introduced today. 0 = off.
   */
  newBrake: number;
  /** Reciting to a partner (and later by voice) writes reviews on due cards. */
  countRecitation: boolean;
  /** Default "chunks on stage 3" for new collections (see Collection.reciteLines). */
  reciteLines: number;
}

export const DEFAULT_SETTINGS: Settings = {
  newSegmentsPerDay: 5,
  desiredRetention: 0.9,
  unlockStabilityDays: 7,
  safeStabilityDays: 21,
  dayStartHour: 4,
  allStagesAtOnce: false,
  fsrsParams: null,
  schedulingHistory: [],
  rescheduleOnChange: false,
  fsrsAutoOptimize: true,
  fsrsOptimizedReviews: 0,
  newBrake: 0,
  countRecitation: true,
  reciteLines: DEFAULT_RECITE_LINES,
};

/**
 * The exact shape of a note type in the user's Anki collection (field order,
 * template names and formats, styling), read on import. The export writes
 * imported notes with it, so Anki sees its own note type again and updates the
 * notes instead of making a copy ("Bible Memorizer+") with conflicts. Older
 * add-on versions order fields and name templates differently.
 */
export interface AnkiNotetypeLayout {
  id: number;
  name: string;
  fields: string[];
  sortField: number;
  css: string;
  /** In Anki's order (ord 0, 1, …). */
  templates: { name: string; qfmt: string; afmt: string }[];
}

/**
 * Two passages that are easily mixed up, with the learner's own memory aid.
 * Not a card and never exported to Anki; kept in the backup.
 */
export interface SimilarPair {
  id: string;
  segmentAId: string;
  segmentBId: string;
  note: string;
  createdAt: number;
}
