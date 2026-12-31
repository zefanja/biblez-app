import { Hono, type Context } from "hono";
import { compress } from "hono/compress";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { gunzipSync } from "node:zlib";
import * as A from "./accounts";
import type { Db } from "./db";
import * as I from "./impulses";
import { ipKey, MAX_AUTH_BODY, MAX_BODY, MAX_RAW_BODY, signupTotalThrottle, STORAGE_MB, Throttle } from "./limits";
import { mailLang, mails, type Mail, type Mailer } from "./mail";
import * as S from "./sync";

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
  /** further allowed origins by rule (e.g. every church of a multi-church server, see tenants.ts) */
  isAppOrigin?: (origin: string) => boolean;
  /** sends the e-mails; without it there is no sign-up and no password reset by e-mail */
  mailer?: Mailer | null;
  /** address of the server as people open it, for the links in e-mails (no trailing "/") */
  publicUrl?: string;
  /** people may create an account themselves (needs mailer and publicUrl) */
  signup?: boolean;
  /** shown on the sign-up form */
  privacyUrl?: string;
  /** terms of use of the operator (the same for every church): sign-up needs them accepted */
  termsUrl?: string;
  /** this server is one church of a multi-church server (tenants.ts): its short name */
  tenant?: string;
  /** the main server of a multi-church server: address template of the churches (BIBLEZ_TENANT_URL) */
  churchUrl?: string;
  /**
   * header with the client's IP (rate limits): "x-real-ip" (default, docker/nginx.conf) or
   * "x-forwarded-for", of which the last entry counts (the one the proxy in front added)
   */
  ipHeader?: string;
  /** sign-up mails of the whole server; the churches of a multi-church server share one */
  signupTotal?: Throttle;
  /** synced learning data per account, in bytes */
  storageBytes?: number;
}

