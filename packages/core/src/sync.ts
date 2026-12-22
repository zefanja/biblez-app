// Sync between devices via the account server (apps/server, POST /api/sync).
//
// Only changes go over the wire:
// - SQLite triggers note WHICH row changed in `sync_outbox` (table + id). Several changes
//   of one row collapse into one entry; the row's current values are read at push time.
//   The triggers are off unless the meta key "sync_on" exists (no cost without an account).
//   Signing out only pauses: changes are still noted, so signing in again sends only those.
// - Rows travel as value arrays in a fixed column order (SYNC_TABLES), no field names.
// - Deleting a collection sends one tombstone for the collection, not one per review:
//   the children are deleted "quietly" (meta key "sync_quiet") and the server and the
//   other devices delete them together with the collection.
// - Pulling uses a cursor (the server's sequence number): only rows changed since.
//
// Conflicts: reviews and undo markers are only ever added. For rows that change
// (card, collection, settings, …) the newest change wins (`m`, time of the change).
//
// Wire format rules: columns are only ever appended to a table's list (older apps ignore
// extra values; newer ones fill missing values with null on insert and keep their own on update); tables are never renamed.

import { gzipSync, strToU8 } from "fflate";
import type { SqlDriver, SqlValue, Statement } from "./store";

const st = (sql: string, params: SqlValue[] = []): Statement => ({ sql, params });

/** Milliseconds since 1970 inside SQLite (for the triggers). */
const NOW_MS = "CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER)";

/** One changed row. `d` null = deleted. `s` = the collection it belongs to (lets the server delete children). */
export interface SyncChange {
  t: SyncTable;
  i: string;
  m: number;
  d: SqlValue[] | null;
  s?: string | null;
}

interface TableSpec {
  /** primary key column */
  key: string;
  /** synced columns besides the key, in wire order (append only!) */
  cols: string[];
  /** SQL for the row's collection id, with the table aliased as x */
  scope: string | null;
  /** foreign keys: column → table whose id it names (the parent has to exist) */
  parents?: [col: string, table: string][];
}

export const SYNC_TABLES = {
  collection: {
    key: "id",
    cols: ["title", "kind", "translation", "source", "learn_reference", "created_at", "anki_deck_id", "anki_notetype_id", "recite_lines", "anki_ref_note_id", "anki_ref_guid", "anki_source_guid", "grp"],
    scope: "x.id",
  },
  segment: {
    key: "id",
    cols: ["collection_id", "position", "verse_number", "part", "text", "anki_note_id", "anki_guid"],
    scope: "x.collection_id",
    parents: [["collection_id", "collection"]],
  },
  card: {
    key: "id",
    cols: ["segment_id", "stage", "anki_card_id", "unlocked_at", "retired_at", "help_since", "reset_at"],
    scope: "(SELECT collection_id FROM segment WHERE id = x.segment_id)",
    parents: [["segment_id", "segment"]],
  },
  review: {
    key: "id",
    cols: ["card_id", "reviewed_at", "rating", "duration_ms", "answer_mode"],
    scope: "(SELECT s.collection_id FROM card c JOIN segment s ON s.id = c.segment_id WHERE c.id = x.card_id)",
    parents: [["card_id", "card"]],
  },
  review_undo: {
    key: "review_id",
    cols: ["undone_at"],
    scope: "(SELECT s.collection_id FROM review r JOIN card c ON c.id = r.card_id JOIN segment s ON s.id = c.segment_id WHERE r.id = x.review_id)",
    parents: [["review_id", "review"]],
  },
  similar_pair: {
    key: "id",
    cols: ["segment_a_id", "segment_b_id", "note", "created_at"],
    scope: "(SELECT collection_id FROM segment WHERE id = x.segment_a_id)",
    parents: [["segment_a_id", "segment"], ["segment_b_id", "segment"]],
  },
  anki_notetype: { key: "id", cols: ["layout"], scope: null },
  /** the learning settings (meta key "settings"); UI preferences stay per device */
  settings: { key: "key", cols: ["value"], scope: null },
} satisfies Record<string, TableSpec>;

