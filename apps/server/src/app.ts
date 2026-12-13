import { Hono, type Context } from "hono";
import { compress } from "hono/compress";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { gunzipSync } from "node:zlib";
import * as A from "./accounts";
import type { Db } from "./db";
import * as S from "./sync";

/** Largest request body we accept, after unpacking (a first upload of a big collection). */
const MAX_BODY = 32 * 1024 * 1024;

export const COOKIE = "biblez_session";

type Env = { Variables: { auth: { actor: A.Actor; user: A.User; tokenHash: string; token: string }; crossOrigin: boolean } };

/** Origins of the native apps (Capacitor): Android https://localhost, iOS capacitor://localhost. */
export const APP_ORIGINS = ["https://localhost", "http://localhost", "capacitor://localhost"];

export interface AppOptions {
  /** "auto" (default): Secure cookies when the request came in over HTTPS (X-Forwarded-Proto). */
  secureCookies?: "auto" | "always" | "never";
  /**
   * Other origins allowed to call the API (the native apps, a web app hosted elsewhere).
   * They authenticate with a bearer token only, never with the cookie. "*" allows any origin.
   */
  appOrigins?: string[];
}

/** Failed sign-ins per IP + username: 10 in 15 minutes, then wait. */
class Throttle {
  private hits = new Map<string, number[]>();
  constructor(
    private max = 10,
    private windowMs = 15 * 60 * 1000,
  ) {}
  private recent(key: string, now: number) {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }
  blocked(key: string) {
    return this.recent(key, Date.now()).length >= this.max;
  }
  fail(key: string) {
    const now = Date.now();
    this.hits.set(key, [...this.recent(key, now), now]);
    if (this.hits.size > 10_000) this.hits.delete(this.hits.keys().next().value!);
  }
  clear(key: string) {
    this.hits.delete(key);
  }
}

