// Links to ERF Bibleserver (bibleserver.com) for a reference, e.g. to read or copy a
// passage in a translation BibleZ does not bundle. Bibleserver offers no API for the
// text itself (licensing), so BibleZ only links: the person reads and copies by hand.

import { BOOK_BY_USFM } from "./books";
import type { Reference } from "./reference";

export interface BibleserverTranslation {
  /** Bibleserver's code, as used in the URL ("LUT", "NeÜ") */
  code: string;
  name: string;
  language: "de" | "en";
}

export const BIBLESERVER_TRANSLATIONS: BibleserverTranslation[] = [
  { code: "LUT", name: "Lutherbibel 2017", language: "de" },
  { code: "ELB", name: "Elberfelder Bibel", language: "de" },
  { code: "SLT", name: "Schlachter 2000", language: "de" },
  { code: "NeÜ", name: "Neue evangelistische Übersetzung", language: "de" },
  { code: "NGÜ", name: "Neue Genfer Übersetzung", language: "de" },
  { code: "HFA", name: "Hoffnung für alle", language: "de" },
  { code: "NLB", name: "Neues Leben. Die Bibel", language: "de" },
  { code: "GNB", name: "Gute Nachricht Bibel", language: "de" },
  { code: "EU", name: "Einheitsübersetzung", language: "de" },
  { code: "ZB", name: "Zürcher Bibel", language: "de" },
  { code: "MENG", name: "Menge Bibel", language: "de" },
  { code: "KJV", name: "King James Version", language: "en" },
  { code: "ESV", name: "English Standard Version", language: "en" },
  { code: "NIV", name: "New International Version", language: "en" },
  { code: "NIRV", name: "New International Reader's Version", language: "en" },
];

export const DEFAULT_BIBLESERVER: Record<"de" | "en", string> = { de: "LUT", en: "KJV" };

/**
 * "https://www.bibleserver.com/LUT/R%C3%B6mer8,28-39". The path uses German book names
 * and separators, which Bibleserver understands for every translation.
 */
export function bibleserverUrl(ref: Reference, code: string): string {
  const name = (BOOK_BY_USFM.get(ref.book)?.de ?? ref.book).replace(/\s+/g, "");
  let place: string;
  if (ref.startVerse === null) {
    place = ref.endChapter !== ref.startChapter ? `${ref.startChapter}-${ref.endChapter}` : `${ref.startChapter}`;
  } else {
    place = `${ref.startChapter},${ref.startVerse}`;
    if (ref.endChapter !== ref.startChapter) place += `-${ref.endChapter},${ref.endVerse ?? 1}`;
    else if (ref.endVerse !== null && ref.endVerse !== ref.startVerse) place += `-${ref.endVerse}`;
  }
  return `https://www.bibleserver.com/${encodeURIComponent(code)}/${encodeURIComponent(name + place).replace(/%2C/g, ",")}`;
}
