// BibleZ account server: JSON API under /api, admin dashboard under /admin,
// optionally the web app under / (BIBLEZ_WEB_DIR, for hosting without nginx).
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { bootstrapAdmin } from "./accounts";
import { APP_ORIGINS, createApp } from "./app";
import { config } from "./config";
import { openDb } from "./db";
import { signupTotalThrottle } from "./limits";
import { createMailer } from "./mail";
import { routeTenants, Tenants } from "./tenants";
import { mountAdmin, mountWeb } from "./web";

const db = openDb(config.db);
const mailer = createMailer(config.smtpUrl, config.mailFrom || "BibleZ <biblez@localhost>");
if (config.signup && (!mailer || !config.publicUrl))
  console.warn("BIBLEZ_SIGNUP is on, but sign-up needs BIBLEZ_SMTP_URL and BIBLEZ_PUBLIC_URL: sign-up stays off.");
if (mailer && !config.publicUrl) console.warn("BIBLEZ_SMTP_URL is set, but BIBLEZ_PUBLIC_URL is missing: no e-mails with links (sign-up, password reset).");
const shared = {
  secureCookies: config.secureCookies,
  appOrigins: [...APP_ORIGINS, ...config.appOrigins],
  mailer,
  signup: config.signup,
  privacyUrl: config.privacyUrl,
  termsUrl: config.termsUrl,
  ipHeader: config.ipHeader,
  signupTotal: signupTotalThrottle(),
  storageBytes: config.storageMb * 1024 * 1024,
};

// several churches, each on its own address with its own database (docs: "Mehrere Gemeinden")
if (!!config.tenantsDir !== !!config.tenantUrl) throw new Error("BIBLEZ_TENANTS_DIR and BIBLEZ_TENANT_URL go together");
const tenants = config.tenantsDir ? new Tenants({ dir: config.tenantsDir, urlTemplate: config.tenantUrl, app: shared }) : null;

const app = createApp(db, { ...shared, publicUrl: config.publicUrl, isAppOrigin: tenants?.isOrigin, churchUrl: tenants ? config.tenantUrl : undefined });

if (config.adminDir) mountAdmin(app, config.adminDir, { redirectRoot: !config.webDir });
if (config.webDir) mountWeb(app, config.webDir);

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

// API requests on a church's address go to that church; everything else (the main server's API,
// dashboard and web app, which are the same files for every church) to the main server
const root = new Hono();
if (tenants) root.use("/api/*", routeTenants(tenants));
root.all("*", (c) => app.fetch(c.req.raw, c.env));

serve({ fetch: root.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`BibleZ server on http://${config.host}:${info.port} (db: ${config.db}${config.adminDir ? `, dashboard: ${config.adminDir}` : ", no dashboard build"}${config.webDir ? `, web app: ${config.webDir}` : ""}${tenants ? `, churches: ${config.tenantUrl} in ${config.tenantsDir}` : ""})`);
});

for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    db.close();
    tenants?.close();
    process.exit(0);
  });
