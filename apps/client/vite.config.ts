import react from "@vitejs/plugin-react";
import { existsSync, readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { splash } from "../../tools/vite-splash.mjs";

// The operator named in the privacy policy (name, address, e-mail, hosting provider). Personal
// data never goes into the repository: it comes at build time from BIBLEZ_* variables – the same
// ones as the website's .env (zefanja/biblez-website). Looked up in this order: the environment,
// the file in BIBLEZ_ENV_FILE, .env in the repository root (git-ignored), ../biblez-website/.env.
for (const f of [process.env.BIBLEZ_ENV_FILE, "../../.env", "../../../biblez-website/.env"]) {
  const path = f && new URL(f, f.startsWith("/") ? "file://" : import.meta.url);
  if (path && existsSync(path)) {
    process.loadEnvFile(path);
    break;
  }
}
const env = (name: string) => (process.env[`BIBLEZ_${name}`] ?? "").trim();
const operator = {
  name: env("OPERATOR_NAME"),
  street: env("OPERATOR_STREET"),
  city: env("OPERATOR_CITY"),
  country: env("OPERATOR_COUNTRY"),
  email: env("EMAIL"),
  hostingProvider: env("HOSTING_PROVIDER"),
};

export default defineConfig({
  plugins: [react(), splash()],
  base: "./",
  // the app version from the root package.json (shown in the settings)
  define: {
    __APP_VERSION__: JSON.stringify((JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version),
    __OPERATOR__: JSON.stringify(operator),
    // iOS builds for testing the trial; never set for a build that goes to App Review
    __DEVELOPER_SWITCH__: JSON.stringify(env("DEVELOPER_SWITCH") === "on"),
  },
  optimizeDeps: { include: ["sql.js"] },
  // dev: the account server (pnpm dev:server) under the same origin, like nginx in production
  server: { host: true, proxy: { "/api": "http://localhost:3000" } },
  // preview (and the E2E tests) without the proxy
  preview: { proxy: {} },
});
