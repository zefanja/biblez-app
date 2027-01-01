import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it } from "vitest";
import { MIGRATIONS, openDb } from "../src/db";

let dir = "";
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

it("rebuilding the user table (migration 3) keeps sessions, memberships and learning data", () => {
  dir = mkdtempSync(join(tmpdir(), "biblez-migrate-"));
  const path = join(dir, "accounts.db");
  const old = new DatabaseSync(path);
  old.exec("PRAGMA foreign_keys = ON");
  old.exec(MIGRATIONS[0]!);
  old.exec(MIGRATIONS[1]!);
  old.exec("PRAGMA user_version = 2");
  old.exec(`
    INSERT INTO user (id, username, display_name, role, password_hash, last_login_at, created_at, updated_at) VALUES ('u1', 'anna', 'Anna', 'member', 'h', 100, 1, 1);
    INSERT INTO session (token_hash, user_id, created_at, expires_at, last_seen_at, user_agent) VALUES ('t', 'u1', 1, 9999999999999, 500, 'Mozilla/5.0');
    INSERT INTO grp (id, name, created_at, updated_at) VALUES ('g1', 'Jugend', 1, 1);
    INSERT INTO membership (group_id, user_id, role, added_at) VALUES ('g1', 'u1', 'leader', 1);
    INSERT INTO sync_row (user_id, tbl, row_id, m, seq, data) VALUES ('u1', 'collection', 'c1', 1, 1, '["c1"]');
  `);
  old.close();

  const db = openDb(path);
  const n = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
  expect([n("session"), n("membership"), n("sync_row")]).toEqual([1, 1, 1]);
  expect(db.prepare("SELECT last_active_at FROM user WHERE id = 'u1'").get()).toEqual({ last_active_at: 500 });
  expect(db.prepare("SELECT user_agent FROM session").get()).toEqual({ user_agent: "" });
  db.prepare("UPDATE user SET role = 'groupadmin' WHERE id = 'u1'").run();
  expect(() => db.prepare("UPDATE user SET role = 'boss' WHERE id = 'u1'").run()).toThrow();
  // foreign keys are back on: deleting the person takes their rows with them
  db.prepare("DELETE FROM user WHERE id = 'u1'").run();
  expect([n("session"), n("membership"), n("sync_row")]).toEqual([0, 0, 0]);
  db.close();
});
