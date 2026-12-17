import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { splash } from "../../tools/vite-splash.mjs";

export default defineConfig({
  plugins: [react(), splash()],
  base: "./",
  // the app version from the root package.json (shown in the settings)
  define: { __APP_VERSION__: JSON.stringify((JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version) },
  optimizeDeps: { include: ["sql.js"] },
  // dev: the account server (pnpm dev:server) under the same origin, like nginx in production
  server: { host: true, proxy: { "/api": "http://localhost:3000" } },
  // preview (and the E2E tests) without the proxy
  preview: { proxy: {} },
});
