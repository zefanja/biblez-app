#!/usr/bin/env node
// PostToolUse hook (Edit/Write/MultiEdit): typechecks the package of the edited
// .ts/.tsx file, so type errors show up right after the edit, not at the end.
// Silent on success; on failure prints the first errors and exits 2, which hands
// them to Claude.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const file = input.tool_input?.file_path;
if (!file || !/\.(ts|tsx)$/.test(file)) process.exit(0);

const rel = relative(root, file);
const pkg = ["packages/core", "apps/client", "apps/server", "apps/admin"].find((p) => rel.startsWith(p + "/"));
if (!pkg) process.exit(0);

try {
  execFileSync("npx", ["--no-install", "tsc", "--noEmit", "--pretty", "false", "-p", "."], {
    cwd: join(root, pkg),
    stdio: "pipe",
    encoding: "utf8",
  });
} catch (err) {
  const lines = `${err.stdout ?? ""}${err.stderr ?? ""}`.split("\n").filter((l) => /error TS/.test(l));
  if (lines.length === 0) process.exit(0); // tsc itself failed to start: don't block on that
  const shown = lines.slice(0, 15).map((l) => `${pkg}/${l}`);
  if (lines.length > shown.length) shown.push(`… ${lines.length - shown.length} more`);
  process.stderr.write(`Typecheck ${pkg}: ${lines.length} error(s)\n${shown.join("\n")}\n`);
  process.exit(2);
}
