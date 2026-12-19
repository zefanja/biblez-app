// Several churches on one server: every church ("tenant") has its own address, e.g.
// https://gemeinde-a.biblez.de, and its own SQLite file in BIBLEZ_TENANTS_DIR (gemeinde-a.db).
// The host of a request picks the file; everything else (dashboard, accounts, groups, sync) is the
// ordinary single-church server on that file. Data of different churches never share a file.
// A church only exists once its file was created (cli.js create-tenant): an unknown host never
// creates one.
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { MiddlewareHandler } from "hono";
import { createUser, getSettings, setSettings, type Access } from "./accounts";
import { createApp, type AppOptions } from "./app";
import { openDb, type Db } from "./db";

/** Short name of a church: the first label of its host. */
export const TENANT_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
/** Names that look like a service of the server itself, not like a church. */
export const RESERVED = new Set(["app", "www", "admin", "api", "mail", "smtp", "imap", "static", "cdn", "assets", "biblez", "dashboard", "status"]);

export class TenantError extends Error {}

export interface TenantInfo {
  slug: string;
  name: string;
  url: string;
  people: number;
}

/** "https://{tenant}.biblez.de" → matcher for hosts and the address of each church. */
export function parseTenantUrl(template: string): { url: (slug: string) => string; slugOf: (host: string) => string | null; isOrigin: (origin: string) => boolean } {
  const t = template.trim().replace(/\/+$/, "");
  let u: URL;
  try {
    u = new URL(t.replace("{tenant}", "x"));
  } catch {
    throw new TenantError(`BIBLEZ_TENANT_URL is no URL: ${template}`);
  }
  const m = /^(https?):\/\/([^/]*)$/i.exec(t);
  if (!m || !m[2]!.includes("{tenant}") || u.pathname !== "/") throw new TenantError(`BIBLEZ_TENANT_URL needs {tenant} in the host and no path, e.g. https://{tenant}.biblez.de (got ${template})`);
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const [before, after] = m[2]!.toLowerCase().split("{tenant}") as [string, string];
  const hostRe = new RegExp(`^${escape(before)}([a-z0-9-]+)${escape(after)}$`);
  const slugOf = (host: string) => {
    const slug = hostRe.exec(host.trim().toLowerCase())?.[1];
    return slug && TENANT_RE.test(slug) && !RESERVED.has(slug) ? slug : null;
  };
  return {
    url: (slug) => t.replace("{tenant}", slug),
    slugOf,
    isOrigin: (origin) => {
      try {
        const o = new URL(origin);
        return o.protocol === `${m[1]!.toLowerCase()}:` && slugOf(o.host) !== null;
      } catch {
        return false;
      }
    },
  };
}

export interface TenantsOptions {
  dir: string;
  /** e.g. "https://{tenant}.biblez.de" */
  urlTemplate: string;
  /** shared by all churches (mailer, cookies, origins, defaults for sign-up and privacy link) */
  app: Omit<AppOptions, "publicUrl" | "tenant">;
}

/** The churches of a multi-church server; their databases are opened on the first request. */
export class Tenants {
  private open = new Map<string, { db: Db; app: ReturnType<typeof createApp> }>();
  readonly url: (slug: string) => string;
  readonly slugOf: (host: string) => string | null;
  readonly isOrigin: (origin: string) => boolean;

  constructor(private opts: TenantsOptions) {
    ({ url: this.url, slugOf: this.slugOf, isOrigin: this.isOrigin } = parseTenantUrl(opts.urlTemplate));
    mkdirSync(opts.dir, { recursive: true });
  }

  private file(slug: string) {
    return join(this.opts.dir, `${slug}.db`);
  }

  exists(slug: string): boolean {
    return TENANT_RE.test(slug) && !RESERVED.has(slug) && existsSync(this.file(slug));
  }

  /** The church's API, or null if there is no such church. */
  get(slug: string): ReturnType<typeof createApp> | null {
    const hit = this.open.get(slug);
    if (hit) return hit.app;
    if (!this.exists(slug)) return null;
    const db = openDb(this.file(slug));
    const { isAppOrigin, ...rest } = this.opts.app;
    const app = createApp(db, {
      ...rest,
      publicUrl: this.url(slug),
      tenant: slug,
      // the web app of the main server and of every other church may call this one
      isAppOrigin: (o) => this.isOrigin(o) || !!isAppOrigin?.(o),
    });
    this.open.set(slug, { db, app });
    return app;
  }

  /** New church with its first admin; returns the one-time code (or the invitation, with an address). */
  create(slug: string, name: string, admin: { username?: string; displayName?: string; email?: string } = {}): { url: string; access: Access } {
    if (!TENANT_RE.test(slug)) throw new TenantError(`"${slug}": 1–40 characters, a–z, 0–9 and "-" (not at the start or end)`);
    if (RESERVED.has(slug)) throw new TenantError(`"${slug}" is reserved`);
    if (existsSync(this.file(slug))) throw new TenantError(`"${slug}" exists already`);
    const db = openDb(this.file(slug));
    try {
      setSettings(db, null, { name });
      const access = createUser(db, null, { username: admin.username ?? "admin", displayName: admin.displayName ?? "Administrator", email: admin.email, role: "admin" }, !!admin.email);
      return { url: this.url(slug), access };
    } finally {
      db.close();
    }
  }

  list(): TenantInfo[] {
    return readdirSync(this.opts.dir)
      .map((f) => /^(.+)\.db$/.exec(f)?.[1])
      .filter((s): s is string => !!s && this.exists(s))
      .sort()
      .map((slug) => {
        const db = this.open.get(slug)?.db ?? openDb(this.file(slug));
        try {
          const people = (db.prepare("SELECT COUNT(*) AS n FROM user").get() as { n: number }).n;
          return { slug, name: getSettings(db).name, url: this.url(slug), people };
        } finally {
          if (!this.open.has(slug)) db.close();
        }
      });
  }

  /** The database of a church, for the command line (close it afterwards). */
  openDb(slug: string): Db {
    if (!this.exists(slug)) throw new TenantError(`no church "${slug}"`);
    return openDb(this.file(slug));
  }

  close() {
    for (const { db } of this.open.values()) db.close();
    this.open.clear();
  }
}

/**
 * Sends API requests on a church's host to that church; other hosts (the main server) go on.
 * A church host whose church does not exist gets 404 "unknownTenant".
 */
export function routeTenants(tenants: Tenants): MiddlewareHandler {
  return async (c, next) => {
    const slug = tenants.slugOf(c.req.header("x-forwarded-host") ?? c.req.header("host") ?? "");
    if (slug === null) return next();
    const app = tenants.get(slug);
    if (!app) return c.json({ error: "unknownTenant" }, 404, { "Cache-Control": "no-store" });
    return app.fetch(c.req.raw, c.env);
  };
}
