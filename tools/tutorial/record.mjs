// Tutorial videos for YouTube and the help pages: drives the built web app in a 1920×1080 "stage"
// (one or two phones on the left, captions on the right), records it frame by frame via the
// DevTools screencast and encodes H.264 MP4 with ffmpeg. Also writes .srt subtitles, YouTube
// chapters, a poster and the narration script (Sprechertext) with timings.
// Usage: pnpm --filter @biblez/client build && pnpm --filter @biblez/server build
//        node tools/tutorial/record.mjs [scene…] [--lang=de,en] [--port=4198]
//        Output: dist-videos/<lang>/<scene>.mp4 (+ .srt, .chapters.txt, .jpg, .sprechertext.md)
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
const FPS = 30;
// every video shows the same day, so it does not look dated (a Monday: the week view starts fresh)
const FIXED_TIME = new Date("2026-03-02T09:30:00");
// calm narration pace, words per second
const WPS = { de: 2.1, en: 2.4 };
const DEFAULT_SERVER = "https://app.biblez.de";

const args = process.argv.slice(2);
const APP_PORT = Number(args.find((a) => a.startsWith("--port="))?.slice(7) ?? 4198); // and the next two
const STAGE_PORT = APP_PORT + 1;
const API_PORT = APP_PORT + 2;
const langs = (args.find((a) => a.startsWith("--lang="))?.slice(7) ?? "de,en").split(",");
const sceneNames = args.filter((a) => !a.startsWith("--"));
const allScenes = ["onboarding", "verses", "passage", "account"];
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

// the app twice: localhost and 127.0.0.1 are different origins, so two "devices" keep separate databases
const APPS = [`http://localhost:${APP_PORT}/`, `http://127.0.0.1:${APP_PORT}/`];
const appServer = spawn("npx", ["vite", "preview", "--host", "127.0.0.1", "--port", String(APP_PORT), "--strictPort"], { cwd: client, stdio: "ignore", detached: true });
await waitFor(APPS[1], "vite preview");

const fill = (s, vars = {}) => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
const words = (s) => (s ?? "").split(/\s+/).filter(Boolean).length;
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
      const mod = await import(`./scenes/${name}.mjs`);
      const out = join(root, "dist-videos", lang);
      mkdirSync(out, { recursive: true });
      const account = mod.needsServer ? await startAccountServer() : null;
      try {
        await recordScene({ name, lang, strings, mod, out, account });
      } finally {
        account?.stop();
      }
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

