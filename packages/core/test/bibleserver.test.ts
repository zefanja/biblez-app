import { describe, expect, it } from "vitest";
import { bibleserverUrl, BIBLESERVER_TRANSLATIONS, DEFAULT_BIBLESERVER, findReference, parseReference, type Reference } from "../src";

const ref = (s: string) => parseReference(s) as Reference;
const B = "https://www.bibleserver.com/";

describe("bibleserverUrl", () => {
  it.each([
    ["Joh 3,16", "LUT", "LUT/Johannes3,16"],
    ["John 3:16-18", "KJV", "KJV/Johannes3,16-18"],
    ["Röm 8,28-39", "NeÜ", "Ne%C3%9C/R%C3%B6mer8,28-39"],
    ["1. Mose 1,1-2,3", "ELB", "ELB/1.Mose1,1-2,3"],
    ["Ps 23", "LUT", "LUT/Psalm23"],
    ["Mt 5-7", "LUT", "LUT/Matth%C3%A4us5-7"],
    ["Judas 24-25", "LUT", "LUT/Judas1,24-25"],
    ["Hld 2,4", "LUT", "LUT/Hoheslied2,4"],
  ])("%s (%s)", (input, code, path) => {
    expect(bibleserverUrl(ref(input), code)).toBe(B + path);
  });

  it("has the defaults in its list, with their language", () => {
    for (const lang of ["de", "en"] as const) {
      expect(BIBLESERVER_TRANSLATIONS.find((x) => x.code === DEFAULT_BIBLESERVER[lang])?.language).toBe(lang);
    }
  });
});

describe("findReference", () => {
  it.each([
    ["Römer 8,28–39 (NeÜ)", "ROM", 8, 28, 39],
    ["NeÜ: Joh 3,16", "JHN", 3, 16, 16],
    ["Psalm 23 – mein Lieblingspsalm", "PSA", 23, null, null],
    ["Joh 3,16", "JHN", 3, 16, 16],
    ["1. Kor 13,4-7 NeÜ", "1CO", 13, 4, 7],
  ])("%s", (input, book, chapter, start, end) => {
    expect(findReference(input)).toMatchObject({ book, startChapter: chapter, startVerse: start, endVerse: end });
  });

  it.each(["Mein Lieblingsvers", "", "Johannes", "Gebet 2024 für die Klasse"])("none in %j", (input) => {
    expect(findReference(input)).toBeNull();
  });
});
