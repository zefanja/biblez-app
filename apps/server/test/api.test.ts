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

  it("has no sign-up unless it is switched on: only admins create accounts", async () => {
    const c = client();
    expect((await c.post("/api/auth/signup", { username: "x", displayName: "X", email: "x@example.org", password: "12345678", adult: true })).json.error).toBe(
      "signupDisabled",
    );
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

describe("app sign-in (bearer token, other origins)", () => {
  const appOrigin = "https://localhost";
  const fromApp = (path: string, init: { method?: string; token?: string; body?: unknown; origin?: string } = {}) =>
    app.request(`http://biblez.example${path}`, {
      method: init.method ?? (init.body ? "POST" : "GET"),
      headers: {
        host: "biblez.example",
        origin: init.origin ?? appOrigin,
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });

  it("health tells the app it is a BibleZ server, with CORS for the app", async () => {
    const res = await fromApp("/api/health");
    expect(await res.json()).toMatchObject({ ok: true, service: "biblez" });
    expect(res.headers.get("access-control-allow-origin")).toBe(appOrigin);
    const pre = await app.request("http://biblez.example/api/auth/login", {
      method: "OPTIONS",
      headers: { host: "biblez.example", origin: "capacitor://localhost", "access-control-request-method": "POST" },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-headers")).toContain("Authorization");
    expect((await fromApp("/api/health", { origin: "https://evil.example" })).status).toBe(403);
  });

  it("setup and login give a token (no cookie); the token works, logout ends it", async () => {
    const admin = await signedInAdmin();
    const { setupCode } = await createPerson(admin, { username: "lena", displayName: "Lena" });
    const setup = await fromApp("/api/auth/setup", { body: { username: "lena", code: setupCode, password: "lena-passwort", client: "app", device: "BibleZ-App" } });
    expect(setup.status).toBe(200);
    expect(setup.headers.get("set-cookie")).toBeNull();
    const s = (await setup.json()) as any;
    expect(s.token).toBeTypeOf("string");
    expect(s.user.username).toBe("lena");

    const me = await fromApp("/api/me", { token: s.token });
    expect(((await me.json()) as any).user.displayName).toBe("Lena");

    const login = (await (await fromApp("/api/auth/login", { body: { username: "lena", password: "lena-passwort", client: "app" } })).json()) as any;
    expect(login.token).not.toBe(s.token);
    expect((await fromApp("/api/auth/logout", { method: "POST", token: login.token, body: {} })).status).toBe(200);
    expect((await fromApp("/api/me", { token: login.token })).status).toBe(401);
    expect((await fromApp("/api/me", { token: s.token })).status).toBe(200);
  });

  it("the web app on the same origin (nginx) also gets a token with client: app", async () => {
    await signedInAdmin();
    const c = client();
    const r = await c.post("/api/auth/login", { username: "admin", password: "geheim-genug", client: "app" });
    expect(r.setCookie).toBeNull();
    expect(r.json.token).toBeTypeOf("string");
  });

  it("cross-origin requests ignore the cookie and always get a token", async () => {
    const admin = await signedInAdmin();
    const res = await app.request("http://biblez.example/api/me", { headers: { host: "biblez.example", origin: appOrigin, cookie: admin.cookie } });
    expect(res.status).toBe(401);
    const login = await fromApp("/api/auth/login", { body: { username: "admin", password: "geheim-genug" } });
    expect(login.headers.get("set-cookie")).toBeNull();
    expect(((await login.json()) as any).token).toBeTypeOf("string");
  });

  it("a reset or disabled account signs the app out", async () => {
    const admin = await signedInAdmin();
    const { user, setupCode } = await createPerson(admin, { username: "tom", displayName: "Tom" });
    const s = (await (await fromApp("/api/auth/setup", { body: { username: "tom", code: setupCode, password: "tom-passwort", client: "app" } })).json()) as any;
    await admin.post(`/api/admin/users/${user.id}/disable`);
    const res = await fromApp("/api/me", { token: s.token });
    expect(res.status).toBe(401);
    expect(((await res.json()) as any).error).toBe("notSignedIn");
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
    // a leader who is no groupadmin doesn't see activity or storage
    expect((await jonas.get(`/api/groups/${g.id}`)).json.group.members[1]).toMatchObject({ lastActiveAt: null, storageBytes: null });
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

describe("groupadmin", () => {
  async function setup() {
    const admin = await signedInAdmin();
    const g1 = (await admin.post("/api/admin/groups", { name: "Jugendkreis" })).json.group;
    const g2 = (await admin.post("/api/admin/groups", { name: "Hauskreis" })).json.group;
    const ga = await createPerson(admin, { username: "gina", displayName: "Gina", role: "groupadmin", groups: [{ id: g1.id, role: "leader" }] });
    const inG1 = await createPerson(admin, { username: "mia", displayName: "Mia", groups: [g1.id] });
    const both = await createPerson(admin, { username: "ben", displayName: "Ben", groups: [g1.id, g2.id] });
    const inG2 = await createPerson(admin, { username: "ole", displayName: "Ole", groups: [g2.id] });
    const gina = client();
    expect((await gina.post("/api/auth/setup", { username: "gina", code: ga.setupCode, password: "gina-passw" })).status).toBe(200);
    return { admin, gina, g1, g2, ga, inG1, both, inG2 };
  }

  it("sees and manages only the people of the groups they lead", async () => {
    const { gina, g1, g2, ga, inG1, both, inG2 } = await setup();
    expect((await gina.get("/api/me")).json.user.role).toBe("groupadmin");
    expect((await gina.get("/api/groups")).json.groups.map((g: any) => g.name)).toEqual(["Jugendkreis"]);
    expect((await gina.get(`/api/groups/${g2.id}`)).status).toBe(403);
    expect((await gina.get("/api/admin/users")).json.users.map((u: any) => u.username)).toEqual(["ben", "gina", "mia"]);
    expect((await gina.get(`/api/admin/users/${inG2.user.id}`)).status).toBe(404);
    expect((await gina.get("/api/admin/overview")).status).toBe(403);
    expect((await gina.get("/api/admin/audit")).status).toBe(403);

    // edit, reset, disable a member of the group; but no role changes
    expect((await gina.patch(`/api/admin/users/${inG1.user.id}`, { displayName: "Mia M." })).json.user.displayName).toBe("Mia M.");
    expect((await gina.patch(`/api/admin/users/${inG1.user.id}`, { role: "admin" })).status).toBe(403);
    expect((await gina.post(`/api/admin/users/${inG1.user.id}/reset`)).json.setupCode).toMatch(/-/);
    expect((await gina.post(`/api/admin/users/${inG1.user.id}/disable`)).json.user.status).toBe("disabled");
    expect((await gina.patch(`/api/admin/users/${inG2.user.id}`, { displayName: "X" })).status).toBe(403);
    expect((await gina.post(`/api/admin/users/${inG2.user.id}/reset`)).status).toBe(403);
    // not the own account, not the admins
    expect((await gina.patch(`/api/admin/users/${ga.user.id}`, { role: "admin" })).status).toBe(403);

    // new people: members, in the own groups only
    expect((await gina.post("/api/admin/users", { username: "lea", displayName: "Lea" })).json.error).toBe("groupRequired");
    expect((await gina.post("/api/admin/users", { username: "lea", displayName: "Lea", groups: [g2.id] })).status).toBe(403);
    expect((await gina.post("/api/admin/users", { username: "lea", displayName: "Lea", role: "admin", groups: [g1.id] })).status).toBe(403);
    const lea = await createPerson(gina, { username: "lea", displayName: "Lea", groups: [g1.id] });

    // group: rename yes, create/delete no; members in and out, not herself
    expect((await gina.patch(`/api/admin/groups/${g1.id}`, { description: "Freitags" })).json.group.description).toBe("Freitags");
    expect((await gina.patch(`/api/admin/groups/${g2.id}`, { description: "x" })).status).toBe(403);
    expect((await gina.post("/api/admin/groups", { name: "Neu" })).status).toBe(403);
    expect((await gina.del(`/api/admin/groups/${g1.id}`)).status).toBe(403);
    expect((await gina.put(`/api/admin/groups/${g1.id}/members/${inG2.user.id}`, { role: "member" })).status).toBe(404);
    expect((await gina.put(`/api/admin/groups/${g1.id}/members/${ga.user.id}`, { role: "member" })).json.error).toBe("cannotChangeOwnRole");
    expect((await gina.del(`/api/admin/groups/${g1.id}/members/${ga.user.id}`)).json.error).toBe("cannotChangeOwnRole");
    let detail = (await gina.put(`/api/admin/groups/${g1.id}/members/${lea.user.id}`, { role: "leader" })).json.group;
    expect(detail.members.find((m: any) => m.username === "lea").role).toBe("leader");
    detail = (await gina.del(`/api/admin/groups/${g1.id}/members/${lea.user.id}`)).json.group;
    expect(detail.members.map((m: any) => m.username)).not.toContain("lea");
    // lea is in no group of gina's any more: out of sight
    expect((await gina.get(`/api/admin/users/${lea.user.id}`)).status).toBe(404);

    // delete only people who are in no other group
    expect((await gina.del(`/api/admin/users/${both.user.id}`)).json.error).toBe("inOtherGroups");
    expect((await gina.del(`/api/admin/users/${inG1.user.id}`)).status).toBe(200);
  });

  it("only admins hand out the role; a groupadmin without a group sees nobody", async () => {
    const { admin, gina, g1, ga, inG1 } = await setup();
    const mia = client();
    await admin.post(`/api/admin/users/${inG1.user.id}/reset`).then((r) => mia.post("/api/auth/setup", { username: "mia", code: r.json.setupCode, password: "mia-passw" }));
    expect((await mia.get("/api/admin/users")).status).toBe(403);
    expect((await admin.patch(`/api/admin/users/${inG1.user.id}`, { role: "groupadmin" })).json.user.role).toBe("groupadmin");
    // groupadmins can't manage each other
    expect((await gina.patch(`/api/admin/users/${inG1.user.id}`, { displayName: "X" })).status).toBe(403);
    await admin.del(`/api/admin/groups/${g1.id}/members/${ga.user.id}`);
    expect((await gina.get("/api/admin/users")).json.users.map((u: any) => u.username)).toEqual(["gina"]);
    expect((await gina.get("/api/groups")).json.groups).toEqual([]);
  });
});

describe("activity and storage", () => {
  it("shows when someone was last active and how much learning data they keep", async () => {
    const admin = await signedInAdmin();
    const g = (await admin.post("/api/admin/groups", { name: "Jugendkreis" })).json.group;
    const p = await createPerson(admin, { username: "mia", displayName: "Mia", groups: [g.id] });
    let u = (await admin.get(`/api/admin/users/${p.user.id}`)).json.user;
    expect(u.lastActiveAt).toBeNull();
    expect(u.storage).toEqual({ bytes: 0, rows: 0, collections: 0 });

    const r = await app.request("/api/auth/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "mia", code: p.setupCode, password: "mia-passw", client: "app" }),
    });
    const { token } = (await r.json()) as { token: string };
    const before = Date.now();
    db.prepare("UPDATE user SET last_active_at = 1 WHERE id = ?").run(p.user.id);
    await app.request("/api/sync", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        v: 1,
        cursor: 0,
        changes: [
          { t: "collection", i: "c1", m: 1, d: ["c1", "Psalm 23"] },
          { t: "segment", i: "s1", m: 1, d: ["s1", "c1", "Der Herr ist mein Hirte"], s: "c1" },
        ],
      }),
    });
    u = (await admin.get(`/api/admin/users/${p.user.id}`)).json.user;
    expect(u.lastActiveAt).toBeGreaterThanOrEqual(before);
    expect(u.storage.rows).toBe(2);
    expect(u.storage.collections).toBe(1);
    expect(u.storage.bytes).toBeGreaterThan(40);
    const m = (await admin.get(`/api/groups/${g.id}`)).json.group.members[0];
    expect(m.storageBytes).toBe(u.storage.bytes);
    expect(m.lastActiveAt).toBe(u.lastActiveAt);
    const o = (await admin.get("/api/admin/overview")).json;
    expect(o.storageBytes).toBe(u.storage.bytes);
    expect(o.activeLast30).toBe(2);
  });
});
