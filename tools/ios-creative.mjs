// App Store product page images (header 3840×1646, search results 3840×2560), German and English:
// Psalm 119:11 with less and less help, next to the sprout in the heart. Everything that matters
// stays in the safe area (the App Store crops the rest). PNG without transparency.
// Usage: pnpm creative:ios   (GUIDES=1 draws the safe area, to check the layout)
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const font = readFileSync(join(root, "apps/client/node_modules/@fontsource-variable/literata/files/literata-latin-wght-normal.woff2")).toString("base64");

// safe: width, height of the centred safe area
const FORMATS = [
  { id: "header", width: 3840, height: 1646, safe: [1646, 661], size: 82, heart: 0 },
  { id: "search", width: 3840, height: 2560, safe: [2168, 1030], size: 106, heart: 400 },
];
const LINES = {
  "de-DE": ["Ich behalte dein Wort in meinem Herzen", "Ich b… dein W… in meinem H…", "I… b… d… W… i… m… H…"],
  "en-US": ["I have hidden Your word in my heart", "I have h… Your w… in my h…", "I h… h… Y… w… i… m… h…"],
};
// the mark of design/icon/icon-full.svg without its background
const mark = (heart, sprout, leaf) => `<svg viewBox="20 29 60 51" xmlns="http://www.w3.org/2000/svg">
  <path d="M50 36 C44 27 24 26 22 43 C21 57 36 67 50 78 C64 67 79 57 78 43 C76 26 56 27 50 36 Z" fill="${heart}"/>
  <path d="M50 68 V47" stroke="${sprout}" stroke-width="3" stroke-linecap="round"/>
  <path d="M50 59 C43 59.5 37 55 36 47 C44 47 49.5 51 50 59 Z" fill="${sprout}"/>
  <path d="M50 53 C50.5 44.5 56.5 39 65 38 C65 46.5 58.5 52 50 53 Z" fill="${leaf}"/>
  <path d="M36 68 Q43 64.5 50 68 Q57 64.5 64 68 L64 71.5 Q57 68 50 71.5 Q43 68 36 71.5 Z" fill="${sprout}"/></svg>`;

const browser = await chromium.launch();
for (const [locale, lines] of Object.entries(LINES)) {
  const out = join(root, "fastlane", "creative", locale);
  mkdirSync(out, { recursive: true });
  for (const f of FORMATS) {
    const page = await browser.newPage({ viewport: { width: f.width, height: f.height }, deviceScaleFactor: 1 });
    const side = f.height * 1.02;
    await page.setContent(`<style>
      @font-face { font-family: L; src: url(data:font/woff2;base64,${font}); font-weight: 200 900; }
      body { margin: 0; width: 100vw; height: 100vh; overflow: hidden; position: relative; background: radial-gradient(ellipse at center, #33776f 0%, #2C6A63 45%, #215049 100%); }
      .side { position: absolute; top: 50%; width: ${side}px; transform: translateY(-50%) rotate(var(--r)); opacity: .55; }
      .center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
      .heart { width: ${f.heart}px; margin-bottom: ${f.heart * 0.14}px; }
      p { font: 560 ${f.size}px/1.5 L; margin: 0; color: #FBF8F2; white-space: nowrap; }
      p:nth-of-type(2) { opacity: .78; } p:nth-of-type(3) { opacity: .56; }
      .safe { position: absolute; left: 50%; top: 50%; width: ${f.safe[0]}px; height: ${f.safe[1]}px; transform: translate(-50%, -50%); outline: 6px dashed #f80; }
    </style>
    <div class="side" style="left: ${-side * 0.42}px; --r: -14deg">${mark("#2f716a", "#28615a", "#3b8178")}</div>
    <div class="side" style="right: ${-side * 0.42}px; --r: 14deg">${mark("#2f716a", "#28615a", "#3b8178")}</div>
    <div class="center">${f.heart ? `<div class="heart">${mark("#FBF8F2", "#2C6A63", "#6FA39B")}</div>` : ""}${lines.map((l) => `<p>${l}</p>`).join("")}</div>
    ${process.env.GUIDES ? '<div class="safe"></div>' : ""}`);
    await page.evaluate(() => document.fonts.ready);
    const box = await page.evaluate(() => {
      const r = [...document.querySelectorAll(".heart, p")].map((e) => e.getBoundingClientRect());
      return [Math.max(...r.map((b) => b.right)) - Math.min(...r.map((b) => b.left)), Math.max(...r.map((b) => b.bottom)) - Math.min(...r.map((b) => b.top))];
    });
    if (box[0] > f.safe[0] || box[1] > f.safe[1]) throw new Error(`${locale} ${f.id}: content ${box.map(Math.round)} larger than the safe area ${f.safe}`);
    await page.screenshot({ path: join(out, `${f.id}.png`) });
    await page.close();
  }
}
await browser.close();
console.log("images in fastlane/creative");
