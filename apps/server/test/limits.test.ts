// Protection of the open endpoints (docs/DEPLOY.md, "Schutz vor Missbrauch").
import { gzipSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, type AppOptions } from "../src/app";
import { openDb, type Db } from "../src/db";
import { ipKey, MAX_AUTH_BODY, signupTotalThrottle } from "../src/limits";
import type { Mail } from "../src/mail";

// many password hashes: slow on a busy machine
vi.setConfig({ testTimeout: 60_000 });

let db: Db;
let outbox: Mail[];
const make = (d: Db, opts: AppOptions = {}) =>
  createApp(d, { mailer: { send: (m) => (outbox.push(m), Promise.resolve()) }, publicUrl: "https://b.example", signup: true, ipHeader: "x-forwarded-for", ...opts });
type App = ReturnType<typeof createApp>;

const post = async (app: App, path: string, body: unknown, ip = "203.0.113.1", headers: Record<string, string> = {}) => {
  const res = await app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip, ...headers },
    body: body instanceof Uint8Array ? (body as never) : JSON.stringify(body),
  });
  return { status: res.status, error: ((await res.json()) as { error?: string }).error };
};
const signUp = (app: App, n: number | string, ip: string, extra: object = {}) =>
  post(app, "/api/auth/signup", { username: `user${n}`, displayName: "Anna", email: `u${n}@example.org`, password: "geheim-genug", adult: true, consent: true, ...extra }, ip);
const people = () => (db.prepare("SELECT COUNT(*) AS n FROM user").get() as { n: number }).n;

beforeEach(() => {
  db = openDb(":memory:");
  outbox = [];
});

it("one IPv6 connection (/64) is one address", () => {
  expect(ipKey("2001:db8:1:1::5")).toBe(ipKey("2001:0db8:1:1:ffff:1:2:3"));
  expect(ipKey("2001:db8:1:1::5")).not.toBe(ipKey("2001:db8:1:2::5"));
  expect(ipKey("2001:db8::1")).toBe(ipKey("2001:db8:0:0:9::1"));
  expect(ipKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
  expect(ipKey("203.0.113.7")).toBe("203.0.113.7");
  expect(ipKey("")).toBe("");
});

describe("sign-up", () => {
  it("10 per hour from one connection, also over IPv6", async () => {
    const app = make(db);
    for (let i = 0; i < 10; i++) expect((await signUp(app, i, `2001:db8:1:1::${i + 1}`)).status).toBe(200);
    expect(await signUp(app, 10, "2001:db8:1:1::99")).toEqual({ status: 429, error: "tooManyAttempts" });
    expect((await signUp(app, 11, "2001:db8:1:2::1")).status).toBe(200);
  });

  it("3 mails per hour to one address, even from many connections at once", async () => {
    const app = make(db);
    const r = await Promise.all(Array.from({ length: 12 }, (_, i) => signUp(app, i, `198.51.100.${i}`, { email: i % 2 ? "opfer@example.org" : "Opfer@Example.org" })));
    expect(outbox.length).toBe(3);
    expect(r.filter((x) => x.status === 200)).toHaveLength(3);
    expect(await signUp(app, "x", "192.0.2.1", { email: "opfer@example.org" })).toEqual({ status: 429, error: "tooManyMails" });
  });

  it("corrected mistakes do not use up the mails of an address", async () => {
    const app = make(db);
    for (let i = 0; i < 4; i++) await signUp(app, 1, "192.0.2.1", { consent: false });
    expect((await signUp(app, 1, "192.0.2.1")).status).toBe(200);
  });

  it("a total per hour, shared by all churches", async () => {
    const signupTotal = signupTotalThrottle(2);
    const a = make(db, { signupTotal });
    const b = make(openDb(":memory:"), { signupTotal });
    expect((await signUp(a, 1, "192.0.2.1")).status).toBe(200);
    expect((await signUp(b, 2, "192.0.2.2")).status).toBe(200);
    expect(await signUp(a, 3, "192.0.2.3")).toEqual({ status: 429, error: "signupBusy" });
  });

  it("no links in names, but names with dots", async () => {
    const app = make(db);
    let i = 0;
    const named = (extra: object) => signUp(app, ++i, `192.0.2.${i}`, extra);
    for (const displayName of ["Gewinn! https://spam.example", "www.spam.example", "spam.xyz jetzt", "Spam.COM", "a/b", "x@spam.de", "neu.abc"])
      expect((await named({ displayName })).error, displayName).toBe("linkInName");
    expect((await named({ username: "spam-shop.com" })).error).toBe("linkInName");
    expect((await named({ displayName: "Anna\nKlick hier" })).error).toBe("invalidDisplayName");
    expect(outbox).toHaveLength(0);
    for (const displayName of ["Dr.Meier", "J. S. Bach", "St. John", "Anna-Lena O'Neil", "สมชาย ใจดี", "Müller, Jr."])
      expect((await named({ displayName })).status, displayName).toBe(200);
    expect((await named({ username: "anna.beispiel" })).status).toBe(200);
  });

  it("the hidden field catches bots without telling them", async () => {
    const app = make(db);
    expect((await signUp(app, 1, "192.0.2.1", { subject: "Buy now" })).status).toBe(200);
    expect(outbox).toHaveLength(0);
    expect(people()).toBe(0);
    expect((await signUp(app, 1, "192.0.2.1", { subject: "" })).status).toBe(200);
    expect(people()).toBe(1);
  });
});

it("password checks are limited per connection, whatever the user name, also in parallel", async () => {
  const app = make(db);
  const r = await Promise.all(Array.from({ length: 220 }, (_, i) => post(app, "/api/auth/login", { username: `nobody${i}`, password: "wrong-wrong" })));
  expect(r.filter((x) => x.status === 401)).toHaveLength(200);
  expect(r.filter((x) => x.error === "tooManyAttempts")).toHaveLength(20);
  expect((await post(app, "/api/auth/login", { username: "nobody", password: "wrong-wrong" }, "192.0.2.9")).status).toBe(401);
});

it("large bodies are refused before they are read in full", async () => {
  const app = make(db);
  const tooLarge = { status: 413, error: "tooLarge" };
  expect(await post(app, "/api/auth/login", { username: "x".repeat(MAX_AUTH_BODY) })).toEqual(tooLarge);
  expect(await post(app, "/api/auth/login", gzipSync(Buffer.alloc(5_000_000, 32)), undefined, { "content-encoding": "gzip" })).toEqual(tooLarge);
  // no content-length: stops while reading
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      sent += 16_384;
      if (sent > 50_000_000) c.close();
      else c.enqueue(new Uint8Array(16_384).fill(32));
    },
  });
  const res = await app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: stream, duplex: "half" } as RequestInit);
  expect(res.status).toBe(413);
  expect(sent).toBeLessThan(200_000);
});
