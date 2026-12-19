// CLAUDE.md: server errors are stable codes, and every code has a text in the dashboard
// (apps/admin/src/i18n-strings.ts, "err.<code>", German and English). The codes are read
// from the server sources, so a new one fails here until it has its text.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { de, en } from "../../admin/src/i18n-strings";

const src = fileURLToPath(new URL("../src", import.meta.url));
const codes = new Set(
  readdirSync(src)
    .filter((f) => f.endsWith(".ts"))
    .flatMap((f) => [...readFileSync(join(src, f), "utf8").matchAll(/AccountError\("(\w+)"|error: "(\w+)"/g)].map((m) => m[1] ?? m[2]!)),
);

it("every server error code has a dashboard text in both languages", () => {
  expect(codes.size).toBeGreaterThan(20);
  const texts: Record<string, string> = { ...de };
  const missing = [...codes].filter((c) => !texts[`err.${c}`] || !(en as Record<string, string>)[`err.${c}`]);
  expect(missing).toEqual([]);
});
