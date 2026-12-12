import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { splash } from "../../tools/vite-splash.mjs";

export default defineConfig({
  plugins: [react(), splash()],
  base: "./",
  optimizeDeps: { include: ["sql.js"] },
  // dev: the account server (pnpm dev:server) under the same origin, like nginx in production
  server: { host: true, proxy: { "/api": "http://localhost:3000" } },
  // preview (and the E2E tests) without the proxy
  preview: { proxy: {} },
});
