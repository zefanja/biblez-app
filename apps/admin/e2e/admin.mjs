// End-to-end test of the admin dashboard: starts the built account server with a fresh
// database and drives the dashboard in Chromium.
// Usage: pnpm --filter @biblez/server build && pnpm --filter @biblez/admin build && node apps/admin/e2e/admin.mjs [screenshotDir]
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
const dataDir = mkdtempSync(join(tmpdir(), "biblez-admin-e2e-"));
const port = await new Promise((resolve) => {
  const srv = createServer().listen(0, () => {
    const p = srv.address().port;
    srv.close(() => resolve(p));
  });
});
const base = `http://localhost:${port}`;

// the first start of an empty database prints the admin's setup code
const server = spawn("node", ["--no-warnings", join(root, "apps/server/dist/main.js")], {
  env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", BIBLEZ_DB: join(dataDir, "biblez.db"), BIBLEZ_ADMIN_DIR: join(root, "apps/admin/dist"),
    // self sign-up on; e-mails go to the log, where the test picks up the links
    BIBLEZ_SIGNUP: "on", BIBLEZ_SMTP_URL: "log", BIBLEZ_PUBLIC_URL: base,
    BIBLEZ_TERMS_URL: "https://biblez.example/nutzungsbedingungen/" },
  stdio: ["ignore", "pipe", "pipe"],
});
let out = "";
server.stdout.on("data", (d) => (out += d));
server.stderr.on("data", (d) => process.stderr.write(d));
for (let i = 0; !/on http/.test(out); i++) {
  if (i > 100) throw new Error(`server did not start:\n${out}`);
  await new Promise((r) => setTimeout(r, 100));
}
const adminCode = out.match(/([A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4})/)?.[1];
if (!adminCode) throw new Error(`no setup code in server output:\n${out}`);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: "de-DE" });
await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/status of (400|401|403|409)/.test(m.text()) && errors.push(m.text()));
const shot = async (name, p = page) => shots && p.screenshot({ path: `${shots}/${name}.png` });
const step = (msg) => console.log("✓", msg);
const dialog = () => page.locator("dialog[open]");
/** The newest link of this kind in an e-mail the server printed. */
const mailLink = async (route, query = /\?token=[\w-]+/) => {
  const re = new RegExp(`${base}/admin/#/${route}${query.source}`, "g");
  for (let i = 0; i < 50; i++) {
    const all = out.match(re);
    if (all) return all[all.length - 1];
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no ${route} link in the server log`);
};

try {
  // ------------------------------------------------------------ first admin
  await page.goto(`${base}/`);
  await page.getByRole("heading", { name: "Anmelden" }).waitFor();
  await shot("01-login");
  step("/ redirects to the sign-in page");

  await page.getByRole("link", { name: "Ich habe einen Einrichtungscode" }).click();
  await page.getByRole("heading", { name: "Konto einrichten" }).waitFor();
  await page.getByLabel("Benutzername").fill("admin");
  await page.getByLabel("Einrichtungscode").fill(adminCode.toLowerCase().replace(/-/g, ""));
  await page.getByLabel("Neues Passwort").fill("admin-passwort");
  await page.getByLabel("Passwort wiederholen").fill("admin-passwort");
  await page.getByText("Mit dem Einrichten akzeptierst du die Nutzungsbedingungen.").waitFor();
  await shot("02-setup");
  await page.getByRole("button", { name: "Konto einrichten" }).click();
  await page.getByRole("heading", { name: "Übersicht" }).waitFor();
  if ((await page.getByTestId("stat-people").textContent()) !== "1") throw new Error("expected 1 person");
  step("admin sets up the account with the code from the server log");

  // ------------------------------------------------------------ group
  await page.getByRole("link", { name: "Gruppe anlegen" }).click();
  await dialog().getByLabel("Name der Gruppe").fill("Jugendkreis");
  await dialog().getByLabel("Beschreibung").fill("Freitags, 19 Uhr");
  await dialog().getByRole("button", { name: "Anlegen" }).click();
  await page.getByRole("heading", { name: "Jugendkreis" }).waitFor();
  step("group created");

  // ------------------------------------------------------------ people
  await page.getByRole("link", { name: "Personen" }).click();
  await page.getByRole("button", { name: "Person anlegen" }).click();
  await dialog().getByLabel("Name", { exact: true }).fill("Lena Müller");
  if ((await dialog().getByLabel("Benutzername").inputValue()) !== "lena.mueller") throw new Error("user name not suggested");
  await dialog().getByLabel("Jugendkreis").check();
  await dialog().getByLabel("Rolle in der Gruppe: Jugendkreis").selectOption("leader");
  await shot("03-new-person");
  await dialog().getByRole("button", { name: "Anlegen" }).click();
  await page.getByText("Zugangsdaten für Lena Müller").waitFor();
  const lenaCode = (await page.getByTestId("access-code").textContent()).trim();
  if (!/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(lenaCode)) throw new Error(`bad code ${lenaCode}`);
  await shot("04-access-card");
  await dialog().getByRole("button", { name: "Fertig" }).click();
  step("person created (user name suggested, group leader), one-time code shown");

  // a minor needs parental consent
  await page.getByRole("button", { name: "Person anlegen" }).click();
  await dialog().getByLabel("Name", { exact: true }).fill("Tim Kind");
  await dialog().getByLabel("Minderjährig (unter 16)").check();
  await dialog().getByLabel("Jugendkreis").check();
  await dialog().getByRole("button", { name: "Anlegen" }).click();
  if (!(await dialog().getByLabel("Die Einwilligung der Eltern liegt vor.").evaluate((el) => el.matches(":invalid")))) throw new Error("consent not required");
  await dialog().getByLabel("Die Einwilligung der Eltern liegt vor.").check();
  await dialog().getByRole("button", { name: "Anlegen" }).click();
  await page.getByText("Zugangsdaten für Tim Kind").waitFor();
  await dialog().getByRole("button", { name: "Fertig" }).click();
  step("minor only with parental consent");

  // duplicate user name → translated server error
  await page.getByRole("button", { name: "Person anlegen" }).click();
  await dialog().getByLabel("Name", { exact: true }).fill("Lena Mueller");
  await dialog().getByRole("button", { name: "Anlegen" }).click();
  await dialog().getByText("Diesen Benutzernamen gibt es schon.").waitFor();
  await dialog().getByRole("button", { name: "Abbrechen" }).click();
  step("duplicate user name is refused with a readable message");

  await page.locator("tbody tr").nth(2).waitFor();
  if ((await page.locator("tbody tr").count()) !== 3) throw new Error("expected 3 people");
  await page.getByRole("button", { name: "Wartet" }).click();
  await page.waitForFunction(() => document.querySelectorAll("tbody tr").length === 2);
  await page.getByPlaceholder("Name, Benutzername oder E-Mail").fill("tim");
  await page.waitForFunction(() => document.querySelectorAll("tbody tr").length === 1);
  await shot("05-people");
  step("people list: status filter and search");

  // ------------------------------------------------------------ person detail
  await page.getByRole("link", { name: "Tim Kind" }).click();
  await page.getByRole("heading", { name: "Angaben" }).waitFor();
  await page.getByText(/Einwilligung der Eltern bestätigt am/).waitFor();
  await page.getByLabel("Notiz").fill("Bruder von Lena");
  await page.getByRole("button", { name: "Speichern" }).click();
  await page.getByRole("status").getByText("Gespeichert").waitFor();
  await page.getByRole("button", { name: "Neuen Code erzeugen" }).click();
  await dialog().getByRole("button", { name: "Neuen Code erzeugen" }).click();
  await page.getByText("Zugangsdaten für Tim Kind").waitFor();
  await dialog().getByRole("button", { name: "Fertig" }).click();
  await page.getByRole("button", { name: "Deaktivieren" }).click();
  await dialog().getByRole("button", { name: "Deaktivieren" }).click();
  await page.locator(".person-head").getByText("Deaktiviert").waitFor();
  await shot("06-person");
  step("edit person, new code, disable");

  await page.getByRole("link", { name: "Protokoll" }).click();
  await page.getByText("admin hat Tim Kind deaktiviert").or(page.getByText("admin hat tim.kind deaktiviert")).first().waitFor();
  step("activity log");

  // ------------------------------------------------------------ impulses of the day
  await page.getByRole("link", { name: "Impulse" }).click();
  await page.getByRole("heading", { name: "Impulse für den Tag" }).waitFor();
  await page.getByText("Noch keine eigenen Impulse.").waitFor();
  await page.getByRole("button", { name: "Neuer Impuls" }).click();
  await dialog().getByRole("button", { name: "Speichern" }).click();
  await dialog().getByText("Bitte einen Text eingeben, auf Deutsch oder auf Englisch.").waitFor();
  await dialog().getByLabel("Bibelwort").check();
  await dialog().getByLabel("Text (Deutsch)").fill("Dein Wort ist meines Fußes Leuchte und ein Licht auf meinem Wege.");
  await dialog().getByLabel("Stelle (Deutsch)").fill("Psalm 119,105 (Luther 1912)");
  await dialog().getByLabel("Zeigen ab").fill("2026-12-01");
  await dialog().getByLabel("Zeigen bis").fill("2026-11-01");
  await dialog().getByRole("button", { name: "Speichern" }).click();
  await dialog().getByText("Das Ende liegt vor dem Anfang.").waitFor();
  await dialog().getByLabel("Zeigen bis").fill("2099-12-24");
  await shot("06b-impulse-dialog");
  await dialog().getByRole("button", { name: "Speichern" }).click();
  const imp = page.getByTestId("impulse");
  await imp.getByText("Psalm 119,105 (Luther 1912)").waitFor();
  await imp.getByText("Bibelwort").waitFor();
  await imp.getByRole("button", { name: "Bearbeiten" }).click();
  await dialog().getByLabel("In der App zeigen").uncheck();
  await dialog().getByRole("button", { name: "Speichern" }).click();
  await imp.getByText("Ausgeblendet").waitFor();
  await shot("06c-impulses");
  step("impulses of the day: add (checked), edit, hide");

  // ------------------------------------------------------------ a group admin
  await page.getByRole("link", { name: "Personen" }).click();
  await page.getByRole("button", { name: "Person anlegen" }).click();
  await dialog().getByLabel("Name", { exact: true }).fill("Gabi Gruppe");
  await dialog().getByLabel("Gruppenadmin").check();
  await dialog().getByText("Teile die Person daher unten einer Gruppe als Leitung zu.").waitFor();
  await dialog().getByLabel("Jugendkreis").check();
  await dialog().getByLabel("Rolle in der Gruppe: Jugendkreis").selectOption("leader");
  await dialog().getByRole("button", { name: "Anlegen" }).click();
  await page.getByText("Zugangsdaten für Gabi Gruppe").waitFor();
  const gabiCode = (await page.getByTestId("access-code").textContent()).trim();
  await dialog().getByRole("button", { name: "Fertig" }).click();
  await page.getByRole("columnheader", { name: "Zuletzt aktiv" }).waitFor();
  await page.getByRole("columnheader", { name: "Speicher" }).waitFor();
  await page.locator("tbody tr", { hasText: "Gabi Gruppe" }).getByText("Gruppenadmin").waitFor();
  await page.getByRole("link", { name: "Übersicht" }).click();
  await page.getByTestId("stat-storage").waitFor();
  step("admin creates a group admin; people list shows last activity and storage");

  // ------------------------------------------------------------ the leader signs in
  await page.getByRole("button", { name: "Abmelden" }).click();
  await page.getByRole("heading", { name: "Anmelden" }).waitFor();
  await page.getByLabel("Benutzername").fill("lena.mueller");
  await page.getByLabel("Passwort").fill("falsch-falsch");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await page.getByText("Benutzername oder Passwort stimmt nicht.").waitFor();
  step("wrong password is refused");

  await page.goto(`${base}/admin/#/setup?user=lena.mueller`);
  if ((await page.getByLabel("Benutzername").inputValue()) !== "lena.mueller") throw new Error("user name not prefilled");
  await page.getByLabel("Einrichtungscode").fill(lenaCode);
  await page.getByLabel("Neues Passwort").fill("lena-passwort");
  await page.getByLabel("Passwort wiederholen").fill("lena-passwort");
  await page.getByRole("button", { name: "Konto einrichten" }).click();
  await page.getByRole("heading", { name: "Meine Gruppen" }).waitFor();
  if (await page.getByRole("link", { name: "Personen" }).count()) throw new Error("member sees people");
  if (await page.getByRole("link", { name: "Impulse" }).count()) throw new Error("member sees impulses");
  await page.getByRole("link", { name: /Jugendkreis/ }).click();
  await page.getByText("Du leitest diese Gruppe.").waitFor();
  if ((await page.locator(".member-list li").count()) !== 3) throw new Error("expected 3 members");
  if (await page.locator(".member-meta").count()) throw new Error("leader sees activity and storage");
  if (await page.getByRole("button", { name: "Gruppe löschen" }).count()) throw new Error("leader can delete");
  await shot("07-leader-group");
  step("group leader sees their group read-only, no admin pages");

  // ------------------------------------------------------------ the group admin signs in
  await page.getByRole("button", { name: "Abmelden" }).click();
  await page.getByRole("heading", { name: "Anmelden" }).waitFor();
  await page.goto(`${base}/admin/#/setup?user=gabi.gruppe`);
  await page.getByLabel("Einrichtungscode").fill(gabiCode);
  await page.getByLabel("Neues Passwort").fill("gabi-passwort");
  await page.getByLabel("Passwort wiederholen").fill("gabi-passwort");
  await page.getByRole("button", { name: "Konto einrichten" }).click();
  await page.getByRole("heading", { name: "Meine Gruppen" }).waitFor();
  if (await page.getByRole("link", { name: "Übersicht" }).count()) throw new Error("group admin sees the overview");
  if (await page.getByRole("link", { name: "Protokoll" }).count()) throw new Error("group admin sees the log");
  await page.getByRole("link", { name: /Jugendkreis/ }).click();
  await page.getByText("Du verwaltest diese Gruppe als Gruppenadmin.").waitFor();
  await page.getByRole("button", { name: "Bearbeiten" }).waitFor();
  if (await page.getByRole("button", { name: "Gruppe löschen" }).count()) throw new Error("group admin can delete the group");
  await page.locator(".member-meta").first().waitFor();
  await shot("08-groupadmin-group");

  await page.getByRole("link", { name: "Personen" }).click();
  await page.waitForFunction(() => document.querySelectorAll("tbody tr").length === 3);
  if (await page.locator("tbody tr", { hasText: "Administrator" }).count()) throw new Error("group admin sees the admin");
  await page.getByRole("button", { name: "Person anlegen" }).click();
  await dialog().getByLabel("Name", { exact: true }).fill("Paul Neu");
  if (await dialog().getByText("Rolle", { exact: true }).count()) throw new Error("group admin can choose a role");
  if (!(await dialog().getByRole("checkbox", { name: "Jugendkreis" }).isChecked())) throw new Error("own group not preselected");
  await dialog().getByRole("button", { name: "Anlegen" }).click();
  await page.getByText("Zugangsdaten für Paul Neu").waitFor();
  await dialog().getByRole("button", { name: "Fertig" }).click();
  await page.getByRole("link", { name: "Paul Neu" }).click();
  await page.getByTestId("usage").getByText("Zuletzt aktiv: noch nie").waitFor();
  await page.getByRole("button", { name: "Person löschen" }).waitFor();
  await page.goto(`${base}/admin/#/people`);
  await page.getByRole("link", { name: "Gabi Gruppe" }).click();
  await page.getByText("Dieses Konto verwalten die Admins.").waitFor();
  await shot("09-groupadmin-self");
  step("group admin manages their group and its people, nothing else");

  // ------------------------------------------------------------ invitation by e-mail
  await page.goto(`${base}/admin/#/people?new=1`);
  await dialog().getByLabel("Name", { exact: true }).fill("Ina Eingeladen");
  await dialog().getByLabel("E-Mail").fill("ina@example.org");
  await dialog().getByRole("checkbox", { name: "Jugendkreis", checked: true }).waitFor();
  const inviteBox = dialog().getByLabel("Einladung per E-Mail senden");
  if (!(await inviteBox.isChecked())) throw new Error("invitation not preselected");
  await shot("10-invite");
  await dialog().getByRole("button", { name: "Anlegen" }).click();
  await page.getByTestId("access-invited").getByText("ina@example.org").waitFor();
  const inaCode = await page.getByTestId("access-code").textContent();
  await dialog().getByRole("button", { name: "Fertig" }).click();
  const inviteUrl = (await mailLink("setup", /\?user=[\w.%-]+&code=[A-Z0-9-]+/)).replace(/&amp;/g, "&");
  if (!inviteUrl.includes(`code=${inaCode}`)) throw new Error(`invitation link without the code: ${inviteUrl}`);

  await page.getByRole("button", { name: "Abmelden" }).click();
  await page.getByRole("heading", { name: "Anmelden" }).waitFor();
  await page.goto(inviteUrl);
  await page.getByRole("heading", { name: "Konto einrichten" }).waitFor();
  if ((await page.getByLabel("Benutzername").inputValue()) !== "ina.eingeladen") throw new Error("user name not filled in");
  if ((await page.getByLabel("Einrichtungscode").inputValue()) !== inaCode) throw new Error("code not filled in");
  await page.getByLabel("Neues Passwort").fill("inas-passwort");
  await page.getByLabel("Passwort wiederholen").fill("inas-passwort");
  await page.getByRole("button", { name: "Konto einrichten" }).click();
  await page.getByRole("heading", { name: "Mein Konto" }).waitFor();
  step("invitation by e-mail: the link fills in user name and code");

  // ------------------------------------------------------------ self sign-up with e-mail confirmation
  await page.getByRole("button", { name: "Abmelden" }).click();
  await page.getByRole("link", { name: "Neues Konto erstellen" }).click();
  await page.getByRole("heading", { name: "Konto erstellen" }).waitFor();
  await page.getByLabel("Name", { exact: true }).fill("Sarah Selbst");
  if ((await page.getByLabel("Benutzername").inputValue()) !== "sarah.selbst") throw new Error("user name not suggested");
  await page.getByLabel("E-Mail").fill("sarah@example.org");
  await page.getByLabel("Passwort", { exact: true }).fill("sarahs-passwort");
  await page.getByLabel("Passwort wiederholen").fill("sarahs-passwort");
  // with terms of use on the server: one box for the age and the terms, linked
  const termsLink = page.getByRole("link", { name: "Nutzungsbedingungen" });
  if ((await termsLink.getAttribute("href")) !== "https://biblez.example/nutzungsbedingungen/") throw new Error("no link to the terms");
  await page.getByLabel("Ich bin mindestens 16 Jahre alt und akzeptiere").check();
  await page.getByLabel("Ich willige ein").check();
  await shot("11-signup");
  await page.getByRole("button", { name: "Konto erstellen" }).click();
  await page.getByRole("heading", { name: "Schau in dein Postfach" }).waitFor();
  await page.getByText("sarah@example.org").waitFor();
  const confirmUrl = await mailLink("confirm");

  await page.getByRole("link", { name: "Zur Anmeldung" }).click();
  await page.getByLabel("Benutzername").fill("sarah.selbst");
  await page.getByLabel("Passwort").fill("sarahs-passwort");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await page.getByText("Bitte bestätige zuerst deine E-Mail-Adresse").waitFor();
  await page.getByRole("button", { name: "Bestätigungs-E-Mail noch einmal senden" }).click();
  await page.getByText("Wir haben dir eine neue E-Mail geschickt.").waitFor();
  const confirmUrl2 = await mailLink("confirm");
  if (confirmUrl2 === confirmUrl) throw new Error("no new confirmation link");
  step("sign-up: mail sent, sign-in waits for the confirmation, resend works");

  await page.goto(confirmUrl);
  await page.getByText("Dieser Link ist ungültig oder wurde schon benutzt.").waitFor();
  await page.goto(confirmUrl2);
  await page.getByRole("heading", { name: "E-Mail-Adresse bestätigt" }).waitFor();
  await shot("12-confirmed");
  // opened again: the same answer, not an error
  await page.reload();
  await page.getByRole("heading", { name: "E-Mail-Adresse bestätigt" }).waitFor();
  // leads to the web app, not the dashboard (this server has none, so "/" goes on to /admin/)
  const signInHref = await page.getByRole("link", { name: "Zur Anmeldung" }).getAttribute("href");
  if (signInHref !== "/#/account/here/sarah.selbst") throw new Error(`sign-in link: ${signInHref}`);
  await page.getByRole("link", { name: "Zur Anmeldung" }).click();
  if ((await page.getByLabel("Benutzername").inputValue()) !== "sarah.selbst") throw new Error("user name not filled in");
  await page.getByLabel("Passwort").fill("sarahs-passwort");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await page.getByRole("heading", { name: "Mein Konto" }).waitFor();
  step("confirmation link (only the newest works) → sign-in");

  await page.getByRole("button", { name: "Abmelden" }).click();
  await page.getByRole("link", { name: "Passwort vergessen?" }).click();
  await page.getByLabel("Benutzername oder E-Mail").fill("SARAH@example.org");
  await page.getByRole("button", { name: "Link senden" }).click();
  await page.getByRole("heading", { name: "Schau in dein Postfach" }).waitFor();
  await page.goto(await mailLink("reset"));
  await page.getByRole("heading", { name: "Neues Passwort" }).waitFor();
  await page.getByLabel("Neues Passwort").fill("sarahs-neues-passwort");
  await page.getByLabel("Passwort wiederholen").fill("sarahs-neues-passwort");
  await page.getByRole("button", { name: "Passwort speichern" }).click();
  await page.getByRole("heading", { name: "Mein Konto" }).waitFor();
  await page.getByText("Neues Passwort gespeichert.").waitFor();
  const openHref = await page.getByRole("link", { name: "BibleZ öffnen" }).getAttribute("href");
  if (openHref !== "/#/account/here/sarah.selbst") throw new Error(`link to the web app: ${openHref}`);
  await shot("13-account-member");
  // on a phone the button opens the installed app; iPhones get the web app as a second button
  for (const [ua, scheme, second] of [["Android 15", "intent://open?user=sarah.selbst&", 0], ["iPhone", "biblez://open?user=sarah.selbst&", 1]]) {
    const phone = await browser.newContext({ userAgent: `Mozilla/5.0 (${ua})`, locale: "de-DE", viewport: { width: 390, height: 844 }, storageState: await ctx.storageState() });
    const p = await phone.newPage();
    await p.goto(`${base}/admin/#/account`);
    const href = await p.getByRole("link", { name: "BibleZ öffnen" }).getAttribute("href");
    if (!href.startsWith(scheme)) throw new Error(`${ua}: ${href}`);
    if ((await p.getByRole("link", { name: "Im Browser öffnen" }).count()) !== second) throw new Error(`${ua}: web app link`);
    const overflow = await p.evaluate(() => [...document.querySelectorAll("a.btn")].some((e) => e.getBoundingClientRect().right > window.innerWidth));
    if (overflow) throw new Error(`${ua}: a button is wider than the screen`);
    if (shots) await p.waitForTimeout(800); // start screen fades out
    await shot(`14-account-${ua.split(" ")[0]}`, p);
    await phone.close();
  }
  step("forgot password: link by e-mail → new password → signed in");

  // ------------------------------------------------------------ phone + English
  const phone = await ctx.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto(`${base}/admin/#/account`);
  await phone.getByRole("heading", { name: "Mein Konto" }).waitFor();
  // on phones the sidebar footer is hidden; language and sign-out sit on the account page
  await phone.locator(".mobile-only").getByRole("button", { name: "Abmelden" }).waitFor();
  await shot("10-phone-account", phone);
  await phone.close();
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await page.getByRole("link", { name: "My account" }).click();
  await page.getByRole("heading", { name: "Change password" }).waitFor();
  await page.getByRole("button", { name: "DE", exact: true }).click();
  step("phone layout, language switch");

  // ------------------------------------------------------------ deleting one's own account
  // the address for the app stores: no sign-in needed, user name + password
  const delCtx = await browser.newContext({ locale: "de-DE" });
  const del = await delCtx.newPage();
  del.on("pageerror", (e) => errors.push(String(e)));
  await del.goto(`${base}/delete-account`);
  await del.getByRole("heading", { name: "BibleZ-Konto löschen" }).waitFor();
  await del.getByLabel("Benutzername").fill("sarah.selbst");
  await del.getByLabel("Passwort").fill("falsches-passwort");
  if (await del.getByRole("button", { name: "Konto endgültig löschen" }).isEnabled()) throw new Error("delete without the check box");
  await del.getByLabel("Ich verstehe").check();
  await del.getByRole("button", { name: "Konto endgültig löschen" }).click();
  await del.getByText("Benutzername oder Passwort stimmt nicht.").waitFor();
  await del.getByLabel("Passwort").fill("sarahs-neues-passwort");
  await shot("13-delete-account", del);
  await del.getByRole("button", { name: "Konto endgültig löschen" }).click();
  await del.getByRole("heading", { name: "Konto gelöscht" }).waitFor();
  await delCtx.close();
  // the browser where sarah was signed in is signed out, and the account is gone
  await page.reload();
  await page.getByRole("heading", { name: "Anmelden" }).waitFor();
  await page.getByLabel("Benutzername").fill("sarah.selbst");
  await page.getByLabel("Passwort").fill("sarahs-neues-passwort");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await page.getByText("Benutzername oder Passwort stimmt nicht.").waitFor();
  step("delete own account on the page for the app stores (/delete-account)");

  if (errors.length) throw new Error(`browser errors:\n${errors.join("\n")}`);
  console.log("admin e2e: all good");
} catch (e) {
  await shot("error").catch(() => {});
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.kill();
  rmSync(dataDir, { recursive: true, force: true });
}
