# Evide · എവിടെ

A small call sheet app for Malayalam film shoots. *Evide* means “where” in Malayalam: the sheet tells everyone on the shoot where to be and when.

- **Live app:** https://www.karthiksreenivasanp.social/evide/ (no sign-in; https://karthiksreenivasanp.github.io/evide/ redirects there)
- **Design:** [Figma file](https://www.figma.com/design/Gdisv5pXUYCXuALdne6pac): color variables, text styles, components, phone and laptop screens

| Launch | Call sheet | All call sheets | Speak a scene list | AI scene reader |
|---|---|---|---|---|
| ![Launch: the hand and എവിടെ written stroke by stroke](docs/screenshots/0-phone-launch.png) | ![Call sheet on a phone](docs/screenshots/1-phone-call-sheet.png) | ![Many call sheets, like notes](docs/screenshots/6-phone-call-sheets.png) | ![Speaking a scene in English, then one in Malayalam](docs/screenshots/7-phone-voice.png) | ![AI scene reader](docs/screenshots/4-phone-ai-reader.png) |

![Laptop: editor with the live call sheet](docs/screenshots/5-laptop-editor-live-sheet.png)

Printed or saved as PDF, a sheet uses the standard call sheet layout: [sample PDF](docs/sample-call-sheet.pdf).

![Printed call sheet, page 1](docs/screenshots/8-print-a4.png)

## What it does

| Part | What you can do |
|---|---|
| **Call sheets** | Keep as many call sheets as you need, like notes: last edited first, search by title, day, date or place. Each sheet has a delete button; press and hold a sheet (right-click on a laptop) to open it, start the next day (keeps production, colour and cast names) or duplicate it. On a laptop the sidebar lists them; on a phone the top-left button opens the list. |
| **Trash** | Deleting a sheet, from the list or from the open sheet, moves it to Trash with an Undo. Trash keeps it for 30 days and shows the days left; restore it, delete it forever, or empty Trash. After 30 days it is removed when Evide next opens. |
| **Sheet colour** | Each sheet has its own colour: eight presets or any colour from the picker. Light picks are deepened until white text reads at 4.6:1. The colour carries into share links and print. |
| **Shoot day** | Grouped like a call sheet. Production: title, company, director, producer, 1st AD, contact. Shoot day: day number, total days, date. Calls: general call, shooting call, wrap / end (when shooting ends for the day). Location and safety: base location, nearest hospital, weather, sunrise, sunset. Notes. Only date, base location and general call are required; a readiness card shows what is missing. |
| **Scenes** | Add, edit and delete scenes: number (text, so `18A` works), one-line description, shooting time. Optional: INT/EXT, DAY/NIGHT, set or location, page count in eighths, minutes, cast in the scene, preparation notes. Always sorted by shooting time. |
| **Cast** | Add, edit and delete artists: name, character, call time, optional hair and makeup and on-set times, and which scenes they are in. Warns when an artist is called after their first scene starts. |
| **Call sheet** | The first tab (bottom left on a phone). One time-ordered schedule: crew call, shooting call, artist calls, scenes, wrap / end. Switch between a list and a day view (calendar grid). Tap an artist to see only their day. |
| **Paste or speak a scene list** | Paste a one-line order, or tap the mic and say each scene. While you speak the bar only says “Listening”. When you tap stop, what you said appears in the chat as your message and is read right away; **Edit** under it puts the text back in the box. There is no language switch: Sarvam’s speech model detects the language of each piece. Spoken times become clock times, including Malayalam ones (“രാവിലെ 11:30” → 11:30 AM, “വൈകുന്നേരം 6.30” → 6:30 PM). AI picks out scene number, time, INT/EXT, DAY/NIGHT, set and characters and matches characters to your cast. Scenes without a time can be given a proposed shooting order: day exteriors first, the same set kept together, night scenes last and after sunset, fitted around scenes that already have times. Every proposed time is marked and nothing is added until you confirm. |
| **Share** | Read-only link (WhatsApp, copy, or the phone’s share menu). The sheet travels inside the link itself, so no server or account is involved. Preparation notes are left out unless you switch them on. |
| **Print** | The industry call sheet layout on A4 (Letter works too): production block, general crew call, day X of Y, date, shooting call, wrap / end, sunrise, sunset, weather; unit base and nearest hospital; shooting schedule table (time, scene, set and description, I/E, D/N, pages, cast IDs, location, total pages); cast table (ID, artist, character, call, H/MU, on set, scenes); department notes; page numbers. Blank fields print as a dash rather than a guess. |

Everything saves automatically in the browser (`localStorage`, key `evide:sheets:v2`; a single sheet from an older version is moved in on first open). Deletes, clears, new sheets and imports can be undone from the toast.

**Icon.** The hand was cut out of the logo with Canva’s background remover, and the favicon and home-screen icon were designed in Canva (the hand on the sheet orange), then exported to `assets/img/`.

**Launch hand.** The beckoning hand in the launch is 30 frames taken from a short clip. Each frame went through Canva’s background remover so only the arm is left, then the frames were cleaned of stray dark pixels and placed side by side in `assets/img/hand-beckon.webp` (340 × 284 per frame). The launch shows the first frame (`hand-poster.webp`), then steps through the 30 frames once in 1.5 s. If the frames have not loaded in time, the still hand stays.

**Motion.** Opening the link plays a short launch: the hand appears on the parchment colour and beckons once, എവിടെ is written stroke by stroke in the Manjari letterforms, then the cover lifts away and the cards drop into place with a small swing. The icon is shown only here; the app itself uses a plain top bar and sidebar. Every card behaves like a badge hanging from its top edge: it tilts toward the pointer, follows a drag and swings back on springs (`js/motion.js`). A tap still opens the card; a drag does not. Reduced-motion settings turn all of this off.

### Demo day: മിന്നൽ മുരളി (Minnal Murali)

The app opens with a sample day already filled in, built from public details of *Minnal Murali* (2021): Weekend Blockbusters, directed by Basil Joseph; Tovino Thomas as Jaison, Vasisht Umesh as Josemon, Guru Somasundaram as Shibu, Shelly Kishore as Usha, Femina George as “Bruce Lee” Biji and Baiju Santhosh as S.I. Saajan; sets built at Byrakuppa on the Karnataka–Wayanad border for the village of Kurukkanmoola (production designer Manu Jagadh, [Onmanorama, 4 Jan 2022](https://www.onmanorama.com/entertainment/interviews/2022/01/04/manu-jagadh-art-director-minnal-murali-set.html)). The scene list and every timing are made up for the demo and say so on the sheet. No film frames, posters or screenplay text are included.

## AI: Sarvam

- **Scene lists:** `sarvam-105b` through Sarvam’s chat API, strict JSON schema, temperature 0, reasoning off (faster, and in testing its low-effort reasoning ran past the token limit). The app never shows a provider name.
- **Voice:** `saaras:v4` speech to text with `language_code: unknown`, so Sarvam detects Malayalam, English or a mix for every piece; `mode: transcribe` writes numbers as digits. The app records until a pause of about 0.9 s (25 s at most), sends that piece, and keeps listening; pieces are written in the order spoken. Cast names, characters and sets on the sheet go along as key terms so names like Jaison and Shibu are spelt as on the sheet.
- **No guessing:** Evide checks the reply against the pasted text. A time is kept only if it is written on that line, a description only if it was copied rather than rewritten, a set only if its words are on the line. A line with a scene number stays a scene even without a time, and is flagged “No time found” rather than filled in.
- **Settings:** `js/config.js` has `aiKey` (a Sarvam API subscription key) and `aiBase` (empty means `https://api.sarvam.ai`; a small server of your own that adds the key also works, and its address must then be added to `connect-src` in the Content-Security-Policy in `index.html`). Both are empty in the repository. The publish workflow fills `aiKey` from the `SARVAM_API_KEY` repository secret, in the published copy only. With neither set, Evide reads scene numbers and times on the device and the mic uses the browser’s own voice typing in Indian English.
- **The key is public on the site.** GitHub Pages only serves files, so a key the browser uses can be read by anyone who opens the site. Keep a spending limit on the Sarvam account, and change the key there if it is misused. To keep a key private, run a small server that adds it and set `aiBase` to that server instead.
- **If the AI fails** (rate limit, no network, wrong key), Evide says why and still reads numbers and times.
- **Check the real API from a terminal:** `SARVAM_API_KEY=… node tests/ai-live.mjs [clip.wav …]`. It reads the sample list and transcribes any audio files given.

## Run it

No build step and no runtime dependencies.

```bash
python3 -m http.server 8080      # then open http://localhost:8080
```

Any static file server works; ES modules need `http://`, not `file://`.

## Tests

```bash
npm test                          # 47 unit tests: core logic, many sheets, colour, voice text, smart order, Sarvam requests and reply checks (Node 20+)
CHROME_PATH=/path/to/chrome python3 tests/e2e.py http://localhost:8080/   # browser walkthrough of every option (needs Python Playwright; CHROME_PATH is optional)
```

The unit tests cover time formatting (12 AM / 12 PM), sorting, validation, the schedule merge and per-artist filter, late-call warnings, the paste parser, the AI request and reply checks (invented times dropped, rewritten text replaced, Malayalam name matching, error messages), share link encoding, Malayalam round trips through storage, recovery from corrupt saved data, Malayalam time words, and the Sarvam speech request (language detection, key terms). The browser test runs every feature at 390 px and 1440 px, including the beckoning launch, the tab order, many sheets, sheet colour, the printed layout, voice through Sarvam (Chrome’s fake microphone plays `tests/fixtures/voice-en-ml.wav`: an English scene, a pause, a Malayalam scene) and through the browser’s own speech recogniser, smart order, and the AI reader against a mocked Sarvam API, and checks layout and horizontal overflow at 360, 430, 768, 1024, 1280 and 1920 px.

## Deploy

GitHub Pages serves the `gh-pages` branch. Pushing to `main` runs the unit tests in GitHub Actions and, if they pass, publishes the site to `gh-pages` (`.github/workflows/pages.yml`). No other service is used.

**AI key:** in the repository, Settings → Secrets and variables → Actions → New repository secret, name `SARVAM_API_KEY`. The next publish writes it into the published `js/config.js`. To publish again without a code change: Actions → Test and publish → Run workflow. Deleting the secret and publishing again takes the key off the site.

## Code layout

```
index.html            app shell
css/app.css           all styles, including print and reduced motion
js/core.js            pure logic: model, validation, sorting, schedule, parsers, AI request and checks, share codec (no DOM)
js/app.js             UI: routing, rendering, dialogs, animations
js/icons.js           Lucide icons, inlined
js/motion.js          card physics and the launch animation
js/config.js          AI settings (empty in the repository)
assets/               app icons, the launch hand frames, Bricolage Grotesque and Manjari font files
tests/                unit tests (node:test), browser test (Playwright), live Sarvam check, voice fixture
```

Routing uses the URL hash (`#/sheets`, `#/day`, `#/scenes`, `#/cast`, `#/sheet`, `#/s/<link>` for shared sheets), so it works on GitHub Pages without server rules.

## Design

Colors come from the logo: the parchment (`#FCEFD9`) and the hand’s burnt orange (`#B4461A`). Scenes are marked in amber, artist calls in teal and crew calls in brown, the same three colors in the list, the day view and the editor. Latin text is set in [Bricolage Grotesque](https://fonts.google.com/specimen/Bricolage+Grotesque) and Malayalam in [Manjari](https://smc.org.in/fonts/manjari) by Santhosh Thottingal (both SIL Open Font License). Icons are from [Lucide](https://lucide.dev) (ISC licence). Motion respects `prefers-reduced-motion`.

## Security

- **Content-Security-Policy** (in `index.html`): only Evide's own scripts, styles, fonts and images load; the only outside address the page may call is `https://api.sarvam.ai`; no plugins, no `<base>` changes, no form posts. GitHub Pages cannot send headers, so the policy is a `<meta>` tag and `frame-ancestors` (blocking framing) is not available.
- **No referrer** is sent when leaving the site, and share links keep the sheet in the `#` part of the URL, which browsers never send to a server.
- **Everything shown is escaped**: names, scenes and notes typed in, read from a share link or returned by the AI go through `esc()` in `js/app.js` before they reach the page. Colours are checked as hex, times as `HH:mm`, INT/EXT and DAY/NIGHT against fixed lists (`normalizeState` in `js/core.js`).
- **Share links are capped**: at most 24,000 characters, and decompression stops at 400 KB, so a small link cannot inflate into a huge one.
- **Undo** only applies to the sheet it was made on; switching sheets or a change from another tab removes it.
- **The AI key is public** once published (see above). The publish workflow passes the GitHub token through an environment variable and checks out without keeping credentials.

## Notes and limits

- Sheets live in one browser. Collaboration and live sync between devices are not built; share links carry a copy.
- Voice input needs a connection and the microphone permission. With the AI set up it works in any browser that can record audio (Chrome, Edge, Firefox, Safari); without it, it uses the browser’s speech recognition (Chrome, Edge, Safari). Where neither is there, the phone keyboard’s mic still works.
- Weather, sunrise, sunset and the nearest hospital are typed in by you; Evide does not look them up.
- Share links are snapshots. Change the sheet and you need to send a new link.
- Encoding is not encryption: anyone with a link can read it.
- The AI reader and the language-detecting voice need `aiKey` or `aiBase` in `js/config.js`; without them Evide reads only scene numbers and times.
- The demo day uses public cast, crew and place names of a real film; its scenes and timings are invented.
