# BibleZ – notes for coding agents

pnpm monorepo: `packages/core` (domain logic, no UI) and `apps/client`
(React + Vite, Capacitor). Planning and decisions: `docs/planung/01-produkt-steckbrief.md`
(German); developer guide: `docs/ENTWICKLUNG.md`.

## Commands

- `pnpm install` – dependencies
- `pnpm bibles` – generate Bible data into `apps/client/public/bibles/` (needed by the app and by some core tests)
- `pnpm -r test` – unit tests (Vitest; core, plus the i18n check in the client)
- `pnpm --filter @biblez/core typecheck` / `pnpm --filter @biblez/client typecheck`
- `pnpm e2e` – builds the client and runs the browser E2E (Chromium via Playwright)
- `pnpm check` – typecheck + unit tests + E2E in one go
- `pnpm android:apk` – Android debug APK (JDK 21 + SDK in /opt/android-sdk)
- `pnpm android:release` – signed .aab + .apk into dist-android/ (needs keystore, see docs)
- `pnpm icons` – regenerate all icons from design/icon/*.svg
- `docker compose up -d` – web app via nginx (Dockerfile; Portainer setup in docs/DEPLOY.md);
  `BIBLEZ_URL=http://host:port node apps/client/e2e/smoke.mjs` tests a running instance
- `pnpm verify:anki` – checks the .apkg export and the Anki → BibleZ → Anki round trip with the real Anki package (`.venv` with `anki`)
- `.venv/bin/python tools/make-anki-fixtures.py` – regenerate the Anki import fixtures (needs ../bible-memorizer/src)
- `.venv/bin/python tools/make-anki-simple-fixture.py` – regenerate the fixtures with simple front/back verse notes

Run `pnpm check` before every commit; add `pnpm verify:anki` for changes to
scheduling, storage or export.

## Agent setup (.claude/)

- Hooks: after each edit of a .ts/.tsx file its package is typechecked; before you finish,
  typecheck + unit tests (+ `verify:anki` for scheduling/storage/export) run on the changed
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
- UI copy in German and English (`apps/client/src/i18n-strings.ts`); keep both in sync.
- Bible texts: only public-domain or licensed translations (see brief §5.1).
- Never commit keystores (`*.jks`, `keystore.properties`) or their passwords.
- Storage goes through the async `SqlDriver` (native SQLite / sql.js); group related
  writes into one `batch` so they are atomic.
- Never `INSERT OR REPLACE` a row that other tables reference with `ON DELETE CASCADE`
  (card, segment, collection): REPLACE deletes first and cascades. Use UPDATE + INSERT OR IGNORE.
