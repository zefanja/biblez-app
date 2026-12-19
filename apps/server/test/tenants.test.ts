import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bootstrapAdmin } from "../src/accounts";
import { createApp } from "../src/app";
import { openDb, type Db } from "../src/db";
import type { Mail } from "../src/mail";
import { parseTenantUrl, routeTenants, Tenants } from "../src/tenants";

let dir: string;
let main: Db;
let tenants: Tenants;
let root: Hono;
let outbox: Mail[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "biblez-tenants-"));
  outbox = [];
  const mailer = { send: (m: Mail) => (outbox.push(m), Promise.resolve()) };
  tenants = new Tenants({ dir, urlTemplate: "https://{tenant}.biblez.example", app: { mailer, signup: false } });
  main = openDb(":memory:");
  const app = createApp(main, { mailer, publicUrl: "https://app.biblez.example", isAppOrigin: tenants.isOrigin });
  root = new Hono();
  root.use("/api/*", routeTenants(tenants));
  root.all("*", (c) => app.fetch(c.req.raw));
});
afterEach(() => {
  tenants.close();
  main.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Requests to one host, keeping its cookie like a browser. */
function on(host: string) {
  let cookie = "";
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await root.request(path, {
      method,
      headers: { host, ...(method !== "GET" ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...headers },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!;
    return { status: res.status, json: (await res.json()) as any, headers: res.headers };
  };
  return {
    get: (p: string, h?: Record<string, string>) => call("GET", p, undefined, h),
    post: (p: string, b?: unknown, h?: Record<string, string>) => call("POST", p, b, h),
    patch: (p: string, b: unknown) => call("PATCH", p, b),
  };
}

async function church(slug: string, name: string) {
  const { access, url } = tenants.create(slug, name);
  const c = on(`${slug}.biblez.example`);
  expect((await c.post("/api/auth/setup", { username: "admin", code: access.setupCode, password: "admin-passwort" })).status).toBe(200);
  return { c, url };
}

describe("tenant addresses", () => {
  it("matches hosts by the template; reserved and invalid names are no church", () => {
    const t = parseTenantUrl("https://{tenant}.biblez.de");
    expect(t.slugOf("gemeinde-a.biblez.de")).toBe("gemeinde-a");
    expect(t.slugOf("Gemeinde-A.BibleZ.de")).toBe("gemeinde-a");
    expect(t.slugOf("app.biblez.de")).toBeNull();
    expect(t.slugOf("www.biblez.de")).toBeNull();
    expect(t.slugOf("biblez.de")).toBeNull();
    expect(t.slugOf("a.b.biblez.de")).toBeNull();
    expect(t.slugOf("-x.biblez.de")).toBeNull();
    expect(t.slugOf("gemeinde-a.biblez.de.evil.com")).toBeNull();
    expect(t.url("gemeinde-a")).toBe("https://gemeinde-a.biblez.de");
    expect(t.isOrigin("https://gemeinde-a.biblez.de")).toBe(true);
    expect(t.isOrigin("http://gemeinde-a.biblez.de")).toBe(false);
    expect(t.isOrigin("https://evil.com")).toBe(false);
    // with a port (development: *.localhost resolves to this machine)
    expect(parseTenantUrl("http://{tenant}.localhost:3000").slugOf("jugend.localhost:3000")).toBe("jugend");
    expect(() => parseTenantUrl("https://biblez.de")).toThrow();
    expect(() => parseTenantUrl("https://{tenant}.biblez.de/pfad")).toThrow();
  });

  it("an unknown church is 404, never a new database; the main server answers on its own host", async () => {
    const r = await on("unbekannt.biblez.example").get("/api/health");
    expect(r).toMatchObject({ status: 404, json: { error: "unknownTenant" } });
    expect(readdirSync(dir)).toEqual([]);
    expect((await on("app.biblez.example").get("/api/health")).json).toMatchObject({ service: "biblez", tenant: null });
    expect((await on("127.0.0.1:3000").get("/api/health")).json.service).toBe("biblez");
  });

  it("create checks the name and refuses to overwrite", () => {
    tenants.create("gemeinde-a", "Gemeinde A");
    expect(() => tenants.create("gemeinde-a", "Noch mal")).toThrow(/exists/);
    expect(() => tenants.create("app", "App")).toThrow(/reserved/);
    expect(() => tenants.create("Gemeinde B", "B")).toThrow();
    expect(tenants.list()).toEqual([{ slug: "gemeinde-a", name: "Gemeinde A", url: "https://gemeinde-a.biblez.example", people: 1 }]);
  });
});

describe("churches are separate", () => {
  it("own admins, people, groups and sessions; a token of one church is nothing in another", async () => {
    const a = await church("gemeinde-a", "Gemeinde A");
    const b = await church("gemeinde-b", "Gemeinde B");
    expect((await a.c.get("/api/health")).json).toMatchObject({ name: "Gemeinde A", tenant: "gemeinde-a" });
    expect((await b.c.get("/api/health")).json).toMatchObject({ name: "Gemeinde B", tenant: "gemeinde-b" });

    // the same user name in both churches
    await a.c.post("/api/admin/users", { username: "anna", displayName: "Anna A" });
    await b.c.post("/api/admin/users", { username: "anna", displayName: "Anna B" });
    await a.c.post("/api/admin/groups", { name: "Jugend" });
    const namesA = (await a.c.get("/api/admin/users")).json.users.map((u: { displayName: string }) => u.displayName);
    const namesB = (await b.c.get("/api/admin/users")).json.users.map((u: { displayName: string }) => u.displayName);
    expect(namesA).toEqual(["Administrator", "Anna A"]);
    expect(namesB).toEqual(["Administrator", "Anna B"]);
    expect((await b.c.get("/api/groups")).json.groups).toEqual([]);

    // an app token of church A, sent to church B or to the main server
    const t = (await on("gemeinde-a.biblez.example").post("/api/auth/login", { username: "admin", password: "admin-passwort", client: "app" })).json.token;
    const auth = { authorization: `Bearer ${t}` };
    expect((await on("gemeinde-a.biblez.example").get("/api/me", auth)).status).toBe(200);
    expect((await on("gemeinde-b.biblez.example").get("/api/me", auth)).status).toBe(401);
    expect((await on("app.biblez.example").get("/api/me", auth)).status).toBe(401);
    expect(bootstrapAdmin(main)).not.toBeNull();
  });

  it("mails link to the church's own address", async () => {
    const a = await church("gemeinde-a", "Gemeinde A");
    await a.c.post("/api/admin/users", { username: "bert", displayName: "Bert", email: "bert@example.org", invite: true });
    expect(outbox[0]!.text).toContain("https://gemeinde-a.biblez.example/admin/#/setup?user=bert&code=");
  });

  it("the web app of the main server and of other churches may call a church (CORS)", async () => {
    await church("gemeinde-a", "Gemeinde A");
    const c = on("gemeinde-a.biblez.example");
    const pre = (origin: string) => c.get("/api/health", { origin });
    expect((await pre("https://gemeinde-b.biblez.example")).headers.get("access-control-allow-origin")).toBe("https://gemeinde-b.biblez.example");
    expect((await pre("https://evil.example")).status).toBe(403);
  });
});

describe("settings per church", () => {
  it("name, sign-up and privacy link: admins only; sign-up needs mail", async () => {
    const a = await church("gemeinde-a", "Gemeinde A");
    const s = await a.c.get("/api/admin/settings");
    expect(s.json).toMatchObject({ name: "Gemeinde A", signup: null, signupDefault: false, mail: true, privacyUrl: "" });
    expect((await a.c.get("/api/health")).json.signup).toBe(false);

    const r = await a.c.patch("/api/admin/settings", { signup: true, privacyUrl: "https://gemeinde-a.de/datenschutz", name: "Ev. Gemeinde A" });
    expect(r.json).toMatchObject({ name: "Ev. Gemeinde A", signup: true });
    expect((await a.c.get("/api/health")).json).toMatchObject({ name: "Ev. Gemeinde A", signup: true, privacyUrl: "https://gemeinde-a.de/datenschutz" });
    expect((await a.c.patch("/api/admin/settings", { privacyUrl: "javascript:alert(1)" })).json.error).toBe("invalidUrl");

    // another church is not affected
    const b = await church("gemeinde-b", "Gemeinde B");
    expect((await b.c.get("/api/health")).json.signup).toBe(false);

    // members may not
    const m = await a.c.post("/api/admin/users", { username: "max", displayName: "Max" });
    const max = on("gemeinde-a.biblez.example");
    await max.post("/api/auth/setup", { username: "max", code: m.json.setupCode, password: "max-passwort" });
    expect((await max.get("/api/admin/settings")).status).toBe(403);
    expect((await max.patch("/api/admin/settings", { signup: false })).status).toBe(403);
  });
});
