// Impulses of the day the admins of a church add (dashboard) and the app fetches (signed in).
import { beforeEach, describe, expect, it } from "vitest";
import { bootstrapAdmin } from "../src/accounts";
import { createApp } from "../src/app";
import { openDb, type Db } from "../src/db";

let db: Db;
let app: ReturnType<typeof createApp>;

/** Signs in with a bearer token, like the app. */
async function as(username: string, code: string) {
  const r = await app.request("/api/auth/setup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, code, password: "geheim-genug", client: "app" }),
  });
  const token = ((await r.json()) as { token: string }).token;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(method !== "GET" ? { "content-type": "application/json" } : {}) },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  return {
    get: (p: string) => call("GET", p),
    post: (p: string, b?: unknown) => call("POST", p, b),
    patch: (p: string, b: unknown) => call("PATCH", p, b),
    del: (p: string) => call("DELETE", p),
  };
}

let admin: Awaited<ReturnType<typeof as>>;
let member: Awaited<ReturnType<typeof as>>;

beforeEach(async () => {
  db = openDb(":memory:");
  app = createApp(db);
  admin = await as("admin", bootstrapAdmin(db)!.setupCode);
  const p = await admin.post("/api/admin/users", { username: "mia", displayName: "Mia", role: "member" });
  member = await as("mia", p.json.setupCode);
});

describe("impulses", () => {
  it("admins add, change and delete them; the audit log records it", async () => {
    const r = await admin.post("/api/admin/impulses", { kind: "word", textDe: " Dein Wort ist meines Fußes Leuchte. ", refDe: "Psalm 119,105" });
    expect(r.status).toBe(201);
    const id = r.json.impulse.id as string;
    expect(r.json.impulse).toMatchObject({ kind: "word", textDe: "Dein Wort ist meines Fußes Leuchte.", refDe: "Psalm 119,105", textEn: "", active: true, startsOn: null });

    const u = await admin.patch(`/api/admin/impulses/${id}`, { textEn: "Thy word is a lamp unto my feet.", refEn: "Psalm 119:105", active: false });
    expect(u.json.impulse).toMatchObject({ textDe: "Dein Wort ist meines Fußes Leuchte.", textEn: "Thy word is a lamp unto my feet.", refEn: "Psalm 119:105", active: false });

    expect((await admin.get("/api/admin/impulses")).json.impulses).toHaveLength(1);
    expect((await admin.del(`/api/admin/impulses/${id}`)).status).toBe(200);
    expect((await admin.get("/api/admin/impulses")).json.impulses).toHaveLength(0);
    expect((await admin.del(`/api/admin/impulses/${id}`)).json.error).toBe("impulseNotFound");

    const actions = (await admin.get("/api/admin/audit")).json.entries.map((e: { action: string }) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["impulse.create", "impulse.update", "impulse.delete"]));
  });

  it("checks the input", async () => {
    const post = async (b: unknown) => (await admin.post("/api/admin/impulses", b)).json.error;
    expect(await post({ kind: "joke", textDe: "x" })).toBe("invalidImpulseKind");
    expect(await post({ kind: "tip", textDe: "  ", textEn: "" })).toBe("impulseTextMissing");
    expect(await post({ kind: "tip", textDe: "x".repeat(501) })).toBe("impulseTooLong");
    expect(await post({ kind: "tip", textDe: "x", startsOn: "2026-02-30" })).toBe("invalidDate");
    expect(await post({ kind: "tip", textDe: "x", startsOn: "2026-12-24", endsOn: "2026-12-01" })).toBe("invalidDateRange");
    // a reference belongs to Bible words only
    const tip = await admin.post("/api/admin/impulses", { kind: "tip", textEn: "Say it aloud.", refEn: "John 1:1" });
    expect(tip.json.impulse).toMatchObject({ textDe: "", textEn: "Say it aloud.", refEn: "" });
  });

  it("only admins manage them", async () => {
    expect((await member.get("/api/admin/impulses")).status).toBe(403);
    expect((await member.post("/api/admin/impulses", { kind: "tip", textDe: "x" })).status).toBe(403);
  });

  it("the app gets the active ones, and the list only when it changed", async () => {
    const empty = await member.get("/api/impulses");
    expect(empty.json).toEqual({ version: 0, impulses: [] });

    await admin.post("/api/admin/impulses", { kind: "enc", textDe: "Bleib dran!", startsOn: "2026-12-01", endsOn: "2026-12-24" });
    await admin.post("/api/admin/impulses", { kind: "tip", textDe: "Entwurf", active: false });
    const r = await member.get("/api/impulses");
    expect(r.json.impulses).toEqual([
      { id: expect.any(String), kind: "enc", textDe: "Bleib dran!", refDe: "", textEn: "", refEn: "", startsOn: "2026-12-01", endsOn: "2026-12-24" },
    ]);
    const v = r.json.version as number;
    expect(v).toBeGreaterThan(0);
    expect((await member.get(`/api/impulses?v=${v}`)).json).toEqual({ version: v });

    // a change (also a delete) gives a new version
    const id = r.json.impulses[0].id as string;
    await admin.del(`/api/admin/impulses/${id}`);
    const after = await member.get(`/api/impulses?v=${v}`);
    expect(after.json.version).toBeGreaterThan(v);
    expect(after.json.impulses).toEqual([]);
  });

  it("needs an account", async () => {
    const res = await app.request("/api/impulses");
    expect(res.status).toBe(401);
  });
});
