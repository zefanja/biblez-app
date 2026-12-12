// Start screen shared by the app and the admin dashboard: the app icon (design/icon/favicon.svg)
// on the ground colour, pulsing. It is inlined into index.html so it shows before the bundle
// and its CSS load, and it looks exactly like the native launch screens of Android and iOS
// (96 dp icon, centred, same colours; see tools/generate-icons.mjs), so the handover is seamless.
// The app removes it with hideSplash() once its data is ready.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// keep in sync with the native launch screens (generate-icons.mjs) and --ground in the styles
export const SPLASH_LIGHT = "#f6f5f1";
export const SPLASH_DARK = "#141917";
export const SPLASH_ICON_SIZE = 96;

const css = `
html, body { margin: 0; height: 100%; background: ${SPLASH_LIGHT}; }
.splash { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; background: ${SPLASH_LIGHT}; transition: opacity 0.25s ease-out; }
.splash.done { opacity: 0; pointer-events: none; }
.splash-icon { position: relative; width: ${SPLASH_ICON_SIZE}px; height: ${SPLASH_ICON_SIZE}px; }
.splash-icon svg { position: relative; display: block; width: 100%; height: 100%; animation: splash-pulse 1.6s ease-in-out 0.3s infinite; }
.splash-icon::before { content: ""; position: absolute; inset: 0; border-radius: 22%; background: #2c6a63; opacity: 0; animation: splash-ring 1.6s ease-out 0.3s infinite; }
@keyframes splash-pulse { 0%, 100% { transform: scale(1); } 45% { transform: scale(1.07); } }
@keyframes splash-ring { 0% { opacity: 0.35; transform: scale(1); } 100% { opacity: 0; transform: scale(1.6); } }
@media (prefers-color-scheme: dark) { html, body, .splash { background: ${SPLASH_DARK}; } }
@media (prefers-reduced-motion: reduce) { .splash-icon svg, .splash-icon::before { animation: none; } }
`;

/** @returns {import("vite").Plugin} */
export function splash() {
  return {
    name: "biblez-splash",
    transformIndexHtml() {
      const icon = readFileSync(join(root, "design", "icon", "favicon.svg"), "utf8")
        .trim()
        .replace("<svg ", '<svg aria-hidden="true" ');
      return [
        { tag: "style", children: css, injectTo: "head" },
        {
          tag: "div",
          attrs: { id: "splash", class: "splash", role: "status", "aria-label": "BibleZ" },
          children: `<div class="splash-icon">${icon}</div>`,
          injectTo: "body-prepend",
        },
      ];
    },
  };
}
