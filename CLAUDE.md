# BibleZ – notes for coding agents

pnpm monorepo: `packages/core` (domain logic, no UI), `apps/client`
(React + Vite, Capacitor), `apps/server` (account server: Node 22, Hono, node:sqlite)
and `apps/admin` (admin dashboard, React + Vite, served by the server under /admin).
Planning and decisions: `docs/planung/01-produkt-steckbrief.md` (German); developer guide:
`docs/ENTWICKLUNG.md`.

## Commands

- `pnpm install` – dependencies
- `pnpm bibles` – generate Bible data into `apps/client/public/bibles/` (needed by the app and by some core tests)
- `pnpm --filter @biblez/core test` – unit tests (Vitest)
- `pnpm --filter @biblez/client test` / `pnpm --filter @biblez/admin test` – i18n checks of app and dashboard
- `pnpm --filter @biblez/server test` – account server API tests (Vitest)
- `pnpm dev:server` + `pnpm dev:admin` – account server on :3000, dashboard on :5174/admin/
- `pnpm --filter @biblez/core typecheck` / `pnpm --filter @biblez/client typecheck`
- `pnpm e2e` – builds the client and runs the browser E2E (Chromium via Playwright), then `pnpm e2e:admin`
- `pnpm e2e:admin` – builds server + dashboard and runs the dashboard E2E
- `pnpm --filter @biblez/client e2e:account` – app sign-in against a real server on another origin (part of `pnpm e2e`)
- `pnpm lint` – ESLint, type-aware: no floating promises, React hook rules
- `pnpm check` – typecheck + lint + unit tests (core, client, admin, server) + E2E in one go
- `pnpm android:apk` – Android debug APK (JDK 21 + SDK in /opt/android-sdk)
- `pnpm android:release` – signed .aab + .apk into dist-android/ (needs keystore, see docs)
- `pnpm icons` – regenerate all icons from design/icon/*.svg
- `pnpm screenshots:ios` – App Store screenshots into fastlane/screenshots/ (texts: fastlane/metadata/{de-DE,en-US}/); `pnpm creative:ios` – product page header and search image
- `docker compose up -d` – web app via nginx + account server (Dockerfile; Portainer setup in docs/DEPLOY.md);
  `BIBLEZ_URL=http://host:port node apps/client/e2e/smoke.mjs` tests a running instance
- `pnpm uberspace:deploy` – build and deploy to Uberspace 8 (production; no Docker there, the server
  also serves the web app via `BIBLEZ_WEB_DIR`), `--build-only`, `--rollback`; see docs/UBERSPACE.md
- `pnpm verify:anki` – checks the .apkg export and the Anki → BibleZ → Anki round trip with the real Anki package (`.venv` with `anki`)
- `.venv/bin/python tools/make-anki-fixtures.py` – regenerate the Anki import fixtures (needs ../bible-memorizer/src)
- `.venv/bin/python tools/make-anki-simple-fixture.py` – regenerate the fixtures with simple front/back verse notes

Run `pnpm check` before every commit; add `pnpm verify:anki` for changes to
scheduling, storage or export.

## Agent setup (.claude/)

- Hooks: after each edit of a .ts/.tsx file its package is typechecked; before you finish,
  typecheck + lint of changed files + unit tests (+ `verify:anki` for scheduling/storage/export) run on the changed
  packages. They only print failures. Don't rerun these checks by hand just to confirm a
  green hook; E2E is still yours via `pnpm check`.
- For changes to scheduling, storage, data model or Anki import/export, ask the
  `anki-compat-reviewer` agent before committing. Not for UI-only work.
- Prefer turning a new rule into a test (like `no-cascading-replace.test.ts`,
  `i18n-strings.test.ts`) over adding prose here.

## Rules

- Every scheduled card maps 1:1 to an Anki card (stage 1/2/3 → Card 1/2/4). New
  exercise types are answer modes, never new cards.
  One exception: the reference card ("Text → Stelle", stage 0, one per collection on its
  first segment) is a note of its own note type "BibleZ Stelle" (brief §4.7). Simple
  front/back notes imported from Anki are converted into chunks and not exported 1:1.
- Reviews are append-only; card state is always derived via `replay()`. Undo never deletes a
  review: it adds a row to `review_undo` (hidden by `loadSnapshot`) and restores the card fields.
- Anki ids (note, card, GUID, deck) are assigned once and never changed.
- One stage at a time; no sibling stages on the same day.
- UI copy in German and English (`apps/client/src/i18n-strings.ts`, `apps/admin/src/i18n-strings.ts`); keep both in sync.
- Bible texts: only public-domain or licensed translations (see brief §5.1).
- Never commit keystores (`*.jks`, `keystore.properties`) or their passwords.
- Storage goes through the async `SqlDriver` (native SQLite / sql.js); group related
  writes into one `batch` so they are atomic. Await every promise; deliberate
  fire-and-forget is `void promise` with its own `.catch` (lint enforces the first part).
- Accounts are created by admins, or by self sign-up only where the server switches it on
  (`BIBLEZ_SIGNUP=on` + SMTP): e-mail confirmation required before sign-in, 16+ only, answers never
  reveal whether an address has an account. Passwords are never seen by admins: they hand out a
  one-time setup code. Store only hashes of passwords, codes, e-mail link tokens and session tokens.
- Several churches on one server (`apps/server/src/tenants.ts`): one SQLite file per church, picked
  by the request's host; never put two churches' data in one file, and never create a church's
  database from a request (only `cli.js create-tenant`).
- The app must keep working without an account: the account is optional (sync, community
  features). The app authenticates with a bearer token (`client: "app"`), never the cookie; the
  token lives in the `meta` table and never goes into backups.
- Server errors are stable codes (`{ error: "usernameTaken" }`); every code has a text in
  `apps/admin/src/i18n-strings.ts` (and, if the app can get it, `accErr.*` in `apps/client/src/i18n-strings.ts`; DE and EN). Server schema changes: append a migration in
  `apps/server/src/db.ts`, never edit a shipped one.
- Never `INSERT OR REPLACE` a row that other tables reference with `ON DELETE CASCADE`
  (card, segment, collection; on the server user, grp): REPLACE deletes first and cascades. Use UPDATE + INSERT OR IGNORE.
- Sync (`packages/core/src/sync.ts`): every change to a synced table must go through SQL the
  triggers see (no raw table rewrites); deletes the other devices derive themselves go in
  `quietly()`. Wire columns in `SYNC_TABLES` are append-only; a new synced table gets its
  triggers via `syncSchema()`. Send only changes, never whole tables (except the first upload).
