// ~/biblez/biblez.env is read by the shell (deploy/uberspace/run.sh). Every setting in the
// template and in docs/UBERSPACE.md must still parse once uncommented, with the value intact:
// an unquoted `BibleZ <a@b>` is a redirect and stops the service from starting.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const template = readFileSync(join(root, "deploy/uberspace/biblez.env.example"), "utf8");
const docs = readFileSync(join(root, "docs/UBERSPACE.md"), "utf8");

/** Sources the lines the way run.sh does and returns the BIBLEZ_* variables they set. */
function source(lines: string[]): Record<string, string> {
  const file = join(mkdtempSync(join(tmpdir(), "biblez-env-")), "biblez.env");
  writeFileSync(file, lines.join("\n") + "\n");
  const out = execFileSync("sh", ["-c", 'set -a; . "$1"; set +a; env -0', "sh", file], { encoding: "utf8", env: {} });
  return Object.fromEntries(
    out.split("\0").filter((l) => /^(BIBLEZ_|PORT=|HOST=)/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
}

it("the biblez.env template parses with every setting switched on", () => {
  const lines = template.split("\n").map((l) => l.replace(/^# ([A-Z_]+=)/, "$1"));
  const env = source(lines);
  expect(env.BIBLEZ_MAIL_FROM).toBe("BibleZ <biblez@example.org>");
  expect(env.BIBLEZ_SMTP_URL).toMatch(/^smtps:\/\//);
  expect(env.PORT).toBe("3000");
});

it("the biblez.env lines in docs/UBERSPACE.md parse", () => {
  const block = /In `biblez.env`:\n\n```\n([\s\S]*?)```/.exec(docs)?.[1];
  expect(block).toBeDefined();
  const env = source(block!.trim().split("\n"));
  expect(env.BIBLEZ_MAIL_FROM).toBe("BibleZ <biblez@example.org>");
});
