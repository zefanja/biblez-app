#!/usr/bin/env node
// Stop hook: before Claude reports "done", runs typecheck, lint (changed files) and
// unit tests for the packages with uncommitted changes, and the Anki check (pnpm verify:anki) when
// scheduling, storage or export changed. E2E stays in `pnpm check` / CI.
//
// Token-saving on purpose: silent when everything passes, only failing lines
// when not, and skipped entirely when nothing changed since the last green run.
// Exit 2 blocks the stop and hands the failures to Claude (once per stop, see
// stop_hook_active, so it can never loop).
import { execSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
if (input.stop_hook_active) process.exit(0);

const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const git = (cmd) => execSync(`git ${cmd}`, { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 });

let changed;
try {
  changed = git("status --porcelain --untracked-files=all -- packages apps tools")
    .split("\n")
    .filter(Boolean)
    .map((l) => l.slice(3).replace(/^.* -> /, ""));
} catch {
  process.exit(0); // not a git checkout
}
if (changed.length === 0) process.exit(0);

// Skip if this exact state already passed.
const fingerprint = createHash("sha256")
  .update(git("diff HEAD -- packages apps tools"))
  .update(changed.map((f) => f + (existsSync(join(root, f)) ? createHash("sha256").update(readFileSync(join(root, f))).digest("hex") : "-")).join("\n"))
  .digest("hex");
const stampDir = join(root, ".claude/.cache");
const stamp = join(stampDir, "last-green-check");
if (existsSync(stamp) && readFileSync(stamp, "utf8") === fingerprint) process.exit(0);

const touches = (re) => changed.some((f) => re.test(f));
const core = touches(/^packages\/core\//);
const anki = touches(/^packages\/core\/(src\/(anki|scheduler)\/|src\/(store|engine|model|ids)[\w-]*\.ts$|scripts\/export-)|^tools\/(anki_|verify-anki)/);
// [name, changed?, has unit tests?]; the client builds on core, server and admin stand alone.
const packages = [
  ["core", core, true],
  ["client", touches(/^apps\/client\//) || core, true],
  ["server", touches(/^apps\/server\//), true],
  ["admin", touches(/^apps\/admin\//), true],
].filter(([, changedHere]) => changedHere);

const steps = [];
for (const [name] of packages) steps.push([`${name} typecheck`, `pnpm --filter @biblez/${name} exec tsc --noEmit --pretty false`]);
for (const [name, , tests] of packages) if (tests) steps.push([`${name} tests`, `pnpm --filter @biblez/${name} exec vitest run --reporter=dot`]);
const lintable = changed.filter((f) => /\.(ts|tsx)$/.test(f) && existsSync(join(root, f)));
if (lintable.length) steps.push(["lint", `npx --no-install eslint --no-warn-ignored ${lintable.map((f) => JSON.stringify(f)).join(" ")}`]);
if (anki && ankiAvailable()) steps.push(["verify:anki", "pnpm verify:anki"]);

const failures = [];
for (const [name, cmd] of steps) {
  const r = spawnSync(cmd, { cwd: root, shell: true, encoding: "utf8", maxBuffer: 64 << 20, env: { ...process.env, FORCE_COLOR: "0", CI: "1" } });
  if (r.status !== 0) failures.push(`── ${name} failed (${cmd})\n${condense(`${r.stdout}\n${r.stderr}`)}`);
}

if (failures.length) {
  process.stderr.write(`Checks failed. Fix them before finishing:\n${failures.join("\n")}\n`);
  process.exit(2);
}
mkdirSync(stampDir, { recursive: true });
writeFileSync(stamp, fingerprint);

function ankiAvailable() {
  const py = existsSync(join(root, ".venv/bin/python")) ? join(root, ".venv/bin/python") : "python3";
  return spawnSync(py, ["-c", "import anki"], { stdio: "ignore" }).status === 0;
}

// Keep only what helps fixing: errors, failing tests, assertion diffs.
function condense(text) {
  const lines = text.replace(/\x1b\[[0-9;]*m/g, "").split("\n");
  const keep = lines.filter((l) => /error|fail|✗|×|FAIL|Error|expected|received|^\s+[-+] |❯|→|AssertionError| at .*\.(ts|tsx):\d+|^\/\S+\.(ts|tsx)$/.test(l) && !/^\s*$/.test(l));
  const out = (keep.length ? keep : lines.filter((l) => l.trim()).slice(-30)).slice(0, 60);
  return out.join("\n");
}