export type SyncTable = keyof typeof SYNC_TABLES;
export const SYNC_TABLE_NAMES = Object.keys(SYNC_TABLES) as SyncTable[];
/** parents before children when applying */
const APPLY_ORDER: SyncTable[] = ["collection", "segment", "card", "review", "review_undo", "similar_pair", "anki_notetype", "settings"];

const spec = (t: SyncTable): TableSpec => SYNC_TABLES[t];
/** SQL rank of sync_outbox.tbl in APPLY_ORDER */
const TABLE_RANK = `CASE tbl ${APPLY_ORDER.map((t, k) => `WHEN '${t}' THEN ${k}`).join(" ")} ELSE ${APPLY_ORDER.length} END`;
/** bound values per statement: below SQLite's old limit of 999 */
const MAX_PARAMS = 900;
const sqlTable = (t: SyncTable) => (t === "settings" ? "meta" : t);

// ------------------------------------------------------------------ schema

const ACTIVE = "EXISTS (SELECT 1 FROM meta WHERE key = 'sync_on') AND NOT EXISTS (SELECT 1 FROM meta WHERE key = 'sync_quiet')";

/** Outbox table and triggers; part of initSchema. */
export function syncSchema(): string[] {
  const out = [
    `CREATE TABLE IF NOT EXISTS sync_outbox (tbl TEXT NOT NULL, row_id TEXT NOT NULL, deleted INTEGER NOT NULL, changed_at INTEGER NOT NULL, PRIMARY KEY (tbl, row_id))`,
    // rows from the server whose parent has not arrived yet (a download split into pages)
    `CREATE TABLE IF NOT EXISTS sync_inbox (tbl TEXT NOT NULL, row_id TEXT NOT NULL, m INTEGER NOT NULL, s TEXT, data TEXT NOT NULL, PRIMARY KEY (tbl, row_id))`,
  ];
  // delete + insert, not INSERT OR REPLACE: the conflict rule of the outer statement
  // (e.g. INSERT OR IGNORE) would override the one in the trigger body
  const note = (t: string, idExpr: string, deleted: 0 | 1) =>
    `DELETE FROM sync_outbox WHERE tbl = '${t}' AND row_id = ${idExpr}; INSERT INTO sync_outbox (tbl, row_id, deleted, changed_at) VALUES ('${t}', ${idExpr}, ${deleted}, ${NOW_MS});`;
  for (const t of SYNC_TABLE_NAMES) {
    if (t === "settings") continue;
    const key = spec(t).key;
    out.push(`CREATE TRIGGER IF NOT EXISTS sync_${t}_ins AFTER INSERT ON ${t} WHEN ${ACTIVE} BEGIN ${note(t, `CAST(NEW.${key} AS TEXT)`, 0)} END`);
    out.push(`CREATE TRIGGER IF NOT EXISTS sync_${t}_upd AFTER UPDATE ON ${t} WHEN ${ACTIVE} BEGIN ${note(t, `CAST(NEW.${key} AS TEXT)`, 0)} END`);
    out.push(`CREATE TRIGGER IF NOT EXISTS sync_${t}_del AFTER DELETE ON ${t} WHEN ${ACTIVE} BEGIN ${note(t, `CAST(OLD.${key} AS TEXT)`, 1)} END`);
  }
  // settings: saveMeta uses INSERT OR REPLACE → the insert trigger is enough
  out.push(`CREATE TRIGGER IF NOT EXISTS sync_settings_ins AFTER INSERT ON meta WHEN NEW.key = 'settings' AND ${ACTIVE} BEGIN ${note("settings", "'settings'", 0)} END`);
  out.push(`CREATE TRIGGER IF NOT EXISTS sync_settings_upd AFTER UPDATE ON meta WHEN NEW.key = 'settings' AND ${ACTIVE} BEGIN ${note("settings", "'settings'", 0)} END`);
  return out;
}

/** Wraps statements so the triggers do not record them (applying remote changes, cascades). */
export function quietly(statements: Statement[]): Statement[] {
  return [st("INSERT OR REPLACE INTO meta (key, value) VALUES ('sync_quiet', '1')"), ...statements, st("DELETE FROM meta WHERE key = 'sync_quiet'")];
}

// ------------------------------------------------------------------ state

export interface SyncState {
  /** server sequence number of the last change pulled */
  cursor: number;
  /** account the data belongs to (sync stops if another account signs in) */
  userId: string;
  lastSyncAt: number | null;
}

