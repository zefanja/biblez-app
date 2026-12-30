// App Store texts (fastlane/metadata/{de-DE,en-US}): Apple's length limits, and no other
// platform named (App Review Guideline 2.3.10).
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const LIMITS = { name: 30, subtitle: 30, keywords: 100, promotional_text: 170, description: 4000, release_notes: 4000 };
const dir = new URL("../../../fastlane/metadata/", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, dir), "utf8").trim();

describe.each(["de-DE", "en-US"])("App Store texts %s", (locale) => {
  it.each(Object.entries(LIMITS))("%s has at most %i characters", (name, max) => {
    const text = read(`${locale}/${name}.txt`);
    // keywords count in bytes
    const length = name === "keywords" ? new TextEncoder().encode(text).length : text.length;
    expect(length).toBeGreaterThan(0);
    expect(length).toBeLessThanOrEqual(max);
    expect(text).not.toMatch(/android|google|play store|f-droid/i);
  });

  it("has the links App Store Connect needs", () => {
    for (const name of ["support_url", "privacy_url"]) {
      expect(existsSync(new URL(`${locale}/${name}.txt`, dir))).toBe(true);
      expect(read(`${locale}/${name}.txt`)).toMatch(/^https:\/\//);
    }
  });
});
