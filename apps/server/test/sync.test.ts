import { gunzipSync, gzipSync } from "node:zlib";
import { beforeEach, describe, expect, it } from "vitest";
import { bootstrapAdmin, createUser, sessionUser } from "../src/accounts";
import { createApp } from "../src/app";
import { openDb, type Db } from "../src/db";
import { sync } from "../src/sync";

let db: Db;
let app: ReturnType<typeof createApp>;

async function person(username: string) {
  bootstrapAdmin(db);
  const adminActor = db.prepare("SELECT id, username, role FROM user WHERE role = 'admin' LIMIT 1").get() as never;
  const { setupCode } = createUser(db, adminActor, { username, displayName: username });
  const r = await app.request("/api/auth/setup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, code: setupCode, password: "geheim-genug", client: "app" }),
  });
  const { token } = (await r.json()) as { token: string };
  const call = async (method: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request("/api/sync", {
      method,
      headers: { authorization: `Bearer ${token}`, ...(method !== "GET" ? { "content-type": "application/json" } : {}), ...headers },
      body: method === "GET" ? undefined : typeof body === "string" || body instanceof Uint8Array ? (body as never) : JSON.stringify(body ?? {}),
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  return {
    token,
    push: (cursor: number, changes: unknown[]) => call("POST", { v: 1, cursor, changes }).then((r) => r.json),
    call,
    actor: sessionUser(db, token)!.actor,
  };
}

const row = (t: string, i: string, m: number, d: unknown[] | null, s?: string) => ({ t, i, m, d, ...(s ? { s } : {}) });

beforeEach(() => {
  db = openDb(":memory:");
  app = createApp(db);
});

describe("sync", () => {
  it("needs a session", async () => {
    const r = await app.request("/api/sync", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(r.status).toBe(401);
  });

  it("passes changes between devices, never echoes a device's own rows", async () => {
    const a = await person("anna");
    const first = await a.push(0, [row("collection", "c1", 10, ["c1", "Psalm 23"]), row("segment", "s1", 10, ["s1", "c1"], "c1")]);
    expect(first).toEqual({ cursor: 2, changes: [], more: false });

    // second device: starts from 0 and gets everything
    const b = await a.push(0, []);
    expect(b.changes.map((c: any) => c.i)).toEqual(["c1", "s1"]);
    expect(b.changes[1].s).toBe("c1");

    // only what changed since the cursor
    await a.push(2, [row("segment", "s1", 20, ["s1", "c1", "neu"], "c1")]);
    const again = await a.push(2, []);
    expect(again.changes).toEqual([row("segment", "s1", 20, ["s1", "c1", "neu"], "c1")]);
    expect(again.cursor).toBe(3);
    expect(await a.push(3, [])).toEqual({ cursor: 3, changes: [], more: false });
  });

  it("asks a device to upload again when the server lost its data (restored backup)", async () => {
    const a = await person("anna");
    await a.push(0, [row("collection", "c1", 10, ["c1"])]);
    db.prepare("DELETE FROM sync_row").run();
    expect(await a.call("POST", { v: 1, cursor: 1, changes: [] })).toEqual({ status: 409, json: { error: "syncReset" } });
  });

  it("keeps the newest change of a row", async () => {
    const a = await person("anna");
    await a.push(0, [row("card", "k1", 50, ["k1", "new"])]);
    const older = await a.push(1, [row("card", "k1", 40, ["k1", "old"])]);
    expect(older.cursor).toBe(1); // nothing stored
    expect((await a.push(0, [])).changes[0].d).toEqual(["k1", "new"]);
  });

  it("a deleted collection removes its rows; new devices get no deletions", async () => {
    const a = await person("anna");
    await a.push(0, [
      row("collection", "c1", 10, ["c1"]),
      row("card", "k1", 10, ["k1"], "c1"),
      row("review", "r1", 10, ["r1"], "c1"),
      row("collection", "c2", 10, ["c2"]),
      row("card", "k2", 10, ["k2"], "c2"),
    ]);
    const r = await a.push(5, [row("collection", "c1", 20, null)]);
    expect(r.cursor).toBe(6);
    expect((db.prepare("SELECT COUNT(*) AS n FROM sync_row").get() as { n: number }).n).toBe(3);
    // a device that was in sync hears about the deletion
    expect((await a.push(5, [])).changes).toEqual([row("collection", "c1", 20, null)]);
    // a new one does not
    expect((await a.push(0, [])).changes.map((c: any) => c.i)).toEqual(["c2", "k2"]);
    expect((await a.call("GET")).json).toEqual({ rows: 2, collections: 1, lastChangeAt: 10 });
  });

  it("answers in pages", async () => {
    const a = await person("anna");
    const changes = Array.from({ length: 25 }, (_, k) => row("review", `r${k}`, k + 1, [k]));
    sync(db, a.actor, { v: 1, cursor: 0, changes });
    let cursor = 0;
    const got: string[] = [];
    for (;;) {
      const r = sync(db, a.actor, { v: 1, cursor, changes: [] }, { page: 10 });
      got.push(...r.changes.map((c) => c.i));
      cursor = r.cursor;
      if (!r.more) break;
    }
    expect(got).toEqual(changes.map((c) => c.i));
    expect(cursor).toBe(25);
  });

  it("keeps people apart and removes the data with the account", async () => {
    const a = await person("anna");
    const b = await person("ben");
    await a.push(0, [row("collection", "c1", 10, ["c1"])]);
    expect((await b.push(0, [])).changes).toEqual([]);
    expect((await b.call("GET")).json.rows).toBe(0);

    await a.push(0, [row("collection", "c1", 10, ["c1"])]);
    db.prepare("DELETE FROM user WHERE username = 'anna'").run();
    expect((db.prepare("SELECT COUNT(*) AS n FROM sync_row").get() as { n: number }).n).toBe(0);
  });

  it("accepts gzip and answers gzipped", async () => {
    const a = await person("anna");
    const changes = Array.from({ length: 200 }, (_, k) => row("review", `r${k}`, 1, [k, "gleicher Text gleicher Text"]));
    const packed = gzipSync(JSON.stringify({ v: 1, cursor: 0, changes }));
    const up = await a.call("POST", packed, { "content-encoding": "gzip" });
    expect(up.status).toBe(200);
    expect(up.json.cursor).toBe(200);

    const res = await app.request("/api/sync", {
      method: "POST",
      headers: { authorization: `Bearer ${a.token}`, "content-type": "application/json", "accept-encoding": "gzip" },
      body: JSON.stringify({ v: 1, cursor: 0, changes: [] }),
    });
    expect(res.headers.get("content-encoding")).toBe("gzip");
    const body = JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer())).toString()) as { changes: unknown[] };
    expect(body.changes).toHaveLength(200);

    const broken = await a.call("POST", new Uint8Array([1, 2, 3]), { "content-encoding": "gzip" });
    expect(broken).toEqual({ status: 400, json: { error: "badRequest" } });
  });

  it("a full account takes no more data, but still what makes it smaller", async () => {
    app = createApp(db, { storageBytes: 1000 });
    const a = await person("anna");
    const big = (i: string, m: number, len: number, s = "c1") => row("segment", i, m, ["x".repeat(len)], s);
    await a.push(0, [row("collection", "c1", 1, ["Psalm 23"], "c1"), big("s1", 1, 800)]);
    const full = { status: 413, json: { error: "storageFull" } };
    expect(await a.call("POST", { v: 1, cursor: 0, changes: [big("s2", 2, 300)] })).toEqual(full);
    // nothing of a refused request is kept, and reading still works
    const all = await a.push(0, []);
    expect(all.changes.map((c: { i: string }) => c.i)).toEqual(["c1", "s1"]);
    // another account has its own space
    const b = await person("ben");
    expect((await b.call("POST", { v: 1, cursor: 0, changes: [big("s2", 2, 300)] })).status).toBe(200);
    // the limit was lowered: shrinking works even while still above it
    app = createApp(db, { storageBytes: 100 });
    expect((await a.call("POST", { v: 1, cursor: 0, changes: [big("s1", 3, 500)] })).status).toBe(200);
    expect(await a.call("POST", { v: 1, cursor: 0, changes: [big("s1", 4, 501)] })).toEqual(full);
    expect((await a.call("POST", { v: 1, cursor: 0, changes: [row("collection", "c1", 5, null, "c1")] })).status).toBe(200);
  });

  it("rejects what it does not understand", async () => {
    const a = await person("anna");
    expect((await a.call("POST", { v: 2, cursor: 0, changes: [] })).json).toEqual({ error: "syncVersion" });
    for (const bad of [[row("user", "x", 1, [])], [row("card", "", 1, [])], [{ t: "card", i: "k", m: "1", d: [] }], [{ t: "card", i: "k", m: 1, d: "x" }], "nope"]) {
      const r = await a.call("POST", { v: 1, cursor: 0, changes: bad });
      expect(r).toEqual({ status: 400, json: { error: "badRequest" } });
    }
    const huge = await a.call("POST", { v: 1, cursor: 0, changes: [row("card", "k", 1, ["x".repeat(70_000)])] });
    expect(huge).toEqual({ status: 413, json: { error: "tooLarge" } });
  });
});