async function waitFor(url, what) {
  for (let i = 0; ; i++) {
    try { if ((await fetch(url)).ok) return; } catch { if (i > 100) throw new Error(`${what} did not start`); }
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** A fresh account server (temporary database) with an admin; the scene creates its users. */
async function startAccountServer() {
  const main = join(root, "apps/server/dist/main.js");
  if (!existsSync(main)) throw new Error("build the server first: pnpm --filter @biblez/server build");
  const dataDir = mkdtempSync(join(tmpdir(), "biblez-video-server-"));
  const api = `http://127.0.0.1:${API_PORT}`;
  const proc = spawn("node", ["--no-warnings", main], {
    env: { ...process.env, PORT: String(API_PORT), HOST: "127.0.0.1", BIBLEZ_DB: join(dataDir, "biblez.db"),
      BIBLEZ_APP_ORIGINS: APPS.map((a) => a.replace(/\/$/, "")).join(","), BIBLEZ_ADMIN_DIR: "", BIBLEZ_PUBLIC_URL: DEFAULT_SERVER },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  proc.stdout.on("data", (d) => (log += d));
  proc.stderr.on("data", (d) => (log += d));
  for (let i = 0; !/[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/.test(log); i++) {
    if (i > 100) throw new Error(`account server did not start:\n${log}`);
    await new Promise((r) => setTimeout(r, 200));
  }
  const json = async (path, body, token) => {
    const res = await fetch(`${api}/api${path}`, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return res.json();
  };
  const code = log.match(/([A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4})/)[1];
  const admin = (await json("/auth/setup", { username: "admin", code, password: "admin-passwort", client: "app" })).token;
  return {
    api,
    createUser: (username, displayName) => json("/admin/users", { username, displayName }, admin),
    stop: () => { proc.kill(); rmSync(dataDir, { recursive: true, force: true }); },
  };
}

async function recordScene({ name, lang, strings, mod, out, account }) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: lang === "de" ? "de-DE" : "en-US", colorScheme: "light" });
  await ctx.clock.install({ time: FIXED_TIME });
  if (account) {
    // the app talks to its default server; in the video that is the local test server
    await ctx.route(`${DEFAULT_SERVER}/**`, async (route) => {
      const req = route.request();
      const url = req.url().replace(DEFAULT_SERVER, account.api);
      const res = await route.fetch({ url });
      await route.fulfill({ response: res });
    });
  }
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.error("page error:", String(e)));
  page.on("dialog", (d) => void d.accept());
  await page.goto(`http://localhost:${STAGE_PORT}/`);
  await page.evaluate(() => document.fonts.ready);
  const t = (key, vars) => fill(strings[key] ?? key, vars);
  const wait = (ms) => page.waitForTimeout(ms);
  const frameOf = async (n) => {
    for (let i = 0; i < 100; i++) {
      const f = page.frames().find((fr) => fr.parentFrame() && fr.url().startsWith(APPS[n - 1]));
      if (f) { await f.waitForLoadState("load"); return f; }
      await wait(100);
    }
    throw new Error(`app frame ${n} did not load`);
  };
  // load the app into phone 1 or 2 and wait for the splash to go
  const loadApp = async (hash = "", n = 1) => {
    await page.evaluate(([id, src]) => { document.getElementById(id).src = src; }, [n === 1 ? "app" : "app2", `${APPS[n - 1]}${hash}`]);
    const frame = await frameOf(n);
    await frame.waitForFunction(() => !document.getElementById("splash"), null, { timeout: 20000 });
    await frame.evaluate(() => document.fonts.ready);
    return frame;
  };

  // --- screencast ---
  const cdp = await ctx.newCDPSession(page);
  const frames = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    frames.push({ data, ts: metadata.timestamp });
    void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  const events = []; // captions, cards and their narration, in wall-clock seconds
  let recording = false;
  let voiceEnd = 0;
  const speak = (voice) => { voiceEnd = Date.now() + (words(voice) / WPS[lang]) * 1000 + 500; };

  const api = {
    app: page.frameLocator("#app"),
    app2: page.frameLocator("#app2"),
    page, t, wait, lang, account, loadApp,
    async startRecording() {
      await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
      recording = true;
      await wait(300);
    },
    layout: (two, l1, l2) => page.evaluate(([a, b, c]) => window.stage.layout(a, b, c), [two, l1, l2]),
    steps: (n) => page.evaluate((k) => window.stage.setSteps(k), n),
    async caption(c) {
      events.push({ at: Date.now() / 1000, kind: "step", ...c });
      speak(c.voice);
      await page.evaluate((cc) => window.stage.caption(cc), c);
      await wait(400);
    },
    /** Waits until the narration of the current caption would be spoken. */
    async voiced(extra = 0) {
      const left = voiceEnd - Date.now() + extra;
      if (left > 0) await wait(left);
    },
    async card(c, ms = 3000) {
      events.push({ at: Date.now() / 1000, kind: "card", ...c });
      speak(c.voice);
      await page.evaluate((cc) => window.stage.card(cc), c);
      await wait(ms);
      await api.voiced();
    },
    async hideCard() { await page.evaluate(() => window.stage.hideCard()); await wait(700); },
    // move the tap marker to an element, press, click it in the app
    async tap(locator, { pause = 700, after = 900 } = {}) {
      await locator.waitFor({ state: "visible" });
      await locator.scrollIntoViewIfNeeded();
      await wait(150);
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
    async type(locator, text, delay = 90) {
      await api.tap(locator, { after: 300 });
      await locator.pressSequentially(text, { delay });
      await wait(600);
    },
    async select(locator, value) {
      await api.tap(locator, { after: 200 });
      await locator.selectOption(value);
      await wait(900);
    },
    // smooth scroll so that an element sits in the middle of its phone
    async reveal(locator, ms = 1000) {
      await locator.waitFor();
      await locator.evaluate((el, m) => new Promise((r) => {
        const sc = document.scrollingElement; const from = sc.scrollTop;
        const rect = el.getBoundingClientRect();
        const to = Math.max(0, Math.min(sc.scrollHeight - innerHeight, from + rect.top + rect.height / 2 - innerHeight / 2));
        const t0 = performance.now();
        const step = (now) => { const k = Math.min(1, (now - t0) / m); sc.scrollTop = from + (to - from) * (k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2); if (k < 1) requestAnimationFrame(step); else r(); };
        requestAnimationFrame(step);
      }), ms);
      await wait(250);
    },
    // smooth scroll inside an app frame
    async scroll(n, dy, ms = 900) {
      const frame = await frameOf(n);
      await frame.evaluate(([d, m]) => new Promise((r) => {
        const el = document.scrollingElement; const from = el.scrollTop; const t0 = performance.now();
        const step = (now) => { const k = Math.min(1, (now - t0) / m); el.scrollTop = from + d * (k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2); if (k < 1) requestAnimationFrame(step); else r(); };
        requestAnimationFrame(step);
      }), [dy, ms]);
      await wait(200);
    },
  };

  try {
    await mod.default(api);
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
  const poster = events.find((e) => e.kind === "step");
  spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", String(Math.max(0, (poster?.at ?? t0) - t0 + 1.5)), "-i", mp4, "-frames:v", "1", "-q:v", "2", join(out, `${name}.jpg`)]);
  rmSync(tmp, { recursive: true, force: true });

  // --- subtitles (the narration), chapters and the narration script ---
  const total = endTs - t0;
  const timed = events.map((e, i) => ({ ...e, from: Math.max(0, e.at - t0), to: i + 1 < events.length ? events[i + 1].at - t0 : total }));
  const subs = timed.filter((e) => e.voice || e.text);
  writeFileSync(join(out, `${name}.srt`), subs.map((s, i) => `${i + 1}\n${srtTime(s.from)} --> ${srtTime(s.to - 0.05)}\n${s.voice ?? s.text}\n`).join("\n"));
  const chapters = timed.map((e) => ({ at: e.from, label: e.chapter ?? e.title })).filter((c) => c.label);
  if (chapters.length) chapters[0].at = 0; // YouTube requires the first chapter at 0:00
  writeFileSync(join(out, `${name}.chapters.txt`), chapters.map((c) => `${ytTime(c.at)} ${c.label}`).join("\n") + "\n");
  const de_ = lang === "de";
  const md = [
    `# ${de_ ? "Sprechertext" : "Narration script"}: ${mod.title?.[lang] ?? name}`,
    "",
    de_
      ? `Länge des Videos: ${ytTime(total)} min. Jeder Abschnitt beginnt mit dem Bildwechsel (Zeit links) und muss vor dem nächsten fertig gesprochen sein. In Klammern: verfügbare Zeit / geschätzte Sprechdauer bei ruhigem Tempo.`
      : `Video length: ${ytTime(total)} min. Each part starts with the picture change (time on the left) and has to be finished before the next one. In brackets: time available / estimated speaking time at a calm pace.`,
    "",
    ...timed.filter((e) => e.voice).map((e) => {
      const need = words(e.voice) / WPS[lang];
      return `**${ytTime(e.from)}** · ${e.title ?? ""} _(${(e.to - e.from).toFixed(0)} s / ${need.toFixed(0)} s)_\n\n${e.voice}\n`;
    }),
  ].join("\n");
  writeFileSync(join(out, `${name}.sprechertext.md`), md);
  const tight = timed.filter((e) => e.voice && words(e.voice) / WPS[lang] > e.to - e.from - 0.3);
  if (tight.length) console.warn(`  ! narration longer than the picture: ${tight.map((e) => e.title).join(", ")}`);
  console.log(`✓ ${lang}/${name}.mp4  ${total.toFixed(1)} s, ${frames.length} frames`);
}
