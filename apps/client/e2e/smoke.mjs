// End-to-end smoke test: drives the built web app in Chromium (phone size).
// Usage: pnpm --filter @biblez/client build && node apps/client/e2e/smoke.mjs [screenshotDir]
//        BIBLEZ_URL=http://server:8080 node apps/client/e2e/smoke.mjs   (test a deployed instance)
import { spawn } from "node:child_process";
import { mkdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
// BIBLEZ_URL=http://host:port tests a running installation (e.g. the Docker container)
const external = process.env.BIBLEZ_URL?.replace(/\/$/, "");
let server = null;
let base = external;
if (!external) {
  const port = await new Promise((resolve) => {
    const srv = createServer().listen(0, () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
  base = `http://localhost:${port}`;
  server = spawn("npx", ["vite", "preview", "--port", String(port), "--strictPort"], { stdio: "pipe", detached: true, cwd: fileURLToPath(new URL("..", import.meta.url)) });
  server.stderr.on("data", (d) => process.stderr.write(d));
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${base}/`)).ok) break; } catch {}
    if (i > 100) throw new Error("preview server did not start");
    await new Promise((r) => setTimeout(r, 200));
  }
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "de-DE", acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => (m.type() === "error" || /Anki export worker unavailable/.test(m.text())) && errors.push(m.text()));
const shot = async (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
const step = (msg) => console.log("✓", msg);
// Reload only after the web database finished writing to IndexedDB (it saves asynchronously).
const reload = async () => {
  await page.evaluate(() => window.biblezFlush?.());
  await page.reload();
};

try {
  await page.goto(`${base}/`);
  await page.getByRole("button", { name: "Mit Johannes 3,16 beginnen" }).waitFor();
  await page.getByRole("button", { name: "Überspringen" }).waitFor();
  await shot("01-welcome"); step("welcome screen (with skip)");
  // iOS: trial length, what is locked later and the price are named before the start (3.1.1)
  if (await page.getByTestId("trial-intro").count()) throw new Error("web: trial announced on the welcome screen");
  await page.evaluate(() => window.biblezSimulateUnlock({ trialStartedAt: null, purchased: false, environment: "production" }));
  await page.getByTestId("trial-intro").getByText("14 Tage kostenlos testen").waitFor();
  await page.getByTestId("trial-intro").getByText("einmalig 6,99 €", { exact: false }).waitFor();
  await shot("01b-welcome-ios");
  await page.evaluate(() => window.biblezSimulateUnlock(null));
  await page.getByTestId("trial-intro").waitFor({ state: "detached" });
  step("welcome screen on iOS announces trial and price");

  await page.getByRole("button", { name: "Mit Johannes 3,16 beginnen" }).click();
  await page.getByText("Lies den Vers in Ruhe").waitFor();
  const chunks = await page.locator(".chunk").count();
  if (chunks !== 5) throw new Error(`expected 5 chunks, got ${chunks}`);
  await shot("02-read"); step("read screen shows 5 chunks");

  await page.getByRole("button", { name: "Ich bin bereit" }).click();
  await page.getByRole("button", { name: "Aufdecken" }).waitFor();
  let answers = 0;
  let undone = false;
  for (let i = 0; i < 20; i++) {
    const reveal = page.getByRole("button", { name: "Aufdecken" });
    if (!(await reveal.isVisible().catch(() => false))) break;
    if (i === 0) await shot("03-card");
    await reveal.click();
    if (i === 0) {
      await shot("04-revealed");
      // the answer replaces the hint in the running text, labelled with its chunk
      const shown = await page.locator(".study-card").innerText();
      if (shown.trim() !== "16aAlso hat Gott die Welt geliebt,") throw new Error(`revealed card shows: ${shown}`);
    }
    // first card: "Nochmal" once, it must come back in the same session
    const shownRef = await page.locator(".row.between > span").first().textContent();
    await page.getByRole("button", { name: i === 0 ? "Nochmal" : "Gut", exact: true }).click();
    if (i === 1) {
      // undo the answer: the same card comes back revealed and is rated again
      await page.getByRole("button", { name: "Rückgängig" }).click();
      await page.getByText("Letzte Antwort zurückgenommen").waitFor();
      const backRef = await page.locator(".row.between > span").first().textContent();
      if (backRef !== shownRef) throw new Error(`undo showed ${backRef}, expected ${shownRef}`);
      await page.getByRole("button", { name: "Gut", exact: true }).click();
      undone = true;
    }
    answers++;
  }
  await page.getByText("Geschafft!").waitFor({ timeout: 5000 });
  // 5 chunks; each comes back once for its 10-minute step, the "again" card twice
  if (answers !== 11) throw new Error(`expected 11 answers, got ${answers}`);
  if (!undone) throw new Error("undo was not tested");
  await shot("05-done");
  step(`studied ${answers} answers: 5 chunks, second learning step kept, "again" repeated`);

  // "again" sends the card to a 1-minute step; the session may wait for it.
  await page.goto(`${base}/#/`);
  await page.getByRole("heading", { name: "Heute" }).waitFor();
  await page.getByRole("region", { name: "Deine Woche" }).getByText(/^\d+ Wiederholungen$/).waitFor();
  await shot("06-today"); step("today screen with week recap");

  await reload();
  await page.getByRole("heading", { name: "Heute" }).waitFor();
  await page.goto(`${base}/#/verses`);
  await page.getByRole("heading", { name: "Meine Verse" }).waitFor();
  const persisted = await page.getByText("Johannes 3,16").first().isVisible();
  if (!persisted) throw new Error("collection not persisted after reload");
  step("data persists across reload (IndexedDB)");

  await page.goto(`${base}/#/add`);
  await page.getByRole("button", { name: "Text einfügen" }).click();
  await page.getByLabel("Titel").fill("Philipper 4,6–7");
  await page.getByLabel("Dein Text").fill("6 Sorget nichts! sondern in allen Dingen lasset eure Bitten im Gebet und Flehen mit Danksagung vor Gott kund werden. 7 Und der Friede Gottes, welcher höher ist denn alle Vernunft, bewahre eure Herzen und Sinne in Christo Jesu!");
  await page.getByText(/Verse: 2 · Abschnitte: \d+/).waitFor();
  await page.getByRole("button", { name: "Anpassen" }).click();
  const before = await page.locator(".chunk-box").count();
  await page.locator(".chunk-main").first().click();
  await page.getByRole("button", { name: "Vor „nichts!“ trennen" }).click();
  if ((await page.locator(".chunk-box").count()) !== before + 1) throw new Error("split did not add a chunk");
  await shot("07-add-text");
  await page.getByRole("button", { name: /verbinden$/ }).first().click();
  if ((await page.locator(".chunk-box").count()) !== before) throw new Error("merge did not remove a chunk");
  await page.locator(".chunk-main").nth(1).click();
  await page.locator(".word-chip:not([disabled])").first().click();
  const custom = await page.locator(".chunk-box").count();
  step(`custom text: ${before} chunks detected, split + merge work (now ${custom})`);
  await page.getByRole("button", { name: "Hinzufügen", exact: true }).click();
  // the five new chunks of today are used up: it says when the text starts instead of an empty session
  await page.getByText("Die ersten Abschnitte kommen morgen dran.").waitFor();
  await page.getByRole("button", { name: "Alles klar" }).waitFor();
  const created = await page.locator(".chunk").count();
  if (created !== custom) throw new Error(`collection has ${created} chunks, editor had ${custom}`);
  step("custom collection created with the edited chunks");

  // Bible reference from a bundled free translation
  await page.goto(`${base}/#/add`);
  await page.getByLabel("Übersetzung").selectOption("elb1905");
  await page.getByLabel("Stelle").fill("Joh 30,1");
  await page.getByText("Dieses Kapitel gibt es in dem Buch nicht.").waitFor();
  await page.getByLabel("Stelle").fill("Röm 8,28-30");
  await page.getByText("Römer 8,28–30", { exact: true }).waitFor();
  await page.getByText(/Verse: 3 · Abschnitte: \d+/).waitFor();
  await page.getByRole("button", { name: "Anpassen" }).click();
  const firstChunk = await page.locator(".chunk-main .verse").first().textContent();
  if (!firstChunk?.startsWith("Wir wissen aber")) throw new Error(`unexpected Elberfelder text: ${firstChunk}`);
  await shot("08a-add-reference");
  step("reference: errors shown, Röm 8,28-30 loaded from Elberfelder 1905");
  await page.getByLabel("Übersetzung").selectOption("kjv");
  await page.getByLabel("Stelle").fill("");
  await page.getByRole("button", { name: "Psalm 23" }).click();
  await page.getByText(/Verse: 6 · Abschnitte: \d+/).waitFor();
  await page.getByRole("button", { name: "Erweitert" }).click();
  await page.getByRole("group", { name: "Abschnitte auf Stufe 3" }).getByRole("button", { name: "+" }).click();
  if ((await page.getByRole("group", { name: "Abschnitte auf Stufe 3" }).textContent())?.replace(/\D/g, "") !== "3") throw new Error("stage-3 stepper did not change");
  if (!(await page.getByText("The LORD is my shepherd;", { exact: true }).count())) throw new Error("KJV Psalm 23 missing");
  await page.getByRole("button", { name: "Hinzufügen", exact: true }).click();
  await page.getByText(/Hier geht es in etwa \d+ Tagen los/).waitFor();
  if ((await page.locator(".chunk").count()) !== 10) throw new Error("long text is not folded");
  await page.getByRole("button", { name: "Ganzen Text zeigen" }).click();
  if ((await page.locator(".chunk").count()) <= 10) throw new Error("long text does not unfold");
  step("suggestion chip → KJV Psalm 23 created");

  await page.goto(`${base}/#/verses`);
  await page.getByRole("heading", { name: "Meine Verse" }).waitFor();
  await shot("08-verses"); step("verses list");

  await page.getByRole("button", { name: "Rezitieren" }).first().click();
  await page.getByText("Zählt nicht für deinen Lernplan").waitFor();
  await page.getByRole("button", { name: "Nächster Vers" }).click().catch(() => {});
  await shot("09-recite"); step("recite screen");

  await page.goto(`${base}/#/settings`);
  await page.getByText("Erinnerungen gibt es in der App für Android und iOS.").waitFor();
  if (!(await page.getByRole("button", { name: /Tägliche Erinnerung/ }).isDisabled())) throw new Error("reminder toggle should be disabled on the web");
  step("web: reminder toggle disabled with hint");
  // the privacy policy is in the app (works offline); without BIBLEZ_* at build time it points
  // to the website for name and address
  await page.getByRole("link", { name: "Datenschutzerklärung" }).click();
  await page.getByRole("heading", { name: "Datenschutzerklärung", level: 1 }).waitFor();
  await page.getByRole("heading", { name: "Mit Konto" }).waitFor();
  if (!(await page.getByTestId("privacy-operator").count()) && !(await page.getByRole("link", { name: "biblez.de/datenschutz" }).count()))
    throw new Error("privacy policy names no controller");
  await page.goBack();
  await page.getByText("Erinnerungen gibt es in der App für Android und iOS.").waitFor();
  step("privacy policy in the app, linked from the settings");
  // every setting explains itself behind its "i"
  const retentionRow = page.locator(".setting", { hasText: "Ziel: behalten" });
  await retentionRow.getByRole("button", { name: "Erklärung anzeigen" }).click();
  await retentionRow.getByText(/90 % ist ein guter Wert/).waitFor();
  if (await page.getByText("(wie Anki)").count()) throw new Error("stage setting still says (wie Anki)");
  step("settings: info texts open with the i");
  // FSRS details are folded away; only "optimize automatically" is visible
  if (await page.getByRole("button", { name: "Optimieren", exact: true }).count()) throw new Error("optimize button visible without opening advanced settings");
  await page.getByRole("button", { name: "Automatisch optimieren" }).waitFor();
  await page.getByRole("button", { name: "Erweiterte Einstellungen" }).click();
  // like Anki: new retention / parameters keep the due dates unless "reschedule cards" is on
  const reschedule = page.getByRole("button", { name: "Karten neu planen" });
  if ((await reschedule.getAttribute("aria-pressed")) !== "false") throw new Error("reschedule cards should be off by default");
  step("settings: \"reschedule cards\" off by default");
  // all of FSRS in one place: the parameters can be pasted in the advanced settings
  await page.getByRole("button", { name: "FSRS-Parameter: Standard" }).click();
  await page.getByRole("textbox", { name: "FSRS-Parameter" }).waitFor();
  step("advanced settings: FSRS parameters editable there");
  // too few reviews to optimise yet: the parameters stay
  await page.getByRole("button", { name: "Optimieren", exact: true }).click();
  await page.getByText(/Noch zu wenig Daten: \d+ von 100 Wiederholungen\./).waitFor();
  step("FSRS optimise: too little data, defaults kept");
  // Anki import and export are folded away
  if (await page.getByRole("button", { name: "Exportieren und teilen" }).count()) throw new Error("Anki export visible without opening the section");
  await page.getByRole("button", { name: "Anki-Import und -Export" }).click();
  const stats = await page.getByText(/Abschnitte · \d+ Wiederholungen/).textContent();
  if (!/· 11 Wiederholungen/.test(stats ?? "")) throw new Error(`reviews not persisted: ${stats}`);
  step(`learning history survived reload (${stats})`);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Exportieren und teilen" }).click()]);
  const path = await dl.path();
  const size = statSync(path).size;
  if (size < 2000) throw new Error(`apkg too small: ${size}`);
  await dl.saveAs("/tmp/biblez-e2e.apkg");
  await shot("10-settings"); step(`Anki export downloaded (${size} bytes)`);

  // Anki import: a real export of add-on cards with learning history
  const fixture = fileURLToPath(new URL("../../../packages/core/test/fixtures/anki-modern.apkg", import.meta.url));
  page.on("dialog", (d) => void d.accept()); // other confirmations (window.confirm)
  // the import sheet asks first; returns its text and confirms
  const confirmImport = async (shotName) => {
    const sheet = page.getByRole("dialog");
    await sheet.waitFor();
    const more = sheet.getByRole("button", { name: /^Alle \d+ anzeigen$/ });
    if (await more.count()) await more.click();
    const text = await sheet.innerText();
    if (shotName) await shot(shotName);
    await sheet.getByRole("button", { name: "Übernehmen" }).click();
    return text;
  };
  await page.locator('input[accept*=".apkg"]').setInputFiles(fixture);
  let dialogText = await confirmImport("10a-anki-import-sheet");
  await page.getByText(/Importiert: 8 Abschnitte, \d+ Wiederholungen\./).waitFor();
  if (!dialogText.includes("Psalm 23 & mehr")) throw new Error(`unexpected confirm text: ${dialogText}`);
  step(`Anki import: ${(await page.getByText(/Importiert:/).textContent())?.trim()}`);
  await page.locator('input[accept*=".apkg"]').setInputFiles(fixture);
  await page.getByText("Alle Karten aus dieser Datei sind schon in BibleZ.").waitFor();
  step("Anki import again: nothing duplicated");

  await page.goto(`${base}/#/verses`);
  await page.getByText("Psalm 23 & mehr").waitFor();
  await shot("10b-imported");
  // a tab always opens at the top; going back to the list finds it where you left it
  await page.evaluate(() => window.scrollTo(0, 400));
  await page.waitForFunction(() => window.scrollY > 0);
  const listY = await page.evaluate(() => window.scrollY);
  const mainNav = page.getByRole("navigation", { name: "Hauptnavigation" });
  await mainNav.getByRole("link", { name: "Einstellungen" }).click();
  await page.getByRole("heading", { name: "Einstellungen" }).waitFor();
  if ((await page.evaluate(() => window.scrollY)) !== 0) throw new Error("settings tab opened scrolled down");
  await mainNav.getByRole("link", { name: "Verse" }).click();
  await page.getByText("Psalm 23 & mehr").first().waitFor();
  if ((await page.evaluate(() => window.scrollY)) !== 0) throw new Error("verses tab opened scrolled down");
  await page.evaluate(() => window.scrollTo(0, 400));
  await page.waitForFunction((y) => Math.abs(window.scrollY - y) < 2, listY);
  await page.getByRole("link", { name: /^Psalm 23 & mehr/ }).click();
  await page.getByRole("button", { name: "Abhören" }).waitFor();
  if ((await page.evaluate(() => window.scrollY)) !== 0) throw new Error("collection opened scrolled down");
  await page.goBack();
  await page.waitForFunction((y) => Math.abs(window.scrollY - y) < 2, listY);
  step("scroll: tabs open at the top, back finds the list where it was");
  await page.goto(`${base}/#/settings`);

  // start a collection over (confirmed by the dialog handler above)
  await page.goto(`${base}/#/verses`);
  await page.getByRole("link", { name: /^Johannes 3,16/ }).click();
  await page.getByRole("button", { name: "Von vorne anfangen" }).click();
  await page.getByText("Zurückgesetzt. Du lernst „Johannes 3,16“ jetzt von vorne.").waitFor();
  step("collection reset");

  // split a chunk after the fact: one chunk more, kept after a reload
  await page.getByRole("link", { name: "Abschnitte teilen" }).click();
  const chunkBoxes = page.locator(".chunk-box");
  await chunkBoxes.first().waitFor();
  const chunksBefore = await chunkBoxes.count();
  const longChunk = page.locator(".chunk-main").filter({ hasText: /\d+ Wörter$/ }).first();
  await longChunk.click();
  await page.getByRole("button", { name: /^Vor „/ }).first().click();
  await page.getByText(/^Geteilt\. „.+“ ist jetzt ein eigener Abschnitt\.$/).waitFor();
  if ((await chunkBoxes.count()) !== chunksBefore + 1) throw new Error("chunk not split");
  await reload();
  await chunkBoxes.first().waitFor();
  if ((await chunkBoxes.count()) !== chunksBefore + 1) throw new Error("split chunk not persisted after reload");
  step("split a chunk after the fact");
  // and taken back: one split more, then undo → as before
  await longChunk.click();
  await page.getByRole("button", { name: /^Vor „/ }).first().click();
  await page.getByText(/^Geteilt\./).last().waitFor();
  if ((await chunkBoxes.count()) !== chunksBefore + 2) throw new Error("second split missing");
  await page.getByRole("button", { name: "Teilen rückgängig machen" }).click();
  await page.getByText("Rückgängig gemacht. Der Abschnitt ist wieder ganz.").waitFor();
  if ((await chunkBoxes.count()) !== chunksBefore + 1) throw new Error("split not undone");
  await reload();
  await chunkBoxes.first().waitFor();
  if ((await chunkBoxes.count()) !== chunksBefore + 1) throw new Error("undo not persisted after reload");
  step("undo a split");

  // Longer texts: listen (partner), memorize and chain, similar passages
  await page.goto(`${base}/#/verses`);
  await page.getByRole("link", { name: /^Psalm 23 & mehr/ }).click();
  await page.getByRole("button", { name: "Abhören" }).click();
  await page.getByText("Du hörst ab").waitFor();
  const marks = page.locator("button.mark");
  const markCount = await marks.count();
  await marks.first().click();
  if ((await marks.first().getAttribute("aria-pressed")) !== "true") throw new Error("tapping a chunk did not mark it");
  await shot("12-partner");
  await page.getByRole("button", { name: `Fertig · 1× Nochmal, ${markCount - 1}× Gut` }).click();
  await page.getByText("Auswertung").waitFor();
  const applyBtn = page.getByRole("button", { name: /^Übernehmen/ });
  await shot("13-partner-result");
  if (await applyBtn.isVisible().catch(() => false)) {
    const label = await applyBtn.textContent();
    await applyBtn.click();
    await page.getByText(/Wiederholungen? gespeichert\./).waitFor();
    await page.getByRole("button", { name: "Fertig", exact: true }).click();
    step(`listening: ${markCount} chunks marked, ${label?.trim()} written`);
  } else {
    await page.getByRole("button", { name: "Fertig", exact: true }).click();
    step(`listening: ${markCount} chunks marked, nothing due to grade`);
  }

  await page.goto(`${base}/#/settings`);
  // the daily limit goes to older collections first (Philipper: 7 chunks); leave 5 for Psalm 23
  const morePerDay = page.locator(".list-row", { hasText: "Neue Abschnitte pro Tag" }).getByRole("button", { name: "+", exact: true });
  for (let i = 0; i < 12; i++) await morePerDay.click();
  await page.goto(`${base}/#/verses`);
  await page.getByRole("link", { name: /^Psalm 23 6 Verse/ }).click();
  await page.getByRole("link", { name: "Neue Abschnitte einprägen" }).click();
  await page.getByText("Einprägen und verketten").waitFor();
  await shot("14-memorize");
  // each new chunk: 3× "Sitzt", plus one chain from the second chunk on
  const newChunks = await page.locator(".chunk-row").count();
  if (newChunks < 2) throw new Error(`expected new chunks to memorize, got ${newChunks}`);
  const presses = newChunks * 3 + (newChunks - 1);
  for (let i = 0; i < presses; i++) {
    if (i === 6) {
      await page.getByText("Kette 1a → 1b ohne Hilfe").waitFor();
      await shot("15-chain");
    }
    await page.getByRole("button", { name: "Sitzt", exact: true }).click();
  }
  await page.getByText("Eingeprägt!").waitFor();
  await page.getByRole("button", { name: "Weiter zu Stufe 1" }).click();
  await page.getByRole("button", { name: "Aufdecken" }).waitFor();
  step(`memorize and chain: ${newChunks} chunks in ${presses} steps, then stage 1`);

  await page.goto(`${base}/#/verses`);
  await page.getByRole("link", { name: /^Psalm 23 6 Verse/ }).click();
  const stage3 = page.getByRole("group", { name: "Abschnitte auf Stufe 3" });
  if ((await stage3.textContent())?.replace(/\D/g, "") !== "3") throw new Error("stage-3 chunks not stored with the collection");
  await stage3.getByRole("button", { name: "−" }).click();
  await reload();
  if ((await page.getByRole("group", { name: "Abschnitte auf Stufe 3" }).textContent())?.replace(/\D/g, "") !== "2") throw new Error("stage-3 change not persisted");
  step("chunks on stage 3: chosen when adding (3), changed in the collection (2), persisted");
  await page.getByRole("link", { name: /Ähnliche Stellen/ }).click();
  await page.getByRole("button", { name: "Paar anlegen" }).click();
  const selects = page.locator("select.field");
  await selects.nth(0).selectOption({ index: 1 });
  await selects.nth(1).selectOption({ index: 1 });
  await page.getByLabel("Deine Merkhilfe").fill("Merkhilfe aus dem Test");
  await page.getByRole("button", { name: "Speichern" }).click();
  await page.getByText("Merkhilfe aus dem Test").waitFor();
  await shot("16-similar");
  await reload();
  await page.getByText("Merkhilfe aus dem Test").waitFor();
  step("similar passages: pair with memory aid saved and persisted");

  // Study on a small screen with a large font: only the card scrolls, buttons stay visible,
  // revealing scrolls the card to the answer (like Anki)
  await page.goto(`${base}/#/settings`);
  await page.getByRole("button", { name: "A++" }).click();
  await page.setViewportSize({ width: 390, height: 420 });
  await page.goto(`${base}/#/verses`);
  await page.getByRole("link", { name: /^Psalm 23 6 Verse/ }).click();
  await page.getByRole("button", { name: "Löschen" }).waitFor();
  await page.getByRole("button", { name: "Lernen" }).click();
  const revealBtn = page.getByRole("button", { name: "Aufdecken" });
  await revealBtn.waitFor();
  const layout = () => page.evaluate(() => {
    const card = document.querySelector(".study-card");
    const main = document.querySelector("main");
    const buttons = [...document.querySelectorAll("main .btn")].map((b) => b.getBoundingClientRect().bottom);
    return { cardScroll: card.scrollHeight - card.clientHeight, top: card.scrollTop, mainScroll: Math.max(main.scrollHeight - main.clientHeight, document.scrollingElement.scrollHeight - innerHeight), buttonsBottom: Math.max(...buttons), vh: innerHeight };
  });
  // answer cards until one overflows the card area
  let l = await layout();
  for (let i = 0; i < 20; i++) {
    await revealBtn.click();
    l = await layout();
    if (l.cardScroll > 0) break;
    await page.getByRole("button", { name: "Gut", exact: true }).click();
    await revealBtn.waitFor();
  }
  if (l.cardScroll <= 0) throw new Error("no card long enough to test scrolling");
  await page.waitForTimeout(600); // smooth scroll to the answer
  l = await layout();
  await shot("17-study-scroll");
  if (l.mainScroll > 1) throw new Error(`the page scrolls (${l.mainScroll}px), not only the card`);
  if (l.buttonsBottom > l.vh) throw new Error(`buttons below the screen (${l.buttonsBottom} > ${l.vh})`);
  if (l.top <= 0) throw new Error("revealing did not scroll the card to the answer");
  const answerTop = await page.evaluate(() => {
    const card = document.querySelector(".study-card").getBoundingClientRect();
    const answer = document.querySelector(".study-card .answer").getBoundingClientRect();
    const box = document.querySelector(".study-card");
    return { top: answer.top - card.top, atEnd: box.scrollTop + box.clientHeight >= box.scrollHeight - 2 };
  });
  // the answer line is at the top of the card – or the card is scrolled as far as it goes
  if (answerTop.top < 0 || (answerTop.top > 60 && !answerTop.atEnd)) throw new Error(`answer not scrolled into view (${JSON.stringify(answerTop)})`);
  step(`study: card scrolls (${l.cardScroll}px), buttons fixed, reveal scrolls to the answer`);
  await page.setViewportSize({ width: 390, height: 844 });

  // progress: reached by its tab, heatmap of 53 weeks with today's reviews, numbers and chart
  await page.goto(`${base}/#/`);
  await page.getByRole("link", { name: "Fortschritt" }).click();
  await page.getByRole("heading", { name: "Fortschritt", level: 1 }).waitFor();
  const hm = await page.evaluate(() => ({
    cells: document.querySelectorAll(".heatmap .hm-cell").length,
    learned: document.querySelectorAll(".heatmap .hm-cell.level").length,
    todayTitle: [...document.querySelectorAll(".heatmap .hm-cell.level")].at(-1)?.getAttribute("title") ?? "",
    scrolledRight: (() => { const s = document.querySelector(".heatmap-scroll"); return s.scrollLeft + s.clientWidth >= s.scrollWidth - 2; })(),
    page: document.documentElement.scrollWidth <= window.innerWidth,
  }));
  if (hm.cells !== 53 * 7) throw new Error(`heatmap has ${hm.cells} cells, expected ${53 * 7}`);
  if (hm.learned < 1 || !/\d+ Wiederholungen/.test(hm.todayTitle)) throw new Error(`no learning day in the heatmap (${JSON.stringify(hm)})`);
  if (!hm.scrolledRight) throw new Error("heatmap does not start at the newest week");
  if (!hm.page) throw new Error("progress screen is wider than the window");
  await page.getByText("Auf Anhieb gewusst").waitFor();
  await page.locator(".safe-chart-scroll .safe-chart").waitFor();
  const chart = await page.locator(".safe-chart-scroll").evaluate((s) => ({ right: s.scrollLeft + s.clientWidth >= s.scrollWidth - 2, today: s.textContent.includes("Heute") }));
  if (!chart.right || !chart.today) throw new Error(`chart does not start at today (${JSON.stringify(chart)})`);
  await shot("18-progress"); step(`progress: heatmap with ${hm.learned} learning day(s), numbers, chart`);

  // wide screens: rail from 720 px, sidebar with collections from 1100 px, no tab bar at the bottom
  const navBox = () => page.evaluate(() => {
    const r = document.querySelector(".tabs").getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height, vh: window.innerHeight, overflow: document.documentElement.scrollWidth > window.innerWidth };
  });
  await page.setViewportSize({ width: 834, height: 1100 });
  await page.goto(`${base}/#/`);
  await page.getByRole("heading", { name: "Heute" }).waitFor();
  let nav = await navBox();
  if (nav.left !== 0 || nav.top !== 0 || nav.width > 120 || nav.height < nav.vh - 2) throw new Error(`tablet: no rail on the left (${JSON.stringify(nav)})`);
  if (nav.overflow) throw new Error("tablet: page wider than the window");
  await shot("19-tablet-today");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator(".nav-collection").first().waitFor();
  nav = await navBox();
  if (nav.width < 240 || nav.height < nav.vh - 2) throw new Error(`desktop: no sidebar (${JSON.stringify(nav)})`);
  const sideCollections = await page.locator(".nav-collection").count();
  const twoColumns = await page.evaluate(() => {
    const [a, b] = [document.querySelector(".today-top .hero"), document.querySelector(".today-side")].map((e) => e?.getBoundingClientRect());
    return !!a && !!b && b.left > a.right - 1 && Math.abs(a.top - b.top) < 2;
  });
  if (!twoColumns) throw new Error("desktop: today is not laid out in two columns");
  await shot("20-desktop-today");
  await page.locator('.nav-collection[href^="#/verse/"]').first().click();
  await page.locator('.nav-collection[aria-current="page"]').waitFor();
  await page.goto(`${base}/#/study`);
  await page.waitForTimeout(300);
  if (await page.locator(".tabs").isVisible()) throw new Error("desktop: navigation shown while studying");
  await page.keyboard.press("Escape");
  await page.getByRole("heading", { name: "Heute" }).waitFor();
  await shot("21-desktop-after-study");
  step(`wide layout: rail on tablet, sidebar with ${sideCollections} collection(s) on desktop, focus mode, Esc`);
  await page.setViewportSize({ width: 390, height: 844 });
  // the sidebar collections disappear once the media query reports the narrow window
  await page.waitForFunction(() => document.querySelectorAll(".nav-collection").length === 0, null, { timeout: 3000 })
    .catch(() => { throw new Error("phone: sidebar collections still rendered"); });

  await page.goto(`${base}/#/settings`);
  await page.getByRole("button", { name: "A+", exact: true }).click();

  await page.getByRole("button", { name: "Dunkel" }).click();
  await page.goto(`${base}/#/`);
  await page.getByRole("heading", { name: "Heute" }).waitFor();
  await shot("11-today-dark"); step("dark mode");

  // (last: it takes today's new chunks) simple verse notes (reference / verse) are converted into chunks with a reference card
  const simple = fileURLToPath(new URL("../../../packages/core/test/fixtures/anki-simple-modern.apkg", import.meta.url));
  await page.goto(`${base}/#/settings`);
  await page.locator('input[accept*=".apkg"]').setInputFiles(simple);
  dialogText = await confirmImport("10b-simple-import-sheet");
  await page.getByText(/Importiert: \d+ Abschnitte, \d+ Wiederholungen\./).waitFor();
  if (!dialogText.includes("7 einfache Karte(n)") || !dialogText.includes("4 Zeile(n)") || !dialogText.includes("5. Mose 31,6 💪") || !dialogText.includes("Psalm 23 (Lücke) (2, 4)")) throw new Error(`unexpected confirm text: ${dialogText}`);
  // short collections are shown together; the list can be sorted
  await page.goto(`${base}/#/verses`);
  await page.getByRole("button", { name: "Bibel", exact: true }).click();
  const group = page.locator(".group-head");
  await group.getByText("Einzelne Lernverse").waitFor();
  await group.click();
  const inGroup = await page.locator(".group-list .import-title").allTextContents();
  if (inGroup[0] !== "5. Mose 31,6 💪" || inGroup[1] !== "Ps 23,1" || inGroup.at(-1) !== "Zwei Wege zur Wahl") throw new Error(`unexpected group: ${inGroup.join(" | ")}`);
  await shot("10c-verses-grouped");
  step(`verse list: ${inGroup.length} short collections grouped, Bible order`);
  await page.getByRole("button", { name: "Neueste", exact: true }).click();
  await page.getByText("Röm 8,28", { exact: true }).first().click();
  await page.getByText("Stelle abfragen (Text → Stelle)").waitFor();
  await page.getByText("Wir wissen aber,", { exact: false }).first().waitFor();
  await shot("10b-simple-import");
  step("Anki import of simple verse notes: converted, with reference card");
  await page.goto(`${base}/#/settings`);
  await page.locator('input[accept*=".apkg"]').setInputFiles(simple);
  await page.getByText("Alle Karten aus dieser Datei sind schon in BibleZ.").waitFor();
  step("simple verse notes again: nothing duplicated");

  // iOS trial and full version: the web never shows it …
  await page.goto(`${base}/#/settings`);
  await page.getByRole("heading", { name: "Einstellungen" }).waitFor();
  if (await page.getByText("BibleZ Vollversion").count()) throw new Error("web: full version shown in settings");
  await page.goto(`${base}/#/unlock`);
  await page.getByRole("heading", { name: "Heute" }).waitFor();
  if (await page.locator(".trial-hint").count()) throw new Error("web: trial hint on today");
  step("web: no trial, no unlock screen");
  // … the test hook makes the browser behave like the iOS app (hash navigation keeps it)
  await page.goto(`${base}/#/verses`);
  const firstId = (await page.locator('a[href^="#/verse/"]').first().getAttribute("href")).split("/").pop();
  await page.goto(`${base}/#/`);
  await page.getByRole("heading", { name: "Heute" }).waitFor();
  const DAY = 86_400_000;
  const simulate = (status) => page.evaluate((s) => window.biblezSimulateUnlock(s), status);
  // not started: learning asks to start the trial and opens right after
  await simulate({ trialStartedAt: null, purchased: false, environment: "production" });
  await page.getByText("14 Tage kostenlos testen").waitFor();
  await page.goto(`${base}/#/add`);
  await page.getByText("einmalig 6,99 €", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Vollversion kaufen · 6,99 €" }).waitFor();
  await shot("21-trial-start");
  await page.getByRole("button", { name: "Testzeit kostenlos starten" }).click();
  await page.getByLabel("Stelle").waitFor();
  await page.goto(`${base}/#/unlock`);
  await page.getByText("Noch 14 Tage kostenlos testen").waitFor();
  if (await page.getByRole("button", { name: "Testzeit kostenlos starten" }).count()) throw new Error("iOS trial: start offered again");
  await page.goto(`${base}/#/`);
  step("iOS trial: started by the user, locked screen opens");
  await simulate({ trialStartedAt: Date.now() - 12 * DAY - 60_000, purchased: false, environment: "sandbox" });
  await page.getByText("Noch 2 Tage testen").waitFor();
  await page.goto(`${base}/#/study`);
  await page.waitForTimeout(150);
  if (await page.getByRole("heading", { name: "BibleZ Vollversion" }).count()) throw new Error("iOS trial: study locked within the trial");
  step("iOS trial: hint in the last days, learning open");
  await simulate({ trialStartedAt: Date.now() - 20 * DAY, purchased: false, environment: "sandbox" });
  for (const route of ["study", `recite/${firstId}`, `memorize/${firstId}`, `partner/${firstId}`, "add"]) {
    await page.goto(`${base}/#/${route}`);
    await page.getByRole("heading", { name: "BibleZ Vollversion" }).waitFor({ timeout: 3000 })
      .catch(() => { throw new Error(`iOS expired: #/${route} not locked`); });
  }
  await page.getByRole("button", { name: "Vollversion kaufen · 6,99 €" }).waitFor();
  await page.getByRole("button", { name: "Käufe wiederherstellen" }).waitFor();
  await page.getByText("Deine Testzeit ist vorbei").waitFor();
  await shot("22-unlock-dark");
  for (const route of ["verses", `verse/${firstId}`, "progress", "settings"]) {
    await page.goto(`${base}/#/${route}`);
    await page.waitForTimeout(150);
    if (await page.getByRole("heading", { name: "BibleZ Vollversion" }).count()) throw new Error(`iOS expired: #/${route} must stay free`);
  }
  await page.getByText("Entwickler (nur TestFlight)").waitFor();
  await page.goto(`${base}/#/`);
  await page.getByText("Testzeit vorbei – Lesen und Fortschritt bleiben frei").click();
  await page.getByRole("button", { name: "Käufe wiederherstellen" }).click();
  await page.getByText("Für diese Apple-ID wurde kein Kauf gefunden.").waitFor();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(200);
  await shot("23-unlock-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  step("iOS expired: learning screens and adding verses locked, reading/progress/settings free, restore");
  // developer switch (TestFlight only): fresh trial opens again, expired locks again
  await page.goto(`${base}/#/settings`);
  await page.getByRole("button", { name: "Testzeit neu" }).click();
  await page.getByText("Noch 14 Tage testen").waitFor();
  await page.getByRole("button", { name: "Testzeit abgelaufen" }).click();
  await page.getByText("Testzeit vorbei – Vollversion").waitFor();
  step("developer switch: fresh / expired");
  await page.goto(`${base}/#/unlock`);
  await page.getByRole("button", { name: "Vollversion kaufen · 6,99 €" }).click();
  await page.getByText("Freigeschaltet", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Weiter" }).waitFor();
  await page.goto(`${base}/#/add`);
  await page.waitForTimeout(150);
  if (await page.getByRole("heading", { name: "BibleZ Vollversion" }).count()) throw new Error("iOS purchased: still locked");
  step("purchase unlocks for good");
  await simulate(null);

  // profiles: several people on one device, each with their own data
  await page.goto(`${base}/#/verses`);
  await page.getByRole("heading", { name: "Meine Verse" }).waitFor();
  const mainCollections = await page.locator('a[href^="#/verse/"]').count();
  await page.goto(`${base}/#/settings`);
  await page.getByRole("button", { name: "Profil hinzufügen" }).click();
  await page.getByLabel("Name").fill("Lena");
  await page.getByRole("button", { name: "Anlegen" }).click();
  await page.getByRole("button", { name: "Wechseln: Lena" }).click();
  await page.waitForLoadState("load");
  // a chapter as the first text: read it once, today's chunks in front, the button in view
  await page.getByRole("button", { name: "Anderen Vers wählen" }).click();
  await page.getByLabel("Stelle").fill("Ps 23");
  await page.getByText(/Verse: 6 ·/).waitFor();
  await shot("22-add-chapter");
  await page.getByRole("button", { name: "Andere Übersetzung?" }).click();
  if ((await page.getByLabel("Titel").inputValue()) !== "Psalm 23") throw new Error("the passage was not carried over as title");
  await page.getByRole("link", { name: /Text bei Bibleserver holen/ }).waitFor();
  await page.getByRole("button", { name: "Stelle suchen" }).click();
  await page.getByRole("button", { name: "Hinzufügen", exact: true }).click();
  await page.getByText("Lies den Text einmal ganz").waitFor();
  if ((await page.locator(".chunk").count()) !== 5) throw new Error("today's chunks are not in front");
  await page.getByRole("button", { name: "Ganzen Text zeigen" }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  const readyBox = await page.getByRole("button", { name: "Ich bin bereit" }).boundingBox();
  if (!readyBox || readyBox.y + readyBox.height > 844) throw new Error("the start button is out of view on a long text");
  await shot("23-read-chapter");
  step("chapter: folded to today's chunks, start button stays in view");
  await page.evaluate(() => window.biblezFlush?.());
  await page.goto(`${base}/#/`);
  await page.getByRole("link", { name: "Profil wechseln (Lena)" }).waitFor();
  await shot("24-profile-today");
  // a fresh start asks who is learning
  const fresh = await ctx.newPage();
  await fresh.goto(`${base}/`);
  await fresh.getByRole("heading", { name: "Wer lernt?" }).waitFor();
  await fresh.getByRole("button", { name: /Profil 1/ }).click();
  await fresh.goto(`${base}/#/verses`);
  await fresh.getByRole("heading", { name: "Meine Verse" }).waitFor();
  await fresh.waitForTimeout(200);
  if ((await fresh.locator('a[href^="#/verse/"]').count()) !== mainCollections) throw new Error("profile 1 does not have its own collections");
  await fresh.close();
  await page.goto(`${base}/#/verses`);
  await page.getByRole("heading", { name: "Meine Verse" }).waitFor();
  await page.waitForTimeout(200);
  if ((await page.locator('a[href^="#/verse/"]').count()) !== 1) throw new Error("profile Lena does not have its own collection");
  // many collections: the sidebar and the progress screen show a few, with a way to all of them
  const many = ["Joh 3,16", "Röm 8,28", "Jes 41,10", "Mt 6,33", "Jos 1,9", "Gal 2,20", "Röm 12,1", "Eph 2,8", "Phil 4,6"];
  for (const reference of many) {
    await page.goto(`${base}/#/add`);
    await page.getByLabel("Stelle").fill(reference);
    await page.getByRole("button", { name: "Hinzufügen", exact: true }).click();
    await page.getByText("ist hinzugefügt").waitFor();
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${base}/#/progress`);
  await page.getByRole("link", { name: "Alle 10 Sammlungen" }).waitFor();
  if ((await page.locator('.nav-collection[href^="#/verse/"]').count()) !== 7) throw new Error("sidebar does not show 7 of 10 collections");
  // progress needs a first review
  await page.goto(`${base}/#/study`);
  await page.getByRole("button", { name: "Aufdecken" }).click();
  await page.getByRole("button", { name: "Gut", exact: true }).click();
  await page.goto(`${base}/#/progress`);
  await page.locator(".collection-rows").waitFor();
  if ((await page.locator(".collection-rows > a").count()) !== 6) throw new Error("progress does not start with 6 collections");
  await page.locator(".collection-rows").scrollIntoViewIfNeeded();
  await shot("25-desktop-progress-many");
  await page.getByRole("button", { name: "Alles zeigen" }).click();
  if ((await page.locator(".collection-rows > a").count()) !== 10) throw new Error("progress does not show all collections");
  await page.setViewportSize({ width: 390, height: 844 });
  step("many collections: short lists in sidebar and progress, all of them one click away");
  // back to profile 1 and delete Lena: a single profile starts without asking again
  await page.goto(`${base}/#/profiles`);
  await page.getByRole("button", { name: /Profil 1/ }).click();
  await page.waitForLoadState("load");
  await page.getByRole("heading", { name: "Heute" }).waitFor();
  await page.goto(`${base}/#/settings`);
  await page.getByRole("button", { name: "Lena", exact: true }).click();
  await page.getByRole("button", { name: "Profil löschen: Lena" }).click();
  await page.getByRole("button", { name: "Lena", exact: true }).waitFor({ state: "detached" });
  const single = await ctx.newPage();
  await single.goto(`${base}/`);
  await single.getByRole("heading", { name: "Heute" }).waitFor();
  await single.close();
  step("profiles: own data per profile, chosen at start, switched and deleted");

  // Hebrew: runs right to left, and hints keep vowel points and accents on their letters
  const hebrewCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "en-US" });
  const he = await hebrewCtx.newPage();
  he.on("pageerror", (e) => errors.push(String(e)));
  const heShot = async (name) => shots && he.screenshot({ path: `${shots}/${name}.png` });
  await he.goto(`${base}/`);
  await he.getByRole("button", { name: "Skip" }).click();
  await he.getByRole("heading", { name: "Today" }).waitFor();
  await he.goto(`${base}/#/add`);
  await he.getByRole("button", { name: "Paste text" }).click();
  await he.getByLabel("Title").fill("Psalm 23");
  await he.getByLabel("Your text").fill("1 מִזְמ֥וֹר לְדָוִ֑ד יְהוָ֥ה רֹ֝עִ֗י לֹ֣א אֶחְסָֽר׃ 2 בִּנְא֣וֹת דֶּ֭שֶׁא יַרְבִּיצֵ֑נִי עַל־מֵ֖י מְנֻח֣וֹת יְנַהֲלֵֽנִי׃");
  await he.getByText(/Verses: 2 · chunks: 2/i).waitFor();
  await he.getByRole("button", { name: "Adjust" }).click();
  await he.getByText("6 words").waitFor();
  await he.locator(".chunk-main").first().click();
  await heShot("26-hebrew-add");
  await he.getByRole("button", { name: "Add", exact: true }).click();
  await he.locator(".chunk").first().waitFor();
  await heShot("27-hebrew-read");
  const rtl = (loc) => loc.evaluate((el) => getComputedStyle(el).direction === "rtl" && getComputedStyle(el).textAlign === "start");
  if (!(await rtl(he.locator(".chunk .verse").first()))) throw new Error("Hebrew chunk does not run right to left");
  // a mark after a gap or a space has lost its letter
  const stray = /(^|[\s_])\p{M}/u;
  await he.goto(`${base}/#/study`);
  const hint = await he.locator(".study-card .prompt").textContent();
  if (stray.test(hint) || hint.split(" ").length !== 6) throw new Error(`Hebrew hint is broken: ${hint}`);
  if (!(await rtl(he.locator(".study-card .verse").first()))) throw new Error("Hebrew study card does not run right to left");
  await heShot("28-hebrew-study");
  await he.getByRole("button", { name: "Reveal" }).click();
  await heShot("29-hebrew-answer");
  await he.goto(`${base}/#/verses`);
  await he.getByRole("button", { name: "Recite" }).first().click();
  const first = he.locator(".recite-verse").first();
  await first.getByText("Word endings missing").waitFor();
  const masked = await first.locator(".verse").textContent();
  if (stray.test(masked) || masked.split(" ").length !== 6) throw new Error(`Hebrew recitation is broken: ${masked}`);
  if (!(await rtl(first.locator(".verse")))) throw new Error("Hebrew recitation does not run right to left");
  await heShot("30-hebrew-recite");
  step("Hebrew: right to left, words and hints keep their vowel points");

  // Chinese: no spaces between words – split by hand, hints with visible gaps, no space added
  await he.goto(`${base}/#/add`);
  await he.getByRole("button", { name: "Paste text" }).click();
  await he.getByLabel("Title").fill("John 3:16");
  const chinese = "神爱世人，甚至将他的独生子赐给他们，叫一切信他的，不至灭亡，反得永生。";
  await he.getByLabel("Your text").fill(chinese);
  await he.getByText(/Verses: 1 · chunks: 2/i).waitFor();
  await he.getByRole("button", { name: "Adjust" }).click();
  await he.locator(".chunk-main").first().click();
  await he.locator(".word-chip").nth(4).click();
  await he.getByText(/Verses: 1 · chunks: 3/i).waitFor();
  await heShot("31-chinese-add");
  await he.getByRole("button", { name: "Add", exact: true }).click();
  await he.locator(".chunk").first().waitFor();
  await he.goto(`${base}/#/verses`);
  await he.getByText("John 3:16").first().click();
  await he.getByText(chinese, { exact: true }).waitFor();
  await he.getByRole("button", { name: "Recite" }).first().click();
  const zh = await he.locator(".recite-verse .verse").first().textContent();
  if (!/^神爱世_，甚_/.test(zh)) throw new Error(`Chinese recitation is broken: ${zh}`);
  await heShot("32-chinese-recite");
  await hebrewCtx.close();
  step("Chinese: words found without spaces, split by hand, joined unchanged");

  if (errors.length) throw new Error("console errors:\n" + errors.join("\n"));
  console.log("\nE2E PASS");
} catch (e) {
  await shot("zz-failure");
  console.error("\nE2E FAIL:", e.message, errors.length ? "\n" + errors.join("\n") : "");
  process.exitCode = 1;
} finally {
  await browser.close();
  if (server) try { process.kill(-server.pid, "SIGTERM"); } catch {}
}