export async function loadSyncState(db: SqlDriver): Promise<SyncState | null> {
  const on = await db.all<{ value: string }>("SELECT value FROM meta WHERE key = 'sync_on'");
  if (!on[0]) return null;
  try {
    return JSON.parse(on[0].value) as SyncState;
  } catch {
    return null;
  }
}

const saveStateStatement = (s: SyncState) => st("INSERT OR REPLACE INTO meta (key, value) VALUES ('sync_on', ?)", [JSON.stringify(s)]);

/**
 * Switches sync on for an account. `uploadAll`: every existing row goes into the outbox
 * (first sync of a device that already has data). Their time is 1, so data already in the
 * account wins any conflict (only settings can collide: ids are random).
 */
export async function enableSync(db: SqlDriver, userId: string, uploadAll: boolean): Promise<void> {
  const statements = [st("DELETE FROM sync_outbox"), saveStateStatement({ cursor: 0, userId, lastSyncAt: null })];
  if (uploadAll) {
    for (const t of SYNC_TABLE_NAMES) {
      if (t === "settings") {
        statements.push(st("INSERT OR REPLACE INTO sync_outbox (tbl, row_id, deleted, changed_at) SELECT 'settings', 'settings', 0, 1 FROM meta WHERE key = 'settings'"));
        continue;
      }
      statements.push(st(`INSERT OR REPLACE INTO sync_outbox (tbl, row_id, deleted, changed_at) SELECT '${t}', CAST(${spec(t).key} AS TEXT), 0, 1 FROM ${t}`));
    }
  }
  await db.batch(statements);
}

/** Switches sync off (signing out): the outbox is emptied, the learning data stays. */
export async function disableSync(db: SqlDriver): Promise<void> {
  await db.batch([st("DELETE FROM sync_outbox"), st("DELETE FROM sync_inbox"), st("DELETE FROM meta WHERE key IN ('sync_on', 'sync_quiet')")]);
}

/** Removes all learning data on this device (to take over the account's data instead). */
export async function wipeLearningData(db: SqlDriver): Promise<void> {
  await db.batch(
    quietly([
      st("DELETE FROM similar_pair"),
      st("DELETE FROM review_undo"),
      st("DELETE FROM review"),
      st("DELETE FROM card"),
      st("DELETE FROM segment"),
      st("DELETE FROM collection"),
      st("DELETE FROM anki_notetype"),
      st("DELETE FROM sync_outbox"),
      st("DELETE FROM sync_inbox"),
    ]),
  );
}

export async function pendingChanges(db: SqlDriver): Promise<number> {
  const r = await db.all<{ n: number }>("SELECT COUNT(*) AS n FROM sync_outbox");
  return Number(r[0]?.n ?? 0);
}

// ------------------------------------------------------------------ push

interface OutboxRow {
  tbl: string;
  row_id: string;
  deleted: number;
  changed_at: number;
}

/** What a push sent, so exactly these outbox entries can be removed afterwards. */
export interface Outgoing {
  changes: SyncChange[];
  /** outbox entries covered (also those whose row no longer exists) */
  sent: { t: string; i: string; m: number }[];
}

