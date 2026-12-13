# Evide · എവിടെ

A small call sheet app for Malayalam film shoots. *Evide* means “where” in Malayalam: the sheet tells everyone on the shoot where to be and when.

- **Live app:** https://www.karthiksreenivasanp.social/evide/ (no sign-in; https://karthiksreenivasanp.github.io/evide/ redirects there)
- **Design:** [Figma file](https://www.figma.com/design/Gdisv5pXUYCXuALdne6pac): color variables, text styles, components, phone and laptop screens

| Launch | Call sheet | All call sheets | Speak a scene list | AI scene reader |
|---|---|---|---|---|
| ![Launch: the hand and എവിടെ written stroke by stroke](docs/screenshots/0-phone-launch.png) | ![Call sheet on a phone](docs/screenshots/1-phone-call-sheet.png) | ![Many call sheets, like notes](docs/screenshots/6-phone-call-sheets.png) | ![Voice input with smart order](docs/screenshots/7-phone-voice-plan.png) | ![AI scene reader](docs/screenshots/4-phone-ai-reader.png) |

![Laptop: editor with the live call sheet](docs/screenshots/5-laptop-editor-live-sheet.png)

Printed or saved as PDF, a sheet uses the standard call sheet layout: [sample PDF](docs/sample-call-sheet.pdf).

![Printed call sheet, page 1](docs/screenshots/8-print-a4.png)

## What it does

| Part | What you can do |
|---|---|
| **Call sheets** | Keep as many call sheets as you need, like notes: last edited first, search by title, day, date or place, open, duplicate, start the next day (keeps production, colour and cast names), delete with undo. On a laptop the sidebar lists them; on a phone the top-left button opens the list. |
| **Sheet colour** | Each sheet has its own colour: eight presets or any colour from the picker. Light picks are deepened until white text reads at 4.6:1. The colour carries into share links and print. |
| **Shoot day** | Grouped like a call sheet. Production: title, company, director, producer, 1st AD, contact. Shoot day: day number, total days, date. Calls: general call, shooting call, expected wrap. Location and safety: base location, nearest hospital, weather, sunrise, sunset. Notes. Only date, base location and general call are required; a readiness card shows what is missing. |
| **Scenes** | Add, edit and delete scenes: number (text, so `18A` works), one-line description, shooting time. Optional: INT/EXT, DAY/NIGHT, set or location, page count in eighths, minutes, cast in the scene, preparation notes. Always sorted by shooting time. |
| **Cast** | Add, edit and delete artists: name, character, call time, optional hair and makeup and on-set times, and which scenes they are in. Warns when an artist is called after their first scene starts. |
| **Call sheet** | One time-ordered schedule: crew call, shooting call, artist calls, scenes, wrap. Switch between a list and a day view (calendar grid). Tap an artist to see only their day. |
| **Paste or speak a scene list** | Paste a one-line order (Malayalam, English or Manglish), or tap the mic and say each scene in English or Malayalam. Spoken numbers and times become shorthand (“scene twenty three exterior day at seven thirty a m” → `Scene 23 EXT DAY at 7:30 AM`). AI picks out scene number, time, INT/EXT, DAY/NIGHT, set and characters and matches characters to your cast. Scenes without a time can be given a proposed shooting order: day exteriors first, the same set kept together, night scenes last and after sunset, fitted around scenes that already have times. Every proposed time is marked and nothing is added until you confirm. |
| **Share** | Read-only link (WhatsApp, copy, or the phone’s share menu). The sheet travels inside the link itself, so no server or account is involved. Preparation notes are left out unless you switch them on. |
| **Print** | The industry call sheet layout on A4 (Letter works too): production block, general crew call, day X of Y, date, shooting call, wrap, sunrise, sunset, weather; unit base and nearest hospital; shooting schedule table (time, scene, set and description, I/E, D/N, pages, cast IDs, location, total pages); cast table (ID, artist, character, call, H/MU, on set, scenes); department notes; page numbers. Blank fields print as a dash rather than a guess. |

Everything saves automatically in the browser (`localStorage`, key `evide:sheets:v2`; a single sheet from an older version is moved in on first open). Deletes, clears, new sheets and imports can be undone from the toast.

**Icon.** The hand was cut out of the logo with Canva’s background remover, and the favicon and home-screen icon were designed in Canva (the hand on the sheet orange), then exported to `assets/img/`. The cut-out hand appears only in the launch animation.

**Motion.** Opening the link plays a short launch: the app icon appears on the parchment colour, എവിടെ is written stroke by stroke in the Manjari letterforms, then the cover lifts away and the cards drop into place with a small swing. The icon is shown only here; the app itself uses a plain top bar and sidebar. Every card behaves like a badge hanging from its top edge: it tilts toward the pointer, follows a drag and swings back on springs (`js/motion.js`). A tap still opens the card; a drag does not. Reduced-motion settings turn all of this off.

### Demo day: മിന്നൽ മുരളി (Minnal Murali)

The app opens with a sample day already filled in, built from public details of *Minnal Murali* (2021): Weekend Blockbusters, directed by Basil Joseph; Tovino Thomas as Jaison, Vasisht Umesh as Josemon, Guru Somasundaram as Shibu, Shelly Kishore as Usha, Femina George as “Bruce Lee” Biji and Baiju Santhosh as S.I. Saajan; sets built at Byrakuppa on the Karnataka–Wayanad border for the village of Kurukkanmoola (production designer Manu Jagadh, [Onmanorama, 4 Jan 2022](https://www.onmanorama.com/entertainment/interviews/2022/01/04/manu-jagadh-art-director-minnal-murali-set.html)). The scene list and every timing are made up for the demo and say so on the sheet. No film frames, posters or screenplay text are included.

## AI scene reader

- **Model:** `openai/gpt-oss-120b` on Groq’s OpenAI-compatible API, strict JSON schema, temperature 0. The app never shows a provider name.
- **No guessing:** Evide checks the reply against the pasted text. A time is kept only if it is written on that line, a description only if it was copied rather than rewritten, a set only if its words are on the line. Lines like “after lunch” come back flagged, not filled in.
- **The key is a secret.** The browser never sees it. The app calls a small server, `worker/groq-proxy.js`, which adds the key and forwards only the allowed model to Groq. The publish workflow deploys that server to Cloudflare Workers from two repository secrets and points the live site at it:

  1. Create a free Cloudflare account. Open **Workers & Pages** once so it creates your `workers.dev` subdomain.
  2. In Cloudflare, create an API token from the **Edit Cloudflare Workers** template.
  3. In GitHub, open **Settings → Secrets and variables → Actions** and add `GROQ_API_KEY` (the Groq key) and `CLOUDFLARE_API_TOKEN` (the token). Add `CLOUDFLARE_ACCOUNT_ID` too if the token can reach more than one account.
  4. Run **Actions → Test and publish → Run workflow**, or push to `main`.

  Until those secrets exist, the site still reads scene numbers and times on the device and says so.
- **If the AI fails** (rate limit, no network), Evide says why and still reads numbers and times.
- **Check the real API from a terminal:** `GROQ_API_KEY=… node tests/ai-live.mjs`.

## Run it

No build step and no runtime dependencies.

```bash
python3 -m http.server 8080      # then open http://localhost:8080
```

Any static file server works; ES modules need `http://`, not `file://`.

## Tests

```bash
npm test                          # 38 unit tests: core logic, many sheets, colour, voice text, smart order, AI reply checks, proxy worker (Node 20+)
python3 tests/e2e.py http://localhost:8080/   # browser walkthrough of every option (needs Playwright)
```

The unit tests cover time formatting (12 AM / 12 PM), sorting, validation, the schedule merge and per-artist filter, late-call warnings, the paste parser, the AI request and reply checks (invented times dropped, rewritten text replaced, Malayalam name matching, error messages), share link encoding, Malayalam round trips through storage, recovery from corrupt saved data, and the proxy worker. The browser test runs every feature at 390 px and 1440 px, including many sheets, sheet colour, the printed layout, voice input (with a stand-in speech recogniser), smart order, and the AI reader against a mocked Groq API, and checks layout and horizontal overflow at 360, 430, 768, 1024, 1280 and 1920 px.

## Deploy

GitHub Pages serves the `gh-pages` branch. Pushing to `main` runs the unit tests in GitHub Actions and, if they pass, deploys the AI server (when its secrets exist) and publishes the site to `gh-pages` (`.github/workflows/pages.yml`).

## Code layout

```
index.html            app shell
css/app.css           all styles, including print and reduced motion
js/core.js            pure logic: model, validation, sorting, schedule, parsers, AI request and checks, share codec (no DOM)
js/app.js             UI: routing, rendering, dialogs, animations
js/icons.js           Lucide icons, inlined
js/motion.js          card physics and the launch animation
js/config.js          site settings; the publish workflow fills in the AI server address
worker/               the AI server (Cloudflare Worker) that keeps the key secret
assets/               app icons, Bricolage Grotesque and Manjari font files
tests/                unit tests (node:test), browser test (Playwright), live Groq check
```

Routing uses the URL hash (`#/sheets`, `#/day`, `#/scenes`, `#/cast`, `#/sheet`, `#/s/<link>` for shared sheets), so it works on GitHub Pages without server rules.

## Design

Colors come from the logo: the parchment (`#FCEFD9`) and the hand’s burnt orange (`#B4461A`). Scenes are marked in amber, artist calls in teal and crew calls in brown, the same three colors in the list, the day view and the editor. Latin text is set in [Bricolage Grotesque](https://fonts.google.com/specimen/Bricolage+Grotesque) and Malayalam in [Manjari](https://smc.org.in/fonts/manjari) by Santhosh Thottingal (both SIL Open Font License). Icons are from [Lucide](https://lucide.dev) (ISC licence). Motion respects `prefers-reduced-motion`.

## Notes and limits

- Sheets live in one browser. Collaboration and live sync between devices are not built; share links carry a copy.
- Voice input uses the browser’s speech recognition (Chrome, Edge, Safari). It needs a connection and the microphone permission; where it is missing, the phone keyboard’s mic still works.
- Weather, sunrise, sunset and the nearest hospital are typed in by you; Evide does not look them up.
- Share links are snapshots. Change the sheet and you need to send a new link.
- Encoding is not encryption: anyone with a link can read it.
- The AI reader needs the two repository secrets above; without them it reads only scene numbers and times.
- The demo day uses public cast, crew and place names of a real film; its scenes and timings are invented.
