// Tutorial videos for YouTube and the help pages: drives the built web app in a 1920×1080 "stage"
// (phone frame on the left, captions on the right), records it frame by frame via the DevTools
// screencast and encodes H.264 MP4 with ffmpeg. Also writes .srt subtitles and YouTube chapters.
// Usage: pnpm --filter @biblez/client build && node tools/tutorial/record.mjs [scene…] [--lang=de,en]
//        Output: dist-videos/<lang>/<scene>.mp4 (+ .srt, .chapters.txt, .jpg poster)
import { spawn, spawnSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { de, en } from "../../apps/client/src/i18n-strings.ts";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const client = join(root, "apps", "client");
const APP_PORT = 4198;
const STAGE_PORT = 4199;
const FPS = 30;

const args = process.argv.slice(2);
const langs = (args.find((a) => a.startsWith("--lang="))?.slice(7) ?? "de,en").split(",");
const sceneNames = args.filter((a) => !a.startsWith("--"));
const allScenes = ["onboarding"];
const scenes = sceneNames.length ? sceneNames : allScenes;

// --- static server for the stage page, its fonts and the app icon ---
const fontDirs = [join(client, "node_modules/@fontsource/figtree/files"), join(client, "node_modules/@fontsource-variable/literata/files")];
const types = { ".html": "text/html; charset=utf-8", ".woff2": "font/woff2", ".png": "image/png" };
const stageServer = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x").pathname;
  let file = null;
  if (url === "/") file = join(here, "stage.html");
  else if (url === "/icon.png") file = join(client, "public", "icon-512.png");
  else if (url.startsWith("/fonts/")) file = fontDirs.map((d) => join(d, url.slice(7).replace(/[/\\]/g, ""))).find(existsSync) ?? null;
  if (!file || !existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
}).listen(STAGE_PORT);

const appServer = spawn("npx", ["vite", "preview", "--port", String(APP_PORT), "--strictPort"], { cwd: client, stdio: "ignore", detached: true });
const APP = `http://localhost:${APP_PORT}/`;
for (let i = 0; ; i++) {
  try { if ((await fetch(APP)).ok) break; } catch { if (i > 75) throw new Error("vite preview did not start"); }
  await new Promise((r) => setTimeout(r, 200));
}

