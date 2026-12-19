// Static files served by the account server itself: the dashboard under /admin and, where no
// nginx sits in front (Uberspace, see docs/UBERSPACE.md), the web app under /. The headers
// follow docker/nginx.conf, so both setups behave the same.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { compress } from "hono/compress";

const IMMUTABLE = "public, max-age=31536000, immutable";

/**
 * serveStatic with extra headers on a found file. (Its own onFound runs after the response is
 * built, so headers set there get lost.)
 */
function files(root: string, headers: Record<string, string> = {}, rewriteRequestPath?: (p: string) => string): MiddlewareHandler {
  const serve = serveStatic({ root, rewriteRequestPath });
  return async (c, next) => {
    // a Response when the file exists; otherwise it has called next()
    const res = await serve(c, next);
    if (res instanceof Response) for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
    return res;
  };
}

/** The dashboard (apps/admin/dist) under /admin/. Without the web app, / leads there. */
export function mountAdmin(app: Hono<any>, adminDir: string, opts: { redirectRoot: boolean }) {
  const index = readFileSync(join(adminDir, "index.html"), "utf8");
  if (opts.redirectRoot) app.get("/", (c) => c.redirect("/admin/"));
  app.get("/admin", (c) => c.redirect("/admin/"));
  // short addresses for the page that deletes an account (linked from the app stores)
  for (const p of ["/delete-account", "/konto-loeschen"]) app.get(p, (c) => c.redirect("/admin/#/delete-account"));
  const unprefix = (p: string) => p.replace(/^\/admin/, "");
  app.use("/admin/assets/*", files(adminDir, { "Cache-Control": IMMUTABLE }, unprefix));
  // the app shell is never cached, so a new deployment shows up at once (hash routing:
  // every path under /admin that is no file gets it too)
  const shell = (c: Context) => {
    c.header("Cache-Control", "no-cache");
    return c.html(index);
  };
  app.get("/admin/", shell);
  app.get("/admin/index.html", shell);
  app.use("/admin/*", files(adminDir, {}, unprefix));
  app.get("/admin/*", shell);
}

/**
 * The web app (apps/client/dist) under /. Mount it after the API and the dashboard: it answers
 * every other GET (hash routing: unknown paths get the app shell).
 */
export function mountWeb(app: Hono<any>, webDir: string) {
  const index = readFileSync(join(webDir, "index.html"), "utf8");
  const isApi = (path: string) => /^\/(api|admin)(\/|$)/.test(path);
  app.use("*", async (c, next) => {
    await next();
    if (isApi(c.req.path)) return;
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Frame-Options", "DENY");
    c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  });
  // Bible texts and assets are large JSON/JS files; the API compresses its own sync answers
  const zip = compress({ encoding: "gzip" });
  app.use("*", async (c, next) => (isApi(c.req.path) ? next() : zip(c, next)));

  const shell = (c: Context) => {
    c.header("Cache-Control", "no-cache");
    return c.html(index);
  };
  app.get("/", shell);
  app.get("/index.html", shell);
  // file names contain a content hash: cache for a year
  app.use("/assets/*", files(webDir, { "Cache-Control": IMMUTABLE }));
  // Bible texts change only with a new release of the data
  app.use("/bibles/*", files(webDir, { "Cache-Control": "public, max-age=86400" }));
  app.use("/manifest.webmanifest", files(webDir, { "Content-Type": "application/manifest+json", "Cache-Control": "no-cache" }));
  const rest = files(webDir);
  app.use("*", async (c, next) => (isApi(c.req.path) ? next() : rest(c, next)));
  app.get("*", (c) => (isApi(c.req.path) ? c.notFound() : shell(c)));
}
