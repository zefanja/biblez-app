// Sync storage: per person one row per synced record (the app's rows as opaque JSON).
// Format and rules: packages/core/src/sync.ts. The server does not look inside `data`.
import { AccountError, storageBytesOf, type Actor } from "./accounts";
import { tx, type Db } from "./db";

export const SYNC_PROTOCOL = 1;
const TABLES = new Set(["collection", "segment", "card", "review", "review_undo", "similar_pair", "anki_notetype", "settings"]);
/** rows per answer; the app asks again while `more` is true */
export const PAGE = 5000;
const MAX_CHANGES = 10_000;
const MAX_ROW = 64 * 1024;

export interface SyncLimits {
  /** rows per answer */
  page?: number;
  /** stored data per account (accounts.ts, storageBytesOf) */
  maxBytes?: number;
}

export interface Change {
  t: string;
  i: string;
  m: number;
  d: unknown[] | null;
  s?: string | null;
}

function parseChanges(v: unknown): Change[] {
  if (!Array.isArray(v)) throw new AccountError("badRequest");
  if (v.length > MAX_CHANGES) throw new AccountError("tooLarge", 413);
  return v.map((c) => {
    const x = c as Partial<Change>;
    if (!x || typeof x.t !== "string" || !TABLES.has(x.t) || typeof x.i !== "string" || !x.i || x.i.length > 64 || typeof x.m !== "number" || !Number.isFinite(x.m))
      throw new AccountError("badRequest");
    if (x.d !== null && !Array.isArray(x.d)) throw new AccountError("badRequest");
    if (x.s != null && (typeof x.s !== "string" || x.s.length > 64)) throw new AccountError("badRequest");
    return { t: x.t, i: x.i, m: x.m, d: x.d ?? null, s: x.s ?? null };
  });
}

/**
 * Stores the device's changes (newest change per row wins), then returns the rows changed
 * since the device's cursor — without the ones this request just wrote. A device that
 * starts from 0 gets the current state only (no deleted rows).
 * A full account takes no more data ("storageFull"), but still everything that makes it smaller.
 */
export function sync(db: Db, actor: Actor, body: { v?: unknown; cursor?: unknown; changes?: unknown }, limits: SyncLimits = {}) {
  const { page = PAGE, maxBytes = Infinity } = limits;
  if (body.v !== SYNC_PROTOCOL) throw new AccountError("syncVersion", 400);
  const cursor = typeof body.cursor === "number" && body.cursor >= 0 ? Math.floor(body.cursor) : 0;
  const changes = parseChanges(body.changes ?? []);
  const data = changes.map((c) => (c.d ? JSON.stringify(c.d) : null));
  if (data.some((d) => d !== null && d.length > MAX_ROW)) throw new AccountError("tooLarge", 413);

  return tx(db, () => {
    let seq = (db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM sync_row WHERE user_id = ?").get(actor.id) as { n: number }).n;
    // the device knows more than the server has: the data was removed here, it has to upload again
    if (cursor > seq) throw new AccountError("syncReset", 409);
    const before = changes.length ? storageBytesOf(db, actor.id) : 0;
    const own = new Set<number>();
    const get = db.prepare("SELECT m FROM sync_row WHERE user_id = ? AND tbl = ? AND row_id = ?");
    const update = db.prepare("UPDATE sync_row SET scope = ?, m = ?, seq = ?, data = ? WHERE user_id = ? AND tbl = ? AND row_id = ?");
    const insert = db.prepare("INSERT INTO sync_row (user_id, tbl, row_id, scope, m, seq, data) VALUES (?, ?, ?, ?, ?, ?, ?)");
    const dropChildren = db.prepare("DELETE FROM sync_row WHERE user_id = ? AND scope = ? AND tbl != 'collection'");
    changes.forEach((c, k) => {
      const old = get.get(actor.id, c.t, c.i) as { m: number } | undefined;
      if (old && old.m > c.m) return; // the account already has a newer version
      seq++;
      own.add(seq);
      if (old) update.run(c.s ?? null, c.m, seq, data[k] ?? null, actor.id, c.t, c.i);
      else insert.run(actor.id, c.t, c.i, c.s ?? null, c.m, seq, data[k] ?? null);
      // a deleted collection takes its chunks, cards and reviews with it (the devices do the same)
      if (c.t === "collection" && !c.d) dropChildren.run(actor.id, c.i);
    });

    // measured again only when the limit is near: at most this much came in (3 bytes per character)
    const incoming = changes.reduce((n, c, k) => n + 3 * ((data[k]?.length ?? 0) + c.i.length + (c.s?.length ?? 0)) + 50, 0);
    if (changes.length && before + incoming > maxBytes) {
      const after = storageBytesOf(db, actor.id);
      if (after > maxBytes && after > before) throw new AccountError("storageFull", 413); // rolls the changes back
    }

    const rows = db
      .prepare(`SELECT tbl, row_id, scope, m, seq, data FROM sync_row WHERE user_id = ? AND seq > ? ${cursor === 0 ? "AND data IS NOT NULL" : ""} ORDER BY seq LIMIT ?`)
      .all(actor.id, cursor, page) as { tbl: string; row_id: string; scope: string | null; m: number; seq: number; data: string | null }[];
    const out: Change[] = rows
      .filter((r) => !own.has(r.seq))
      .map((r) => ({ t: r.tbl, i: r.row_id, m: r.m, d: r.data === null ? null : (JSON.parse(r.data) as unknown[]), ...(r.scope ? { s: r.scope } : {}) }));
    const more = rows.length === page;
    const next = more ? rows[rows.length - 1]!.seq : seq;
    return { cursor: Math.max(next, cursor), changes: out, more };
  });
}

/** For the first sign-in on a device: is there data in the account already? */
export function syncStatus(db: Db, actor: Actor) {
  const r = db
    .prepare("SELECT COUNT(*) AS rows, SUM(tbl = 'collection') AS collections, MAX(m) AS last FROM sync_row WHERE user_id = ? AND data IS NOT NULL")
    .get(actor.id) as { rows: number; collections: number | null; last: number | null };
  return { rows: r.rows, collections: r.collections ?? 0, lastChangeAt: r.last };
}
