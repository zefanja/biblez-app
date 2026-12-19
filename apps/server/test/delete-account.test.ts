// Deleting one's own account (app and the page the app stores link to): username + password,
// everything synced to it goes too; the last admin of a church can't.
import { beforeEach, describe, expect, it } from "vitest";
import { bootstrapAdmin, createUser, setDisabled } from "../src/accounts";
import { createApp } from "../src/app";
import { openDb, type Db } from "../src/db";

let db: Db;
let app: ReturnType<typeof createApp>;

const post = async (path: string, body: unknown, token?: string) => {
  const res = await app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as any };
};

const adminActor = () => db.prepare("SELECT id, username, role FROM user WHERE role = 'admin' LIMIT 1").get() as never;

/** An account with a password, signed in on a device (bearer token). */
async function person(username: string, role: "member" | "admin" = "member") {
  const { setupCode, user } = createUser(db, adminActor(), { username, displayName: username, role });
  const r = await post("/api/auth/setup", { username, code: setupCode, password: "geheim-genug", client: "app" });
  expect(r.status).toBe(200);
  return { id: user.id, token: r.json.token as string };
}

const count = (sql: string, ...args: string[]) => (db.prepare(sql).get(...args) as { n: number }).n;

beforeEach(() => {
  db = openDb(":memory:");
  app = createApp(db);
  bootstrapAdmin(db);
});

describe("deleting one's own account", () => {
  it("removes the account, its sessions and its synced data; logged in the activity", async () => {
    const anna = await person("anna");
    await post("/api/sync", { v: 1, cursor: 0, changes: [{ t: "collection", i: "c1", m: 1, d: ["c1", "Psalm 23"] }] }, anna.token);
    expect(count("SELECT COUNT(*) AS n FROM sync_row WHERE user_id = ?", anna.id)).toBe(1);

    expect(await post("/api/auth/delete-account", { username: "Anna", password: "geheim-genug" })).toEqual({ status: 200, json: { ok: true } });
    expect(count("SELECT COUNT(*) AS n FROM user WHERE id = ?", anna.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM sync_row WHERE user_id = ?", anna.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM session WHERE user_id = ?", anna.id)).toBe(0);
    // the device is signed out
    expect((await app.request("/api/me", { headers: { authorization: `Bearer ${anna.token}` } })).status).toBe(401);
    const log = db.prepare("SELECT actor_name, action, target_name FROM audit_log WHERE action = 'user.deleteSelf'").all();
    expect(log).toEqual([{ actor_name: "anna", action: "user.deleteSelf", target_name: "anna" }]);
  });

  it("needs the right password and is throttled like a sign-in", async () => {
    await person("anna");
    expect((await post("/api/auth/delete-account", { username: "anna", password: "falsch-falsch" })).json.error).toBe("wrongCredentials");
    expect((await post("/api/auth/delete-account", { username: "niemand", password: "geheim-genug" })).json.error).toBe("wrongCredentials");
    expect(count("SELECT COUNT(*) AS n FROM user WHERE username = 'anna'")).toBe(1);
    for (let i = 0; i < 9; i++) await post("/api/auth/delete-account", { username: "anna", password: "falsch-falsch" });
    expect((await post("/api/auth/delete-account", { username: "anna", password: "geheim-genug" })).json.error).toBe("tooManyAttempts");
    expect(count("SELECT COUNT(*) AS n FROM user WHERE username = 'anna'")).toBe(1);
  });

  it("works for a disabled account too", async () => {
    const anna = await person("anna");
    setDisabled(db, adminActor(), anna.id, true);
    expect((await post("/api/auth/delete-account", { username: "anna", password: "geheim-genug" })).status).toBe(200);
    expect(count("SELECT COUNT(*) AS n FROM user WHERE id = ?", anna.id)).toBe(0);
  });

  it("never deletes the last active admin", async () => {
    // the bootstrap admin has no password yet: "boss" is the only active admin with one, but not the only admin
    db.prepare("UPDATE user SET disabled_at = 1 WHERE username = 'admin'").run();
    await person("boss", "admin");
    expect((await post("/api/auth/delete-account", { username: "boss", password: "geheim-genug" })).json.error).toBe("lastAdmin");
    db.prepare("UPDATE user SET disabled_at = NULL WHERE username = 'admin'").run();
    expect((await post("/api/auth/delete-account", { username: "boss", password: "geheim-genug" })).status).toBe(200);
  });
});

describe("the page for it", () => {
  it("tells the main server of a multi-church setup the address of the churches", async () => {
    const main = createApp(openDb(":memory:"), { churchUrl: "https://{tenant}.biblez.de" });
    expect(((await (await main.request("/api/health")).json()) as any).churchUrl).toBe("https://{tenant}.biblez.de");
    expect(((await (await app.request("/api/health")).json()) as any).churchUrl).toBeNull();
  });
});
