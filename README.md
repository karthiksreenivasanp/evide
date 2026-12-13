# Evide · എവിടെ

A small call sheet app for Malayalam film shoots. *Evide* means “where” in Malayalam: the sheet tells everyone on the shoot where to be and when.

- **Live app:** https://www.karthiksreenivasanp.social/evide/ (no sign-in; https://karthiksreenivasanp.github.io/evide/ redirects there)
- **Design:** [Figma file](https://www.figma.com/design/Gdisv5pXUYCXuALdne6pac): color variables, Anek Malayalam text styles, components, phone and laptop screens

| Call sheet | Day view | Edit scene | Paste a list |
|---|---|---|---|
| ![Call sheet on a phone](docs/screenshots/1-phone-call-sheet.png) | ![Day view](docs/screenshots/2-phone-day-view.png) | ![Edit scene](docs/screenshots/3-phone-edit-scene.png) | ![Paste a scene list](docs/screenshots/4-phone-paste-list.png) |

![Laptop: editor with the live call sheet](docs/screenshots/5-laptop-editor-live-sheet.png)

## What it does

| Part | What you can do |
|---|---|
| **Shoot day** | Date, base location and general call (required), plus production title, day number, expected wrap and notes for the unit. A readiness card shows what is still missing. |
| **Scenes** | Add, edit and delete scenes: number (text, so `18A` works), one-line description, shooting time. Optional: INT/EXT, DAY/NIGHT, set or location, duration, cast in the scene, preparation notes. Always sorted by shooting time. |
| **Cast** | Add, edit and delete artists: name, character, call time, and which scenes they are in. Warns when an artist is called after their first scene starts. |
| **Call sheet** | One time-ordered schedule: crew call, artist calls, scenes, wrap. Switch between a list and a day view (calendar grid). Tap an artist to see only their day. |
| **Paste a scene list** | Paste a one-line order (Malayalam, English or Manglish). Evide reads scene numbers and times, keeps your wording, flags lines with no time instead of guessing, and adds nothing until you confirm. This is a rule-based parser, not AI. |
| **Share** | Read-only link (WhatsApp, copy, or the phone’s share menu). The sheet travels inside the link itself, so no server or account is involved. Preparation notes are left out unless you switch them on. |
| **Print** | Clean paper copy or PDF through the browser’s print dialog. |

Everything saves automatically in the browser (`localStorage`). Deletes, clears and imports can be undone from the toast. A demo day (“മഴയോർമ്മ”, fictional) is one tap away.

## Run it

No build step and no runtime dependencies.

```bash
python3 -m http.server 8080      # then open http://localhost:8080
```

Any static file server works; ES modules need `http://`, not `file://`.

## Tests

```bash
npm test                          # 18 unit tests for the core logic (Node 20+)
python3 tests/e2e.py http://localhost:8080/   # browser walkthrough of every option (needs Playwright)
```

The unit tests cover time formatting (12 AM / 12 PM), sorting, validation, the schedule merge and per-artist filter, late-call warnings, the paste parser, share link encoding, Malayalam round trips through storage, and recovery from corrupt saved data. The browser test runs every feature at 390 px and 1440 px, and checks layout and horizontal overflow at 360, 430, 768, 1024, 1280 and 1920 px.

## Deploy

GitHub Pages serves the `gh-pages` branch. Pushing to `main` runs the unit tests in GitHub Actions and, if they pass, copies `main` to `gh-pages` (`.github/workflows/pages.yml`). To publish by hand: `npm run deploy`.

## Code layout

```
index.html            app shell
css/app.css           all styles, including print and reduced motion
js/core.js            pure logic: model, validation, sorting, schedule, parser, share codec (no DOM)
js/app.js             UI: routing, rendering, dialogs, animations
js/icons.js           Lucide icons, inlined
assets/               logo, Anek Malayalam font files
tests/                unit tests (node:test) and browser test (Playwright)
```

Routing uses the URL hash (`#/day`, `#/scenes`, `#/cast`, `#/sheet`, `#/s/<link>` for shared sheets), so it works on GitHub Pages without server rules.

## Design

Colors come from the logo: the green felt (`#0C4B22`) and the hand (`#FEA575`). Scenes are marked in the hand’s orange, artist calls in blue and crew calls in green, the same three colors in the list, the day view and the editor. Type is [Anek Malayalam](https://fonts.google.com/specimen/Anek+Malayalam) for both Malayalam and Latin text. Icons are from [Lucide](https://lucide.dev) (ISC licence). Motion respects `prefers-reduced-motion`.

## Notes and limits

- One shoot day per device. Multiple days, collaboration and live sync are not built.
- Share links are snapshots. Change the sheet and you need to send a new link.
- Encoding is not encryption: anyone with a link can read it.
- The sample production, cast and locations are fictional.
