// What a card looks like in the app (stage → prompt).

import { indexedReviews, type Snapshot } from "./engine";
import { isReferenceCard, reciteLinesOf, type Card, type CardStage, type Collection, type Review, type Segment, type Stage } from "./model";
import { joinTexts } from "./text/scripts";
import { firstLetters, gapText, type GapLevel } from "./text/words";

export interface CardFace {
  collection: Collection;
  segment: Segment;
  /** 1–3, or REFERENCE_STAGE (0) for the reference card ("Text → Welche Stelle?"). */
  stage: CardStage;
  /**
   * e.g. "Johannes 3,16c" or "Psalm 23 · Vers 4b". On the reference card this
   * is the answer and must stay hidden until revealed.
   */
  reference: string;
  /** Up to two previous segments, as context. */
  context: string[];
  /**
   * Verse number to show before each context chunk (like a printed Bible), or null:
   * at the start of a verse, and before the first chunk when it continues a verse
   * (`continued`). All null when the collection has only one verse.
   */
  contextVerses: ({ verse: string; continued: boolean } | null)[];
  /**
   * Hint shown before revealing; null on stage 3 (recall from context/reference only).
   * On the reference card: the whole text of the collection.
   */
  prompt: string | null;
  /** All answer lines as running text. */
  answer: string;
  /**
   * The answer line by line: the chunk itself, and on stage 3 also the chunks
   * after it (Collection.reciteLines in all), like the add-on's Card 4 ("back" field).
   */
  answerLines: string[];
  /**
   * Small label in front of each answer line, which follows the context as running text:
   * the part alone inside a verse ("c"), with the number where a verse starts or nothing
   * is shown before it ("15a"); null when the collection is a single chunk.
   */
  answerLabels: (string | null)[];
}

/** Context before and answer on stage 3, as in the add-on's "front"/"back" fields. */
export function reciteWindow(segments: Segment[], index: number, lines: number): { before: Segment[]; answer: Segment[] } {
  return { before: segments.slice(Math.max(0, index - lines), index), answer: segments.slice(index, index + lines) };
}

export function segmentsOf(snapshot: Snapshot, collectionId: string): Segment[] {
  // equal positions (chunks split on two devices at once): a fixed order by id
  return snapshot.segments
    .filter((s) => s.collectionId === collectionId)
    .sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function segmentReference(collection: Collection, segment: Segment, segmentCount: number): string {
  if (collection.kind === "verse") return segmentCount > 1 ? `${collection.title}${segment.part}` : collection.title;
  return `${collection.title} · ${segment.verseNumber}${segment.part}`;
}

/** "14c" for a chunk; null when the collection has only one chunk. */
export function chunkTag(segment: Segment, segmentCount: number): string | null {
  return segmentCount > 1 ? `${segment.verseNumber}${segment.part}` : null;
}

/** See CardFace.contextVerses: `count` chunks of `all` from `from` on. */
function contextVerses(all: readonly Segment[], from: number, count: number): CardFace["contextVerses"] {
  const numbered = new Set(all.map((s) => s.verseNumber)).size > 1;
  return all.slice(from, from + count).map((s, i) => {
    if (!numbered) return null;
    const starts = all[from + i - 1]?.verseNumber !== s.verseNumber;
    if (starts) return { verse: s.verseNumber, continued: false };
    return i === 0 ? { verse: s.verseNumber, continued: true } : null;
  });
}

/**
 * How many gaps stage 1 shows next: a third of the words at first, two thirds after a
 * "good", one step back after an "again". A stage brought back as help starts over.
 */
function gapLevel(card: Card, reviews: readonly Review[]): GapLevel {
  const since = card.helpSince ?? 0;
  const last = reviews.filter((r) => r.reviewedAt >= since).reduce<Review | null>((a, r) => (a && a.reviewedAt > r.reviewedAt ? a : r), null);
  return last?.rating === "good" ? 2 : 1;
}

/** The prompt of a stage; `reviews` are the card's answers so far (stage 1 gets harder with them). */
function stageHint(card: Card, text: string, reviews: readonly Review[]): string | null {
  const stage = card.stage as Stage;
  if (stage === 1) return gapText(text, gapLevel(card, reviews), reviews.length);
  if (stage === 2) return firstLetters(text);
  return null;
}

/** The whole text of a collection, verse numbers in front of each verse of a passage. */
export function collectionText(collection: Collection, segments: Segment[]): string {
  const verses: Segment[][] = [];
  for (const s of segments) {
    const verse = verses[verses.length - 1];
    if (collection.kind === "passage" ? verse?.[0]!.verseNumber === s.verseNumber : verse) verse!.push(s);
    else verses.push([s]);
  }
  return verses
    .map((v) => (collection.kind === "passage" ? `${v[0]!.verseNumber} ` : "") + joinTexts(v.map((s) => s.text)))
    .join(" ");
}

export function cardFace(snapshot: Snapshot, card: Card): CardFace {
  const segment = snapshot.segments.find((s) => s.id === card.segmentId);
  if (!segment) throw new Error(`segment missing for card ${card.id}`);
  const collection = snapshot.collections.find((c) => c.id === segment.collectionId);
  if (!collection) throw new Error(`collection missing for segment ${segment.id}`);
  const all = segmentsOf(snapshot, collection.id);
  if (isReferenceCard(card)) {
    return {
      collection, segment, stage: card.stage, reference: collection.title, context: [], contextVerses: [],
      prompt: collectionText(collection, all), answer: collection.title, answerLines: [collection.title], answerLabels: [null],
    };
  }
  const idx = all.findIndex((s) => s.id === segment.id);
  const win = reciteWindow(all, idx, reciteLinesOf(collection));
  const answerSegments = card.stage === 3 ? win.answer : [segment];
  const answerLines = answerSegments.map((s) => s.text);
  return {
    collection,
    segment,
    stage: card.stage,
    reference: segmentReference(collection, segment, all.length),
    context: win.before.map((s) => s.text),
    contextVerses: contextVerses(all, idx - win.before.length, win.before.length),
    prompt: stageHint(card, segment.text, indexedReviews(snapshot, card.id)),
    answer: joinTexts(answerLines),
    answerLines,
    answerLabels: answerSegments.map((s, i) => {
      const before = i > 0 ? answerSegments[i - 1] : win.before[win.before.length - 1];
      return all.length > 1 && s.part && before?.verseNumber === s.verseNumber ? s.part : chunkTag(s, all.length);
    }),
  };
}
