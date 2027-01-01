// Word-level transformations used by the hint stages.
// Same tokenisation as the Anki add-on (gen_notes.py), but Unicode-aware: combining marks
// (Hebrew vowel points and accents, decomposed Greek accents) belong to the letter before them.

import { CJK_OPEN, isUnspaced, unspacedWords } from "./scripts";

const TOKEN_RE = /[\p{L}\p{N}_][\p{L}\p{N}\p{M}_\u200C\u200D]*|[^\p{L}\p{N}_\s]|\s+/gu;
const WORD_RE = /^[\p{L}\p{N}_]/u;
/**
 * One letter with everything written on it. In Indic scripts a virama joins the next
 * consonant into one sign (Hindi "क्यों" starts with "क्यों", not with a cut-off "क्").
 * The Thai and Lao vowels written before their consonant stay with it ("เพราะ" → "เพ").
 */
const LETTER_RE = /(?:[\u0E40-\u0E44\u0EC0-\u0EC4]\p{L}|[\p{L}\p{N}_])(?:[\u094D\u09CD\u0ACD\u0B4D\u0C4D\u0CCD\u0D4D\u1039\u17D2]\u200D?\p{L}|[\p{M}\u200C\u200D])*/gu;

function tokenize(text: string): string[] {
  return (text.match(TOKEN_RE) ?? []).flatMap((t) => (WORD_RE.test(t) && isUnspaced(t) ? unspacedWords(t) : [t]));
}

/** The letters of a word, each with its marks. */
function letters(word: string): string[] {
  return word.match(LETTER_RE) ?? [];
}

/** A word shortened to its first letter; "_" shows the gap where no space does ("世人" → "世_"). */
function shorten(word: string): string {
  const all = letters(word);
  return all[0]! + (all.length > 1 && isUnspaced(word) ? "_" : "");
}

/** Card 1 in Anki: replaces the last letter of every word with "_" ("Gott" → "Got_"). The app's stage 1 shows gapText. */
export function maskLastLetters(text: string): string {
  return tokenize(text)
    .map((t) => (WORD_RE.test(t) ? letters(t).slice(0, -1).join("") + "_" : t))
    .join("");
}

/** Stage 2: keeps only the first letter of every word ("Also hat Gott" → "A h G"). */
export function firstLetters(text: string): string {
  return tokenize(text)
    .map((t) => (WORD_RE.test(t) ? shorten(t) : t))
    .join("");
}

/** Share of the words shortened in gapText: 1 = a third, 2 = two thirds. */
export type GapLevel = 1 | 2;

/**
 * Stage 1: shortens some words to their first letter ("Also hat G die Welt g") and leaves
 * the rest. The first round takes the words that carry the meaning (long ones, and
 * capitalised ones inside the sentence); each later round takes the next ones, so nobody
 * learns the pattern of the gaps. Same text, level and round → same gaps.
 */
export function gapText(text: string, level: GapLevel, round = 0): string {
  const tokens = tokenize(text);
  const words = tokens.flatMap((t, i) => (WORD_RE.test(t) ? [i] : []));
  // a one-letter word would show itself completely
  const weight = (i: number) => {
    const chars = letters(tokens[i]!);
    const inner = i !== words[0] && /^\p{Lu}/u.test(chars[0]!);
    return chars.length + (inner ? 2 : 0);
  };
  const ranked = words.filter((i) => letters(tokens[i]!).length > 1).sort((a, b) => weight(b) - weight(a) || a - b);
  const n = ranked.length;
  if (n === 0) return text;
  const count = Math.max(1, Math.round((n * level) / 3));
  const gaps = new Set(Array.from({ length: count }, (_, k) => ranked[(round * count + k) % n]!));
  return tokens.map((t, i) => (gaps.has(i) ? shorten(t) : t)).join("");
}

export function wordCount(text: string): number {
  return tokenize(text).filter((t) => WORD_RE.test(t)).length;
}

const OPEN_RE = new RegExp(`^[\\p{Ps}\\p{Pi}${CJK_OPEN}]$`, "u");

/**
 * Where a text can be cut: the start of each word with the punctuation around it. Words are
 * separated by spaces, or found by dictionary in scripts that write none.
 */
export function wordStarts(text: string): number[] {
  const starts: number[] = [];
  for (const m of text.matchAll(/\S+/g)) {
    starts.push(m.index);
    if (!isUnspaced(m[0])) continue;
    let at = m.index;
    let before: string | null = null;
    let open: number | null = null;
    for (const t of tokenize(m[0])) {
      if (WORD_RE.test(t)) {
        if (before !== null && (isUnspaced(before) || isUnspaced(t))) starts.push(open ?? at);
        before = t;
        open = null;
      } else if (OPEN_RE.test(t)) open ??= at;
      else open = null;
      at += t.length;
    }
  }
  return starts;
}

/** The words of a text as `wordStarts` cuts them, without the space around them. */
export function splitWords(text: string): string[] {
  return wordStarts(text).map((from, i, all) => text.slice(from, all[i + 1]).trimEnd());
}