/** Reads the body, but stops as soon as it gets too large: it never fills the memory. */
async function readBody(req: Request, max: number): Promise<Buffer> {
  if (Number(req.headers.get("content-length") ?? 0) > max) throw new A.AccountError("tooLarge", 413);
  if (!req.body) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of req.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > max) throw new A.AccountError("tooLarge", 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createApp(db: Db, opts: AppOptions = {}) {
  const app = new Hono<Env>();
  // failed sign-ins per IP + username
  const throttle = new Throttle();
  // second limit per username alone, in case the client address is not trustworthy
  const userThrottle = new Throttle(50);
  // every password check costs CPU time: all attempts per address, whatever the user name.
  // Counted before the check, so requests sent in parallel do not slip through
  const attemptThrottle = new Throttle(200);
  // e-mails: sign-ups and reset requests per address and hour, wrong links per address
  const hour = 60 * 60 * 1000;
  const signupThrottle = new Throttle(10, hour);
  const forgotThrottle = new Throttle(10, hour);
  const forgotLoginThrottle = new Throttle(3, hour);
  const linkThrottle = new Throttle(20);
  // sign-up mails per recipient (nobody can flood someone else's mailbox) and in total
  const recipientThrottle = new Throttle(3, hour);
  const signupTotal = opts.signupTotal ?? signupTotalThrottle();
  const storageBytes = opts.storageBytes ?? STORAGE_MB * 1024 * 1024;

  const mailer = opts.mailer ?? null;
  const publicUrl = (opts.publicUrl ?? "").replace(/\/+$/, "");
  const mailOn = !!mailer && !!publicUrl;
  // the admins' settings (dashboard) win over the server's defaults
  const signupOn = () => {
    const s = A.getSettings(db).signup;
    return mailOn && (s ?? !!opts.signup);
  };
  const privacyUrl = () => A.getSettings(db).privacyUrl || opts.privacyUrl || null;
  const link = (route: string, token?: string) => `${publicUrl}/admin/#/${route}${token ? `?token=${token}` : ""}`;
  // sent in the background: the answer must not wait for SMTP (nor tell by its timing whether a mail went out)
  const send = (to: string, m: Omit<Mail, "to">) => {
    if (!mailer) return;
    void mailer.send({ to, ...m }).catch((e: unknown) => console.error(`mail to ${to} failed:`, e));
  };
  const ipHeader = (opts.ipHeader ?? "x-real-ip").toLowerCase();
  const ipOf = (c: Context) => {
    const v = c.req.header(ipHeader);
    if (!v) return "local";
    return ipKey((ipHeader === "x-forwarded-for" ? v.split(",").pop() : v) ?? "") || "local";
  };
  /** Counts every attempt; too many → 429. */
  const limit = (t: Throttle, key: string) => {
    if (t.blocked(key)) throw new A.AccountError("tooManyAttempts", 429);
    t.fail(key);
  };
  const mailKey = (email: unknown) => String(email ?? "").trim().toLowerCase();
  const checkSignupMail = (email: unknown) => {
    if (recipientThrottle.blocked(mailKey(email))) throw new A.AccountError("tooManyMails", 429);
    if (signupTotal.blocked("all")) throw new A.AccountError("signupBusy", 429);
  };
  /** Right before a sign-up mail goes out: checked again, other requests may have come in meanwhile. */
  const countSignupMail = (email: string) => {
    checkSignupMail(email);
    recipientThrottle.fail(mailKey(email));
    signupTotal.fail("all");
  };
  /** Wrong or expired links count against the address. */
  const withLink = async <T>(c: Context, fn: () => T | Promise<T>): Promise<T> => {
    const key = ipOf(c);
    if (linkThrottle.blocked(key)) throw new A.AccountError("tooManyAttempts", 429);
    try {
      return await fn();
    } catch (e) {
      if (e instanceof A.AccountError && (e.code === "invalidLink" || e.code === "linkExpired")) linkThrottle.fail(key);
      throw e;
    }
  };

  const isHttps = (c: Context) => {
    if (opts.secureCookies === "always") return true;
    if (opts.secureCookies === "never") return false;
    const proto = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim();
    return proto === "https" || new URL(c.req.url).protocol === "https:";
  };
  const clientKey = (c: Context, username: unknown) => `${ipOf(c)}|${String(username ?? "").trim().toLowerCase()}`;
  const userKey = (username: unknown) => String(username ?? "").trim().toLowerCase();
  /** Before every password check of someone not signed in; returns the key failures count under. */
  const beforePassword = (c: Context, username: unknown) => {
    const key = clientKey(c, username);
    if (throttle.blocked(key) || userThrottle.blocked(userKey(username))) throw new A.AccountError("tooManyAttempts", 429);
    limit(attemptThrottle, ipOf(c));
    return key;
  };
  const guarded = async (c: Context<Env>, username: unknown, failCode: string, asToken: boolean, fn: () => Promise<A.Session>) => {
    const key = beforePassword(c, username);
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
        if (!appOrigins.has("*") && !appOrigins.has(origin) && !opts.isAppOrigin?.(origin)) return c.json({ error: "forbidden" }, 403);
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
    const open = c.req.path.startsWith("/api/auth/");
    const maxUnpacked = open ? MAX_AUTH_BODY : MAX_BODY;
    const raw = await readBody(c.req.raw, open ? MAX_AUTH_BODY : MAX_RAW_BODY);
    let text: string;
    if (c.req.header("content-encoding") === "gzip") {
      try {
        text = gunzipSync(raw, { maxOutputLength: maxUnpacked }).toString("utf8");
      } catch (e) {
        const big = (e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE";
        throw big ? new A.AccountError("tooLarge", 413) : new A.AccountError("badRequest");
      }
    } else text = raw.toString("utf8");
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
  /** The invitation mail for a new one-time code (createUser / resetAccess with invite). */
  const sendInvite = (c: Context<Env>, a: A.Access, langInput: unknown) => {
    if (!a.invitedTo) return;
    const lang = mailLang(langInput);
    const until = new Date(a.setupExpiresAt).toLocaleDateString(lang === "de" ? "de-DE" : "en-GB", { day: "numeric", month: "long", year: "numeric" });
    const url = `${link("setup")}?user=${encodeURIComponent(a.user.username)}&code=${encodeURIComponent(a.setupCode)}`;
    const inviter = c.get("auth").user.displayName;
    send(a.invitedTo, mails.invite(lang, { name: a.user.displayName, inviter, username: a.user.username, code: a.setupCode, url, server: publicUrl, until }));
  };
  const wantsInvite = (b: Record<string, unknown>) => {
    if (b.invite !== true) return false;
    if (!mailOn) throw new A.AccountError("mailDisabled", 403);
    return true;
  };

  // and what it offers: sign-up, "forgot password"
  app.get("/api/health", (c) =>
    c.json({
      ok: true,
      service: "biblez",
      api: 1,
      name: A.getSettings(db).name || null,
      tenant: opts.tenant ?? null,
      signup: signupOn(),
      passwordReset: mailOn,
      privacyUrl: signupOn() ? privacyUrl() : null,
      termsUrl: opts.termsUrl || null,
      // the main server of a multi-church setup: the address of each church
      // ("https://{tenant}.biblez.de"), e.g. for the page that deletes an account
      churchUrl: opts.churchUrl ?? null,
    }),
  );

  // Self sign-up. The answer is the same whether or not the address has an account already.
  app.post("/api/auth/signup", async (c) => {
    if (!signupOn()) throw new A.AccountError("signupDisabled", 403);
    const b = await body(c);
    if (opts.termsUrl && b.terms !== true) throw new A.AccountError("termsRequired");
    limit(signupThrottle, ipOf(c));
    // a field people never see: only bots fill it in. They get the usual answer, nothing happens
    if (b.subject) return c.json({ ok: true });
    checkSignupMail(b.email);
    const lang = mailLang(b.lang);
    const r = await A.signUp(db, b);
    const confirm = (l: A.EmailLink) =>
      send(l.email, mails.confirm(lang, { name: l.user.displayName, username: l.user.username, url: link("confirm", l.token), hours: A.VERIFY_HOURS }));
    countSignupMail(r.kind === "exists" ? r.email : r.link.email);
    if (r.kind === "exists") {
      const confirmed = r.users.filter((u) => u.status !== "unconfirmed").map((u) => u.username);
      if (confirmed.length) send(r.email, mails.exists(lang, { usernames: confirmed, forgotUrl: link("forgot") }));
      r.resend.forEach(confirm);
    } else confirm(r.link);
    return c.json({ ok: true });
  });

  // a new confirmation mail, for someone who knows the password
  app.post("/api/auth/resend", async (c) => {
    if (!mailOn) throw new A.AccountError("signupDisabled", 403);
    const b = await body(c);
    const key = beforePassword(c, b.username);
    limit(signupThrottle, ipOf(c));
    let l: A.EmailLink | null;
    try {
      l = await A.resendConfirmation(db, b.username, b.password);
    } catch (e) {
      if (e instanceof A.AccountError && e.code === "wrongCredentials") {
        throttle.fail(key);
        userThrottle.fail(userKey(b.username));
      }
      throw e;
    }
    if (l) countSignupMail(l.email);
    if (l) send(l.email, mails.confirm(mailLang(b.lang), { name: l.user.displayName, username: l.user.username, url: link("confirm", l.token), hours: A.VERIFY_HOURS }));
    return c.json({ ok: true });
  });

  // the link in the confirmation mail (opened in the dashboard, which posts the token)
  app.post("/api/auth/confirm", async (c) => {
    const b = await body(c);
    const u = await withLink(c, () => A.confirmEmail(db, b.token));
    return c.json({ user: { username: u.username, displayName: u.displayName } });
  });

  // "forgot password": always the same answer
  app.post("/api/auth/forgot", async (c) => {
    if (!mailOn) throw new A.AccountError("passwordResetDisabled", 403);
    const b = await body(c);
    const login = typeof b.login === "string" ? b.login.trim().toLowerCase() : "";
    limit(forgotThrottle, ipOf(c));
    limit(forgotLoginThrottle, login);
    const lang = mailLang(b.lang);
    for (const l of A.requestPasswordReset(db, login))
      send(l.email, mails.reset(lang, { name: l.user.displayName, username: l.user.username, url: link("reset", l.token), hours: A.RESET_HOURS }));
    return c.json({ ok: true });
  });

  // the link in the reset mail: new password, signed in right away
  app.post("/api/auth/reset", async (c) => {
    const b = await body(c);
    const s = await withLink(c, () => A.resetPassword(db, b.token, b.password, deviceName(c, b)));
    return giveSession(c, s, wantsToken(b));
  });

  app.post("/api/auth/login", async (c) => {
    const b = await body(c);
    return guarded(c, b.username, "wrongCredentials", wantsToken(b), () => A.login(db, b.username, b.password, deviceName(c, b)));
  });

  app.post("/api/auth/setup", async (c) => {
    const b = await body(c);
    return guarded(c, b.username, "wrongSetupCode", wantsToken(b), () => A.completeSetup(db, b.username, b.code, b.password, deviceName(c, b)));
  });

  // deleting one's own account (app, and the page linked from the app stores): checked like a
  // sign-in, so it is throttled the same way
  app.post("/api/auth/delete-account", async (c) => {
    const b = await body(c);
    const key = beforePassword(c, b.username);
    try {
      await A.deleteOwnAccount(db, b.username, b.password);
    } catch (e) {
      if (e instanceof A.AccountError && e.code === "wrongCredentials") {
        throttle.fail(key);
        userThrottle.fail(userKey(b.username));
      }
      throw e;
    }
    throttle.clear(key);
    return c.json({ ok: true });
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
    limit(attemptThrottle, `user|${actor.id}`);
    await A.changePassword(db, actor, b.current, b.next, tokenHash);
    return c.json({ ok: true });
  });

  // groups: admins all, leaders their own (groupadmins manage them, other leaders read only)
  app.get("/api/groups", (c) => c.json({ groups: A.listGroups(db, c.get("auth").actor) }));
  app.get("/api/groups/:id", (c) => c.json({ group: A.getGroup(db, c.get("auth").actor, c.req.param("id")) }));

  const actor = (c: Context<Env>) => c.get("auth").actor;

  // learning data: only the person's own, answers gzipped when the device accepts it
  app.use("/api/sync", compress({ encoding: "gzip" }));
  app.post("/api/sync", async (c) => c.json(S.sync(db, actor(c), await body(c), { maxBytes: storageBytes })));
  app.get("/api/sync", (c) => c.json(S.syncStatus(db, actor(c))));

  // impulses of the day of this church, for the app (?v=<version the app has>: list only when changed)
  app.get("/api/impulses", (c) => {
    const v = c.req.query("v");
    return c.json(I.appImpulses(db, v === undefined || v === "" ? undefined : Number(v)));
  });

  // ---------------------------------------------------------------- admin


  // settings of this server / church: admins only
  const settingsView = () => ({ ...A.getSettings(db), mail: mailOn, signupDefault: !!opts.signup, privacyUrlDefault: opts.privacyUrl ?? "" });
  app.get("/api/admin/settings", (c) => {
    if (actor(c).role !== "admin") throw new A.AccountError("forbidden", 403);
    return c.json(settingsView());
  });
  app.patch("/api/admin/settings", async (c) => {
    A.setSettings(db, actor(c), await body(c));
    return c.json(settingsView());
  });

  // impulses of the day: admins only
  app.get("/api/admin/impulses", (c) => c.json({ impulses: I.listImpulses(db, actor(c)) }));
  app.post("/api/admin/impulses", async (c) => c.json({ impulse: I.createImpulse(db, actor(c), await body(c)) }, 201));
  app.patch("/api/admin/impulses/:id", async (c) => c.json({ impulse: I.updateImpulse(db, actor(c), c.req.param("id"), await body(c)) }));
  app.delete("/api/admin/impulses/:id", (c) => {
    I.deleteImpulse(db, actor(c), c.req.param("id"));
    return c.json({ ok: true });
  });

  app.get("/api/admin/overview", (c) => c.json(A.overview(db, actor(c))));
  app.get("/api/admin/audit", (c) => c.json({ entries: A.auditLog(db, actor(c), Number(c.req.query("limit") ?? 100)) }));

  app.get("/api/admin/users", (c) =>
    c.json({ users: A.listUsers(db, actor(c), { q: c.req.query("q"), status: c.req.query("status"), group: c.req.query("group") }) }),
  );
  app.post("/api/admin/users", async (c) => {
    const b = await body(c);
    const a = A.createUser(db, actor(c), b, wantsInvite(b));
    sendInvite(c, a, b.lang);
    return c.json(a, 201);
  });
  app.get("/api/admin/users/:id", (c) => c.json({ user: A.getUser(db, actor(c), c.req.param("id")) }));
  app.patch("/api/admin/users/:id", async (c) => c.json({ user: A.updateUser(db, actor(c), c.req.param("id"), await body(c)) }));
  app.post("/api/admin/users/:id/reset", async (c) => {
    const b = await body(c);
    const a = A.resetAccess(db, actor(c), c.req.param("id"), wantsInvite(b));
    sendInvite(c, a, b.lang);
    return c.json(a);
  });
  app.post("/api/admin/users/:id/disable", (c) => c.json({ user: A.setDisabled(db, actor(c), c.req.param("id"), true) }));
  app.post("/api/admin/users/:id/confirm", (c) => c.json({ user: A.confirmSignup(db, actor(c), c.req.param("id")) }));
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