/** Reads up to `limit` changed rows (oldest change first) with their current values. */
export async function collectChanges(db: SqlDriver, limit = 5000): Promise<Outgoing> {
  // parents before children (the first upload has the same time everywhere): the server
  // keeps this order, so other devices get each parent before its children
  const rows = await db.all<OutboxRow>(`SELECT tbl, row_id, deleted, changed_at FROM sync_outbox ORDER BY changed_at, ${TABLE_RANK}, row_id LIMIT ?`, [limit]);
  const changes: SyncChange[] = [];
  const sent = rows.map((r) => ({ t: r.tbl, i: String(r.row_id), m: Number(r.changed_at) }));
  const byTable = new Map<SyncTable, OutboxRow[]>();
  for (const r of rows) {
    if (!(r.tbl in SYNC_TABLES)) continue;
    const t = r.tbl as SyncTable;
    if (r.deleted) {
      changes.push({ t, i: String(r.row_id), m: Number(r.changed_at), d: null });
      continue;
    }
    const list = byTable.get(t);
    if (list) list.push(r);
    else byTable.set(t, [r]);
  }
  for (const [t, list] of byTable) {
    const sp = spec(t);
    const meta = new Map(list.map((r) => [String(r.row_id), Number(r.changed_at)]));
    for (let i = 0; i < list.length; i += 400) {
      const ids = list.slice(i, i + 400).map((r) => String(r.row_id));
      const keyExpr = t === "anki_notetype" ? `CAST(x.${sp.key} AS TEXT)` : `x.${sp.key}`;
      const where = t === "settings" ? "x.key = 'settings'" : `${keyExpr} IN (${ids.map(() => "?").join(",")})`;
      const found = await db.all<Record<string, SqlValue>>(
        `SELECT ${keyExpr} AS _id, ${sp.scope ?? "NULL"} AS _scope, ${sp.cols.map((c) => `x.${c}`).join(", ")} FROM ${sqlTable(t)} x WHERE ${where}`,
        t === "settings" ? [] : ids,
      );
      // rows that no longer exist (deleted quietly with their collection) are just dropped
      for (const f of found) {
        const id = String(f._id);
        changes.push({ t, i: id, m: meta.get(id) ?? 1, d: sp.cols.map((c) => f[c] ?? null), s: f._scope === null || f._scope === undefined ? null : String(f._scope) });
      }
    }
  }
  return { changes, sent };
}

// ------------------------------------------------------------------ pull

/**
 * Statements that store changes from the server, remove the pushed outbox entries and
 * save the new cursor — one transaction. Rows changed here meanwhile (still in the outbox)
 * are left alone; they go out with the next push and win there by time.
 */
export function applyStatements(remote: SyncChange[], sent: Outgoing["sent"], state: SyncState): Statement[] {
  const done: Statement[] = [];
  for (let k = 0; k < sent.length; k += MAX_PARAMS / 3) {
    const part = sent.slice(k, k + MAX_PARAMS / 3);
    done.push(
      st(
        `WITH v(t, i, m) AS (VALUES ${part.map(() => "(?, ?, ?)").join(", ")}) DELETE FROM sync_outbox WHERE rowid IN (SELECT o.rowid FROM v JOIN sync_outbox o ON o.tbl = v.t AND o.row_id = v.i WHERE o.changed_at = v.m)`,
        part.flatMap((x) => [x.t, x.i, x.m]),
      ),
    );
  }
  return quietly([
    ...done,
    ...rowStatements(remote),
    saveStateStatement(state),
  ]);
}

/**
 * Upserts and deletions for rows from the server (without the quiet wrapper). Rows of one
 * table go in a few multi-row statements (a first download has tens of thousands).
 */
