// BibleZ account server: JSON API under /api, admin dashboard under /admin.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Context } from "hono";
import { bootstrapAdmin } from "./accounts";
import { APP_ORIGINS, createApp } from "./app";
import { config } from "./config";
import { openDb } from "./db";
import { createMailer } from "./mail";

const db = openDb(config.db);
const mailer = createMailer(config.smtpUrl, config.mailFrom || "BibleZ <biblez@localhost>");
if (config.signup && (!mailer || !config.publicUrl))
  console.warn("BIBLEZ_SIGNUP is on, but sign-up needs BIBLEZ_SMTP_URL and BIBLEZ_PUBLIC_URL: sign-up stays off.");
if (mailer && !config.publicUrl) console.warn("BIBLEZ_SMTP_URL is set, but BIBLEZ_PUBLIC_URL is missing: no e-mails with links (sign-up, password reset).");
const app = createApp(db, {
  secureCookies: config.secureCookies,
  appOrigins: [...APP_ORIGINS, ...config.appOrigins],
  mailer,
  publicUrl: config.publicUrl,
  signup: config.signup,
  privacyUrl: config.privacyUrl,
});

if (config.adminDir) {
  const index = readFileSync(join(config.adminDir, "index.html"), "utf8");
  app.get("/", (c) => c.redirect("/admin/"));
  app.get("/admin", (c) => c.redirect("/admin/"));
  app.use(
    "/admin/assets/*",
    serveStatic({ root: config.adminDir, rewriteRequestPath: (p) => p.replace(/^\/admin/, ""), onFound: (_p, c) => c.header("Cache-Control", "public, max-age=31536000, immutable") }),
  );
  // the app shell is never cached, so a new deployment shows up at once (hash routing:
  // every path under /admin that is no file gets it too)
  const shell = (c: Context) => {
    c.header("Cache-Control", "no-cache");
    return c.html(index);
  };
  app.get("/admin/", shell);
  app.get("/admin/index.html", shell);
  app.use("/admin/*", serveStatic({ root: config.adminDir, rewriteRequestPath: (p) => p.replace(/^\/admin/, "") }));
  app.get("/admin/*", shell);
}

const boot = bootstrapAdmin(db, config.adminUser);
if (boot) {
  const until = new Date(boot.setupExpiresAt).toISOString().slice(0, 10);
  console.log(
    [
      "",
      "────────────────────────────────────────────────────────",
      " BibleZ: erstes Admin-Konto angelegt / first admin created",
      `   Benutzername / user name:      ${boot.username}`,
      `   Einrichtungscode / setup code: ${boot.setupCode}`,
      `   gültig bis / valid until:      ${until}`,
      " Öffne /admin/ → „Konto einrichten“ / “Set up account”.",
      "────────────────────────────────────────────────────────",
      "",
    ].join("\n"),
  );
}

serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`BibleZ server on http://${config.host}:${info.port} (db: ${config.db}${config.adminDir ? `, dashboard: ${config.adminDir}` : ", no dashboard build"})`);
});

for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    db.close();
    process.exit(0);
  });
