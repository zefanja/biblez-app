import { beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapAdmin, VERIFY_HOURS } from "../src/accounts";
import { createApp } from "../src/app";
import { openDb, type Db } from "../src/db";
import type { Mail } from "../src/mail";

let db: Db;
let app: ReturnType<typeof createApp>;
let outbox: Mail[];

const BASE = "https://biblez.example.org";

function make(opts: { signup?: boolean; mail?: boolean; termsUrl?: string } = {}) {
  outbox = [];
  const mailer = { send: (m: Mail) => (outbox.push(m), Promise.resolve()) };
  app = createApp(db, { mailer: opts.mail === false ? null : mailer, publicUrl: BASE, signup: opts.signup ?? true, termsUrl: opts.termsUrl });
}

function client() {
  let cookie = "";
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { ...(method !== "GET" ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!.endsWith("=") ? "" : set.split(";")[0]!;
    return { status: res.status, json: (await res.json()) as any };
  };
  return { get: (p: string) => call("GET", p), post: (p: string, b?: unknown) => call("POST", p, b), patch: (p: string, b: unknown) => call("PATCH", p, b) };
}

/** The token from the last mail's link (…/admin/#/confirm?token=…). */
function tokenFrom(mail: Mail | undefined, route: string): string {
  const m = mail?.text.match(new RegExp(`${BASE}/admin/#/${route}\\?token=([\\w-]+)`));
  if (!m) throw new Error(`no ${route} link in ${mail?.text}`);
  return m[1]!;
}

const anna = { username: "anna", displayName: "Anna Beispiel", email: "Anna@Example.org", password: "geheim-genug", adult: true, consent: true };

async function signedInAdmin() {
  const boot = bootstrapAdmin(db)!;
  const c = client();
  expect((await c.post("/api/auth/setup", { username: "admin", code: boot.setupCode, password: "admin-passwort" })).status).toBe(200);
  return c;
}

beforeEach(() => {
  db = openDb(":memory:");
  make();
});

describe("self sign-up", () => {
  it("is off unless switched on and mail is set up; /health tells the clients", async () => {
    const c = client();
    expect((await c.get("/api/health")).json).toMatchObject({ signup: true, passwordReset: true });
    make({ signup: false });
    expect((await client().get("/api/health")).json).toMatchObject({ signup: false, passwordReset: true });
    expect((await client().post("/api/auth/signup", anna)).json.error).toBe("signupDisabled");
    make({ signup: true, mail: false });
    expect((await client().get("/api/health")).json).toMatchObject({ signup: false, passwordReset: false });
    expect((await client().post("/api/auth/signup", anna)).json.error).toBe("signupDisabled");
    expect((await client().post("/api/auth/forgot", { login: "anna" })).json.error).toBe("passwordResetDisabled");
  });

  it("sign up → mail → confirm → sign in", async () => {
    const c = client();
    const r = await c.post("/api/auth/signup", { ...anna, lang: "en" });
    expect(r).toEqual({ status: 200, json: { ok: true } });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.to).toBe("Anna@Example.org");
    expect(outbox[0]!.subject).toContain("confirm");

    // not before the address is confirmed
    expect((await c.post("/api/auth/login", { username: "anna", password: "geheim-genug" })).json.error).toBe("emailNotConfirmed");
    // a wrong password still says "wrong", not "unconfirmed"
    expect((await c.post("/api/auth/login", { username: "anna", password: "falsch-falsch" })).json.error).toBe("wrongCredentials");

    const token = tokenFrom(outbox[0], "confirm");
    expect((await c.post("/api/auth/confirm", { token: "nope" })).json.error).toBe("invalidLink");
    const ok = await c.post("/api/auth/confirm", { token });
    expect(ok.json).toEqual({ user: { username: "anna", displayName: "Anna Beispiel" } });
    // opened again: still "confirmed", but it changes nothing and signs nobody in
    const verified = () => JSON.stringify(db.prepare("SELECT email_verified_at, updated_at FROM user WHERE username = 'anna'").get());
    const before = verified();
    expect(await c.post("/api/auth/confirm", { token })).toEqual(ok);
    expect(verified()).toBe(before);
    expect((await c.get("/api/me")).status).toBe(401);

    const login = await c.post("/api/auth/login", { username: "anna", password: "geheim-genug", client: "app" });
    expect(login.status).toBe(200);
    expect(login.json.user).toMatchObject({ username: "anna", role: "member", status: "active", selfSignup: true });
    expect(login.json.user.emailVerifiedAt).toBeGreaterThan(0);
    // only the hash of the link is stored
    expect(JSON.stringify(db.prepare("SELECT * FROM email_token").all())).not.toContain(token);
  });

  it("needs the terms of use accepted where the server names them", async () => {
    expect((await client().get("/api/health")).json.termsUrl).toBeNull();
    make({ termsUrl: "https://biblez.example.org/terms/" });
    expect((await client().get("/api/health")).json.termsUrl).toBe("https://biblez.example.org/terms/");
    expect((await client().post("/api/auth/signup", anna)).json.error).toBe("termsRequired");
    expect(outbox).toHaveLength(0);
    expect((await client().post("/api/auth/signup", { ...anna, terms: true })).status).toBe(200);
  });

  it("records when the person consented (Art. 9 GDPR)", async () => {
    const before = Date.now();
    expect((await client().post("/api/auth/signup", anna)).status).toBe(200);
    const row = db.prepare("SELECT consent_at FROM user WHERE username = 'anna'").get() as { consent_at: number };
    expect(row.consent_at).toBeGreaterThanOrEqual(before);
  });

  it("checks the input, the age and the user name", async () => {
    const c = client();
    expect((await c.post("/api/auth/signup", { ...anna, adult: false })).json.error).toBe("adultRequired");
    expect((await c.post("/api/auth/signup", { ...anna, consent: false })).json.error).toBe("consentRequired");
    expect((await c.post("/api/auth/signup", { ...anna, consent: undefined })).json.error).toBe("consentRequired");
    expect((await c.post("/api/auth/signup", { ...anna, email: "" })).json.error).toBe("invalidEmail");
    expect((await c.post("/api/auth/signup", { ...anna, email: "kein-at" })).json.error).toBe("invalidEmail");
    expect((await c.post("/api/auth/signup", { ...anna, password: "kurz" })).json.error).toBe("passwordTooShort");
    expect((await c.post("/api/auth/signup", { ...anna, username: "ä" })).json.error).toBe("invalidUsername");
    expect((await c.post("/api/auth/signup", { ...anna, displayName: " " })).json.error).toBe("invalidDisplayName");
    expect(outbox).toHaveLength(0);
    await signedInAdmin();
    const taken = await c.post("/api/auth/signup", { ...anna, username: "Admin" });
    expect(taken).toMatchObject({ status: 409, json: { error: "usernameTaken" } });
  });

  it("an address with an account gets a note instead, and the answer looks the same", async () => {
    const admin = await signedInAdmin();
    await admin.post("/api/admin/users", { username: "berta", displayName: "Berta", email: "anna@example.org" });
    const r = await client().post("/api/auth/signup", anna);
    expect(r).toEqual({ status: 200, json: { ok: true } });
    expect(db.prepare("SELECT 1 FROM user WHERE username = 'anna'").get()).toBeUndefined();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.text).toContain("berta");
    expect(outbox[0]!.text).toContain(`${BASE}/admin/#/forgot`);
  });

  it("signing up again with the same name and address sends a new link; the old one stops working", async () => {
    const c = client();
    await c.post("/api/auth/signup", anna);
    await c.post("/api/auth/signup", { ...anna, password: "anderes-passwort" });
    expect(outbox).toHaveLength(2);
    expect((await c.post("/api/auth/confirm", { token: tokenFrom(outbox[0], "confirm") })).json.error).toBe("invalidLink");
    expect((await c.post("/api/auth/confirm", { token: tokenFrom(outbox[1], "confirm") })).status).toBe(200);
    // the first password stays (nobody can take over a sign-up by knowing name and address)
    expect((await c.post("/api/auth/login", { username: "anna", password: "anderes-passwort" })).status).toBe(401);
    expect((await c.post("/api/auth/login", { username: "anna", password: "geheim-genug" })).status).toBe(200);
    // the same name with another address is taken
    expect((await c.post("/api/auth/signup", { ...anna, username: "anna", email: "x@example.org" })).json.error).toBe("usernameTaken");
  });

  it("resend needs the password", async () => {
    const c = client();
    await c.post("/api/auth/signup", anna);
    expect((await c.post("/api/auth/resend", { username: "anna", password: "falsch-falsch" })).json.error).toBe("wrongCredentials");
    expect(outbox).toHaveLength(1);
    expect((await c.post("/api/auth/resend", { username: "anna", password: "geheim-genug" })).json).toEqual({ ok: true });
    expect(outbox).toHaveLength(2);
    expect((await c.post("/api/auth/confirm", { token: tokenFrom(outbox[1], "confirm") })).status).toBe(200);
    // confirmed: nothing more to send
    expect((await c.post("/api/auth/resend", { username: "anna", password: "geheim-genug" })).json).toEqual({ ok: true });
    expect(outbox).toHaveLength(2);
  });

  it("unconfirmed sign-ups expire and free the user name", async () => {
    const c = client();
    await c.post("/api/auth/signup", anna);
    const token = tokenFrom(outbox[0], "confirm");
    vi.useFakeTimers({ now: Date.now() + (VERIFY_HOURS + 1) * 3_600_000, toFake: ["Date"] });
    try {
      expect((await c.post("/api/auth/confirm", { token })).json.error).toBe("linkExpired");
      await c.post("/api/auth/signup", { ...anna, email: "neu@example.org" });
      expect((db.prepare("SELECT email FROM user WHERE username = 'anna'").get() as { email: string }).email).toBe("neu@example.org");
    } finally {
      vi.useRealTimers();
    }
  });

  it("admins see unconfirmed sign-ups and can confirm them by hand", async () => {
    const admin = await signedInAdmin();
    await client().post("/api/auth/signup", anna);
    const list = await admin.get("/api/admin/users?status=unconfirmed");
    expect(list.json.users.map((u: { username: string }) => u.username)).toEqual(["anna"]);
    expect((await admin.get("/api/admin/overview")).json).toMatchObject({ people: 2, active: 1, unconfirmed: 1 });
    const id = list.json.users[0].id as string;
    expect((await admin.post(`/api/admin/users/${id}/confirm`)).json.user.status).toBe("active");
    expect((await admin.post(`/api/admin/users/${id}/confirm`)).json.error).toBe("notUnconfirmed");
    expect((await client().post("/api/auth/login", { username: "anna", password: "geheim-genug" })).status).toBe(200);
    const actions = (await admin.get("/api/admin/audit")).json.entries.map((e: { action: string }) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["user.signup", "user.confirmByAdmin"]));
  });
});

