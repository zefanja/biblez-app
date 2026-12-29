# Tutorial videos

`pnpm videos` builds the web app and the account server and records the tutorial clips in German
and English into `dist-videos/<lang>/`:

| Scene | Content |
| --- | --- |
| `onboarding` | first launch, read the first verse, first practice, start page |
| `verses` | add a verse by reference, translation, verse list, own text |
| `passage` | longer passages: adjust chunks, memorize and chain, the three stages |
| `account` | optional account, set-up code, second device, sync (two phones side by side) |

Per scene: `.mp4` (1920×1080, H.264, no audio), `.srt` (the narration as subtitles),
`.chapters.txt` (paste into the YouTube description), `.jpg` (poster for the help pages) and
`.sprechertext.md` (narration script with the time each part starts, the time available and the
estimated speaking time).

- One scene or language: `node tools/tutorial/record.mjs passage --lang=de` (after building).
  Both languages at once: one run per `--lang`, the second with another `--port` (e.g. `--port=4298`).
- `stage.html` is the frame: one or two phones, step captions on the right, tap marker.
- `scenes/*.mjs` drive the real app with Playwright. Button names come from
  `apps/client/src/i18n-strings.ts`; captions (`text`) and narration (`voice`) live in the scene,
  in German and English. The scene waits until the narration of a step fits (`s.voiced()`), so
  longer narration makes the video longer; the script warns when a part is too tight.
- The clock is fixed (Monday, 2 March 2026, 9:30) so dates in the app don't date the video.
- `account` starts a local account server with a temporary database; the app's requests to the
  default server are routed there, so the video shows the normal sign-in without real data.
- Re-record after UI changes; the scenes run against the current build.
