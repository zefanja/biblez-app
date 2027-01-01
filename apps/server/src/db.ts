import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Db = DatabaseSync;

/**
 * Schema migrations, applied in order. Never edit a migration that has shipped:
 * add a new one. `PRAGMA user_version` holds the number applied.
 */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE user (
    id                  TEXT PRIMARY KEY,
    username            TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name        TEXT NOT NULL,
    email               TEXT,
    role                TEXT NOT NULL CHECK (role IN ('admin', 'member')),
    minor               INTEGER NOT NULL DEFAULT 0,
    parental_consent_at INTEGER,
    parental_consent_by TEXT,
    note                TEXT NOT NULL DEFAULT '',
    password_hash       TEXT,
    disabled_at         INTEGER,
    last_login_at       INTEGER,
    created_at          INTEGER NOT NULL,
    created_by          TEXT,
    updated_at          INTEGER NOT NULL
  );

  -- one-time code that lets a person set their own password (first login or reset)
  CREATE TABLE setup_code (
    user_id    TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
    code_hash  TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  -- the token itself is never stored, only its SHA-256
  CREATE TABLE session (
    token_hash   TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    created_at   INTEGER NOT NULL,
    expires_at   INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    user_agent   TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX session_user ON session(user_id);

  CREATE TABLE grp (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
    description TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );

  CREATE TABLE membership (
    group_id TEXT NOT NULL REFERENCES grp(id) ON DELETE CASCADE,
    user_id  TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    role     TEXT NOT NULL CHECK (role IN ('leader', 'member')),
    added_at INTEGER NOT NULL,
    PRIMARY KEY (group_id, user_id)
  );
  CREATE INDEX membership_user ON membership(user_id);

  -- who changed what; actor/target are kept as text so the log survives deletions
  CREATE TABLE audit_log (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    at           INTEGER NOT NULL,
    actor_id     TEXT,
    actor_name   TEXT,
    action       TEXT NOT NULL,
    target_type  TEXT,
    target_id    TEXT,
    target_name  TEXT,
    detail       TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX audit_at ON audit_log(at);
  `,
  // 2: learning data synced between a person's devices (opaque rows, see packages/core/src/sync.ts)
  `
  CREATE TABLE sync_row (
    user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    tbl     TEXT NOT NULL,
    row_id  TEXT NOT NULL,
    scope   TEXT,              -- the collection the row belongs to
    m       INTEGER NOT NULL,  -- time of the change on the device (newest wins)
    seq     INTEGER NOT NULL,  -- per person, increasing: the devices' cursor
    data    TEXT,              -- JSON array of values; NULL = deleted
    PRIMARY KEY (user_id, tbl, row_id)
  );
  CREATE INDEX sync_row_seq ON sync_row(user_id, seq);
  CREATE INDEX sync_row_scope ON sync_row(user_id, scope);
  `,
  // 3: role "groupadmin" (manages the groups they lead) and last activity. The CHECK on role can
  // only change by rebuilding the table (runs with foreign keys off, see migrate()).
  `
  CREATE TABLE user_new (
    id                  TEXT PRIMARY KEY,
    username            TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name        TEXT NOT NULL,
    email               TEXT,
    role                TEXT NOT NULL CHECK (role IN ('admin', 'groupadmin', 'member')),
    minor               INTEGER NOT NULL DEFAULT 0,
    parental_consent_at INTEGER,
    parental_consent_by TEXT,
    note                TEXT NOT NULL DEFAULT '',
    password_hash       TEXT,
    disabled_at         INTEGER,
    last_login_at       INTEGER,
    created_at          INTEGER NOT NULL,
    created_by          TEXT,
    updated_at          INTEGER NOT NULL,
    last_active_at      INTEGER   -- last request with a session (minutes precision)
  );
  INSERT INTO user_new (id, username, display_name, email, role, minor, parental_consent_at, parental_consent_by, note,
                        password_hash, disabled_at, last_login_at, created_at, created_by, updated_at, last_active_at)
    SELECT id, username, display_name, email, role, minor, parental_consent_at, parental_consent_by, note,
           password_hash, disabled_at, last_login_at, created_at, created_by, updated_at,
           MAX(COALESCE(last_login_at, 0), COALESCE((SELECT MAX(last_seen_at) FROM session s WHERE s.user_id = user.id), 0))
    FROM user;
  UPDATE user_new SET last_active_at = NULL WHERE last_active_at = 0;
  DROP TABLE user;
  ALTER TABLE user_new RENAME TO user;
  `,
  // 4: self sign-up with e-mail confirmation, password reset by e-mail.
  // signup: NULL = created by an admin, 'pending' = registered, address not confirmed yet,
  // 'done' = registered and confirmed. email_verified_at: when the current address was confirmed.
  `
  ALTER TABLE user ADD COLUMN signup TEXT CHECK (signup IN ('pending', 'done'));
  ALTER TABLE user ADD COLUMN email_verified_at INTEGER;
  -- links sent by e-mail; only the SHA-256 of the token is stored
  CREATE TABLE email_token (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    purpose    TEXT NOT NULL CHECK (purpose IN ('verify', 'reset')),
    email      TEXT NOT NULL,   -- the address the link went to
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX email_token_user ON email_token(user_id);
  `,
  // 5: invitation mails: the address a setup code was mailed to (setting up with it confirms the address)
  `
  ALTER TABLE setup_code ADD COLUMN sent_to TEXT;
  `,
  // 6: settings the admins change in the dashboard (name of the church, sign-up, privacy link);
  // without a row the server's environment variables apply
  `
  CREATE TABLE setting (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // 7: impulses of the day the admins add for their church (shown in the app to signed-in people,
  // next to the ones the app ships with). One text per language; at least one of them is set.
  `
  CREATE TABLE impulse (
    id         TEXT PRIMARY KEY,
    kind       TEXT NOT NULL CHECK (kind IN ('word', 'tip', 'enc')),
    text_de    TEXT NOT NULL DEFAULT '',
    ref_de     TEXT NOT NULL DEFAULT '',  -- Bible reference (kind 'word')
    text_en    TEXT NOT NULL DEFAULT '',
    ref_en     TEXT NOT NULL DEFAULT '',
    active     INTEGER NOT NULL DEFAULT 1,
    starts_on  TEXT,                      -- YYYY-MM-DD, shown from this day on (app's local date)
    ends_on    TEXT,                      -- YYYY-MM-DD, last day it is shown
    created_at INTEGER NOT NULL,
    created_by TEXT,
    updated_at INTEGER NOT NULL
  );
  `,
  // 8: when someone who signed up consented to storing their data, which may reveal their faith
  // (Art. 9 GDPR); NULL for accounts an admin created
  `
  ALTER TABLE user ADD COLUMN consent_at INTEGER;
  `,
  // 9: the browser or device of a sign-in is no longer stored (never used); the column stays empty
  `
  UPDATE session SET user_agent = '';
  `,
];

export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
  migrate(db);
  return db;
}

function migrate(db: Db) {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  if (row.user_version >= MIGRATIONS.length) return;
  // Rebuilding a table (new table, copy, drop, rename) must not cascade into the tables that
  // reference it: foreign keys are off while migrating (they can't change inside a transaction)
  // and are checked before each commit.
  db.exec("PRAGMA foreign_keys = OFF");
  try {
    for (let v = row.user_version; v < MIGRATIONS.length; v++) {
      tx(db, () => {
        db.exec(MIGRATIONS[v]!);
        if (db.prepare("PRAGMA foreign_key_check").all().length) throw new Error(`migration ${v + 1} broke foreign keys`);
        db.exec(`PRAGMA user_version = ${v + 1}`);
      });
    }
  } finally {
    db.exec("PRAGMA foreign_keys = ON");
  }
}

/** Runs fn in one transaction (all or nothing). */
export function tx<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