describe("forgot password", () => {
  async function confirmedAnna() {
    const c = client();
    await c.post("/api/auth/signup", anna);
    await c.post("/api/auth/confirm", { token: tokenFrom(outbox[0], "confirm") });
    outbox = [];
    return c;
  }

  it("link by user name or address → new password, other devices signed out", async () => {
    const c = await confirmedAnna();
    const other = client();
    const old = await other.post("/api/auth/login", { username: "anna", password: "geheim-genug", client: "app" });
    const oldToken = old.json.token as string;

    expect((await c.post("/api/auth/forgot", { login: "ANNA@example.org", lang: "de" })).json).toEqual({ ok: true });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.subject).toContain("Passwort");
    const token = tokenFrom(outbox[0], "reset");

    expect((await c.post("/api/auth/reset", { token, password: "kurz" })).json.error).toBe("passwordTooShort");
    const r = await c.post("/api/auth/reset", { token, password: "ganz-neu-123", client: "app" });
    expect(r.status).toBe(200);
    expect(r.json.token).toBeTruthy();
    expect((await c.post("/api/auth/reset", { token, password: "ganz-neu-456" })).json.error).toBe("invalidLink");

    const me = await app.request("/api/me", { headers: { authorization: `Bearer ${oldToken}` } });
    expect(me.status).toBe(401);
    expect((await client().post("/api/auth/login", { username: "anna", password: "geheim-genug" })).status).toBe(401);
    expect((await client().post("/api/auth/login", { username: "anna", password: "ganz-neu-123" })).status).toBe(200);
  });

  it("says nothing about whether an account exists", async () => {
    await confirmedAnna();
    const c = client();
    expect((await c.post("/api/auth/forgot", { login: "niemand@example.org" })).json).toEqual({ ok: true });
    expect((await c.post("/api/auth/forgot", { login: "niemand" })).json).toEqual({ ok: true });
    expect(outbox).toHaveLength(0);
  });

  it("works for accounts an admin created with an address, and ends a pending setup code", async () => {
    const admin = await signedInAdmin();
    const created = await admin.post("/api/admin/users", { username: "carl", displayName: "Carl", email: "carl@example.org" });
    await client().post("/api/auth/forgot", { login: "carl" });
    const r = await client().post("/api/auth/reset", { token: tokenFrom(outbox[0], "reset"), password: "carls-passwort" });
    expect(r.json.user).toMatchObject({ username: "carl", status: "active" });
    expect((await client().post("/api/auth/setup", { username: "carl", code: created.json.setupCode, password: "noch-eins-1" })).json.error).toBe(
      "wrongSetupCode",
    );
  });

  it("a link to an old address stops working when the address changes", async () => {
    const admin = await signedInAdmin();
    await confirmedAnna();
    await client().post("/api/auth/forgot", { login: "anna" });
    const id = (db.prepare("SELECT id FROM user WHERE username = 'anna'").get() as { id: string }).id;
    const upd = await admin.patch(`/api/admin/users/${id}`, { email: "anna.neu@example.org" });
    expect(upd.json.user).toMatchObject({ email: "anna.neu@example.org", emailVerifiedAt: null, status: "active" });
    expect((await client().post("/api/auth/reset", { token: tokenFrom(outbox[0], "reset"), password: "ganz-neu-123" })).json.error).toBe("invalidLink");
  });

  it("disabled accounts get no link", async () => {
    const admin = await signedInAdmin();
    await confirmedAnna();
    const id = (db.prepare("SELECT id FROM user WHERE username = 'anna'").get() as { id: string }).id;
    await admin.post(`/api/admin/users/${id}/disable`);
    await client().post("/api/auth/forgot", { login: "anna" });
    expect(outbox).toHaveLength(0);
  });

  it("limits requests per account", async () => {
    await confirmedAnna();
    const c = client();
    for (let i = 0; i < 3; i++) expect((await c.post("/api/auth/forgot", { login: "anna" })).status).toBe(200);
    expect((await c.post("/api/auth/forgot", { login: "anna" })).json.error).toBe("tooManyAttempts");
    expect(outbox).toHaveLength(3);
  });
});

