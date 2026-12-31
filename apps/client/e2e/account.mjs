// E2E: the optional account in the app, and the sync of the learning data between two devices. The app (vite preview) and the account server run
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
  env: { ...process.env, PORT: String(apiPort), HOST: "127.0.0.1", BIBLEZ_DB: join(dataDir, "biblez.db"), BIBLEZ_APP_ORIGINS: appUrl, BIBLEZ_ADMIN_DIR: "",
    // self sign-up on; e-mails go to the log, where the test picks up the links
    BIBLEZ_SIGNUP: "on", BIBLEZ_SMTP_URL: "log", BIBLEZ_PUBLIC_URL: api },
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
// expected: the wrong-password answer (401), "not confirmed yet" (403) and the probe of the app's own origin
page.on("console", (m) => m.type() === "error" && !/status of (401|403|404)/.test(m.text()) && errors.push(m.text()));
page.on("dialog", (d) => d.accept());
const shot = async (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
const step = (msg) => console.log("✓", msg);
const reload = async () => {
  await page.evaluate(() => window.biblezFlush?.());
  await page.reload();
};
const card = () => page.locator(".account-card");

const addText = async (p, title, text) => {
  await p.goto(`${appUrl}/#/add`);
  await p.getByRole("button", { name: "Text einfügen" }).click();
  await p.getByLabel("Titel").fill(title);
  await p.getByLabel("Dein Text").fill(text);
  await p.getByRole("button", { name: "Hinzufügen", exact: true }).click();
  await p.locator(".chunk-list").waitFor();
};
const titles = async (p) => {
  await p.goto(`${appUrl}/#/verses`);
  await p.getByRole("heading", { name: "Meine Verse" }).waitFor();
  await p.waitForTimeout(200);
  return (await p.locator("a[href^='#/verse/'] > .stack > :first-child").allTextContents()).map((x) => x.trim()).sort();
};
/** Presses "Jetzt abgleichen" and returns what went over the wire. */
const syncByHand = async (p) => {
  await p.goto(`${appUrl}/#/settings`);
  const [req] = await Promise.all([
    p.waitForRequest((r) => r.url().endsWith("/api/sync") && r.method() === "POST"),
    p.locator(".account-card").getByRole("button", { name: "Jetzt abgleichen" }).click(),
  ]);
  const res = await req.response();
  const sent = JSON.parse(req.postData() ?? "{}");
  const got = await res.json();
  await p.locator(".account-card").getByTestId("sync-status").getByText(/^Abgeglichen: /).waitFor();
  return { sent: sent.changes ?? [], got: got.changes ?? [] };
};

try {
  await page.goto(`${appUrl}/#/settings`);
  await card().getByRole("link", { name: "Anmelden" }).waitFor();
  await page.getByText("Keine Daten verlassen dein Gerät.").waitFor();
  await shot("a1-settings-no-account");
  step("settings: account is optional, learning needs none");

  await addText(page, "Psalm 121,1–2", "1 Ich hebe meine Augen auf zu den Bergen. Woher kommt mir Hilfe? 2 Meine Hilfe kommt vom HERRN, der Himmel und Erde gemacht hat.");
  await page.goto(`${appUrl}/#/settings`);
  await card().getByRole("link", { name: "Anmelden" }).waitFor();
  step("a collection learned without an account");

  await card().getByRole("link", { name: "Anmelden" }).click();
  await page.getByRole("heading", { name: "Anmelden" }).waitFor();
  // the default server, with the option to enter one's own
  await page.getByText("app.biblez.de").waitFor();
  await page.getByRole("button", { name: "Eigenen Server eintragen" }).click();
  const serverField = page.getByLabel("Server");
  await serverField.waitFor();
  if ((await serverField.inputValue()) !== "") throw new Error("own server field should start empty");
  await page.getByRole("button", { name: "Standardserver verwenden (app.biblez.de)" }).click();
  await page.getByText("app.biblez.de").waitFor();
  await page.getByRole("button", { name: "Eigenen Server eintragen" }).click();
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
  await page.getByText(/Deine Lerndaten werden mit dem BibleZ-Server \S+ abgeglichen/).waitFor();
  await card().getByTestId("sync-status").getByText(/^Abgeglichen: /).waitFor();
  if (shots) await card().screenshot({ path: `${shots}/a3-signed-in.png` });
  step("account set up in the app with the one-time code (cross-origin, bearer token); data uploaded");

  // second device with its own verses: signing in asks how to combine them
  const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "de-DE" });
  const pageB = await ctxB.newPage();
  pageB.on("pageerror", (e) => errors.push("B: " + String(e)));
  pageB.on("console", (m) => m.type() === "error" && !/status of 404/.test(m.text()) && errors.push("B: " + m.text()));
  pageB.on("dialog", (d) => d.accept());
  await addText(pageB, "Jesaja 40,31", "31 Aber die auf den HERRN harren, kriegen neue Kraft, dass sie auffahren mit Flügeln wie Adler.");
  await pageB.goto(`${appUrl}/#/account`);
  await pageB.getByRole("button", { name: "Eigenen Server eintragen" }).click();
  await pageB.getByLabel("Server").fill(api);
  await pageB.getByLabel("Benutzername").fill("lena");
  await pageB.getByLabel("Passwort").fill("lena-passwort");
  await pageB.getByRole("button", { name: "Anmelden" }).click();
  await pageB.getByTestId("sync-choice").waitFor();
  if (shots) await pageB.locator(".account-card").screenshot({ path: `${shots}/a3b-sync-choice.png` });
  await pageB.getByRole("button", { name: "Beides behalten" }).click();
  await pageB.getByTestId("sync-status").getByText(/^Abgeglichen: /).waitFor();
  const both = ["Jesaja 40,31", "Psalm 121,1–2"];
  if (JSON.stringify(await titles(pageB)) !== JSON.stringify(both)) throw new Error(`device B: ${await titles(pageB)}`);
  step("second device: choice on sign-in, both kept");

  // device A only gets B's rows, and a sync without changes sends nothing
  const first = await syncByHand(page);
  if (first.sent.length !== 0) throw new Error(`A sent ${first.sent.length} rows without changes`);
  if (!first.got.length || first.got.some((c) => c.t !== "collection" && c.t !== "settings" && !c.s)) throw new Error("A: unexpected rows");
  if (JSON.stringify(await titles(page)) !== JSON.stringify(both)) throw new Error(`device A: ${await titles(page)}`);
  const idle = await syncByHand(page);
  if (idle.sent.length || idle.got.length) throw new Error(`idle sync moved data: ${idle.sent.length}/${idle.got.length}`);
  step(`device A received only B's verses (${first.got.length} rows); nothing moves without changes`);

  // a new collection on B → A receives exactly that collection
  await addText(pageB, "Römer 12,12", "12 Seid fröhlich in Hoffnung, geduldig in Trübsal, beharrlich im Gebet.");
  const pushed = await syncByHand(pageB);
  const newId = pushed.sent.find((c) => c.t === "collection")?.i;
  if (!newId || pushed.sent.some((c) => c.t !== "collection" && c.s !== newId)) throw new Error("B sent more than the new collection");
  const pulled = await syncByHand(page);
  if (pulled.got.length !== pushed.sent.length || pulled.got.some((c) => c.i !== newId && c.s !== newId)) throw new Error("A did not receive exactly the new collection");
  if (!(await titles(page)).includes("Römer 12,12")) throw new Error("A does not show the new collection");
  await shot("a3c-synced");
  step(`a new collection travels alone (${pushed.sent.length} rows)`);
  await ctxB.close();
  await page.goto(`${appUrl}/#/settings`);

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

  // a third device: someone without an account signs up in the app
  const ctxC = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "de-DE" });
  const pageC = await ctxC.newPage();
  pageC.on("pageerror", (e) => errors.push(String(e)));
  pageC.on("dialog", (d) => d.accept());
  pageC.on("console", (m) => m.type() === "error" && !/status of (401|403|404)/.test(m.text()) && errors.push(m.text()));
  const mailLink = async (route) => {
    const re = new RegExp(`${api}/admin/#/${route}\\?token=([\\w-]+)`, "g");
    for (let i = 0; i < 50; i++) {
      const all = [...out.matchAll(re)];
      if (all.length) return all[all.length - 1][1];
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`no ${route} link in the server log`);
  };
  await pageC.goto(`${appUrl}/#/account`);
  await pageC.getByRole("button", { name: "Eigenen Server eintragen" }).click();
  await pageC.getByLabel("Server").fill(api);
  await pageC.getByRole("button", { name: "Neues Konto erstellen" }).click();
  await pageC.getByRole("heading", { name: "Konto erstellen" }).waitFor();
  await pageC.getByLabel(/^Name/).fill("Tom Neu");
  await pageC.getByLabel("Benutzername").fill("tom");
  await pageC.getByLabel("E-Mail").fill("tom@example.org");
  await pageC.getByLabel(/^Passwort(?! wiederholen)/).fill("toms-passwort");
  await pageC.getByLabel("Passwort wiederholen").fill("toms-passwort");
  await pageC.getByLabel("Ich bin mindestens 16 Jahre alt.").check();
  await pageC.getByLabel("Ich willige ein").check();
  if (shots) await pageC.screenshot({ path: `${shots}/a4-signup.png` });
  await pageC.getByRole("button", { name: "Konto erstellen" }).click();
  await pageC.getByTestId("acc-check-mail").getByText("tom@example.org").waitFor();
  const token = await mailLink("confirm");
  step("sign-up in the app (cross-origin): confirmation mail sent");

  await pageC.getByRole("button", { name: "Zur Anmeldung" }).click();
  await pageC.getByLabel("Benutzername").fill("tom");
  await pageC.getByLabel("Passwort").fill("toms-passwort");
  await pageC.getByRole("button", { name: "Anmelden" }).click();
  await pageC.getByText("Bitte bestätige zuerst deine E-Mail-Adresse").waitFor();
  await pageC.getByRole("button", { name: "Bestätigungs-E-Mail noch einmal senden" }).click();
  await pageC.getByText("Wir haben dir eine neue E-Mail geschickt.").waitFor();
  // the link opens the server's page in the browser; here the API call it makes
  const token2 = await mailLink("confirm");
  if (token2 === token) throw new Error("no new confirmation link");
  if ((await json("/auth/confirm", { token: token2 })).user?.username !== "tom") throw new Error("confirmation failed");
  await pageC.getByRole("button", { name: "Anmelden" }).click();
  await pageC.getByText("Angemeldet als Tom Neu").first().waitFor();
  step("not before the address is confirmed; resend, confirm, signed in");

  // the server's confirmation page leads here: user name filled in, server = the page's own
  const ctxH = await browser.newContext({ locale: "de-DE" });
  const pageH = await ctxH.newPage();
  await pageH.goto(`${appUrl}/#/account/here/tom`);
  if ((await pageH.getByLabel("Benutzername").inputValue()) !== "tom") throw new Error("user name not filled in");
  await pageH.locator("strong", { hasText: new URL(appUrl).host }).waitFor();
  await ctxH.close();
  await pageC.goto(`${appUrl}/#/account/here/tom`);
  await pageC.waitForURL((u) => u.hash === "#/");
  await pageC.goto(`${appUrl}/#/settings`);
  step("link from the server's pages: user name and server filled in; already signed in → today");

  await pageC.locator(".account-card").getByRole("button", { name: "Abmelden" }).click();
  await pageC.locator(".account-card").getByRole("link", { name: "Anmelden" }).click();
  await pageC.getByRole("button", { name: "Passwort vergessen?" }).click();
  await pageC.getByLabel("Benutzername oder E-Mail").fill("tom@example.org");
  await pageC.getByRole("button", { name: "Link senden" }).click();
  await pageC.getByRole("heading", { name: "Schau in dein Postfach" }).waitFor();
  await mailLink("reset");
  step("forgot password in the app: reset link mailed");

  // deleting the account in the app: password again, then signed out; the server has no tom
  await pageC.getByRole("button", { name: "Zur Anmeldung" }).click();
  await pageC.getByLabel("Benutzername").fill("tom");
  await pageC.getByLabel("Passwort").fill("toms-passwort");
  await pageC.getByRole("button", { name: "Anmelden" }).click();
  await pageC.getByText("Angemeldet als Tom Neu").first().waitFor();
  const cardC = pageC.locator(".account-card");
  await cardC.getByRole("button", { name: "Konto löschen" }).click();
  await cardC.getByLabel("Passwort").fill("falsches-passwort");
  await cardC.getByRole("button", { name: "Endgültig löschen" }).click();
  await cardC.getByText("Benutzername oder Passwort stimmt nicht.").waitFor();
  await cardC.getByLabel("Passwort").fill("toms-passwort");
  if (shots) await pageC.screenshot({ path: `${shots}/a5-delete-account.png` });
  await cardC.getByRole("button", { name: "Endgültig löschen" }).click();
  await cardC.getByRole("link", { name: "Anmelden" }).waitFor();
  if ((await json("/auth/login", { username: "tom", password: "toms-passwort", client: "app" })).error !== "wrongCredentials") throw new Error("account still there");
  await ctxC.close();
  step("delete account in the app: password again, signed out, gone on the server");

  // ------------------------------------------------------------ the church's impulses of the day
  // shown every third day (see src/impulses.ts): a device whose clock stands on such a day
  await json("/admin/impulses", { kind: "enc", textDe: "Gott geht mit dir durch diese Woche.", textEn: "God goes with you this week." }, admin);
  const churchDay = new Date();
  churchDay.setHours(12, 0, 0, 0);
  while (Math.floor(Date.UTC(churchDay.getFullYear(), churchDay.getMonth(), churchDay.getDate()) / 86_400_000) % 3 !== 0) churchDay.setDate(churchDay.getDate() + 1);
  const ctxD = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "de-DE" });
  const pageD = await ctxD.newPage();
  await pageD.clock.setFixedTime(churchDay);
  pageD.on("pageerror", (e) => errors.push("D: " + String(e)));
  pageD.on("dialog", (d) => d.accept());
  const impulseCalls = [];
  pageD.on("request", (r) => r.url().includes("/api/impulses") && impulseCalls.push(r.url()));
  await pageD.goto(`${appUrl}/#/account`);
  await pageD.getByRole("button", { name: "Eigenen Server eintragen" }).click();
  await pageD.waitForTimeout(500);
  if (impulseCalls.length) throw new Error("impulses fetched without an account");
  await pageD.getByLabel("Server").fill(api);
  await pageD.getByLabel("Benutzername").fill("lena");
  await pageD.getByLabel("Passwort").fill("lena-neu-123");
  await pageD.getByRole("button", { name: "Anmelden" }).click();
  await pageD.getByTestId("sync-status").getByText(/^Abgeglichen: /).waitFor();
  await pageD.goto(`${appUrl}/#/`);
  const impulseCard = pageD.getByTestId("impulse");
  await impulseCard.getByText("Gott geht mit dir durch diese Woche.").waitFor();
  await impulseCard.getByText("von BibleZ").waitFor();
  if (shots) await impulseCard.screenshot({ path: `${shots}/a5-church-impulse.png` });
  await pageD.evaluate(() => window.biblezFlush?.());
  await pageD.reload();
  await impulseCard.getByText("Gott geht mit dir durch diese Woche.").waitFor();
  await pageD.waitForTimeout(500);
  if (!impulseCalls.at(-1)?.includes("?v=")) throw new Error(`second fetch without the known version: ${impulseCalls.join(", ")}`);
  await pageD.goto(`${appUrl}/#/settings`);
  await pageD.locator(".account-card").getByRole("button", { name: "Abmelden" }).click();
  await pageD.getByText("Abgemeldet. Deine Lerndaten sind noch da.").waitFor();
  await pageD.goto(`${appUrl}/#/`);
  await impulseCard.waitFor();
  if (await impulseCard.getByText("von BibleZ").count()) throw new Error("church impulse still shown after signing out");
  await ctxD.close();
  step("church impulses: not fetched without an account; shown every third day when signed in; gone after signing out");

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
