// CLAUDE.md: never INSERT OR REPLACE a row that other tables reference with
// ON DELETE CASCADE. REPLACE deletes the old row first, and the cascade takes
// e.g. a card's reviews with it. The protected tables are read from the schema,
// so a new cascading reference is covered without touching this test.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const schemaSource = readFileSync(join(root, "packages/core/src/store.ts"), "utf8");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("no INSERT OR REPLACE on tables referenced with ON DELETE CASCADE", () => {
  const cascaded = [...new Set([...schemaSource.matchAll(/REFERENCES\s+(\w+)\s*\([^)]*\)\s+ON DELETE CASCADE/gi)].map((m) => (m[1] ?? "").toLowerCase()))];

  it("finds the cascading references in the schema", () => {
    expect(cascaded).toEqual(expect.arrayContaining(["collection", "segment", "card", "review"]));
  });

  it("finds no REPLACE into those tables", () => {
    const replace = /\b(?:INSERT\s+OR\s+REPLACE|REPLACE)\s+INTO\s+["`]?(\w+)/gi;
    const hits = [join(root, "packages/core/src"), join(root, "apps/client/src")].flatMap(sourceFiles).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(replace)]
        .filter((m) => cascaded.includes((m[1] ?? "").toLowerCase()))
        .map((m) => `${relative(root, file)}: ${m[0]}`),
    );
    expect(hits).toEqual([]);
  });
});
