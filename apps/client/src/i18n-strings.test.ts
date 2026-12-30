// The type already forces de and en to have the same keys. This checks what the
// type cannot: both languages use the same {placeholders}, and no text is empty.
import { describe, expect, it } from "vitest";
import { de, en, type Key } from "./i18n-strings";

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? "").sort();

describe("i18n strings", () => {
  const keys = Object.keys(de) as Key[];

  it("have the same keys in both languages", () => {
    expect(Object.keys(en).sort()).toEqual([...keys].sort());
  });

  it("use the same placeholders in both languages", () => {
    const mismatches = keys
      .filter((k) => placeholders(de[k]).join() !== placeholders(en[k]).join())
      .map((k) => `${k}: de {${placeholders(de[k])}} / en {${placeholders(en[k])}}`);
    expect(mismatches).toEqual([]);
  });

  it("have no empty texts", () => {
    expect(keys.filter((k) => !de[k].trim() || !en[k].trim())).toEqual([]);
  });

  // App Review Guideline 2.3.10: the iOS app must not name other mobile platforms
  it("name no other mobile platform, except texts only the web shows", () => {
    const webOnly: Key[] = ["reminderWebOnly"];
    const other = /android|google play|play store|f-droid/i;
    expect(keys.filter((k) => !webOnly.includes(k) && (other.test(de[k]) || other.test(en[k])))).toEqual([]);
  });
});
