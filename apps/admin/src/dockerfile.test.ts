// The Docker build copies only selected files. Everything the vite configs of the app and the
// dashboard read from outside their own folder must be copied too, or the image build fails.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const dockerfile = readFileSync(join(root, "Dockerfile"), "utf8");
const copied = [...dockerfile.matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap((m) => m[1]!.split(/\s+/));
const isCopied = (file: string) => copied.some((c) => file === c || file.startsWith(`${c.replace(/\/$/, "")}/`));

describe("Dockerfile", () => {
  for (const app of ["apps/client", "apps/admin"]) {
    it(`copies what ${app}/vite.config.ts needs from outside the app`, () => {
      const config = readFileSync(join(root, app, "vite.config.ts"), "utf8");
      const outside = [...config.matchAll(/from "(\.\.\/[^"]+)"/g)].map((m) => relative(root, resolve(root, app, m[1]!)));
      // type declarations next to the module (tsc needs them), and the icon the start screen reads
      for (const f of [...outside]) if (existsSync(join(root, f.replace(/\.mjs$/, ".d.mts")))) outside.push(f.replace(/\.mjs$/, ".d.mts"));
      if (outside.includes("tools/vite-splash.mjs")) outside.push("design/icon/favicon.svg");
      expect(outside.filter((f) => !isCopied(f))).toEqual([]);
    });
  }
});
