// Scripts written without spaces between words (Chinese, Japanese, Thai, Lao, Khmer, Burmese):
// finding their words, and cutting and joining their texts without adding spaces.

/** Letters of these scripts, for use inside a character class. */
export const UNSPACED = "\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\u30FC\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}";
/** Full-width punctuation that ends a clause or sentence. */
export const CJK_END = "\\u3001\\u3002\\uFF01\\uFF0C\\uFF0E\\uFF1A\\uFF1B\\uFF1F";
/** Closing and opening brackets of Chinese and Japanese. */
export const CJK_CLOSE = "\\u3009\\u300B\\u300D\\u300F\\u3011\\u3015\\uFF09";
export const CJK_OPEN = "\\u3008\\u300A\\u300C\\u300E\\u3010\\u3014\\uFF08";

const UNSPACED_RE = new RegExp(`[${UNSPACED}]`, "u");
const HIRAGANA_RE = /^\p{sc=Hiragana}$/u;

export const isUnspaced = (text: string): boolean => UNSPACED_RE.test(text);

let segmenter: Intl.Segmenter | null | undefined;

/** Words of the built-in dictionary; single characters where there is none. */
function dictionaryWords(run: string): string[] {
  if (segmenter === undefined) segmenter = "Segmenter" in Intl ? new Intl.Segmenter("zh", { granularity: "word" }) : null;
  if (!segmenter) return run.match(/\P{M}\p{M}*/gu) ?? [run];
  return [...segmenter.segment(run)].map((s) => s.segment);
}

/**
 * Splits a run of letters into words. A word of one character would show itself completely
 * in every hint, so it joins the next word (神 + 爱); a single hiragana is a particle or an
 * ending and joins the word before it (神 + は).
 */
export function unspacedWords(run: string): string[] {
  const words: string[] = [];
  let single = "";
  for (const w of dictionaryWords(run)) {
    if (HIRAGANA_RE.test(w) && (single || words.length > 0)) {
      if (single) [words[words.length], single] = [single + w, ""];
      else words[words.length - 1] += w;
    } else if (single) [words[words.length], single] = [single + w, ""];
    else if ([...w].length === 1) single = w;
    else words.push(w);
  }
  if (single) {
    if (words.length > 0) words[words.length - 1] += single;
    else words.push(single);
  }
  return words;
}

/** Zero-width space: ends a chunk that was cut where the text has no space. */
const NO_SPACE = "\u200B";
const NO_SPACE_RE = new RegExp(`(?:\\u200B|[${CJK_END}]["'”’»«]*|[${CJK_CLOSE}])$`, "u");

/** What belongs between a chunk and the text after it. */
export function separatorAfter(text: string): "" | " " {
  return NO_SPACE_RE.test(text) ? "" : " ";
}

/** Joins chunks to running text, undoing `cutText`. */
export function joinTexts(texts: readonly string[]): string {
  return texts.reduce((all, text, i) => (i === 0 ? text : `${all.replace(/\u200B$/, "")}${separatorAfter(all)}${text}`), "");
}

/** The left part of a cut, marked when nothing but the cut separates it from `right`. */
export function endChunk(left: string, right: string): string {
  const text = left.trimEnd();
  if (text !== left) return text.replace(/\u200B+$/, "");
  const lastLetter = text.match(/[\p{L}\p{N}][^\p{L}\p{N}]*$/u)?.[0] ?? "";
  const firstLetter = right.match(/^[^\p{L}\p{N}\s]*[\p{L}\p{N}]/u)?.[0] ?? "";
  const glued = right !== "" && !/^\s/.test(right) && (isUnspaced(lastLetter) || isUnspaced(firstLetter));
  return glued && separatorAfter(text) === " " ? text + NO_SPACE : text;
}

/** Cuts a text at a word start (see `wordStarts`) into two chunks. */
export function cutText(text: string, at: number): [string, string] {
  return [endChunk(text.slice(0, at), text.slice(at)), text.slice(at)];
}
