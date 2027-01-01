// deploy/uberspace/backup.sh: copies every database, then deletes its own copies older than 7 days
// (the privacy policy promises that deleted accounts disappear from backups), but nothing else.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openDb } from "../src/db";

const script = fileURLToPath(new URL("../../../deploy/uberspace/backup.sh", import.meta.url));
let home = "";
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "biblez-backup-"));
  mkdirSync(join(home, "data/backups/tenants"), { recursive: true });
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const run = () => execFileSync("sh", [script, "before-new"], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, BIBLEZ_HOME: home } });
const list = (dir: string) => readdirSync(join(home, "data/backups", dir)).filter((f) => f.endsWith(".db")).sort();
function file(path: string, days: number) {
  const f = join(home, "data/backups", path);
  writeFileSync(f, "x");
  const at = Date.now() / 1000 - days * 86_400;
  utimesSync(f, at, at);
}

it("deletes its own copies after 7 days, also those of removed churches", () => {
  openDb(join(home, "data/biblez.db")).close();
  openDb(join(home, "data/tenants/nord.db")).close();
  file("before-old.db", 8);
  file("before-recent.db", 5);
  file("daily-3.db", 6.5);
  file("by-hand.db", 100);
  file("tenants/nord-before-old.db", 8);
  file("tenants/nord-daily-2.db", 3);
  file("tenants/removed-daily-2.db", 9);
  run();
  expect(list("")).toEqual(["before-new.db", "before-recent.db", "by-hand.db", "daily-3.db"]);
  expect(list("tenants")).toEqual(["nord-before-new.db", "nord-daily-2.db"]);
});

it("keeps the old copies when there is nothing to copy or the copy fails", () => {
  file("before-old.db", 30);
  run();
  expect(list("")).toEqual(["before-old.db"]);
  writeFileSync(join(home, "data/biblez.db"), "not a database, but long enough to be looked at as one".repeat(20));
  expect(run).toThrow();
  expect(existsSync(join(home, "data/backups/before-old.db"))).toBe(true);
});
