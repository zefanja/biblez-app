// Phone screenshots for the store listings (F-Droid, IzzyOnDroid; fastlane layout), German and
// English, taken from the built web app with fresh data.
// Usage: pnpm --filter @biblez/client build && node tools/store-screenshots.mjs
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 4197;
const URL = `http://localhost:${PORT}/`;

const server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort"], {
  cwd: join(root, "apps", "client"),
  stdio: "ignore",
});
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
  for (const locale of ["de-DE", "en-US"]) {
    const out = join(root, "fastlane", "metadata", "android", locale, "images", "phoneScreenshots");
    mkdirSync(out, { recursive: true });
    // 360×760 dp at 3x: 1080×2280 px, a common phone
    const page = await browser.newPage({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 3, locale });
    const shot = async (name) => {
      await page.waitForTimeout(600);
      await page.screenshot({ path: join(out, `${name}.png`) });
    };
    await page.goto(URL);
    await page.waitForFunction(() => !document.getElementById("splash"), null, { timeout: 15000 });
    await shot("1_welcome");
    // first verse: start, "I'm ready" (by the primary button: the welcome screen also has "Skip"),
    // then two chunks "good", so the card shows the context as running text and a chunk with gaps
    await page.locator("button.btn.primary:visible").first().click();
    await page.waitForTimeout(800);
    await page.locator("button.btn.primary:visible").first().click();
    await page.waitForTimeout(800);
    for (let i = 0; i < 2; i++) {
      await page.locator("button:visible").last().click(); // reveal
      await page.waitForTimeout(500);
      await page.locator("button:visible").last().click(); // good
      await page.waitForTimeout(800);
    }
    await shot("2_study");
    // a few more collections from the suggestions (Ps 23, Rom 8:28, Mt 6:33)
    for (const [i, chip] of [1, 2, 6].entries()) {
      await page.goto(`${URL}#/add`);
      await page.waitForTimeout(600);
      await page.locator(".chip").nth(chip).click();
      await page.waitForTimeout(1200);
      if (i === 0) await shot("5_add");
      await page.locator("button:visible").last().click();
      await page.waitForTimeout(1000);
    }
    await page.goto(URL);
    await shot("3_today");
    await page.goto(`${URL}#/verses`);
    await shot("4_verses");
    await page.goto(`${URL}#/settings`);
    await shot("6_settings");
    await page.close();
  }
  await browser.close();
  console.log("screenshots in fastlane/metadata/android/*/images/phoneScreenshots");
} finally {
  server.kill();
}
