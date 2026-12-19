// The server serving the web app itself (Uberspace, no nginx): same headers as docker/nginx.conf.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { openDb } from "../src/db";
import { mountAdmin, mountWeb } from "../src/web";

let app: ReturnType<typeof createApp>;

beforeAll(() => {
  const root = mkdtempSync(join(tmpdir(), "biblez-web-"));
  const web = join(root, "web");
  const admin = join(root, "admin");
  for (const d of [join(web, "assets"), join(web, "bibles"), join(admin, "assets")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(web, "index.html"), "<!doctype html><title>app</title>");
  writeFileSync(join(web, "assets", "index-abc123.js"), `console.log(${JSON.stringify("x".repeat(4000))});`);
  writeFileSync(join(web, "bibles", "index.json"), JSON.stringify({ bibles: Array.from({ length: 200 }, (_, i) => ({ id: `b${i}` })) }));
  writeFileSync(join(web, "manifest.webmanifest"), '{"name":"BibleZ"}');
  writeFileSync(join(admin, "index.html"), "<!doctype html><title>admin</title>");
  app = createApp(openDb(":memory:"));
  mountAdmin(app, admin, { redirectRoot: false });
  mountWeb(app, web);
});

describe("web app served by the server", () => {
  it("serves the app shell uncached at / and for unknown paths", async () => {
    for (const path of ["/", "/index.html", "/some/route"]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
      expect(await res.text()).toContain("<title>app</title>");
      expect(res.headers.get("cache-control")).toBe("no-cache");
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });

  it("caches hashed assets for a year and gzips them", async () => {
    const res = await app.request("/assets/index-abc123.js", { headers: { "accept-encoding": "gzip" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("content-encoding")).toBe("gzip");
  });

  it("caches Bible texts for a day", async () => {
    const res = await app.request("/bibles/index.json");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=86400");
  });

  it("serves the manifest with its type, uncached", async () => {
    const res = await app.request("/manifest.webmanifest");
    expect(res.headers.get("content-type")).toContain("application/manifest+json");
    expect(res.headers.get("cache-control")).toBe("no-cache");
  });

  it("has short addresses for the page that deletes an account (app stores)", async () => {
    for (const path of ["/konto-loeschen", "/delete-account"]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(302);
      expect(res.headers.get("location")).toBe("/admin/#/delete-account");
    }
  });

  it("leaves /api and /admin to the server", async () => {
    const health = await app.request("/api/health");
    expect(health.status).toBe(200);
    expect(health.headers.get("cache-control")).toBe("no-store");
    const unknown = await app.request("/api/nope");
    expect(unknown.status).not.toBe(200);
    expect(await unknown.text()).not.toContain("<title>app</title>");
    const admin = await app.request("/admin/");
    expect(await admin.text()).toContain("<title>admin</title>");
    expect((await app.request("/admin/assets/missing.js")).status).not.toBe(500);
    expect((await app.request("/admin")).status).toBe(302);
  });
});

describe("same headers as docker/nginx.conf", () => {
  const conf = readFileSync(new URL("../../../docker/nginx.conf", import.meta.url), "utf8");
  /** add_header lines of one location block ("" = the server block itself) */
  const headersOf = (location: string) => {
    const start = location ? conf.indexOf(`location ${location} {`) : conf.indexOf("server {");
    const block = conf.slice(start, location ? conf.indexOf("\n    }", start) : conf.indexOf("location", start));
    return [...block.matchAll(/add_header ([\w-]+) "([^"]+)"/g)].map((m) => [m[1]!.toLowerCase(), m[2]!] as const);
  };
  const cases: [string, string][] = [
    ["", "/"],
    ["= /index.html", "/index.html"],
    ["= /manifest.webmanifest", "/manifest.webmanifest"],
    ["/assets/", "/assets/index-abc123.js"],
    ["/bibles/", "/bibles/index.json"],
  ];
  for (const [location, path] of cases)
    it(`${path} like location ${location || "server"}`, async () => {
      const res = await app.request(path);
      const expected = headersOf(location);
      expect(expected.length, `no add_header found for ${location}`).toBeGreaterThan(0);
      for (const [name, value] of expected) expect(res.headers.get(name), `${path}: ${name}`).toBe(value);
    });
});

describe("client IP for the rate limits", () => {
  const signIn = (a: ReturnType<typeof createApp>, headers: Record<string, string>) =>
    a.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ username: "nobody", password: "wrong-wrong" }) });

  it("takes the last X-Forwarded-For entry when configured", async () => {
    const a = createApp(openDb(":memory:"), { ipHeader: "x-forwarded-for" });
    // one client spoofing changing first entries is still one client
    for (let i = 0; i < 10; i++) await signIn(a, { "x-forwarded-for": `10.0.0.${i}, 203.0.113.7` });
    expect((await signIn(a, { "x-forwarded-for": "10.9.9.9, 203.0.113.7" })).status).toBe(429);
    // another client is not blocked
    expect((await signIn(a, { "x-forwarded-for": "198.51.100.1" })).status).not.toBe(429);
  });
});
