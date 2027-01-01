// App Store screenshots (iPhone 6.9" and 6.3", iPad 13"; German and English) in the layout of fastlane
// deliver, plus the review screenshots of the two in-app purchases. Taken from the built web app
// in the iOS mode of the E2E tests; each store image gets a caption above the screen.
// No settings (the browser names another platform there) and no prices in the store images.
// Usage: pnpm screenshots:ios
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const client = join(root, "apps", "client");
const PORT = 4198;
const URL = `http://localhost:${PORT}/`;

const DEVICES = [
  // app: size of the screen in the picture, if it differs (a smaller iPad: larger text)
  { id: "iphone69", width: 440, height: 956, scale: 3, inset: 34, radius: 44, title: 33, top: 58 }, // 1320×2868
  { id: "iphone63", width: 402, height: 874, scale: 3, inset: 31, radius: 42, title: 30, top: 53 }, // 1206×2622
  { id: "ipad13", width: 1032, height: 1376, scale: 2, inset: 84, radius: 34, title: 50, top: 64, app: { width: 744, height: 1000 } }, // 2064×2752
];
const CAPTIONS = {
  "de-DE": {
    study: "Vers für Vers, mit immer weniger Hilfe",
    today: "Ein paar Minuten am Tag genügen",
    partner: "Gemeinsam lernen und sich abhören",
    verses: "Alle deine Verse im Blick",
    recite: "Ganze Abschnitte frei aufsagen",
  },
  "en-US": {
    study: "Verse by verse, with less and less help",
    today: "A few minutes a day are enough",
    partner: "Learn together and test each other",
    verses: "All your verses at a glance",
    recite: "Recite whole passages from memory",
  },
};
const font = readFileSync(join(client, "node_modules/@fontsource-variable/literata/files/literata-latin-wght-normal.woff2")).toString("base64");

const server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort"], { cwd: client, stdio: "ignore", detached: true });
try {
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(URL)).ok) break;
    } catch {
      if (i > 50) throw new Error("vite preview did not start");
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  const browser = await chromium.launch();

  const capture = async (locale, device) => {
    const size = { viewport: { width: device.width, height: device.height }, deviceScaleFactor: device.scale };
    const context = await browser.newContext({ ...size, locale });
    const stage = await context.newPage();
    const touch = await browser.newContext({
      viewport: device.app ?? size.viewport,
      deviceScaleFactor: device.app ? (device.scale * device.width) / device.app.width : device.scale,
      hasTouch: true,
      isMobile: true,
      locale,
    });
    const page = await touch.newPage();
    const out = join(root, "fastlane", "screenshots", locale);
    mkdirSync(out, { recursive: true });
    const order = ["study", "today", "partner", "verses", "recite"];
    const shot = async (name) => {
      await page.waitForTimeout(600);
      const image = (await page.screenshot()).toString("base64");
      await stage.setContent(`<style>
        @font-face { font-family: L; src: url(data:font/woff2;base64,${font}); font-weight: 200 900; }
        body { margin: 0; height: 100vh; overflow: hidden; background: #2C6A63; display: flex; flex-direction: column; align-items: center; }
        h1 { font: 600 ${device.title}px/1.2 L; color: #fff; text-align: center; text-wrap: balance; margin: ${device.top}px 28px ${device.top * 0.6}px; }
        img { width: calc(100% - ${2 * device.inset}px); border-radius: ${device.radius}px ${device.radius}px 0 0; box-shadow: 0 0 0 7px #1d2422; }
      </style><h1>${CAPTIONS[locale][name]}</h1><img src="data:image/png;base64,${image}">`);
      await stage.evaluate(() => document.fonts.ready.then(() => document.images[0].decode()));
      await stage.screenshot({ path: join(out, `${device.id}_${order.indexOf(name) + 1}_${name}.png`) });
    };
    const simulate = (trialStartedAt, purchased) =>
      page.evaluate(([s, p]) => window.biblezSimulateUnlock({ trialStartedAt: s, purchased: p, environment: "production" }), [trialStartedAt, purchased]);

    await page.goto(URL);
    await page.waitForFunction(() => !document.getElementById("splash"), null, { timeout: 15000 });
    await simulate(null, true);
    await page.locator("button.btn.primary:visible").first().click();
    await page.waitForTimeout(800);
    await page.locator("button.btn.primary:visible").first().click();
    await page.waitForTimeout(800);
    for (let i = 0; i < 2; i++) {
      await page.locator("button:visible").last().click(); // reveal
      await page.waitForTimeout(400);
      await page.locator("button:visible").last().click(); // good
      await page.waitForTimeout(700);
    }
    await shot("study");
    for (const chip of [1, 2, 6]) {
      await page.goto(`${URL}#/add`);
      await page.waitForTimeout(500);
      await page.locator(".chip").nth(chip).click();
      await page.waitForTimeout(1000);
      await page.locator("button:visible").last().click();
      await page.waitForTimeout(900);
    }
    await page.goto(`${URL}#/`);
    await shot("today");
    await page.goto(`${URL}#/verses`);
    await shot("verses");
    const psalm = page.locator('a[href^="#/verse/"]', { hasText: "Psalm 23" }).first();
    const id = (await psalm.getAttribute("href")).split("/").pop();
    await page.goto(`${URL}#/recite/${id}`);
    await shot("recite");
    // partner mode, with one chunk marked as wrong
    await page.goto(`${URL}#/partner/${id}`);
    await page.waitForTimeout(500);
    await page.locator("main button", { hasText: locale === "de-DE" ? "mir wird nichts mangeln" : "I shall not want" }).first().click();
    await shot("partner");

    // what App Review sees of the two purchases: plain screens
    if (device.id === "iphone69" && locale === "en-US") {
      const review = join(root, "fastlane", "iap-review");
      mkdirSync(review, { recursive: true });
      await page.goto(`${URL}#/unlock`);
      for (const [name, start] of [["trial14", null], ["full", Date.now() - 20 * 86_400_000]]) {
        await simulate(start, false);
        // the price is loaded when the screen opens
        await page.goto(`${URL}#/progress`);
        await page.goto(`${URL}#/unlock`);
        await page.waitForTimeout(600);
        await page.screenshot({ path: join(review, `${name}.png`) });
      }
    }
    await touch.close();
    await context.close();
  };
  await Promise.all(Object.keys(CAPTIONS).flatMap((l) => DEVICES.map((d) => capture(l, d))));
  await browser.close();
  console.log("screenshots in fastlane/screenshots and fastlane/iap-review");
} finally {
  process.kill(-server.pid);
}
