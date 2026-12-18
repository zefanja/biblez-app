import { describe, expect, it } from "vitest";
import { bibleserverUrl, BIBLESERVER_TRANSLATIONS, DEFAULT_BIBLESERVER, parseReference, type Reference } from "../src";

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
