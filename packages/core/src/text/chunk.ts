import { CJK_CLOSE, CJK_END, cutText, endChunk, joinTexts, UNSPACED } from "./scripts";
import { splitWords, wordCount, wordStarts } from "./words";

export interface ChunkOptions {
  /** Chunks with fewer words are merged with a neighbour. */
  minWords: number;
  /** Two clauses are only merged when the result stays at or below this. */
  maxWords: number;
}

export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = { minWords: 3, maxWords: 7 };

/**
 * Clause punctuation, also of other scripts: sof pasuq (Hebrew end of verse), Arabic comma,
 * semicolon, question mark and Urdu full stop, danda and double danda (Hindi), full-width
 * punctuation (Chinese, Japanese).
 */
const CLAUSE_END = `,;:.!?–—\\u05C3\\u060C\\u061B\\u061F\\u06D4\\u0964\\u0965`;
// closing quotes stay with the clause: " ' » « ” “ ’ ‘ › ‹ ) ]
// (after full-width punctuation “ and ‘ open a quote: they go with the next clause)
const CLAUSE_RE = new RegExp(`[^${CLAUSE_END}${CJK_END}]+(?:(?:[${CLAUSE_END}]+["'»«”“’‘›‹)\\]${CJK_CLOSE}]*|[${CJK_END}]+["'”’${CJK_CLOSE}]*)+|$)`, "gu");

/** Scripts without spaces between words put one between phrases, often instead of punctuation. */
// (no lookbehind: Safari before 16.4 cannot read it)
const PHRASE_RE = new RegExp(`([${UNSPACED}]\\s)(?=[${UNSPACED}])`, "gu");
const splitPhrases = (clause: string) => clause.replace(PHRASE_RE, "$1\0").split("\0");

/** Splits after clause punctuation, keeping the punctuation (and closing quotes) on the left. */
function splitClauses(text: string): string[] {
  const parts = (text.match(CLAUSE_RE) ?? [text]).flatMap(splitPhrases);
  return parts.map((p, i) => endChunk(p, parts[i + 1] ?? "").trimStart()).filter((p) => p.length > 0);
}

/** Words before which a long clause reads naturally split (conjunctions, prepositions). */
const BREAK_WORDS = new Set([
  // German
  "und", "denn", "aber", "sondern", "oder", "daß", "dass", "damit", "auf", "um", "im", "in", "zum", "zur", "vor",
  "mit", "wie", "als", "wenn", "weil", "bis", "von", "über", "nach", "bei", "durch", "für", "gegen", "ohne", "unter",
  // English
  "and", "but", "or", "for", "that", "so", "of", "in", "on", "through", "before", "with", "to", "from", "by",
  "into", "unto", "because", "when", "which", "who",
]);

/** A clause longer than this is split further. */
const LONG_CLAUSE_WORDS = 8;

/** Cuts before word number `index`, with single spaces between the words. */
function cutAtWord(text: string, index: number): [string, string] {
  const line = text.replace(/\s+/g, " ").trim();
  return cutText(line, wordStarts(line)[index]!);
}

/** Splits an over-long clause, preferring a break word near the middle. */
function splitLong(clause: string, maxWords: number): string[] {
  const words = splitWords(clause);
  if (words.length <= Math.max(maxWords, LONG_CLAUSE_WORDS)) return [clause];
  const middle = words.length / 2;
  let best = -1;
  for (let i = 3; i <= words.length - 3; i++) {
    const w = words[i]!.toLowerCase().replace(/[^\p{L}]/gu, "");
    if (BREAK_WORDS.has(w) && (best < 0 || Math.abs(i - middle) < Math.abs(best - middle))) best = i;
  }
  if (best < 0) best = Math.round(middle);
  return cutAtWord(clause, best).flatMap((part) => splitLong(part, maxWords));
}

/**
 * Splits one verse into short, learnable chunks.
 *
 * Rules (product brief 4.2): split at punctuation, aim for 3–7 words,
 * merge a clause into its predecessor when one of them is short and the
 * result stays within `maxWords`; a tiny trailing chunk is always merged.
 */
export function chunkVerse(text: string, options: ChunkOptions = DEFAULT_CHUNK_OPTIONS): string[] {
  const { minWords, maxWords } = options;
  const clauses = splitClauses(text.trim()).flatMap((c) => splitLong(c, maxWords));
  const result: string[] = [];
  for (const clause of clauses) {
    const last = result[result.length - 1];
    if (last !== undefined) {
      const a = wordCount(last);
      const b = wordCount(clause);
      const oneIsShort = a <= minWords || b <= minWords; // e.g. "auf daß alle,"
      const oneIsTiny = a < minWords || b < minWords; // e.g. "Amen."
      if ((oneIsShort && a + b <= maxWords) || (oneIsTiny && a + b <= maxWords + 2)) {
        result[result.length - 1] = joinTexts([last, clause]);
        continue;
      }
    }
    result.push(clause);
  }
  return result.length > 0 ? result : [text.trim()];
}

// ------------------------------------------------------------- manual edits

/** Joins chunk `index` with the following one. */
export function mergeChunks(chunks: string[], index: number): string[] {
  if (index < 0 || index >= chunks.length - 1) return chunks;
  return [...chunks.slice(0, index), joinTexts([chunks[index]!, chunks[index + 1]!]), ...chunks.slice(index + 2)];
}

/** Splits chunk `index` before word number `wordIndex` (1 … words-1). */
export function splitChunk(chunks: string[], index: number, wordIndex: number): string[] {
  const text = chunks[index] ?? "";
  if (wordIndex <= 0 || wordIndex >= wordStarts(text).length) return chunks;
  return [...chunks.slice(0, index), ...cutAtWord(text, wordIndex), ...chunks.slice(index + 1)];
}