function rowStatements(remote: SyncChange[]): Statement[] {
  const statements: Statement[] = [];
  // the last version of a row wins (a page and the parked rows may both hold one)
  const latest = new Map<string, SyncChange>();
  for (const c of remote) if (c.t in SYNC_TABLES) latest.set(`${c.t}\u0000${c.i}`, c);
  const sorted = [...latest.values()].sort((a, b) => APPLY_ORDER.indexOf(a.t) - APPLY_ORDER.indexOf(b.t));
  // deletions after the upserts, children before parents
  const deletions = sorted.filter((c) => !c.d).reverse();
  const upserts = new Map<SyncTable, SyncChange[]>();
  for (const c of sorted) {
    if (!c.d) continue;
    const list = upserts.get(c.t);
    if (list) list.push(c);
    else upserts.set(c.t, [c]);
  }
  for (const [t, list] of upserts) {
    if (t === "settings") {
      const c = list[list.length - 1]!;
      statements.push(
        st("INSERT OR REPLACE INTO meta (key, value) SELECT 'settings', ? WHERE NOT EXISTS (SELECT 1 FROM sync_outbox WHERE tbl = 'settings' AND row_id = 'settings')", [c.d![0] ?? "{}"]),
      );
      continue;
    }
    const sp = spec(t);
    const cols = [sp.key, ...sp.cols];
    // v: the rows as a table (k = key, c0… = synced columns, then time, scope, raw data,
    // n = how many columns the sender knew: an older app sends fewer)
    const names = ["k", ...sp.cols.map((_, n) => `c${n}`), "m", "s", "data", "n"];
    const colOf = (col: string) => (col === sp.key ? "v.k" : `v.c${sp.cols.indexOf(col)}`);
    // not changed here meanwhile (still in the outbox: goes out with the next push and wins there by time)
    const guard = `NOT EXISTS (SELECT 1 FROM sync_outbox o WHERE o.tbl = '${t}' AND o.row_id = CAST(v.k AS TEXT))`;
    // parents must exist (foreign keys); a missing one is parked in sync_inbox until it arrives
    const parents = (sp.parents ?? []).map(([col, table]) => `EXISTS (SELECT 1 FROM ${table} p WHERE p.id = ${colOf(col)})`).join(" AND ");
    const cond = [parents, guard].filter(Boolean).join(" AND ");
    const perRow = Math.max(1, Math.floor(MAX_PARAMS / names.length));
    for (let k = 0; k < list.length; k += perRow) {
      const part = list.slice(k, k + perRow);
      const params: SqlValue[] = part.flatMap((c) => [
        t === "anki_notetype" ? Number(c.i) : c.i,
        ...sp.cols.map((_, n) => c.d![n] ?? null),
        c.m,
        c.s ?? null,
        parents ? JSON.stringify(c.d) : null,
        c.d!.length,
      ]);
      const v = `WITH v(${names.join(", ")}) AS (VALUES ${part.map(() => `(${names.map(() => "?").join(", ")})`).join(", ")}) `;
      if (parents) {
        statements.push(
          st(`${v}INSERT OR REPLACE INTO sync_inbox (tbl, row_id, m, s, data) SELECT '${t}', v.k, v.m, v.s, v.data FROM v WHERE NOT (${parents}) AND ${guard}`, params),
          st(`${v}DELETE FROM sync_inbox WHERE tbl = '${t}' AND row_id IN (SELECT v.k FROM v WHERE ${parents})`, params),
        );
      }
      statements.push(
        st(
          // a column the sender did not know keeps its value here (an older app must not clear it)
          `${v}UPDATE ${t} SET ${sp.cols.map((col, n) => `${col} = (SELECT CASE WHEN v.n > ${n} THEN v.c${n} ELSE ${t}.${col} END FROM v WHERE v.k = ${t}.${sp.key})`).join(", ")} WHERE ${sp.key} IN (SELECT v.k FROM v WHERE ${cond})`,
          params,
        ),
        st(`${v}INSERT OR IGNORE INTO ${t} (${cols.join(", ")}) SELECT ${cols.map(colOf).join(", ")} FROM v WHERE ${cond}`, params),
      );
    }
  }
  for (const c of deletions) {
    statements.push(st("DELETE FROM sync_inbox WHERE tbl = ? AND row_id = ?", [c.t, c.i]));
    if (c.t === "collection") statements.push(st("DELETE FROM sync_inbox WHERE s = ?", [c.i]), ...collectionDeleteStatements(c.i));
    // a chunk or card with a history here is never deleted by another device (a split taken
    // back there after this device studied the new chunk): reviews are never lost
    else if (c.t === "card") statements.push(st("DELETE FROM card WHERE id = ? AND NOT EXISTS (SELECT 1 FROM review WHERE card_id = ?)", [c.i, c.i]));
    else if (c.t === "segment") {
      statements.push(st(
        "DELETE FROM segment WHERE id = ? AND NOT EXISTS (SELECT 1 FROM review r JOIN card k ON k.id = r.card_id WHERE k.segment_id = ?) AND NOT EXISTS (SELECT 1 FROM similar_pair WHERE segment_a_id = ? OR segment_b_id = ?)",
        [c.i, c.i, c.i, c.i],
      ));
    } else if (c.t !== "settings") statements.push(st(`DELETE FROM ${c.t} WHERE ${spec(c.t).key} = ?`, [c.t === "anki_notetype" ? Number(c.i) : c.i]));
  }
  return statements;
}

