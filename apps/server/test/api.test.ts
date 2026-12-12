import { beforeEach, describe, expect, it } from "vitest";
import { bootstrapAdmin } from "../src/accounts";
import { createApp, COOKIE } from "../src/app";
import { openDb, type Db } from "../src/db";

let db: Db;
let app: ReturnType<typeof createApp>;

/** Tiny client that keeps the session cookie like a browser. */
function client() {
  let cookie = "";
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { ...(body !== undefined || method !== "GET" ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? (method === "GET" ? undefined : "{}") : JSON.stringify(body),
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!.endsWith("=") ? "" : set.split(";")[0]!;
    const json = (await res.json()) as any;
    return { status: res.status, json, setCookie: set };
  };
  return {
    get: (p: string) => call("GET", p),
    post: (p: string, b?: unknown, h?: Record<string, string>) => call("POST", p, b, h),
    patch: (p: string, b: unknown) => call("PATCH", p, b),
    put: (p: string, b: unknown) => call("PUT", p, b),
    del: (p: string) => call("DELETE", p),
    get cookie() {
      return cookie;
    },
  };
}

async function signedInAdmin() {
  const boot = bootstrapAdmin(db)!;
  const c = client();
  const r = await c.post("/api/auth/setup", { username: "admin", code: boot.setupCode, password: "geheim-genug" });
  expect(r.status).toBe(200);
  return c;
}

async function createPerson(admin: ReturnType<typeof client>, data: Record<string, unknown>) {
  const r = await admin.post("/api/admin/users", data);
  expect(r.status).toBe(201);
  return r.json as { user: { id: string; username: string; status: string }; setupCode: string };
}

beforeEach(() => {
  db = openDb(":memory:");
  app = createApp(db);
});

describe("first start", () => {
  it("creates exactly one admin with a setup code, only when the database is empty", () => {
    const boot = bootstrapAdmin(db);
    expect(boot?.username).toBe("admin");
    expect(boot?.setupCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(bootstrapAdmin(db)).toBeNull();
  });

  it("has no way to sign up: only admins create accounts", async () => {
    const c = client();
    expect((await c.post("/api/auth/register", { username: "x", password: "12345678" })).status).toBe(401);
    expect((await c.post("/api/admin/users", { username: "x", displayName: "X" })).status).toBe(401);
  });
});

describe("sign-in", () => {
  it("setup code → own password → session cookie; the code works only once", async () => {
    const boot = bootstrapAdmin(db)!;
    const c = client();
    expect((await c.post("/api/auth/setup", { username: "admin", code: "AAAA-BBBB-CCCC", password: "geheim-genug" })).json.error).toBe("wrongSetupCode");
    expect((await c.post("/api/auth/setup", { username: "admin", code: boot.setupCode, password: "kurz" })).json.error).toBe("passwordTooShort");
    // lower case, without dashes is fine
    const r = await c.post("/api/auth/setup", { username: "Admin", code: boot.setupCode.replace(/-/g, "").toLowerCase(), password: "geheim-genug" });
    expect(r.status).toBe(200);
    expect(r.setCookie).toContain(`${COOKIE}=`);
    expect(r.setCookie).toContain("HttpOnly");
    expect(r.setCookie).toContain("SameSite=Strict");
    expect(r.json.user).toMatchObject({ username: "admin", role: "admin", status: "active" });
    expect(JSON.stringify(r.json)).not.toContain("password");
    expect((await client().post("/api/auth/setup", { username: "admin", code: boot.setupCode, password: "nochmal-neu" })).status).toBe(401);
    expect((await c.get("/api/me")).json.user.username).toBe("admin");
  });

  it("login, wrong password, logout", async () => {
    await signedInAdmin();
    const c = client();
    expect((await c.post("/api/auth/login", { username: "admin", password: "falsch-falsch" })).json.error).toBe("wrongCredentials");
    expect((await c.post("/api/auth/login", { username: "nobody", password: "falsch-falsch" })).json.error).toBe("wrongCredentials");
    expect((await c.post("/api/auth/login", { username: "ADMIN", password: "geheim-genug" })).status).toBe(200);
    expect((await c.get("/api/me")).status).toBe(200);
    await c.post("/api/auth/logout");
    expect((await c.get("/api/me")).status).toBe(401);
  });

  it("throttles repeated failures", async () => {
    await signedInAdmin();
    const c = client();
    for (let i = 0; i < 10; i++) await c.post("/api/auth/login", { username: "admin", password: "falsch-falsch" });
    expect((await c.post("/api/auth/login", { username: "admin", password: "geheim-genug" })).json.error).toBe("tooManyAttempts");
  });

  it("accepts the session as bearer token too (for the app later)", async () => {
    const admin = await signedInAdmin();
    const token = admin.cookie.split("=")[1]!;
    const res = await app.request("/api/me", { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
  });

  it("rejects cross-site and non-JSON writes", async () => {
    const admin = await signedInAdmin();
    const res = await app.request("http://biblez.example/api/admin/groups", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: admin.cookie, origin: "http://evil.example", host: "biblez.example" },
      body: JSON.stringify({ name: "Hack" }),
    });
    expect(res.status).toBe(403);
    const form = await app.request("/api/admin/groups", { method: "POST", headers: { "content-type": "text/plain", cookie: admin.cookie }, body: "{}" });
    expect(form.status).toBe(415);
  });

  it("changing the password signs out other sessions", async () => {
    const admin = await signedInAdmin();
    const other = client();
    await other.post("/api/auth/login", { username: "admin", password: "geheim-genug" });
    expect((await admin.post("/api/me/password", { current: "falsch", next: "neues-passwort" })).json.error).toBe("wrongPassword");
    expect((await admin.post("/api/me/password", { current: "geheim-genug", next: "neues-passwort" })).status).toBe(200);
    expect((await admin.get("/api/me")).status).toBe(200);
    expect((await other.get("/api/me")).status).toBe(401);
  });
});

describe("people", () => {
  it("admin creates a person, who sets up the account and has no admin rights", async () => {
    const admin = await signedInAdmin();
    const { user, setupCode } = await createPerson(admin, { username: "lena", displayName: "Lena M.", email: "lena@example.org" });
    expect(user.status).toBe("pending");
    expect((await admin.post("/api/admin/users", { username: "LENA", displayName: "Andere" })).json.error).toBe("usernameTaken");
    expect((await admin.post("/api/admin/users", { username: "ä b", displayName: "X" })).json.error).toBe("invalidUsername");

    const lena = client();
    expect((await lena.post("/api/auth/setup", { username: "lena", code: setupCode, password: "lena-passwort" })).status).toBe(200);
    expect((await lena.get("/api/admin/users")).status).toBe(403);
    expect((await lena.get("/api/admin/overview")).status).toBe(403);
    expect((await lena.get(`/api/admin/users/${user.id}`)).status).toBe(403);
    const list = (await admin.get("/api/admin/users")).json.users;
    expect(list.map((u: any) => [u.username, u.status])).toEqual([
      ["admin", "active"],
      ["lena", "active"],
    ]);
  });

  it("minors need parental consent", async () => {
    const admin = await signedInAdmin();
    expect((await admin.post("/api/admin/users", { username: "tim", displayName: "Tim", minor: true })).json.error).toBe("parentalConsentRequired");
    const { user } = await createPerson(admin, { username: "tim", displayName: "Tim", minor: true, parentalConsent: true });
    const full = (await admin.get(`/api/admin/users/${user.id}`)).json.user;
    expect(full.minor).toBe(true);
    expect(full.parentalConsentAt).toBeTypeOf("number");
  });

  it("reset: new code, old password and sessions stop working", async () => {
    const admin = await signedInAdmin();
    const { user, setupCode } = await createPerson(admin, { username: "markus", displayName: "Markus" });
    const m = client();
    await m.post("/api/auth/setup", { username: "markus", code: setupCode, password: "markus-pass" });
    const r = await admin.post(`/api/admin/users/${user.id}/reset`);
    expect(r.json.user.status).toBe("pending");
    expect(r.json.setupCode).not.toBe(setupCode);
    expect((await m.get("/api/me")).status).toBe(401);
    expect((await client().post("/api/auth/login", { username: "markus", password: "markus-pass" })).status).toBe(401);
    expect((await client().post("/api/auth/setup", { username: "markus", code: r.json.setupCode, password: "markus-neu1" })).status).toBe(200);
  });

  it("disable / enable / delete", async () => {
    const admin = await signedInAdmin();
    const { user, setupCode } = await createPerson(admin, { username: "anna", displayName: "Anna" });
    const a = client();
    await a.post("/api/auth/setup", { username: "anna", code: setupCode, password: "anna-pass1" });
    expect((await admin.post(`/api/admin/users/${user.id}/disable`)).json.user.status).toBe("disabled");
    expect((await a.get("/api/me")).status).toBe(401);
    expect((await client().post("/api/auth/login", { username: "anna", password: "anna-pass1" })).json.error).toBe("accountDisabled");
    expect((await admin.post(`/api/admin/users/${user.id}/enable`)).json.user.status).toBe("active");
    expect((await client().post("/api/auth/login", { username: "anna", password: "anna-pass1" })).status).toBe(200);
    expect((await admin.del(`/api/admin/users/${user.id}`)).status).toBe(200);
    expect((await admin.get(`/api/admin/users/${user.id}`)).status).toBe(404);
  });

  it("protects the last admin and the admin's own account", async () => {
    const admin = await signedInAdmin();
    const me = (await admin.get("/api/me")).json.user;
    expect((await admin.post(`/api/admin/users/${me.id}/disable`)).json.error).toBe("cannotDisableSelf");
    expect((await admin.del(`/api/admin/users/${me.id}`)).json.error).toBe("cannotDeleteSelf");
    expect((await admin.patch(`/api/admin/users/${me.id}`, { role: "member" })).json.error).toBe("cannotChangeOwnRole");
    // a second admin can be demoted, but then not the last one
    const { user } = await createPerson(admin, { username: "admin2", displayName: "Zweite", role: "admin" });
    expect((await admin.patch(`/api/admin/users/${user.id}`, { role: "member" })).json.user.role).toBe("member");
  });

  it("edits a person and filters the list", async () => {
    const admin = await signedInAdmin();
    const { user } = await createPerson(admin, { username: "sara", displayName: "Sara" });
    const r = await admin.patch(`/api/admin/users/${user.id}`, { displayName: "Sara K.", note: "Jugendkreis", email: "" });
    expect(r.json.user).toMatchObject({ displayName: "Sara K.", note: "Jugendkreis", email: null });
    expect((await admin.get("/api/admin/users?q=sara%20k")).json.users).toHaveLength(1);
    expect((await admin.get("/api/admin/users?status=pending")).json.users.map((u: any) => u.username)).toEqual(["sara"]);
    expect((await admin.get("/api/admin/users?status=admin")).json.users.map((u: any) => u.username)).toEqual(["admin"]);
  });
});

describe("groups", () => {
  it("create groups, add members with roles, leaders see their group read-only", async () => {
    const admin = await signedInAdmin();
    const g = (await admin.post("/api/admin/groups", { name: "Jugendkreis", description: "Freitags" })).json.group;
    expect((await admin.post("/api/admin/groups", { name: "jugendkreis" })).json.error).toBe("groupNameTaken");
    const leader = await createPerson(admin, { username: "jonas", displayName: "Jonas", groups: [{ id: g.id, role: "leader" }] });
    const member = await createPerson(admin, { username: "mia", displayName: "Mia" });
    let detail = (await admin.put(`/api/admin/groups/${g.id}/members/${member.user.id}`, { role: "member" })).json.group;
    expect(detail.members.map((m: any) => [m.username, m.role])).toEqual([
      ["jonas", "leader"],
      ["mia", "member"],
    ]);
    // changing the role keeps one membership
    detail = (await admin.put(`/api/admin/groups/${g.id}/members/${member.user.id}`, { role: "leader" })).json.group;
    expect(detail.memberCount).toBe(2);
    expect(detail.leaderCount).toBe(2);
    detail = (await admin.put(`/api/admin/groups/${g.id}/members/${member.user.id}`, { role: "member" })).json.group;

    const jonas = client();
    await jonas.post("/api/auth/setup", { username: "jonas", code: leader.setupCode, password: "jonas-pass" });
    const me = (await jonas.get("/api/me")).json;
    expect(me.leads.map((x: any) => x.name)).toEqual(["Jugendkreis"]);
    expect((await jonas.get(`/api/groups/${g.id}`)).json.group.members).toHaveLength(2);
    expect((await jonas.put(`/api/admin/groups/${g.id}/members/${leader.user.id}`, { role: "member" })).status).toBe(403);

    const mia = client();
    await mia.post("/api/auth/setup", { username: "mia", code: member.setupCode, password: "mia-passw" });
    expect((await mia.get(`/api/groups/${g.id}`)).status).toBe(403);
    expect((await mia.get("/api/groups")).json.groups).toEqual([]);

    // filter people by group
    expect((await admin.get(`/api/admin/users?group=${g.id}`)).json.users.map((u: any) => u.username)).toEqual(["jonas", "mia"]);
    expect((await admin.get(`/api/admin/users?group=none`)).json.users.map((u: any) => u.username)).toEqual(["admin"]);

    // remove, rename, delete
    detail = (await admin.del(`/api/admin/groups/${g.id}/members/${member.user.id}`)).json.group;
    expect(detail.members).toHaveLength(1);
    expect((await admin.patch(`/api/admin/groups/${g.id}`, { name: "Jugend" })).json.group.name).toBe("Jugend");
    expect((await admin.del(`/api/admin/groups/${g.id}`)).status).toBe(200);
    expect((await admin.get(`/api/admin/users/${leader.user.id}`)).json.user.groups).toEqual([]);
  });

  it("deleting a person removes their memberships", async () => {
    const admin = await signedInAdmin();
    const g = (await admin.post("/api/admin/groups", { name: "Hauskreis" })).json.group;
    const p = await createPerson(admin, { username: "ole", displayName: "Ole", groups: [g.id] });
    await admin.del(`/api/admin/users/${p.user.id}`);
    expect((await admin.get(`/api/groups/${g.id}`)).json.group.members).toEqual([]);
  });
});

describe("overview and audit log", () => {
  it("counts people and records who changed what", async () => {
    const admin = await signedInAdmin();
    await createPerson(admin, { username: "kind", displayName: "Kind", minor: true, parentalConsent: true });
    await admin.post("/api/admin/groups", { name: "Kinderkirche" });
    const o = (await admin.get("/api/admin/overview")).json;
    expect(o).toMatchObject({ people: 2, active: 1, pending: 1, disabled: 0, admins: 1, minors: 1, groups: 1, withoutGroup: 2 });
    expect(o.recent.map((e: any) => e.action)).toEqual(["group.create", "user.create", "user.setup", "user.create"]);
    expect(o.recent[0].actorName).toBe("admin");
    // the setup code never appears in the log
    expect(JSON.stringify(o)).not.toMatch(/[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/);
  });
});
