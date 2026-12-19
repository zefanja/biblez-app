# Tutorial videos

`pnpm videos` builds the web app and records the tutorial clips in German and English:
`dist-videos/<lang>/<scene>.mp4` (1920×1080, H.264, no audio) plus `.srt` subtitles,
`.chapters.txt` (paste into the YouTube description) and a `.jpg` poster for the help pages.

- One scene or language: `node tools/tutorial/record.mjs onboarding --lang=de`
  (after `pnpm --filter @biblez/client build`).
- `stage.html` is the frame: phone on the left, step captions on the right, tap marker.
- `scenes/*.mjs` drive the real app with Playwright; button names come from
  `apps/client/src/i18n-strings.ts`, captions live in the scene (DE and EN).
- Re-record after UI changes, the scenes run against the current build.
