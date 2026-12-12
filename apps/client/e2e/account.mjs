// E2E: the optional account in the app. The app (vite preview) and the account server run
// on different ports, like the native apps (other origin → bearer token + CORS).
// Usage: pnpm --filter @biblez/client build && pnpm --filter @biblez/server build && node apps/client/e2e/account.mjs [screenshotDir]
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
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
const freePort = () =>
  new Promise((resolve) => {
    const srv = createServer().listen(0, () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
const appPort = await freePort();
const apiPort = await freePort();
const appUrl = `http://localhost:${appPort}`;
const api = `http://localhost:${apiPort}`;
const dataDir = mkdtempSync(join(tmpdir(), "biblez-account-e2e-"));

const server = spawn("node", ["--no-warnings", join(root, "apps/server/dist/main.js")], {
  env: { ...process.env, PORT: String(apiPort), HOST: "127.0.0.1", BIBLEZ_DB: join(dataDir, "biblez.db"), BIBLEZ_APP_ORIGINS: appUrl, BIBLEZ_ADMIN_DIR: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
let out = "";
server.stdout.on("data", (d) => (out += d));
server.stderr.on("data", (d) => process.stderr.write(d));
const preview = spawn("npx", ["vite", "preview", "--port", String(appPort), "--strictPort"], {
  stdio: "pipe",
  detached: true,
  cwd: fileURLToPath(new URL("..", import.meta.url)),
});
for (let i = 0; ; i++) {
  let ok = /on http/.test(out);
  try {
    ok = ok && (await fetch(`${appUrl}/`)).ok;
  } catch {
    ok = false;
  }
  if (ok) break;
  if (i > 150) throw new Error(`servers did not start:\n${out}`);
  await new Promise((r) => setTimeout(r, 200));
}

// admin via the API (like the dashboard would): set up, create Lena
const json = async (path, body, token) => {
  const res = await fetch(`${api}/api${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
};
const adminCode = out.match(/([A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4})/)[1];
const admin = (await json("/auth/setup", { username: "admin", code: adminCode, password: "admin-passwort", client: "app" })).token;
const lena = await json("/admin/users", { username: "lena", displayName: "Lena Müller" }, admin);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "de-DE" });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
// expected: the wrong-password answer (401) and the probe of the app's own origin
page.on("console", (m) => m.type() === "error" && !/status of (401|404)/.test(m.text()) && errors.push(m.text()));
page.on("dialog", (d) => d.accept());
const shot = async (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
const step = (msg) => console.log("✓", msg);
const reload = async () => {
  await page.evaluate(() => window.biblezFlush?.());
  await page.reload();
};
const card = () => page.locator(".account-card");

try {
  await page.goto(`${appUrl}/#/settings`);
  await card().getByRole("link", { name: "Anmelden" }).waitFor();
  await page.getByText("Keine Daten verlassen dein Gerät.").waitFor();
  await shot("a1-settings-no-account");
  step("settings: account is optional, learning needs none");

  await card().getByRole("link", { name: "Anmelden" }).click();
  await page.getByRole("heading", { name: "Anmelden" }).waitFor();
  // the app's own origin is no BibleZ server → the address field is shown
  const serverField = page.getByLabel("Server");
  await serverField.waitFor();
  await serverField.fill(appUrl);
  await page.getByLabel("Benutzername").fill("lena");
  await page.getByLabel("Passwort").fill("egal-egal");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await page.getByText("Unter dieser Adresse läuft kein BibleZ-Server.").waitFor();
  step("wrong server address is recognised");

  await serverField.fill(api);
  await page.getByRole("button", { name: "Ich habe einen Einrichtungscode" }).click();
  await page.getByRole("heading", { name: "Konto einrichten" }).waitFor();
  await page.getByLabel("Einrichtungscode").fill(lena.setupCode.toLowerCase());
  await page.getByLabel("Neues Passwort").fill("lena-passwort");
  await page.getByLabel("Passwort wiederholen").fill("lena-passwort");
  await shot("a2-setup");
  await page.getByRole("button", { name: "Konto einrichten" }).click();
  await page.getByText("Angemeldet als Lena Müller").first().waitFor();
  await card().getByText(`@lena · localhost:${apiPort}`).waitFor();
  await page.getByText("Deine Lerndaten bleiben auf deinem Gerät.").waitFor();
  await shot("a3-signed-in");
  step("account set up in the app with the one-time code (cross-origin, bearer token)");

  await reload();
  await card().getByTestId("account-name").waitFor();
  step("still signed in after a reload");

  // the church resets Lena's access → the app notices on the next start
  const reset = await json(`/admin/users/${lena.user.id}/reset`, {}, admin);
  await reload();
  await page.getByText("Du wurdest abgemeldet").waitFor();
  await shot("a4-ended");
  await page.getByRole("button", { name: "Verstanden" }).click();
  step("access reset on the server → signed out with a notice, data kept");

  await card().getByRole("link", { name: "Anmelden" }).click();
  await page.getByRole("heading", { name: "Anmelden" }).waitFor();
  // server and user name are remembered
  await page.getByText(`localhost:${apiPort}`).waitFor();
  if ((await page.getByLabel("Benutzername").inputValue()) !== "lena") throw new Error("user name not remembered");
  await page.getByLabel("Passwort").fill("lena-passwort");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await page.getByText("Benutzername oder Passwort stimmt nicht.").waitFor();
  await page.getByRole("button", { name: "Ich habe einen Einrichtungscode" }).click();
  await page.getByLabel("Einrichtungscode").fill(reset.setupCode);
  await page.getByLabel("Neues Passwort").fill("lena-neu-123");
  await page.getByLabel("Passwort wiederholen").fill("lena-neu-123");
  await page.getByRole("button", { name: "Konto einrichten" }).click();
  await card().getByTestId("account-name").waitFor();
  step("old password refused, new code works; server and user name remembered");

  await card().getByRole("button", { name: "Abmelden" }).click();
  await page.getByText("Abgemeldet. Deine Lerndaten sind noch da.").waitFor();
  await card().getByRole("link", { name: "Anmelden" }).waitFor();
  await reload();
  await card().getByRole("link", { name: "Anmelden" }).waitFor();
  step("sign out");

  // a password sign-in after signing out
  await card().getByRole("link", { name: "Anmelden" }).click();
  await page.getByLabel("Passwort").fill("lena-neu-123");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await card().getByTestId("account-name").waitFor();
  step("sign in with user name and password");

  if (errors.length) throw new Error("console errors:\n" + errors.join("\n"));
  console.log("\nACCOUNT E2E PASS");
} catch (e) {
  await shot("a-failure").catch(() => {});
  console.error("\nACCOUNT E2E FAIL:", e.message, errors.length ? "\n" + errors.join("\n") : "");
  process.exitCode = 1;
} finally {
  await browser.close();
  server.kill();
  try {
    process.kill(-preview.pid, "SIGTERM");
  } catch {}
  rmSync(dataDir, { recursive: true, force: true });
}
