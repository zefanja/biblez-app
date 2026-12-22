import { gunzipSync, strFromU8 } from "fflate";
import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import {
  applyReview, collectChanges, makeBackup, parseBackup, restoreBackup, createCollection, DEFAULT_SETTINGS, deleteCollection, disableSync, enableSync, initSchema, loadSettings, loadSnapshot, loadSyncState,
  encodeSyncRequest, pendingChanges, resetCollection, runSync, saveCards, SAMPLES, saveCollection, saveReview, saveSettings, saveSimilarPair, saveUndo, saveSplit, saveUndoSplit, segmentsOf, splitSegment, undoSplit, sqlJsDriver, wipeLearningData,
  type SqlDriver, type SyncChange, type SyncRequest, type SyncResponse,
} from "../src";

async function device(): Promise<SqlDriver> {
  const SQL = await initSqlJs();
  const db = sqlJsDriver(new SQL.Database());
  await initSchema(db);
  return db;
}

/** Same rules as apps/server/src/sync.ts: newest change per row wins, cursor = sequence number. */
function fakeServer() {
  const rows = new Map<string, SyncChange & { seq: number }>();
  let seq = 0;
  const requests: { pushed: number; pulled: number; bytes: number }[] = [];
  const send = async (req: SyncRequest, pageSize = 5000): Promise<SyncResponse> => {
    const mine = new Set<number>();
    for (const c of req.changes) {
      const key = `${c.t}/${c.i}`;
      const old = rows.get(key);
      if (old && old.m > c.m) continue;
      rows.set(key, { ...c, seq: ++seq });
      mine.add(seq);
      if (c.t === "collection" && !c.d) for (const [k, r] of rows) if (r.t !== "collection" && r.s === c.i) rows.delete(k);
    }
    const page = [...rows.values()].filter((r) => r.seq > req.cursor && (req.cursor > 0 || r.d)).sort((a, b) => a.seq - b.seq).slice(0, pageSize);
    const changes = page.filter((r) => !mine.has(r.seq)).map(({ seq: _seq, ...c }) => c);
    const res = { cursor: page.at(-1)?.seq ?? Math.max(req.cursor, seq), changes, more: page.length === pageSize };
    requests.push({ pushed: req.changes.length, pulled: changes.length, bytes: JSON.stringify(req).length });
    return res;
  };
  return { send, rows, requests };
}

/** Snapshot independent of row order (cards are loaded without ORDER BY). */
const state = async (db: SqlDriver) => {
  const s = await loadSnapshot(db);
  const byId = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => a.id.localeCompare(b.id));
  return { ...s, collections: byId(s.collections), cards: byId(s.cards), similarPairs: byId(s.similarPairs) };
};

const learn = async (db: SqlDriver, n: number, at: number) => {
  for (let i = 0; i < n; i++) {
    const snap = await loadSnapshot(db);
    const card = snap.cards.find((c) => c.unlockedAt !== null && !snap.reviews.some((r) => r.cardId === c.id));
    if (!card) return;
    const res = applyReview(snap, card.id, "good", at + i * 1000, 900);
    await saveReview(db, res.review, res.changedCards);
  }
};