describe("invitation mails", () => {
  /** User name and code from the link in an invitation (…/admin/#/setup?user=…&code=…). */
  function inviteFrom(mail: Mail | undefined): { user: string; code: string } {
    const m = mail?.text.match(new RegExp(`${BASE}/admin/#/setup\\?user=([\\w.%-]+)&code=([A-Z0-9-]+)`));
    if (!m) throw new Error(`no setup link in ${mail?.text}`);
    return { user: decodeURIComponent(m[1]!), code: m[2]! };
  }

  it("a new person gets user name, code and a link; setting up with it confirms the address", async () => {
    const admin = await signedInAdmin();
    const r = await admin.post("/api/admin/users", { username: "dora", displayName: "Dora", email: "dora@example.org", invite: true, lang: "de" });
    expect(r.status).toBe(201);
    expect(r.json.invitedTo).toBe("dora@example.org");
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.to).toBe("dora@example.org");
    expect(outbox[0]!.subject).toBe("Dein BibleZ-Konto ist bereit");
    expect(outbox[0]!.text).toContain("Administrator hat für dich ein Konto");
    expect(outbox[0]!.text).toContain(r.json.setupCode);
    expect(outbox[0]!.text).toContain(`Server: ${BASE}`);
    const link = inviteFrom(outbox[0]);
    expect(link).toEqual({ user: "dora", code: r.json.setupCode });

    const s = await client().post("/api/auth/setup", { username: link.user, code: link.code, password: "doras-passwort" });
    expect(s.json.user).toMatchObject({ status: "active" });
    expect(s.json.user.emailVerifiedAt).toBeGreaterThan(0);
    const actions = (await admin.get("/api/admin/audit")).json.entries.map((e: { action: string }) => e.action);
    expect(actions).toContain("user.invite");
  });

  it("without invite nothing is mailed and the address stays unconfirmed", async () => {
    const admin = await signedInAdmin();
    const r = await admin.post("/api/admin/users", { username: "emil", displayName: "Emil", email: "emil@example.org" });
    expect(r.json.invitedTo).toBeNull();
    expect(outbox).toHaveLength(0);
    const s = await client().post("/api/auth/setup", { username: "emil", code: r.json.setupCode, password: "emils-passwort" });
    expect(s.json.user.emailVerifiedAt).toBeNull();
  });

  it("needs an address and a mail server", async () => {
    const admin = await signedInAdmin();
    const r = await admin.post("/api/admin/users", { username: "fritz", displayName: "Fritz", invite: true });
    expect(r.json.error).toBe("emailRequired");
    expect(db.prepare("SELECT 1 FROM user WHERE username = 'fritz'").get()).toBeUndefined();
    make({ mail: false });
    const admin2 = client();
    const login = await admin2.post("/api/auth/login", { username: "admin", password: "admin-passwort" });
    expect(login.status).toBe(200);
    expect((await admin2.post("/api/admin/users", { username: "fritz", displayName: "Fritz", email: "f@example.org", invite: true })).json.error).toBe("mailDisabled");
  });

  it("a new code can go out by mail too (in English); the old one stops working", async () => {
    const admin = await signedInAdmin();
    const r = await admin.post("/api/admin/users", { username: "gina", displayName: "Gina", email: "gina@example.org" });
    const again = await admin.post(`/api/admin/users/${r.json.user.id}/reset`, { invite: true, lang: "en" });
    expect(again.json.invitedTo).toBe("gina@example.org");
    expect(outbox[0]!.subject).toBe("Your BibleZ account is ready");
    expect((await client().post("/api/auth/setup", { username: "gina", code: r.json.setupCode, password: "ginas-passwort" })).json.error).toBe("wrongSetupCode");
    expect((await client().post("/api/auth/setup", { ...inviteFrom(outbox[0]), username: "gina", password: "ginas-passwort" })).status).toBe(200);
    // a person without an address cannot be invited
    const h = await admin.post("/api/admin/users", { username: "hans", displayName: "Hans" });
    expect((await admin.post(`/api/admin/users/${h.json.user.id}/reset`, { invite: true })).json.error).toBe("emailRequired");
  });

  it("the address changed after the mail: setting up works but confirms nothing", async () => {
    const admin = await signedInAdmin();
    const r = await admin.post("/api/admin/users", { username: "ida", displayName: "Ida", email: "ida@example.org", invite: true });
    await admin.patch(`/api/admin/users/${r.json.user.id}`, { email: "ida.neu@example.org" });
    const s = await client().post("/api/auth/setup", { username: "ida", code: r.json.setupCode, password: "idas-passwort" });
    expect(s.json.user).toMatchObject({ status: "active", emailVerifiedAt: null });
  });

  it("group admins can invite members of their groups", async () => {
    const admin = await signedInAdmin();
    const g = (await admin.post("/api/admin/groups", { name: "Jugend" })).json.group;
    const ga = await admin.post("/api/admin/users", { username: "gruppe", displayName: "Gabi", role: "groupadmin", groups: [{ id: g.id, role: "leader" }] });
    const c = client();
    await c.post("/api/auth/setup", { username: "gruppe", code: ga.json.setupCode, password: "gabis-passwort" });
    const r = await c.post("/api/admin/users", { username: "jan", displayName: "Jan", email: "jan@example.org", groups: [g.id], invite: true });
    expect(r.json.invitedTo).toBe("jan@example.org");
    expect(outbox.at(-1)!.text).toContain("Gabi hat für dich ein Konto");
  });
});