/** Deletes a collection with everything that belongs to it (children before the parent). */
export function collectionDeleteStatements(collectionId: string): Statement[] {
  return [
    st("DELETE FROM similar_pair WHERE segment_a_id IN (SELECT id FROM segment WHERE collection_id = ?) OR segment_b_id IN (SELECT id FROM segment WHERE collection_id = ?)", [collectionId, collectionId]),
    st("DELETE FROM review_undo WHERE review_id IN (SELECT review.id FROM review JOIN card ON card.id = review.card_id JOIN segment ON segment.id = card.segment_id WHERE segment.collection_id = ?)", [collectionId]),
    st("DELETE FROM review WHERE card_id IN (SELECT card.id FROM card JOIN segment ON segment.id = card.segment_id WHERE segment.collection_id = ?)", [collectionId]),
    st("DELETE FROM card WHERE segment_id IN (SELECT id FROM segment WHERE collection_id = ?)", [collectionId]),
    st("DELETE FROM segment WHERE collection_id = ?", [collectionId]),
    st("DELETE FROM collection WHERE id = ?", [collectionId]),
  ];
}

/**
 * Stores one page from the server. `retryParked` false: rows parked for a missing parent
 * stay parked until `applyParked` (runSync calls it once at the end, not after every page:
 * retrying all parked rows per page made a first download quadratic).
 */
export async function applyRemote(db: SqlDriver, remote: SyncChange[], sent: Outgoing["sent"], state: SyncState, retryParked = true): Promise<void> {
  await db.batch(applyStatements(remote, sent, state));
  if (retryParked) await applyParked(db);
}

/** Stores parked rows whose parent has arrived meanwhile. */
export async function applyParked(db: SqlDriver): Promise<void> {
  for (let left = Infinity; ; ) {
    const parked = await db.all<{ tbl: string; row_id: string; m: number; s: string | null; data: string }>("SELECT tbl, row_id, m, s, data FROM sync_inbox");
    if (!parked.length || parked.length >= left) break;
    left = parked.length;
    const changes = parked.map((p) => ({ t: p.tbl as SyncTable, i: String(p.row_id), m: Number(p.m), s: p.s, d: JSON.parse(p.data) as SqlValue[] }));
    await db.batch(quietly([st("DELETE FROM sync_inbox"), ...rowStatements(changes)]));
  }
}

// ------------------------------------------------------------------ protocol

export const SYNC_PROTOCOL = 1;

export interface SyncRequest {
  v: number;
  cursor: number;
  changes: SyncChange[];
}

export interface SyncResponse {
  cursor: number;
  changes: SyncChange[];
  /** more changes are waiting on the server */
  more: boolean;
}

/**
 * One full sync: push the outbox in pages, pull until the server has nothing more.
 * `send` does the HTTP request (the app adds the token and compression).
 * Returns the number of rows received (0 = the local data did not change).
 */
/**
 * Request body for the server: JSON, gzipped once it is worth it (first upload, long
 * offline periods). Small change sets go as plain JSON.
 */
export function encodeSyncRequest(req: SyncRequest, minGzip = 2048): { body: string | Uint8Array; gzip: boolean } {
  const json = JSON.stringify(req);
  if (json.length < minGzip) return { body: json, gzip: false };
  return { body: gzipSync(strToU8(json), { level: 6 }), gzip: true };
}

export async function runSync(db: SqlDriver, send: (req: SyncRequest) => Promise<SyncResponse>, opts: { pageSize?: number; now?: () => number; onProgress?: (p: { sent: number; received: number }) => void } = {}): Promise<{ sent: number; received: number }> {
  const pageSize = opts.pageSize ?? 5000;
  let sentTotal = 0;
  let received = 0;
  for (let round = 0; round < 10_000; round++) {
    const state = await loadSyncState(db);
    if (!state) throw new Error("sync_off");
    const out = await collectChanges(db, pageSize);
    const res = await send({ v: SYNC_PROTOCOL, cursor: state.cursor, changes: out.changes });
    // the account may have been switched off meanwhile (signed out)
    if (!(await loadSyncState(db))) throw new Error("sync_off");
    await applyRemote(db, res.changes, out.sent, { ...state, cursor: res.cursor, lastSyncAt: (opts.now ?? Date.now)() }, false);
    sentTotal += out.changes.length;
    received += res.changes.length;
    opts.onProgress?.({ sent: sentTotal, received });
    if (!res.more && out.sent.length < pageSize) break;
  }
  await applyParked(db);
  return { sent: sentTotal, received };
}