describe("sync", () => {
  it("records nothing without an account", async () => {
    const db = await device();
    await saveCollection(db, createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses }));
    expect(await pendingChanges(db)).toBe(0);
    expect(await loadSyncState(db)).toBeNull();
  });

  it("a split chunk travels: the new chunk, its cards and the moved chunks", async () => {
    const server = fakeServer();
    const a = await device();
    const b = await device();
    const psalm = createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses });
    await saveCollection(a, psalm);
    await learn(a, 3, Date.UTC(2026, 11, 1));
    await enableSync(a, "u1", true);
    await runSync(a, server.send);
    await enableSync(b, "u1", false);
    await runSync(b, server.send);

    const snap = await loadSnapshot(a);
    const seg = segmentsOf(snap, psalm.collection.id).find((x) => x.text.split(" ").length > 1)!;
    const r = splitSegment(snap, seg.id, 1, Date.UTC(2026, 11, 2))!;
    await saveSplit(a, r.segments, r.cards);
    const out = await collectChanges(a);
    expect(out.changes.filter((c) => c.t === "segment")).toHaveLength(r.segments.length);
    expect(out.changes.filter((c) => c.t === "card")).toHaveLength(3);
    await runSync(a, server.send);
    expect((await runSync(b, server.send)).received).toBe(out.changes.length);
    expect(segmentsOf(await loadSnapshot(b), psalm.collection.id)).toEqual(segmentsOf(await loadSnapshot(a), psalm.collection.id));
    expect(await state(b)).toEqual(await state(a));

    // taken back: the deletes travel too, and the server keeps no rows of the new chunk
    const snapA = await loadSnapshot(a);
    const u = undoSplit(snapA, r.undo)!;
    await saveUndoSplit(a, u.segments, u.segmentId, u.cardIds);
    await runSync(a, server.send);
    await runSync(b, server.send);
    expect(await state(b)).toEqual(await state(a));
    expect(segmentsOf(await loadSnapshot(b), psalm.collection.id).some((x) => x.id === r.segment.id)).toBe(false);
    const live = [...server.rows.values()].filter((row) => row.d && (row.i === r.segment.id || r.cards.some((k) => k.id === row.i)));
    expect(live).toHaveLength(0);
  });

  it("a split taken back on one device never deletes history another device has for the new chunk", async () => {
    const server = fakeServer();
    const a = await device();
    const b = await device();
    const psalm = createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses });
    await saveCollection(a, psalm);
    await enableSync(a, "u1", true);
    await runSync(a, server.send);
    await enableSync(b, "u1", false);
    await runSync(b, server.send);

    const snapA = await loadSnapshot(a);
    const r = splitSegment(snapA, segmentsOf(snapA, psalm.collection.id).find((x) => x.text.split(" ").length > 1)!.id, 1, Date.UTC(2026, 11, 2))!;
    await saveSplit(a, r.segments, r.cards);
    await runSync(a, server.send);
    await runSync(b, server.send);
    // B studies the new chunk, A takes the split back before it hears of that
    const snapB = await loadSnapshot(b);
    const res = applyReview(snapB, r.cards.find((k) => k.unlockedAt !== null && k.retiredAt === null)!.id, "good", Date.UTC(2026, 11, 2, 1), 900);
    await saveReview(b, res.review, res.changedCards);
    const u = undoSplit(snapA, r.undo)!;
    expect(await saveUndoSplit(a, u.segments, u.segmentId, u.cardIds)).toBe(true);
    await runSync(a, server.send);
    await runSync(b, server.send);
    const after = await loadSnapshot(b);
    expect(after.reviews.some((x) => x.id === res.review.id)).toBe(true);
    expect(after.cards.some((k) => k.id === res.review.cardId)).toBe(true);
    expect(after.segments.some((x) => x.id === r.segment.id)).toBe(true);
  });

  it("two devices end up with the same data; only changes travel", async () => {
    const server = fakeServer();
    const a = await device();
    const b = await device();
    const psalm = createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses });
    await saveCollection(a, psalm);
    await learn(a, 3, Date.UTC(2026, 11, 1));

    // device A had data before signing in: everything is uploaded once
    await enableSync(a, "u1", true);
    const first = await runSync(a, server.send);
    const rowsA = (await loadSnapshot(a)).segments.length;
    expect(first.sent).toBeGreaterThan(rowsA);
    expect(first.received).toBe(0);

    // device B is new: pulls everything, sends nothing
    await enableSync(b, "u1", false);
    const firstB = await runSync(b, server.send);
    expect(firstB.sent).toBe(0);
    expect(await state(b)).toEqual(await state(a));

    // nothing changed: an empty round trip
    expect(await runSync(a, server.send)).toEqual({ sent: 0, received: 0 });

    // B learns two cards → only those reviews and the cards they changed go up
    await learn(b, 2, Date.UTC(2026, 11, 2));
    const out = await collectChanges(b);
    expect(out.changes.filter((c) => c.t === "review")).toHaveLength(2);
    expect(out.changes.every((c) => c.t === "review" || c.t === "card")).toBe(true);
    const r = await runSync(b, server.send);
    expect(r.sent).toBe(out.changes.length);
    const pulled = await runSync(a, server.send);
    expect(pulled.received).toBe(out.changes.length);
    expect((await loadSnapshot(a)).reviews).toEqual((await loadSnapshot(b)).reviews);
    expect(await pendingChanges(a)).toBe(0);
    expect(await pendingChanges(b)).toBe(0);
  });

  it("collapses repeated changes of one row into one", async () => {
    const db = await device();
    await enableSync(db, "u1", false);
    for (const n of [3, 4, 6, 7]) await saveSettings(db, { ...DEFAULT_SETTINGS, newSegmentsPerDay: n });
    const out = await collectChanges(db);
    expect(out.changes).toHaveLength(1);
    expect(JSON.parse(String(out.changes[0]!.d![0])).newSegmentsPerDay).toBe(7);
  });

  it("deleting a collection sends one tombstone, and the other device deletes everything", async () => {
    const server = fakeServer();
    const a = await device();
    const b = await device();
    await enableSync(a, "u1", false);
    await enableSync(b, "u1", false);
    const psalm = createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses });
    const john = createCollection({ title: "Joh 3,16", verses: SAMPLES[0]!.verses });
    await saveCollection(a, psalm);
    await saveCollection(a, john);
    await learn(a, 4, Date.UTC(2026, 11, 1));
    const s = await loadSnapshot(a);
    await saveSimilarPair(a, { id: "p1", segmentAId: s.segments[0]!.id, segmentBId: s.segments[1]!.id, note: "Merkhilfe", createdAt: 1 });
    await runSync(a, server.send);
    await runSync(b, server.send);
    expect((await loadSnapshot(b)).similarPairs).toHaveLength(1);

    await deleteCollection(a, psalm.collection.id);
    const out = await collectChanges(a);
    expect(out.changes).toEqual([expect.objectContaining({ t: "collection", i: psalm.collection.id, d: null })]);
    await runSync(a, server.send);
    // the server dropped the children
    expect([...server.rows.values()].filter((r) => r.s === psalm.collection.id && r.t !== "collection")).toEqual([]);

    await runSync(b, server.send);
    const snapB = await state(b);
    expect(snapB.collections.map((c) => c.title)).toEqual(["Joh 3,16"]);
    expect(snapB).toEqual(await state(a));
    // B did not echo the deletion back
    expect(await pendingChanges(b)).toBe(0);

    // a third device starts from the current state: no tombstones, no deleted rows
    const c = await device();
    await enableSync(c, "u1", false);
    await runSync(c, server.send);
    expect(server.requests.at(-1)!.pulled).toBe([...server.rows.values()].filter((r) => r.d).length);
    expect(await state(c)).toEqual(snapB);
  });

  it("undo travels as a marker, the review itself stays", async () => {
    const server = fakeServer();
    const a = await device();
    const b = await device();
    await enableSync(a, "u1", false);
    await enableSync(b, "u1", false);
    await saveCollection(a, createCollection({ title: "Joh 3,16", verses: SAMPLES[0]!.verses }));
    const snap = await loadSnapshot(a);
    const res = applyReview(snap, snap.cards.find((c) => c.unlockedAt !== null)!.id, "again", Date.now(), 500);
    await saveReview(a, res.review, res.changedCards);
    await runSync(a, server.send);
    await runSync(b, server.send);
    expect((await loadSnapshot(b)).reviews).toHaveLength(1);
    await saveUndo(a, res.review.id, snap.cards.filter((c) => res.changedCards.some((k) => k.id === c.id)));
    const out = await collectChanges(a);
    expect(out.changes.map((c) => c.t)).toContain("review_undo");
    expect(out.changes.every((c) => c.t === "review_undo" || c.t === "card")).toBe(true);
    await runSync(a, server.send);
    await runSync(b, server.send);
    expect((await loadSnapshot(b)).reviews).toHaveLength(0);
  });

  it("a reset travels, and a card row from an older app (fewer columns) does not clear it", async () => {
    const server = fakeServer();
    const a = await device();
    const b = await device();
    await enableSync(a, "u1", false);
    await enableSync(b, "u1", false);
    const created = createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses }, 1_000);
    await saveCollection(a, created);
    await learn(a, 2, 2_000);
    await runSync(a, server.send);
    await runSync(b, server.send);
    const snap = await loadSnapshot(a);
    await saveCards(a, resetCollection(snap, created.collection.id, 50_000));
    await runSync(a, server.send);
    await runSync(b, server.send);
    expect((await loadSnapshot(b)).cards.every((k) => k.resetAt === 50_000)).toBe(true);
    // an older app sends the card without reset_at (one value fewer)
    const card = server.rows.get(`card/${created.cards[0]!.id}`)!;
    await server.send({ cursor: 1e9, changes: [{ t: "card", i: card.i, m: card.m + 1, d: card.d!.slice(0, -1), s: card.s }] } as SyncRequest);
    await runSync(b, server.send);
    const after = (await loadSnapshot(b)).cards.find((k) => k.id === card.i)!;
    expect(after.resetAt).toBe(50_000);
    expect((await loadSnapshot(b)).reviews).toHaveLength(2);
  });

  it("the newest change wins; a change made meanwhile is not overwritten", async () => {
    const server = fakeServer();
    const a = await device();
    const b = await device();
    await enableSync(a, "u1", false);
    await enableSync(b, "u1", false);
    await saveSettings(a, { ...DEFAULT_SETTINGS, newSegmentsPerDay: 3 });
    await runSync(a, server.send);
    await runSync(b, server.send);
    expect((await loadSettings(b)).newSegmentsPerDay).toBe(3);
    await saveSettings(a, { ...DEFAULT_SETTINGS, newSegmentsPerDay: 8 });
    await new Promise((r) => setTimeout(r, 5));
    await saveSettings(b, { ...DEFAULT_SETTINGS, newSegmentsPerDay: 9 });
    await runSync(b, server.send);
    await runSync(a, server.send); // A's older change loses on the server, A gets 9
    await runSync(b, server.send);
    expect((await loadSettings(a)).newSegmentsPerDay).toBe(9);
    expect((await loadSettings(b)).newSegmentsPerDay).toBe(9);
  });

  it("first sign-in with data on both sides: merge or take the account's data", async () => {
    const server = fakeServer();
    const a = await device();
    await saveCollection(a, createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses }));
    await enableSync(a, "u1", true);
    await runSync(a, server.send);

    const merge = await device();
    await saveCollection(merge, createCollection({ title: "Joh 3,16", verses: SAMPLES[0]!.verses }));
    await enableSync(merge, "u1", true);
    await runSync(merge, server.send);
    expect((await loadSnapshot(merge)).collections.map((c) => c.title).sort()).toEqual(["Joh 3,16", "Psalm 23"]);

    const take = await device();
    await saveCollection(take, createCollection({ title: "Röm 8,28", verses: SAMPLES[0]!.verses }));
    await wipeLearningData(take);
    await enableSync(take, "u1", false);
    await runSync(take, server.send);
    expect((await loadSnapshot(take)).collections.map((c) => c.title).sort()).toEqual(["Joh 3,16", "Psalm 23"]);
  });

  it("pages large uploads and downloads", async () => {
    const server = fakeServer();
    const a = await device();
    for (const s of SAMPLES.slice(0, 6)) await saveCollection(a, createCollection({ title: s.title, verses: s.verses }));
    await enableSync(a, "u1", true);
    const total = (await collectChanges(a, 100_000)).changes.length;
    const sentProgress: number[] = [];
    const up = await runSync(a, (req) => server.send(req), { pageSize: 50, onProgress: (p) => sentProgress.push(p.sent) });
    expect(server.requests.length).toBeGreaterThan(total / 50);
    // progress after every page, growing up to the final count
    expect(sentProgress.length).toBeGreaterThan(1);
    expect(sentProgress).toEqual([...sentProgress].sort((x, y) => x - y));
    expect(sentProgress.at(-1)).toBe(up.sent);
    const b = await device();
    await enableSync(b, "u1", false);
    const receivedProgress: number[] = [];
    const down = await runSync(b, (req) => server.send(req, 40), { pageSize: 50, onProgress: (p) => receivedProgress.push(p.received) });
    expect(receivedProgress.length).toBeGreaterThan(1);
    expect(receivedProgress.at(-1)).toBe(down.received);
    expect(await state(b)).toEqual(await state(a));
  });

  it("restoring a backup: tombstones only for rows that are gone", async () => {
    const server = fakeServer();
    const a = await device();
    const b = await device();
    await enableSync(a, "u1", false);
    await enableSync(b, "u1", false);
    await saveCollection(a, createCollection({ title: "Joh 3,16", verses: SAMPLES[0]!.verses }));
    const backup = parseBackup(JSON.stringify(makeBackup(await loadSnapshot(a), await loadSettings(a))));
    const psalm = createCollection({ title: "Psalm 23", verses: SAMPLES[1]!.verses });
    await saveCollection(a, psalm);
    await learn(a, 3, Date.UTC(2026, 11, 1));
    await runSync(a, server.send);
    await runSync(b, server.send);
    await restoreBackup(a, backup);
    const out = await collectChanges(a, 100_000);
    const back = new Set([...backup.snapshot.collections, ...backup.snapshot.segments, ...backup.snapshot.cards].map((x) => x.id));
    expect(out.changes.filter((c) => !c.d && back.has(c.i))).toEqual([]);
    expect(out.changes.some((c) => !c.d && c.t === "review")).toBe(true);
    await runSync(a, server.send);
    await runSync(b, server.send);
    expect(await state(b)).toEqual(await state(a));
  });

  it("signing out stops recording and keeps the data", async () => {
    const db = await device();
    await enableSync(db, "u1", false);
    await saveCollection(db, createCollection({ title: "Joh 3,16", verses: SAMPLES[0]!.verses }));
    expect(await pendingChanges(db)).toBeGreaterThan(0);
    await disableSync(db);
    expect(await pendingChanges(db)).toBe(0);
    await saveSettings(db, { ...DEFAULT_SETTINGS, newSegmentsPerDay: 2 });
    expect(await pendingChanges(db)).toBe(0);
    expect((await loadSnapshot(db)).collections).toHaveLength(1);
  });

  it("gzips only bodies worth it", () => {
    const small = encodeSyncRequest({ v: 1, cursor: 3, changes: [] });
    expect(small).toEqual({ body: '{"v":1,"cursor":3,"changes":[]}', gzip: false });
    const req = { v: 1, cursor: 0, changes: Array.from({ length: 100 }, (_, k) => ({ t: "review" as const, i: `r${k}`, m: 1, d: [k, "card", 3] })) };
    const big = encodeSyncRequest(req);
    expect(big.gzip).toBe(true);
    expect((big.body as Uint8Array).length).toBeLessThan(JSON.stringify(req).length / 3);
    expect(JSON.parse(strFromU8(gunzipSync(big.body as Uint8Array)))).toEqual(req);
  });
  it("a large first download needs few statements, also with children before their parents", async () => {
    const server = fakeServer();
    const a = await device();
    for (let n = 0; n < 6; n++) {
      const col = createCollection({ title: `Psalm ${n}`, verses: SAMPLES[1]!.verses });
      await saveCollection(a, col);
    }
    await learn(a, 10, Date.UTC(2026, 11, 1));
    await enableSync(a, "u1", true);
    await runSync(a, server.send);
    // the upload sends parents first, so the server's order has them first too
    const order = [...server.rows.values()].sort((x, y) => x.seq - y.seq).map((r) => r.t);
    expect(order.indexOf("collection")).toBeLessThan(order.indexOf("segment"));
    expect(order.lastIndexOf("segment")).toBeLessThan(order.indexOf("card"));
    expect(order.lastIndexOf("card")).toBeLessThan(order.indexOf("review"));
    const total = server.rows.size;

    for (const legacy of [false, true]) {
      // older apps uploaded the tables in alphabetical order: children before parents
      if (legacy) [...server.rows.values()].sort((x, y) => x.t.localeCompare(y.t) || x.i.localeCompare(y.i)).forEach((r, k) => (r.seq = k + 1));
      const b = await device();
      let statements = 0;
      const counted: SqlDriver = { run: b.run, all: b.all, batch: (s) => ((statements += s.length), b.batch(s)) };
      await enableSync(counted, "u1", false);
      statements = 0;
      const down = await runSync(counted, (req) => server.send(req, 25));
      expect(down.received).toBe(total);
      expect(await state(b)).toEqual(await state(a));
      expect(await b.all("SELECT * FROM sync_inbox")).toEqual([]);
      // multi-row statements, parked rows retried once at the end (not per row or per page)
      expect(statements).toBeLessThan(total / 2);
    }

    // interrupted with rows still parked: the next sync stores them
    const c = await device();
    await enableSync(c, "u1", false);
    let calls = 0;
    await expect(runSync(c, (req) => (++calls > 3 ? Promise.reject(new Error("offline")) : server.send(req, 25)))).rejects.toThrow("offline");
    expect((await c.all("SELECT * FROM sync_inbox")).length).toBeGreaterThan(0);
    await runSync(c, (req) => server.send(req, 25));
    expect(await state(c)).toEqual(await state(a));
    expect(await c.all("SELECT * FROM sync_inbox")).toEqual([]);
  });
});
