// Order of the verse list: newest first, Bible order, alphabetical, progress or due cards.

import { referenceIn } from "./anki/import";
import { BOOKS, findBook } from "./bible/books";
import type { CollectionProgress } from "./engine";

export type CollectionOrder = "recent" | "bible" | "alpha" | "progress" | "due";
export const COLLECTION_ORDERS: CollectionOrder[] = ["recent", "bible", "alpha", "progress", "due"];

const BOOK_INDEX = new Map(BOOKS.map((b, i) => [b.usfm, i]));

/**
 * Position of a title in the Bible: [book, chapter, verse], or null when the title
 * names no book. Works with German and English names and with titles such as
 * "Psalm 23 & mehr" (book and chapter at the start).
 */
export function biblePosition(title: string): [number, number, number] | null {
  const found = referenceIn(title);
  if (found) return [BOOK_INDEX.get(found.ref.book) ?? 99, found.ref.startChapter, found.ref.startVerse ?? 0];
  const m = title.trim().match(/^((?:[1-5]\.?\s*)?\p{L}+\.?)(?:\s+(\d+)(?:\s*[,:.]\s*(\d+))?)?/u);
  const book = m ? findBook(m[1]!) : null;
  if (!book) return null;
  return [BOOK_INDEX.get(book.usfm) ?? 99, Number(m![2] ?? 0), Number(m![3] ?? 0)];
}

/** Learned share of a collection, 0…1 (the mean of its verse bars). */
export function progressShare(p: CollectionProgress): number {
  return p.verses.length ? p.verses.reduce((sum, v) => sum + v.progress, 0) / p.verses.length : 0;
}

/** How far a collection is, for summaries (same steps as the colors of the verse bars). */
export type ProgressLevel = "safe" | "almost" | "learning" | "fresh";
export function progressLevel(share: number): ProgressLevel {
  return share >= 0.99 ? "safe" : share >= 0.66 ? "almost" : share > 0.05 ? "learning" : "fresh";
}

/**
 * The few collections worth a place in the sidebar: due ones first, then the next due.
 * The open collection is always among them.
 */
export function shortlist(list: CollectionProgress[], limit: number, openId?: string, locale = "de"): CollectionProgress[] {
  const sorted = sortCollections(list, "due", locale);
  const top = sorted.slice(0, limit);
  const open = sorted.find((p) => p.collection.id === openId);
  return open && !top.includes(open) ? [...top.slice(0, limit - 1), open] : top;
}

/**
 * Sorts collections for the verse list. `recent`: newest first; `bible`: book, chapter,
 * verse (titles without a book at the end, alphabetically); `alpha`: by title;
 * `progress`: least learned first; `due`: most due cards today first, then the next due date.
 */
export function sortCollections(list: CollectionProgress[], order: CollectionOrder, locale = "de"): CollectionProgress[] {
  const byTitle = (a: CollectionProgress, b: CollectionProgress) =>
    a.collection.title.localeCompare(b.collection.title, locale, { numeric: true, sensitivity: "base" });
  const out = [...list];
  switch (order) {
    case "recent":
      return out.sort((a, b) => b.collection.createdAt - a.collection.createdAt);
    case "alpha":
      return out.sort(byTitle);
    case "bible": {
      const pos = new Map(out.map((p) => [p.collection.id, biblePosition(p.collection.title)]));
      return out.sort((a, b) => {
        const pa = pos.get(a.collection.id), pb = pos.get(b.collection.id);
        if (!pa || !pb) return pa ? -1 : pb ? 1 : byTitle(a, b);
        return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2] || byTitle(a, b);
      });
    }
    case "progress":
      return out.sort((a, b) => progressShare(a) - progressShare(b) || byTitle(a, b));
    case "due":
      return out.sort((a, b) => b.dueToday - a.dueToday || (a.nextDue ?? Infinity) - (b.nextDue ?? Infinity) || byTitle(a, b));
  }
}