const fill = (s, vars = {}) => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
const srtTime = (s) => {
  const ms = Math.max(0, Math.round(s * 1000));
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
const ytTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

const browser = await chromium.launch();
let failed = false;
try {
  for (const lang of langs) {
    const strings = lang === "de" ? de : en;
    for (const name of scenes) {
      const { default: scene } = await import(`./scenes/${name}.mjs`);
      const out = join(root, "dist-videos", lang);
      mkdirSync(out, { recursive: true });
      await recordScene({ name, lang, strings, scene, out });
    }
  }
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await browser.close();
  stageServer.close();
  try { process.kill(-appServer.pid); } catch {}
}
process.exit(failed ? 1 : 0);

async function recordScene({ name, lang, strings, scene, out }) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: lang === "de" ? "de-DE" : "en-US", colorScheme: "light" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.error("page error:", String(e)));
  await page.goto(`http://localhost:${STAGE_PORT}/`);
  await page.evaluate(() => document.fonts.ready);
  const app = page.frameLocator("#app");
  const t = (key, vars) => fill(strings[key] ?? key, vars);
  const wait = (ms) => page.waitForTimeout(ms);

  // load the app (with a fresh database) and wait for the splash to go
  const loadApp = async (hash = "") => {
    await page.evaluate((src) => { document.getElementById("app").src = src; }, `${APP}${hash}`);
    const frame = await waitForFrame();
    await frame.waitForFunction(() => !document.getElementById("splash"), null, { timeout: 20000 });
    await frame.evaluate(() => document.fonts.ready);
    return frame;
  };
  const waitForFrame = async () => {
    for (let i = 0; i < 100; i++) {
      const f = page.frames().find((fr) => fr.url().startsWith(APP));
      if (f) { await f.waitForLoadState("load"); return f; }
      await wait(100);
    }
    throw new Error("app frame did not load");
  };

  // --- screencast ---
  const cdp = await ctx.newCDPSession(page);
  const frames = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    frames.push({ data, ts: metadata.timestamp });
    void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  const events = []; // captions and chapters, in wall-clock seconds
  let recording = false;
  const startRecording = async () => {
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
    recording = true;
    await wait(300);
  };

  const api = {
    app, page, t, wait, lang, loadApp, startRecording,
    frame: () => waitForFrame(),
    steps: (n) => page.evaluate((k) => window.stage.setSteps(k), n),
    async caption(c) {
      events.push({ at: Date.now() / 1000, ...c });
      await page.evaluate((cc) => window.stage.caption(cc), c);
      await wait(400);
    },
    async card(c, ms = 3000) {
      events.push({ at: Date.now() / 1000, chapter: c.chapter ?? c.title, subtitle: [c.title, c.text].filter(Boolean).join(" – ") });
      await page.evaluate((cc) => window.stage.card(cc), c);
      await wait(ms);
    },
    async hideCard() { await page.evaluate(() => window.stage.hideCard()); await wait(700); },
    // move the tap marker to an element, press, click it in the app
    async tap(locator, { pause = 700, after = 900 } = {}) {
      await locator.waitFor({ state: "visible" });
      await locator.scrollIntoViewIfNeeded();
      const box = await locator.boundingBox();
      if (!box) throw new Error("tap target has no box");
      await page.evaluate(([x, y]) => window.stage.pointer(x, y), [box.x + box.width / 2, box.y + box.height / 2]);
      await wait(pause);
      await page.evaluate(() => window.stage.press(true));
      await wait(160);
      await locator.click();
      await page.evaluate(() => window.stage.press(false));
      await wait(after);
    },
    async hidePointer() { await page.evaluate(() => window.stage.hidePointer()); },
    async type(locator, text, delay = 70) {
      await api.tap(locator, { after: 300 });
      await locator.pressSequentially(text, { delay });
      await wait(600);
    },
  };

  try {
    await scene(api);
    await wait(400);
  } finally {
    if (recording) await cdp.send("Page.stopScreencast").catch(() => {});
  }
  const endTs = Date.now() / 1000;
  await ctx.close();
  if (!frames.length) throw new Error(`${name}: no frames recorded`);

  // --- encode: each screencast frame is held until the next one (variable → constant frame rate) ---
  const tmp = mkdtempSync(join(tmpdir(), "biblez-video-"));
  const t0 = frames[0].ts;
  let list = "";
  frames.forEach((f, i) => {
    const file = join(tmp, `${String(i).padStart(6, "0")}.jpg`);
    writeFileSync(file, Buffer.from(f.data, "base64"));
    const next = i + 1 < frames.length ? frames[i + 1].ts : endTs;
    list += `file '${file}'\nduration ${Math.max(0.001, next - f.ts).toFixed(4)}\n`;
  });
  list += `file '${join(tmp, `${String(frames.length - 1).padStart(6, "0")}.jpg`)}'\n`;
  writeFileSync(join(tmp, "list.txt"), list);
  const mp4 = join(out, `${name}.mp4`);
  const ff = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(tmp, "list.txt"),
    "-vf", `fps=${FPS},format=yuv420p`, "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-movflags", "+faststart", mp4], { stdio: "inherit" });
  if (ff.status !== 0) throw new Error(`ffmpeg failed for ${name}`);
  // poster: the first caption screen
  const poster = events.find((e) => e.title && !e.chapter);
  spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", String(Math.max(0, (poster?.at ?? t0) - t0 + 1.5)), "-i", mp4, "-frames:v", "1", "-q:v", "2", join(out, `${name}.jpg`)]);
  rmSync(tmp, { recursive: true, force: true });

  // --- subtitles and chapters ---
  const subs = events.map((e) => ({ at: e.at - t0, text: e.subtitle ?? [e.title, e.text].filter(Boolean).join("\n") })).filter((e) => e.text);
  const total = endTs - t0;
  const srt = subs.map((s, i) => `${i + 1}\n${srtTime(s.at)} --> ${srtTime(i + 1 < subs.length ? subs[i + 1].at - 0.05 : total)}\n${s.text}\n`).join("\n");
  writeFileSync(join(out, `${name}.srt`), srt);
  const chapters = events.filter((e) => e.chapter || e.step).map((e) => ({ at: e.at - t0, label: e.chapter ?? e.title }));
  if (chapters.length) chapters[0].at = 0; // YouTube requires the first chapter at 0:00
  writeFileSync(join(out, `${name}.chapters.txt`), chapters.map((c) => `${ytTime(c.at)} ${c.label}`).join("\n") + "\n");
  console.log(`✓ ${lang}/${name}.mp4  ${total.toFixed(1)} s, ${frames.length} frames`);
}