export function createApp(db: Db, opts: AppOptions = {}) {
  const app = new Hono<Env>();
  const throttle = new Throttle();
  // second limit per username alone, in case the client address is not trustworthy
  const userThrottle = new Throttle(50);

  const isHttps = (c: Context) => {
    if (opts.secureCookies === "always") return true;
    if (opts.secureCookies === "never") return false;
    const proto = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim();
    return proto === "https" || new URL(c.req.url).protocol === "https:";
  };
  // nginx (docker/nginx.conf) sets X-Real-IP
  const clientKey = (c: Context, username: unknown) => `${c.req.header("x-real-ip") ?? "local"}|${String(username ?? "").trim().toLowerCase()}`;
  const userKey = (username: unknown) => String(username ?? "").trim().toLowerCase();
  const guarded = async (c: Context<Env>, username: unknown, failCode: string, asToken: boolean, fn: () => Promise<A.Session>) => {
    const key = clientKey(c, username);
    if (throttle.blocked(key) || userThrottle.blocked(userKey(username))) throw new A.AccountError("tooManyAttempts", 429);
    try {
      const s = await fn();
      throttle.clear(key);
      return giveSession(c, s, asToken);
    } catch (e) {
      if (e instanceof A.AccountError && e.code === failCode) {
        throttle.fail(key);
        userThrottle.fail(userKey(username));
      }
      throw e;
    }
  };

  // The app (and every cross-origin caller) gets the token in the body; the dashboard a cookie.
  const giveSession = (c: Context<Env>, s: A.Session, asToken: boolean) => {
    if (asToken || c.get("crossOrigin")) return c.json({ user: s.user, token: s.token, expiresAt: s.expiresAt });
    setCookie(c, COOKIE, s.token, {
      httpOnly: true,
      sameSite: "Strict",
      secure: isHttps(c),
      path: "/",
      expires: new Date(s.expiresAt),
    });
    return c.json({ user: s.user });
  };

  // Errors with a stable code ({ error: "usernameTaken" }); the dashboard translates them.
  app.onError((err, c) => {
    if (err instanceof A.AccountError) return c.json({ error: err.code }, err.status);
    if (err instanceof SyntaxError) return c.json({ error: "badRequest" }, 400);
    console.error(err);
    return c.json({ error: "internal" }, 500);
  });
  app.notFound((c) => c.json({ error: "notFound" }, 404));

  // Requests that change something must be JSON (CSRF protection on top of SameSite=Strict).
  // Other origins only from the allow list (CORS), and only with a bearer token: their cookies are ignored.
  const appOrigins = new Set(opts.appOrigins ?? APP_ORIGINS);
  app.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const origin = c.req.header("origin");
    let cross = false;
    if (origin) {
      const host = c.req.header("x-forwarded-host") ?? c.req.header("host");
      let originHost: string | null = null;
      try {
        originHost = new URL(origin).host;
      } catch {}
      cross = originHost !== host;
      if (cross) {
        if (!appOrigins.has("*") && !appOrigins.has(origin)) return c.json({ error: "forbidden" }, 403);
        c.header("Access-Control-Allow-Origin", origin);
        c.header("Vary", "Origin");
        if (c.req.method === "OPTIONS") {
          c.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE");
          c.header("Access-Control-Allow-Headers", "Authorization, Content-Type, Content-Encoding");
          c.header("Access-Control-Max-Age", "86400");
          return c.body(null, 204);
        }
      }
    }
    c.set("crossOrigin", cross);
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && !c.req.header("content-type")?.startsWith("application/json"))
      return c.json({ error: "badRequest" }, 415);
    await next();
  });

  // the app may gzip large bodies (sync uploads); unpacked with a size limit
  const body = async (c: Context): Promise<Record<string, unknown>> => {
    const raw = Buffer.from(await c.req.arrayBuffer());
    let text: string;
    if (c.req.header("content-encoding") === "gzip") {
      try {
        text = gunzipSync(raw, { maxOutputLength: MAX_BODY }).toString("utf8");
      } catch (e) {
        const big = (e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE";
        throw big ? new A.AccountError("tooLarge", 413) : new A.AccountError("badRequest");
      }
    } else {
      if (raw.length > MAX_BODY) throw new A.AccountError("tooLarge", 413);
      text = raw.toString("utf8");
    }
    if (!text) return {};
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new A.AccountError("badRequest");
    return v as Record<string, unknown>;
  };

  const tokenOf = (c: Context<Env>) => {
    const bearer = c.req.header("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    return bearer ?? (c.get("crossOrigin") ? undefined : getCookie(c, COOKIE));
  };
  // "BibleZ-App (Android)" etc., shown later in the list of signed-in devices
  const deviceName = (c: Context, b: Record<string, unknown>) =>
    typeof b.device === "string" && b.device.trim() ? b.device.trim() : (c.req.header("user-agent") ?? "");
  const wantsToken = (b: Record<string, unknown>) => b.client === "app";

  // ---------------------------------------------------------------- public

  // the app checks a server address with this ("service" tells it is really BibleZ)
  app.get("/api/health", (c) => c.json({ ok: true, service: "biblez", api: 1 }));

  app.post("/api/auth/login", async (c) => {
    const b = await body(c);
    return guarded(c, b.username, "wrongCredentials", wantsToken(b), () => A.login(db, b.username, b.password, deviceName(c, b)));
  });

  app.post("/api/auth/setup", async (c) => {
    const b = await body(c);
    return guarded(c, b.username, "wrongSetupCode", wantsToken(b), () => A.completeSetup(db, b.username, b.code, b.password, deviceName(c, b)));
  });

  app.post("/api/auth/logout", (c) => {
    A.logout(db, tokenOf(c));
    if (!c.get("crossOrigin")) deleteCookie(c, COOKIE, { path: "/" });
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------- signed in

  app.use("/api/*", async (c, next) => {
    const token = tokenOf(c);
    const auth = A.sessionUser(db, token);
    if (!auth || !token) return c.json({ error: "notSignedIn" }, 401);
    c.set("auth", { ...auth, token });
    await next();
  });

  app.get("/api/me", (c) => {
    const { user, actor } = c.get("auth");
    return c.json({ user, leads: A.listGroups(db, { ...actor, role: "member" }) });
  });

  app.post("/api/me/password", async (c) => {
    const b = await body(c);
    const { actor, tokenHash } = c.get("auth");
    await A.changePassword(db, actor, b.current, b.next, tokenHash);
    return c.json({ ok: true });
  });

  // groups: admins all, leaders their own (groupadmins manage them, other leaders read only)
  app.get("/api/groups", (c) => c.json({ groups: A.listGroups(db, c.get("auth").actor) }));
  app.get("/api/groups/:id", (c) => c.json({ group: A.getGroup(db, c.get("auth").actor, c.req.param("id")) }));

  const actor = (c: Context<Env>) => c.get("auth").actor;

  // learning data: only the person's own, answers gzipped when the device accepts it
  app.use("/api/sync", compress({ encoding: "gzip" }));
  app.post("/api/sync", async (c) => c.json(S.sync(db, actor(c), await body(c))));
  app.get("/api/sync", (c) => c.json(S.syncStatus(db, actor(c))));

  // ---------------------------------------------------------------- admin


  app.get("/api/admin/overview", (c) => c.json(A.overview(db, actor(c))));
  app.get("/api/admin/audit", (c) => c.json({ entries: A.auditLog(db, actor(c), Number(c.req.query("limit") ?? 100)) }));

  app.get("/api/admin/users", (c) =>
    c.json({ users: A.listUsers(db, actor(c), { q: c.req.query("q"), status: c.req.query("status"), group: c.req.query("group") }) }),
  );
  app.post("/api/admin/users", async (c) => c.json(A.createUser(db, actor(c), await body(c)), 201));
  app.get("/api/admin/users/:id", (c) => c.json({ user: A.getUser(db, actor(c), c.req.param("id")) }));
  app.patch("/api/admin/users/:id", async (c) => c.json({ user: A.updateUser(db, actor(c), c.req.param("id"), await body(c)) }));
  app.post("/api/admin/users/:id/reset", (c) => c.json(A.resetAccess(db, actor(c), c.req.param("id"))));
  app.post("/api/admin/users/:id/disable", (c) => c.json({ user: A.setDisabled(db, actor(c), c.req.param("id"), true) }));
  app.post("/api/admin/users/:id/enable", (c) => c.json({ user: A.setDisabled(db, actor(c), c.req.param("id"), false) }));
  app.delete("/api/admin/users/:id", (c) => {
    A.deleteUser(db, actor(c), c.req.param("id"));
    return c.json({ ok: true });
  });

  app.post("/api/admin/groups", async (c) => c.json({ group: A.createGroup(db, actor(c), await body(c)) }, 201));
  app.patch("/api/admin/groups/:id", async (c) => c.json({ group: A.updateGroup(db, actor(c), c.req.param("id"), await body(c)) }));
  app.delete("/api/admin/groups/:id", (c) => {
    A.deleteGroup(db, actor(c), c.req.param("id"));
    return c.json({ ok: true });
  });
  app.put("/api/admin/groups/:id/members/:userId", async (c) =>
    c.json({ group: A.setMembership(db, actor(c), c.req.param("id"), c.req.param("userId"), (await body(c)).role) }),
  );
  app.delete("/api/admin/groups/:id/members/:userId", (c) =>
    c.json({ group: A.removeMembership(db, actor(c), c.req.param("id"), c.req.param("userId")) }),
  );

  return app;
}
