import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { splash } from "../../tools/vite-splash.mjs";

// Served by the account server under /admin/; in dev the API runs on :3000 (pnpm --filter @biblez/server dev).
export default defineConfig({
  plugins: [react(), splash()],
  base: "/admin/",
  server: { host: true, port: 5174, proxy: { "/api": "http://localhost:3000" } },
});
