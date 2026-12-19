// End-to-end test of several churches on one server: the built server with BIBLEZ_TENANTS_DIR and
// BIBLEZ_TENANT_URL=http://{tenant}.localhost:<port> (Chromium resolves *.localhost to this
// machine). Churches are created with the command line; each has its own dashboard and data.
// Usage: pnpm --filter @biblez/server build && pnpm --filter @biblez/admin build && node apps/admin/e2e/tenants.mjs [screenshotDir]
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const root = fileURLToPath(new URL("../../..", import.meta.url));
const dataDir = mkdtempSync(join(tmpdir(), "biblez-tenants-e2e-"));
const port = await new Promise((resolve) => {
  const srv = createServer().listen(0, () => {
    const p = srv.address().port;
    srv.close(() => resolve(p));
  });
});
const url = (slug) => `http://${slug}.localhost:${port}`;
const env = {
  ...process.env,
  PORT: String(port),
  HOST: "127.0.0.1",
  BIBLEZ_DB: join(dataDir, "main.db"),
  BIBLEZ_ADMIN_DIR: join(root, "apps/admin/dist"),
  BIBLEZ_TENANTS_DIR: join(dataDir, "tenants"),
  BIBLEZ_TENANT_URL: `http://{tenant}.localhost:${port}`,
  BIBLEZ_SMTP_URL: "log",
  BIBLEZ_PUBLIC_URL: `http://localhost:${port}`,
};
const cli = (...args) => execFileSync("node", ["--no-warnings", join(root, "apps/server/dist/cli.js"), ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const linkFrom = (out) => {
  const m = out.match(/Link zum Einrichten: (\S+)/);
  if (!m) throw new Error(`no setup link in:\n${out}`);
  return m[1];
};

const server = spawn("node", ["--no-warnings", join(root, "apps/server/dist/main.js")], { env, stdio: ["ignore", "pipe", "pipe"] });
let out = "";
server.stdout.on("data", (d) => (out += d));
server.stderr.on("data", (d) => process.stderr.write(d));
for (let i = 0; !/on http/.test(out); i++) {
  if (i > 100) throw new Error(`server did not start:\n${out}`);
  await new Promise((r) => setTimeout(r, 100));
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: "de-DE" });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
// expected: the unknown church (404) and wrong sign-ins (401)
page.on("console", (m) => m.type() === "error" && !/status of (401|404)/.test(m.text()) && errors.push(m.text()));
const shot = async (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
const step = (msg) => console.log("✓", msg);

/** Sets up the first admin of a church with the link from the command line. */
async function setUp(link, password) {
  await page.goto(link);
  await page.getByRole("heading", { name: "Konto einrichten" }).waitFor();
  await page.getByLabel("Neues Passwort").fill(password);
  await page.getByLabel("Passwort wiederholen").fill(password);
  await page.getByRole("button", { name: "Konto einrichten" }).click();
  await page.getByRole("heading", { name: "Übersicht" }).waitFor();
}

try {
  // ------------------------------------------------------------ churches from the command line
  const a = cli("create-tenant", "gemeinde-a", "Gemeinde", "Am", "See");
  const b = cli("create-tenant", "jugend-b", "Jugend B", "--admin", "bea");
  if (!a.includes(`${url("gemeinde-a")}/admin/`)) throw new Error(`no dashboard address:\n${a}`);
  let refused = "";
  try {
    cli("create-tenant", "gemeinde-a", "Noch mal");
  } catch (e) {
    refused = String(e.stderr);
  }
  if (!/exists/.test(refused)) throw new Error("an existing church was not refused");
  const list = cli("tenants");
  if (!/gemeinde-a .*Gemeinde Am See/.test(list) || !/jugend-b .*Jugend B/.test(list)) throw new Error(`tenants:\n${list}`);
  step("create-tenant: own database, first admin with a setup link; tenants lists them");

  // ------------------------------------------------------------ church A
  await setUp(linkFrom(a), "admin-a-passwort");
  await page.getByTestId("church-name").getByText("Gemeinde Am See").waitFor();
  await page.getByRole("link", { name: "Personen", exact: true }).click();
  await page.getByRole("button", { name: "Person anlegen" }).click();
  await page.locator("dialog[open]").getByLabel("Name", { exact: true }).fill("Anna Aus A");
  await page.locator("dialog[open]").getByRole("button", { name: "Anlegen" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Fertig" }).click();
  await page.getByRole("link", { name: "Anna Aus A" }).waitFor();
  step("church A: own dashboard with its name, a person created");

  // settings: name and self sign-up, then the sign-in page shows both
  await page.getByRole("link", { name: "Einstellungen" }).click();
  await page.getByLabel("Name der Gemeinde").fill("Ev. Gemeinde Am See");
  await page.getByLabel("Selbstregistrierung erlauben").check();
  await shot("t1-settings");
  await page.getByRole("button", { name: "Speichern" }).click();
  await page.getByTestId("church-name").getByText("Ev. Gemeinde Am See").waitFor();
  await page.getByRole("button", { name: "Abmelden" }).click();
  await page.getByRole("heading", { name: "Anmelden" }).waitFor();
  await page.getByTestId("church-name").getByText("Ev. Gemeinde Am See").waitFor();
  await page.getByRole("link", { name: "Neues Konto erstellen" }).waitFor();
  await shot("t2-signin-a");
  step("church A: settings (name, sign-up) take effect on its sign-in page");

  // ------------------------------------------------------------ church B: separate
  await setUp(linkFrom(b), "admin-b-passwort");
  await page.getByTestId("church-name").getByText("Jugend B").waitFor();
  await page.getByRole("link", { name: "Personen", exact: true }).click();
  await page.getByRole("link", { name: "Administrator" }).waitFor();
  if (await page.getByRole("link", { name: "Anna Aus A" }).count()) throw new Error("church B sees a person of church A");
  await page.getByRole("button", { name: "Abmelden" }).click();
  await page.getByRole("heading", { name: "Anmelden" }).waitFor();
  if (await page.getByRole("link", { name: "Neues Konto erstellen" }).count()) throw new Error("sign-up of church A shows in church B");
  // church A's admin cannot sign in at church B
  await page.getByLabel("Benutzername").fill("admin");
  await page.getByLabel("Passwort").fill("admin-a-passwort");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await page.getByText("Benutzername oder Passwort stimmt nicht.").waitFor();
  step("church B: own people, settings and passwords");

  // ------------------------------------------------------------ unknown church, main server
  await page.goto(`${url("gibtsnicht")}/admin/`);
  await page.getByRole("heading", { name: "Anmelden" }).waitFor();
  await page.getByLabel("Benutzername").fill("admin");
  await page.getByLabel("Passwort").fill("egal-egal");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await page.getByText("Unter dieser Adresse gibt es keine Gemeinde.").waitFor();
  if (readdirSync(join(dataDir, "tenants")).some((f) => f.startsWith("gibtsnicht"))) throw new Error("an unknown host created a database");
  const health = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
  if (health.service !== "biblez" || health.tenant !== null) throw new Error(`main server: ${JSON.stringify(health)}`);
  step("unknown church: clear message, no database; the main server answers as before");

  // the page linked from the app stores sits on the main server and leads to the church's own
  await page.goto(`http://localhost:${port}/konto-loeschen`);
  await page.getByRole("heading", { name: "BibleZ-Konto löschen" }).waitFor();
  await page.getByLabel("Adresse deiner Gemeinde").fill("nicht gültig!");
  await page.getByRole("button", { name: "Zur Seite meiner Gemeinde" }).click();
  await page.getByText("Das ist keine Adresse einer Gemeinde auf diesem Server.").waitFor();
  await page.getByLabel("Adresse deiner Gemeinde").fill(`gemeinde-a.localhost:${port}`);
  await page.getByRole("button", { name: "Zur Seite meiner Gemeinde" }).click();
  await page.waitForURL(`${url("gemeinde-a")}/admin/#/delete-account`);
  await page.getByTestId("church-name").getByText("Ev. Gemeinde Am See").waitFor();
  if (await page.getByLabel("Adresse deiner Gemeinde").count()) throw new Error("a church's page asks for a church");
  step("delete-account page: the main server leads to the church's own page");

  // ------------------------------------------------------------ command line per church
  const users = cli("--tenant", "gemeinde-a", "list");
  if (!/anna\.aus\.a/.test(users) || /bea/.test(users)) throw new Error(`list of church A:\n${users}`);
  const reset = cli("--tenant", "jugend-b", "reset", "bea");
  if (!reset.includes(`${url("jugend-b")}/admin/#/setup?user=bea&code=`)) throw new Error(`reset:\n${reset}`);
  step("--tenant: list and reset per church");

  if (errors.length) throw new Error(`browser errors:\n${errors.join("\n")}`);
  console.log("tenants e2e: all good");
} catch (e) {
  await shot("t-error").catch(() => {});
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.kill();
  rmSync(dataDir, { recursive: true, force: true });
}
