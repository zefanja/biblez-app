import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** Settings from environment variables (see docs/DEPLOY.md). */
export const config = {
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? "0.0.0.0",
  db: process.env.BIBLEZ_DB ?? resolve(process.cwd(), "data/biblez.db"),
  /** built dashboard (apps/admin/dist); empty when it does not exist */
  adminDir: process.env.BIBLEZ_ADMIN_DIR ?? [resolve(here, "../../admin/dist"), resolve(here, "admin")].find((d) => existsSync(d)) ?? "",
  /** user name of the first admin, created on the first start of an empty database */
  adminUser: process.env.BIBLEZ_ADMIN_USER ?? "admin",
  /** extra origins allowed to call the API with a bearer token (comma-separated; "*" = any) */
  appOrigins: (process.env.BIBLEZ_APP_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean),
  secureCookies: (process.env.BIBLEZ_SECURE_COOKIES ?? "auto") as "auto" | "always" | "never",
};
