// Word-level transformations used by the hint stages.
// Same tokenisation as the Anki add-on (gen_notes.py), but Unicode-aware.

const TOKEN_RE = /[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]|\s+/gu;
const WORD_RE = /^[\p{L}\p{N}_]+$/u;

function tokenize(text: string): string[] {
  return text.match(TOKEN_RE) ?? [];
}

/** Card 1 in Anki: replaces the last letter of every word with "_" ("Gott" → "Got_"). The app's stage 1 shows gapText. */
export function maskLastLetters(text: string): string {
  return tokenize(text)
    .map((t) => (WORD_RE.test(t) ? t.slice(0, -1) + "_" : t))
    .join("");
}

/** Stage 2: keeps only the first letter of every word ("Also hat Gott" → "A h G"). */
export function firstLetters(text: string): string {
  return tokenize(text)
    .map((t) => (WORD_RE.test(t) ? t[0] : t))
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
    const chars = [...tokens[i]!];
    const inner = i !== words[0] && /^\p{Lu}/u.test(chars[0]!);
    return chars.length + (inner ? 2 : 0);
  };
  const ranked = words.filter((i) => [...tokens[i]!].length > 1).sort((a, b) => weight(b) - weight(a) || a - b);
  const n = ranked.length;
  if (n === 0) return text;
  const count = Math.max(1, Math.round((n * level) / 3));
  const gaps = new Set(Array.from({ length: count }, (_, k) => ranked[(round * count + k) % n]!));
  return tokens.map((t, i) => (gaps.has(i) ? [...t][0]! : t)).join("");
}

export function wordCount(text: string): number {
  return tokenize(text).filter((t) => WORD_RE.test(t)).length;
}
