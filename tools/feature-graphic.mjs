// Google Play feature graphic (1024×500 PNG), German and English, into the fastlane layout
// (fastlane/metadata/android/<locale>/images/featureGraphic.png).
// Built from the app icon, the app's colours and fonts and a phone screenshot of the study screen.
// Usage: node tools/feature-graphic.mjs   (run `pnpm screenshots` first if the app's look changed)

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fastlane = join(root, "fastlane", "metadata", "android");
const fonts = join(root, "apps", "client", "node_modules");

const dataUrl = (file, type) => `data:${type};base64,${readFileSync(file).toString("base64")}`;
const font = (pkg, file) => dataUrl(join(fonts, pkg, "files", file), "font/woff2");

// <br> sets the line breaks by hand where the automatic ones look odd
const TEXT = {
  "de-DE": { tagline: "Bibelverse<br>auswendig lernen", sub: "Ein paar Minuten am Tag –<br>Vers für Vers." },
  "en-US": { tagline: "Memorize Bible verses", sub: "A few minutes a day – step by step, by heart." },
};

const html = (locale) => {
  const t = TEXT[locale];
  const icon = dataUrl(join(root, "design", "icon", "icon-full.svg"), "image/svg+xml");
  const shot = dataUrl(join(fastlane, locale, "images", "phoneScreenshots", "2_study.png"), "image/png");
  return `<!doctype html><html><head><style>
  @font-face { font-family: Figtree; font-weight: 500; src: url(${font("@fontsource/figtree", "figtree-latin-500-normal.woff2")}); }
  @font-face { font-family: Figtree; font-weight: 600; src: url(${font("@fontsource/figtree", "figtree-latin-600-normal.woff2")}); }
  @font-face { font-family: Literata; font-weight: 100 900; src: url(${font("@fontsource-variable/literata", "literata-latin-wght-normal.woff2")}); }
  * { box-sizing: border-box; }
  body { margin: 0; }
  .card { position: relative; width: 1024px; height: 500px; overflow: hidden;
    background: radial-gradient(circle at 78% 30%, #3a7d75 0%, #2C6A63 45%, #1f4f49 100%); color: #FBF8F2; }
  .text { position: absolute; left: 72px; top: 0; bottom: 0; width: 520px;
    display: flex; flex-direction: column; justify-content: center; }
  .brand { display: flex; align-items: center; gap: 22px; margin-bottom: 30px; }
  .brand img { width: 96px; height: 96px; border-radius: 22px; box-shadow: 0 0 0 2px rgba(251,248,242,.25), 0 8px 24px rgba(0,0,0,.25); }
  .brand span { font-family: Literata; font-weight: 600; font-size: 68px; letter-spacing: -1px; }
  .tagline { font-family: Literata; font-weight: 500; font-size: 40px; line-height: 1.15; letter-spacing: -0.3px; }
  .sub { margin-top: 14px; font-family: Figtree; font-weight: 500; font-size: 23px; line-height: 1.35; color: #d5e8e4; }
  .phone { position: absolute; left: 650px; top: 56px; width: 300px; height: 620px; border-radius: 44px;
    background: #141917; padding: 11px; transform: rotate(-6deg); box-shadow: 0 24px 60px rgba(0,0,0,.35); }
  .phone img { width: 100%; height: auto; border-radius: 34px; display: block; }
  .leaf { position: absolute; right: -60px; bottom: -80px; width: 300px; height: 300px; border-radius: 50%;
    background: #6FA39B; opacity: .18; }
</style></head><body><div class="card">
  <div class="leaf"></div>
  <div class="phone"><img src="${shot}"></div>
  <div class="text">
    <div class="brand"><img src="${icon}"><span>BibleZ</span></div>
    <div class="tagline">${t.tagline}</div>
    <div class="sub">${t.sub}</div>
  </div>
</div></body></html>`;
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 });
for (const locale of Object.keys(TEXT)) {
  await page.setContent(html(locale));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete));
  const target = join(fastlane, locale, "images", "featureGraphic.png");
  await page.screenshot({ path: target, clip: { x: 0, y: 0, width: 1024, height: 500 } });
  console.log(target);
}
await browser.close();
