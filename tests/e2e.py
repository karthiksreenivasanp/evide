"""End-to-end check of every Evide option in a real Chromium, at phone, tablet and laptop sizes.

Run:  python3 -m http.server 8123 &   then   python3 tests/e2e.py http://localhost:8123/
Needs: pip install playwright && playwright install chromium   (or set CHROME_PATH to a Chrome binary)
"""
import asyncio, json, sys, re
from playwright.async_api import async_playwright, expect

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8123/'
import os
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'screenshots') + os.sep
os.makedirs(OUT, exist_ok=True)
CHROME = os.environ.get('CHROME_PATH')

async def no_ai(ctx):
    # The published site may carry a real AI key. Tests run without it unless a test mocks the AI itself,
    # so they never spend real AI calls and the on-device reader is what they check.
    async def blank(route):
        await route.fulfill(status=200, content_type='text/javascript', body="export const CONFIG = { aiBase: '', aiKey: '' };")
    await ctx.route('**/js/config.js', blank)

VOICE_WAV = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'voice-en-ml.wav')
SEG_OUT = os.environ.get('EVIDE_SEG_OUT', '')  # e.g. /tmp/seg{i}.webm: keeps the first two recorded pieces, for a check against the real service
results = []
errors = []

FAKE_SPEECH = """
window.__recLangs = [];
window.__said = [];
class FakeRec {
  constructor() { this.lang = 'en-US'; this.continuous = false; this.interimResults = false; this.running = false; }
  start() {
    if (this.running) throw new Error('already started');
    this.running = true; window.__recLangs.push(this.lang); window.__rec = this;
    const lines = window.__said.splice(0);
    lines.forEach((t, i) => setTimeout(() => {
      const interim = [{ transcript: t.slice(0, 8) }]; interim.isFinal = false;
      this.onresult && this.onresult({ resultIndex: 0, results: [interim] });
      const r = [{ transcript: t }]; r.isFinal = true;
      this.onresult && this.onresult({ resultIndex: 0, results: [r] });
    }, 60 + i * 80));
  }
  stop() { this.running = false; setTimeout(() => this.onend && this.onend(), 10); }
  abort() { this.running = false; }
}
window.SpeechRecognition = FakeRec; window.webkitSpeechRecognition = FakeRec;
"""


def ok(name, cond, detail=''):
    results.append((bool(cond), name, detail))
    if not cond:
        print('FAIL', name, detail, flush=True)

async def no_overflow(page, label):
    sw = await page.evaluate('document.documentElement.scrollWidth')
    iw = await page.evaluate('window.innerWidth')
    ok(f'no horizontal overflow: {label}', sw <= iw, f'{sw} > {iw}')

async def wait_closed(page):
    await page.wait_for_function('!document.getElementById("sheet").open', timeout=4000)

async def open_add_scene(page, wide):
    if wide:
        await page.click('.vh-actions [data-action=add-scene], .empty [data-action=add-scene]')
    else:
        await page.click('#fab')
    await page.wait_for_selector('#sheet[open] #d-number')
    await page.wait_for_timeout(450)

async def add_scene(page, wide, number, time, desc, more=None):
    await open_add_scene(page, wide)
    await page.fill('#d-number', number)
    await page.fill('#d-time', time)
    await page.fill('#d-description', desc)
    if more:
        if not await page.evaluate('document.querySelector("details.more").open'):
            await page.click('details.more summary')
        for k, v in more.items():
            if k in ('setting', 'storyTime'):
                await page.click(f'[data-seg={k}][data-value="{v}"]')
            elif k == 'cast':
                for cid in v:
                    await page.click(f'#sheet [data-cast] >> text={cid}')
            else:
                await page.fill(f'#d-{k}', v)
    await page.click('#sheet button[type=submit]')
    await wait_closed(page)
    await page.wait_for_timeout(500)

async def flow(browser, name, vp, mobile):
    wide = vp['width'] >= 960
    ctx = await browser.new_context(viewport=vp, device_scale_factor=2 if mobile else 1, is_mobile=mobile, has_touch=mobile)
    await no_ai(ctx)
    await ctx.grant_permissions(['clipboard-read', 'clipboard-write', 'microphone'], origin=URL.rstrip('/'))
    page = await ctx.new_page()
    # The 503 from the deliberately failing AI mock is expected; anything else is a failure.
    page.on('console', lambda m: errors.append(f'{name} console.{m.type}: {m.text}') if m.type in ('error', 'warning') and 'status of 503' not in m.text else None)
    page.on('pageerror', lambda e: errors.append(f'{name} pageerror: {e}'))
    await page.add_init_script('window.__printed = 0; window.print = () => { window.__printed++; };')
    await page.add_init_script(FAKE_SPEECH)
    await page.goto(URL)
    ok(f'{name}: launch animation covers the app first', await page.is_visible('#intro'))
    ok(f'{name}: launch shows the cut-out hand and the എവിടെ wordmark', await page.locator('#intro .intro-logo').count() == 1 and 'hand-poster.webp' in await page.evaluate('getComputedStyle(document.querySelector("#intro .intro-logo")).backgroundImage') and await page.locator('#intro .iw-ink').count() == 5)
    intro_txt = await page.inner_text('#intro')
    ok(f'{name}: launch shows no production text', 'Minnal' not in intro_txt and 'മിന്നൽ' not in intro_txt and intro_txt.strip() == '', intro_txt[:60])
    await page.wait_for_timeout(500)
    dash = await page.evaluate('[...document.querySelectorAll("#intro .iw-ink")].map(p => parseFloat(getComputedStyle(p).strokeDashoffset) / p.getTotalLength())')
    ok(f'{name}: wordmark is drawn stroke by stroke', dash and dash[0] < 1 and dash[-1] > 0 and dash[0] < dash[-1], str([round(d, 2) for d in dash]))
    await page.wait_for_timeout(700)
    beck = await page.evaluate('(() => { const el = document.querySelector("#intro .intro-logo"); const cs = getComputedStyle(el); return [el.classList.contains("has-frames"), cs.backgroundImage, cs.backgroundSize, cs.backgroundPositionX]; })()')
    ok(f'{name}: the hand beckons frame by frame from the cut-out frames', beck[0] and 'hand-beckon.webp' in beck[1] and beck[2].startswith('3000%') and beck[3] not in ('0%', '0px'), str(beck))
    x = float(beck[3].rstrip('%')) if beck[3].endswith('%') else -1
    ok(f'{name}: beckon steps on whole frames', x >= 0 and abs(round(x * 29 / 100) - x * 29 / 100) < 0.02, beck[3])
    ok(f'{name}: stylesheet parses to the end (print rules at top level)', await page.evaluate('[...document.styleSheets[0].cssRules].some(r => r.media && r.media.mediaText === "print")'))
    await page.wait_for_selector('#intro', state='detached', timeout=6000)
    ok(f'{name}: launch animation finishes and removes itself', True)
    order = await page.evaluate('[...document.querySelectorAll(window.innerWidth >= 960 ? "#sidebar a.nav-item" : "#tabbar a")].map(a => a.getAttribute("href"))')
    ok(f'{name}: Call sheet is the first tab', order[:1] == ['#/sheet'] and order[1:] == ['#/day', '#/scenes', '#/cast'], str(order))
    if not wide:
        boxes = await page.evaluate('[...document.querySelectorAll("#tabbar a")].map(a => a.getBoundingClientRect().left)')
        ok(f'{name}: Sheet tab sits at the bottom left', boxes == sorted(boxes) and boxes[0] < 60, str(boxes))
    ok(f'{name}: wrap is shown as wrap / end', 'Wrap / end' in await page.inner_text('#main .hero') and 'Wrap / end' in await page.inner_text('#main .schedule'))
    ok(f'{name}: first visit opens the Minnal Murali demo sheet', page.url.endswith('#/sheet') and 'മിന്നൽ മുരളി' in await page.inner_text('#main .hero') and await page.locator('#main .schedule > li').count() == 15)
    ok(f'{name}: shooting call joins the schedule', 'Shooting call' in await page.inner_text('#main .schedule') and 'First shot' in await page.inner_text('#main .schedule'))
    icons = await page.evaluate('[...document.querySelectorAll("link[rel~=icon], link[rel=apple-touch-icon]")].map(l => l.getAttribute("href"))')
    ok(f'{name}: favicon and home-screen icon links', icons == ['assets/img/favicon.ico?v=2', 'assets/img/logo-32.png?v=2', 'assets/img/logo-64.png?v=2', 'assets/img/apple-touch-icon.png?v=2'], str(icons))
    px = await page.evaluate('''async () => {
      const out = {};
      for (const src of ['assets/img/logo-32.png?v=2', 'assets/img/apple-touch-icon.png?v=2', 'assets/img/icon-maskable-512.png?v=2']) {
        const img = new Image(); img.src = src; await img.decode();
        const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
        const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data;
        let white = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 235 && d[i + 1] > 235 && d[i + 2] > 235 && d[i + 3] > 200) white++;
        const at = (x, y) => Array.from(g.getImageData(x, y, 1, 1).data);
        out[src] = { w: c.width, corner: at(0, 0), edge: at(Math.round(c.width / 2), 2), white: white / (c.width * c.height) };
      }
      return out;
    }''')
    t, a, m = px['assets/img/logo-32.png?v=2'], px['assets/img/apple-touch-icon.png?v=2'], px['assets/img/icon-maskable-512.png?v=2']
    orange = lambda p: abs(p[0] - 180) < 12 and abs(p[1] - 70) < 12 and abs(p[2] - 26) < 12 and p[3] == 255
    ok(f'{name}: favicon is a rounded orange tile with the white letter', t['w'] == 32 and t['corner'][3] == 0 and orange(t['edge']) and 0.07 < t['white'] < 0.4, str(t))
    ok(f'{name}: home-screen icons are full-bleed orange with the letter inside', a['w'] == 180 and m['w'] == 512 and orange(a['corner']) and orange(m['corner']) and 0.06 < m['white'] < 0.3, str((a, m)))
    top_txt = await page.inner_text('#topbar') if not wide else await page.inner_text('#sidebar')
    ok(f'{name}: no wordmark or Malayalam tagline at top left', 'evide' not in top_txt.lower() and 'എവിടെ, എപ്പോൾ' not in top_txt, top_txt[:80])
    ok(f'{name}: no hand image in the header card', await page.locator('.hero-hand').count() == 0)
    ok(f'{name}: logo appears only in the launch animation', await page.locator('img[src*="logo"], img[src*="hand"]').count() == 0)
    ok(f'{name}: Bricolage Grotesque and Manjari are in use', await page.evaluate('document.fonts.check("16px \'Bricolage Grotesque\'") && document.fonts.check("16px Manjari", "എ")') and 'Bricolage' in await page.evaluate('getComputedStyle(document.body).fontFamily'))
    hero_bg = await page.evaluate('getComputedStyle(document.querySelector("#main .hero")).backgroundColor')
    ok(f'{name}: header card uses the logo orange', hero_bg == 'rgb(180, 70, 26)', hero_bg)
    if not wide:
        ok(f'{name}: top bar title hidden while header card shows', 'title-hidden' in (await page.get_attribute('#topbar', 'class') or ''))
        await page.evaluate('window.scrollTo(0, 700)'); await page.wait_for_timeout(400)
        ok(f'{name}: top bar title appears after scrolling past the header card', 'title-hidden' not in (await page.get_attribute('#topbar', 'class') or ''))
        await page.evaluate('window.scrollTo(0, 0)'); await page.wait_for_timeout(200)
    # card physics: a drag swings the card and does not open the editor; a tap does
    await page.wait_for_timeout(1500)
    first = page.locator('#main .schedule button.ev-card').nth(1)
    await first.scroll_into_view_if_needed(); await page.wait_for_timeout(300)
    bb = await first.bounding_box()
    cx, cy = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2
    await page.mouse.move(cx, cy); await page.mouse.down()
    for k in range(1, 10): await page.mouse.move(cx + k * 10, cy + k); await page.wait_for_timeout(16)
    moved_t = await first.evaluate('el => el.style.transform')
    await page.mouse.up(); await page.mouse.move(2, 2); await page.wait_for_timeout(250)
    ok(f'{name}: dragging a card moves and rotates it', 'rotate(' in moved_t and 'rotate(0.000deg)' not in moved_t, repr(moved_t))
    ok(f'{name}: a drag does not open the editor', not await page.evaluate('document.getElementById("sheet").open'))
    await page.wait_for_timeout(2500)
    ok(f'{name}: the card springs back to rest', await first.evaluate('el => el.style.transform') == '')
    await first.click(); await page.wait_for_selector('#sheet[open]', timeout=3000)
    ok(f'{name}: a tap still opens the editor', True)
    await page.keyboard.press('Escape'); await wait_closed(page)
    hero_el = page.locator('#main .hero')
    await hero_el.scroll_into_view_if_needed(); await page.wait_for_timeout(300)
    hb = await hero_el.bounding_box()
    hx, hy = hb['x'] + hb['width'] * 0.7, hb['y'] + hb['height'] * 0.6
    await page.mouse.move(hx, hy); await page.mouse.down()
    for k in range(1, 10): await page.mouse.move(hx + k * 9, hy + k * 2); await page.wait_for_timeout(16)
    hero_t = await hero_el.evaluate('el => el.style.transform')
    await page.mouse.up(); await page.mouse.move(2, 2)
    ok(f'{name}: the orange header card follows a drag and swings', 'rotate(' in hero_t and 'translate3d(0.0' not in hero_t, repr(hero_t))
    await page.wait_for_timeout(2500)
    ok(f'{name}: the header card settles back', await hero_el.evaluate('el => el.style.transform') == '')
    # no More menu and no saved-status corner; delete the demo sheet (it goes to Trash), then start a blank sheet
    ok(f'{name}: no More menu anywhere', await page.locator('[data-action=more]').count() == 0)
    ok(f'{name}: no "Saved on this device" corner', 'Saved on this device' not in await page.inner_text('body'))
    if wide: await page.click('#sidebar [data-action=trash-open]')
    else: await page.click('#topbar [data-action=trash-open]')
    await page.wait_for_selector('.view-sheets'); await page.wait_for_timeout(500)
    ok(f'{name}: deleting the open sheet goes back to the list', page.url.endswith('#/sheets') and 'No call sheets' in await page.inner_text('#main') and 'moved to Trash' in await page.inner_text('#toasts'))
    ok(f'{name}: Trash row counts the deleted sheet', (await page.inner_text('#main .trash-row')).strip().endswith('1'), await page.inner_text('#main .trash-row'))
    lib0 = json.loads(await page.evaluate('localStorage.getItem("evide:sheets:v2")'))
    ok(f'{name}: deleted sheet is kept in Trash on this device', len(lib0['sheets']) == 0 and len(lib0['trash']) == 1 and lib0['trash'][0].get('deletedAt'))
    await page.reload(); await page.wait_for_selector('#intro', state='detached', timeout=6000); await page.wait_for_timeout(300)
    ok(f'{name}: with every sheet deleted, a reload opens the list and the demo does not come back', page.url.endswith('#/sheets') and 'No call sheets' in await page.inner_text('#main'))
    await page.click('#main .empty [data-action=new-sheet]')
    await page.wait_for_selector('.view-day'); await page.wait_for_timeout(300)
    ok(f'{name}: a new sheet opens a blank Shoot day', await page.is_visible('h1:has-text("Shoot day")') and '0 of 3' in await page.inner_text('#ready'))
    await no_overflow(page, f'{name} day empty')
    await page.screenshot(path=f'{OUT}{name}-01-day-empty.png')

    # required validation on blur
    await page.focus('#f-location'); await page.focus('#f-title')
    ok(f'{name}: location required error on blur', 'Add where the unit reports' in await page.inner_text('.prop[data-field=location] .err'))
    # fill day
    await page.fill('#f-title', 'മഴയോർമ്മ (Mazhayorma)')
    await page.fill('#f-dayNumber', '04')
    await page.fill('#f-date', '2026-12-15')
    await page.fill('#f-location', 'Ollur, Thrissur')
    ok(f'{name}: error clears after typing', not await page.is_visible('.prop[data-field=location].has-error'))
    await page.fill('#f-generalCall', '06:00')
    await page.fill('#f-wrapTime', '05:00'); await page.focus('#f-notes')
    ok(f'{name}: wrap before call is rejected', 'after the general call' in await page.inner_text('.prop[data-field=wrapTime] .err'))
    await page.fill('#f-wrapTime', '17:30')
    ok(f'{name}: wrap error clears', not await page.is_visible('.prop[data-field=wrapTime].has-error'))
    ok(f'{name}: wrap field is labelled wrap / end', 'Wrap / end' in await page.inner_text('.prop[data-field=wrapTime]'))
    await page.fill('#f-notes', 'Report to the indicated set. Follow costume continuity.')
    groups = await page.locator('#day-form .props-h').all_inner_texts()
    ok(f'{name}: day form grouped like a call sheet', groups == ['Production', 'Shoot day', 'Calls', 'Location and safety', 'Notes'], str(groups))
    await page.fill('#f-totalDays', '03'); await page.focus('#f-notes')
    ok(f'{name}: total days below the day number is rejected', 'past 03 days' in await page.inner_text('.prop[data-field=totalDays] .err'))
    await page.fill('#f-totalDays', '38')
    await page.fill('#f-shootingCall', '05:30'); await page.focus('#f-notes')
    ok(f'{name}: shooting call before general call is rejected', 'before the general call' in await page.inner_text('.prop[data-field=shootingCall] .err'))
    await page.fill('#f-shootingCall', '')
    await page.fill('#f-producer', 'Anto Joseph')
    await page.fill('#f-hospital', 'Jubilee Mission Hospital, Thrissur')
    await page.fill('#f-sunset', '18:05')
    await page.click('.swatch[data-hex="#0F6E80"]'); await page.wait_for_timeout(300)
    brand = await page.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--brand-600").trim()')
    ok(f'{name}: picking a sheet colour recolours the app', brand.upper() == '#0F6E80' and await page.get_attribute('.swatch[data-hex="#0F6E80"]', 'aria-checked') == 'true', brand)
    await page.evaluate('(() => { const i = document.querySelector("[data-color-input]"); i.value = "#ffe000"; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); })()')
    await page.wait_for_timeout(300)
    light = await page.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--brand-600").trim()')
    def lum(h):
        h = h.lstrip('#'); c = [int(h[i:i+2], 16) / 255 for i in (0, 2, 4)]
        c = [v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4 for v in c]
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    ok(f'{name}: a light custom colour is deepened for readable white text', len(light) == 7 and (1.05) / (lum(light) + 0.05) >= 4.5 and await page.get_attribute('.swatch-custom', 'class') and 'is-on' in await page.get_attribute('.swatch-custom', 'class'), light)
    await page.click('.swatch[data-hex="#0F6E80"]'); await page.wait_for_timeout(300)
    await page.wait_for_timeout(500)
    ok(f'{name}: readiness 3 of 3', '3 of 3' in await page.inner_text('#ready'))
    ok(f'{name}: open call sheet button appears', await page.is_visible('#ready .ready-go'))
    await page.reload(); await page.wait_for_selector('#f-title')
    ok(f'{name}: day persists after reload', await page.input_value('#f-title') == 'മഴയോർമ്മ (Mazhayorma)' and await page.input_value('#f-generalCall') == '06:00' and await page.input_value('#f-hospital') == 'Jubilee Mission Hospital, Thrissur' and await page.input_value('#f-totalDays') == '38')
    ok(f'{name}: sheet colour persists after reload', (await page.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--brand-600").trim()')).upper() == '#0F6E80')
    if wide:
        ok(f'{name}: sidebar lists the sheet', 'മഴയോർമ്മ' in await page.inner_text('#sidebar .side-sheets'))
        if vp['width'] >= 1280:
            ok(f'{name}: live preview shows title', 'മഴയോർമ്മ' in await page.inner_text('#preview'))
    await page.screenshot(path=f'{OUT}{name}-02-day-filled.png', full_page=True)

    # scenes
    if wide: await page.click('#sidebar a[href="#/scenes"]')
    else: await page.click('#tabbar a[href="#/scenes"]')
    await page.wait_for_selector('h1:has-text("Scenes")')
    ok(f'{name}: scenes empty state', await page.is_visible('.empty:has-text("No scenes yet")'))
    if not wide: ok(f'{name}: FAB visible on scenes', await page.is_visible('#fab'))
    await open_add_scene(page, wide)
    await page.click('#sheet button[type=submit]')
    ok(f'{name}: empty scene form shows 3 errors', await page.locator('#sheet .field.has-error').count() == 3)
    await page.screenshot(path=f'{OUT}{name}-03-scene-errors.png')
    await page.keyboard.press('Escape'); await wait_closed(page)
    ok(f'{name}: Esc closes dialog', True)
    await add_scene(page, wide, '24', '10:30', 'രവിയും മീരയും വീട്ടുമുറ്റത്ത് സംസാരിക്കുന്നു.')
    await add_scene(page, wide, '18', '08:30', 'Ravi veettil ethunnu, Meera aayi samsarikkunnu.', {'setting': 'INT', 'storyTime': 'DAY', 'location': 'Location A, Ollur', 'duration': '90', 'notes': 'Old photograph, soft window light.'})
    nums = await page.locator('.sc-card .badge-scene').all_inner_texts()
    ok(f'{name}: scenes sorted by time', nums == ['Scene 18', 'Scene 24'], str(nums))
    ok(f'{name}: tags shown', 'INT / DAY' in await page.inner_text('.cards'))
    # edit 24 to 07:00 -> moves first
    await page.click('.sc-card:has-text("Scene 24")'); await page.wait_for_selector('#sheet[open] #d-number'); await page.wait_for_timeout(400)
    ok(f'{name}: edit form prefilled', await page.input_value('#d-number') == '24')
    await page.fill('#d-number', '18')
    ok(f'{name}: duplicate scene number hint', 'already on the sheet' in await page.inner_text('#sheet .field[data-field=number]'))
    await page.fill('#d-number', '24')
    await page.fill('#d-time', '07:00')
    await page.click('#sheet button[type=submit]'); await wait_closed(page); await page.wait_for_timeout(500)
    nums = await page.locator('.sc-card .badge-scene').all_inner_texts()
    ok(f'{name}: edited scene re-sorts', nums == ['Scene 24', 'Scene 18'], str(nums))
    ok(f'{name}: scene before general call is fine (07:00 after 06:00)', not await page.is_visible('.sc-card:has-text("Scene 24") .warn'))
    await no_overflow(page, f'{name} scenes')
    await page.screenshot(path=f'{OUT}{name}-04-scenes.png', full_page=True)

    # cast
    if wide: await page.click('#sidebar a[href="#/cast"]')
    else: await page.click('#tabbar a[href="#/cast"]')
    await page.wait_for_selector('h1:has-text("Cast")')
    ok(f'{name}: cast empty state', await page.is_visible('.empty:has-text("No cast yet")'))
    async def add_cast(nm, ch, t, scenes=()):
        if wide: await page.click('.vh-actions [data-action=add-cast]')
        else: await page.click('#fab')
        await page.wait_for_selector('#sheet[open] #d-name'); await page.wait_for_timeout(400)
        await page.fill('#d-name', nm); await page.fill('#d-character', ch); await page.fill('#d-callTime', t)
        for s in scenes: await page.click(f'#sheet [data-scene]:has-text("Sc {s}")')
        await page.click('#sheet button[type=submit]'); await wait_closed(page); await page.wait_for_timeout(450)
    await add_cast('Arjun Krishnan', 'രവി / Ravi', '06:30', ['24', '18'])
    await add_cast('Anjali Lakshmi', 'മീര / Meera', '09:00', ['24'])
    names = await page.locator('.cast-name').all_inner_texts()
    ok(f'{name}: cast sorted by call', names == ['Arjun Krishnan', 'Anjali Lakshmi'], str(names))
    ok(f'{name}: late call warning', await page.is_visible('.cast-card:has-text("Anjali") .warn'))
    ok(f'{name}: cast shows assigned scenes', 'Sc 24' in await page.inner_text('.cast-card:has-text("Arjun")'))
    # fix the late call
    await page.click('.cast-card:has-text("Anjali")'); await page.wait_for_selector('#sheet[open] #d-callTime'); await page.wait_for_timeout(400)
    await page.fill('#d-callTime', '06:45')
    await page.fill('#d-makeup', '06:30'); await page.click('#sheet button[type=submit]'); await page.wait_for_timeout(300)
    ok(f'{name}: makeup before call is rejected', 'before their call time' in await page.inner_text('#sheet .field[data-field=makeup] .err'))
    await page.fill('#d-makeup', '07:00'); await page.fill('#d-onSet', '07:40')
    await page.click('#sheet button[type=submit]'); await wait_closed(page); await page.wait_for_timeout(450)
    ok(f'{name}: warning clears after fix', not await page.is_visible('.cast-card:has-text("Anjali") .warn'))
    ok(f'{name}: cast card shows makeup and on-set times', 'Hair and makeup 7:00 AM' in await page.inner_text('.cast-card:has-text("Anjali")') and 'On set 7:40 AM' in await page.inner_text('.cast-card:has-text("Anjali")'))
    await no_overflow(page, f'{name} cast')
    await page.screenshot(path=f'{OUT}{name}-05-cast.png', full_page=True)

    # scene cast chips reflect assignment
    if wide: await page.click('#sidebar a[href="#/scenes"]')
    else: await page.click('#tabbar a[href="#/scenes"]')
    await page.click('.sc-card:has-text("Scene 18")'); await page.wait_for_selector('#sheet[open]'); await page.wait_for_timeout(400)
    ok(f'{name}: scene form shows Ravi selected', await page.get_attribute('#sheet [data-cast]:has-text("Ravi")', 'aria-pressed') == 'true')
    # delete via form, undo
    await page.click('#sheet [data-delete]'); await wait_closed(page); await page.wait_for_timeout(500)
    ok(f'{name}: scene deleted', await page.locator('.sc-card').count() == 1)
    await page.click('.toast-act'); await page.wait_for_timeout(500)
    ok(f'{name}: undo restores scene', await page.locator('.sc-card').count() == 2)

    # paste importer
    await page.click('.vh-actions [data-action=paste]'); await page.wait_for_selector('#sheet[open] #paste-input'); await page.wait_for_timeout(450)
    ok(f'{name}: add button disabled before parsing', await page.is_disabled('#sheet [data-add]'))
    await page.click('#sheet [data-example]')
    await page.click('#sheet [data-send]'); await page.wait_for_timeout(500)
    chat_txt = await page.inner_text('#chat')
    ok(f'{name}: without the AI service the list is still read on the device', 'Scene numbers and times read on this device' in chat_txt and await page.locator('#sheet .sh-sub').count() == 0)
    ok(f'{name}: importer finds 6 lines, 3 ready', 'Found 6 lines. 3 are ready to add.' in chat_txt, chat_txt[-300:])
    ok(f'{name}: flagged line explains missing time', 'No time found' in chat_txt)
    ok(f'{name}: result says how it was read', 'read on this device' in chat_txt and 'Groq' not in chat_txt)
    await page.screenshot(path=f'{OUT}{name}-06-paste.png')
    await page.uncheck('#chat [data-pick="1"]')
    ok(f'{name}: add label follows selection', 'Add 2 scenes' in await page.inner_text('#sheet [data-add]'))
    await page.click('#sheet [data-add]'); await wait_closed(page); await page.wait_for_timeout(600)
    nums = await page.locator('.sc-card .badge-scene').all_inner_texts()
    ok(f'{name}: imported scenes added and sorted', nums == ['Scene 24', 'Scene 18', 'Scene 62', 'Scene 63'] , str(nums))

    # call sheet
    if wide: await page.click('#sidebar a[href="#/sheet"]')
    else: await page.click('#tabbar a[href="#/sheet"]')
    await page.wait_for_selector('.view-sheet .hero')
    await page.wait_for_timeout(1300)
    hero = await page.inner_text('.view-sheet .hero')
    ok(f'{name}: hero has title, place and call', 'മഴയോർമ്മ' in hero and 'Mazhayorma' in hero and 'Ollur, Thrissur' in hero and '6:00' in hero and 'Tuesday, 15 December 2026' in hero, hero)
    times = await page.locator('.schedule .ev-time').all_inner_texts()
    flat = [t.replace('\n', ' ') for t in times]
    ok(f'{name}: schedule in time order', flat == ['6:00 AM', '6:30 AM', '6:45 AM', '7:00 AM', '8:30 AM', '10:30 AM', '1:00 PM', '5:30 PM'], str(flat))
    await no_overflow(page, f'{name} sheet')
    await page.screenshot(path=f'{OUT}{name}-07-sheet.png', full_page=True)
    # person filter
    await page.click('.people [data-action=person]:has-text("Anjali")'); await page.wait_for_timeout(500)
    kinds = await page.eval_on_selector_all('#main .schedule > li', 'els => els.map(e => e.className.replace("ev ev-", "").split(" ")[0])')
    ok(f'{name}: person filter shows only their day', kinds == ['crew', 'cast', 'scene', 'wrap'], str(kinds))
    ok(f'{name}: personal summary card', 'Report at' in await page.inner_text('.me'))
    await page.click('.people [data-action=person]:has-text("Everyone")'); await page.wait_for_timeout(400)
    # day grid
    await page.click('[data-action=view][data-view=grid]'); await page.wait_for_timeout(600)
    ok(f'{name}: day view grid renders 8 blocks', await page.locator('.grid .ge').count() == 8)
    await no_overflow(page, f'{name} grid')
    await page.screenshot(path=f'{OUT}{name}-08-grid.png', full_page=True)
    await page.click('.grid .ge-scene >> nth=0'); await page.wait_for_selector('#sheet[open] #d-number'); await page.wait_for_timeout(350)
    ok(f'{name}: tapping a grid scene opens editor', True)
    # backdrop click closes
    if wide:
        await page.mouse.click(10, 10)
    else:
        await page.mouse.click(vp['width'] // 2, 20)
    await wait_closed(page)
    ok(f'{name}: backdrop tap closes dialog', True)
    await page.click('[data-action=view][data-view=list]'); await page.wait_for_timeout(300)
    await page.reload(); await page.wait_for_selector('.view-sheet')
    ok(f'{name}: view choice remembered', await page.locator('.schedule').count() == 1)

    # share
    await page.click('.sheet-actions [data-action=share]'); await page.wait_for_selector('#sheet[open] #share-url')
    await page.wait_for_function('document.getElementById("share-url").value.includes("#/s/")')
    link = await page.input_value('#share-url')
    ok(f'{name}: share link built', '#/s/z.' in link or '#/s/j.' in link, link[:60])
    await page.click('#sheet [data-copy]'); await page.wait_for_timeout(300)
    clip = await page.evaluate('navigator.clipboard.readText()')
    ok(f'{name}: copy puts link on clipboard', clip == link)
    async with page.expect_popup() as pop:
        await page.click('#sheet [data-wa]')
    popup = await pop.value
    ok(f'{name}: WhatsApp opens wa.me with message', popup.url.startswith('https://wa.me/') or 'whatsapp' in popup.url or 'api.whatsapp.com' in popup.url, popup.url[:80])
    await popup.close()
    await page.check('#sheet [data-notes]', force=True); await page.wait_for_timeout(400)
    link_notes = await page.input_value('#share-url')
    ok(f'{name}: notes toggle changes link', link_notes != link)
    await page.screenshot(path=f'{OUT}{name}-09-share.png')
    await page.click('#sheet [data-print]'); await wait_closed(page); await page.wait_for_timeout(300)
    ok(f'{name}: print from share dialog calls print', await page.evaluate('window.__printed') >= 1)
    pr = await page.inner_text('#print-root')
    ok(f'{name}: print uses the call sheet layout', all(k in pr for k in ['Call sheet', 'General crew call', 'Shooting schedule', 'Set and description', 'Cast', 'H/MU', 'Unit base', 'Nearest hospital', 'Jubilee Mission Hospital', 'Day 04', 'of 38', 'Producer', 'Anto Joseph']), pr[:300])
    ok(f'{name}: print lists every scene and artist', await page.locator('#print-root .pd-scenes tbody tr').count() == 4 and await page.locator('#print-root .pd-cast tbody tr').count() == 2 and '6:30 AM' in await page.inner_text('#print-root .pd-cast'))

    # print media snapshot
    await page.evaluate("document.getElementById('print-root').innerHTML = ''")
    await page.click('.sheet-actions [data-action=print]')
    await page.emulate_media(media='print')
    await page.screenshot(path=f'{OUT}{name}-10-print.png', full_page=True)
    ok(f'{name}: print layout hides app chrome', not await page.is_visible('#sidebar .side-sheet') and not await page.is_visible('#tabbar .tab') and await page.is_visible('#print-root .pd-head'))
    await page.emulate_media(media='screen')

    # shared link in a fresh browser
    ctx2 = await browser.new_context(viewport=vp, device_scale_factor=2 if mobile else 1, is_mobile=mobile, has_touch=mobile)
    await no_ai(ctx2)
    p2 = await ctx2.new_page()
    p2.on('pageerror', lambda e: errors.append(f'{name} shared pageerror: {e}'))
    await p2.add_init_script('window.print = () => {};')
    await p2.goto(link)
    await p2.wait_for_selector('.shared-banner')
    txt = await p2.inner_text('#main')
    ok(f'{name}: shared view opens without sign-in', 'Shared call sheet, read only' in txt and 'മഴയോർമ്മ' in txt)
    ok(f'{name}: shared view has no editor buttons', await p2.locator('#main button[data-action=edit-scene]').count() == 0 and not await p2.is_visible('#tabbar .tab'))
    ok(f'{name}: shared view hides notes by default', 'Old photograph' not in txt)
    ok(f'{name}: shared view did not touch local storage', await p2.evaluate('localStorage.getItem("evide:sheets:v2")') is None and await p2.evaluate('localStorage.getItem("evide:v1")') is None)
    shared_bg = await p2.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--brand-600").trim()')
    ok(f'{name}: shared link keeps the sheet colour', shared_bg.upper() == '#0F6E80', shared_bg)
    await no_overflow(p2, f'{name} shared')
    await p2.wait_for_selector('#intro', state='detached', timeout=6000); await p2.wait_for_timeout(900)
    await p2.screenshot(path=f'{OUT}{name}-11-shared.png', full_page=True)
    await p2.goto(link_notes); await p2.reload(); await p2.wait_for_selector('.shared-banner')
    ok(f'{name}: shared with notes shows notes', 'Old photograph' in await p2.inner_text('#main'))
    await p2.click('[data-action=save-copy]'); await p2.wait_for_timeout(600)
    saved = json.loads(await p2.evaluate('localStorage.getItem("evide:sheets:v2")') or '{}')
    ok(f'{name}: save a copy stores it as a sheet and opens it', p2.url.endswith('#/sheet') and len(saved.get('sheets', [])) == 1 and 'മഴയോർമ്മ' in json.dumps(saved, ensure_ascii=False))
    await p2.goto(URL + '#/s/z.broken-link'); await p2.reload(); await p2.wait_for_timeout(500)
    ok(f'{name}: damaged link shows clear error', 'can’t be opened' in await p2.inner_text('#main'))
    await ctx2.close()

    # many call sheets, like notes
    if wide: await page.click('#sidebar .side-h')
    else: await page.click('#topbar .tb-sheets')
    await page.wait_for_selector('.view-sheets'); await page.wait_for_timeout(400)
    ok(f'{name}: call sheets list opens', page.url.endswith('#/sheets') and await page.locator('.sl-card').count() == 1)
    await no_overflow(page, f'{name} sheets')
    if wide: await page.click('.vh-actions [data-action=new-sheet]')
    else: await page.click('#fab')
    await page.wait_for_selector('.view-day'); await page.wait_for_timeout(400)
    ok(f'{name}: new sheet opens a blank Shoot day', await page.input_value('#f-title') == '' and '0 of 3' in await page.inner_text('#ready'))
    ok(f'{name}: new sheet starts in the default colour', (await page.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--brand-600").trim()')).upper() == '#B4461A')
    await page.fill('#f-title', 'Second unit'); await page.fill('#f-date', '2026-12-16'); await page.wait_for_timeout(500)
    if wide: await page.click('#sidebar .side-h')
    else: await page.click('#topbar .tb-sheets')
    await page.wait_for_selector('.view-sheets'); await page.wait_for_timeout(300)
    titles = await page.locator('.sl-title').all_inner_texts()
    ok(f'{name}: list shows both sheets, last edited first', titles == ['Second unit', 'മഴയോർമ്മ'], str(titles))
    bars = await page.eval_on_selector_all('.sl-card', 'els => els.map(e => getComputedStyle(e).getPropertyValue("--c").trim().toUpperCase())')
    ok(f'{name}: each sheet keeps its own colour', bars == ['#B4461A', '#0F6E80'], str(bars))
    ok(f'{name}: cards have a delete button and no options button', await page.locator('.sl-card [data-action=trash-sheet]').count() == 2 and await page.locator('.sl-card .sl-more, [data-action=sheet-menu]').count() == 0)
    await page.click('.sl-card:has-text("മഴയോർമ്മ") .sl-open', button='right'); await page.wait_for_selector('#sheet[open] .menu'); await page.wait_for_timeout(350)
    ok(f'{name}: right-click on a sheet opens its options', 'Duplicate' in await page.inner_text('#sheet .menu') and 'Moves it to Trash' in await page.inner_text('#sheet .menu'))
    await page.click('[data-m=copy]'); await page.wait_for_timeout(700)
    ok(f'{name}: duplicate opens the copy', page.url.endswith('#/sheet') and 'മഴയോർമ്മ' in await page.inner_text('#main .hero'))
    if wide: await page.click('#sidebar .side-h')
    else: await page.click('#topbar .tb-sheets')
    await page.wait_for_selector('.view-sheets'); await page.wait_for_timeout(300)
    if mobile:
        # press and hold with a finger
        cdp = await ctx.new_cdp_session(page)
        bb = await page.locator('.sl-card:has-text("Second unit") .sl-title').bounding_box()
        pt = [{'x': bb['x'] + 10, 'y': bb['y'] + 8}]
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': pt})
        await page.wait_for_timeout(800)
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
    else:
        await page.click('.sl-card:has-text("Second unit") .sl-open', button='right')
    await page.wait_for_selector('#sheet[open] .menu'); await page.wait_for_timeout(350)
    ok(f'{name}: press and hold opens the sheet options, not the sheet', page.url.endswith('#/sheets') and await page.locator('#sheet .menu [data-m=next]').count() == 1)
    await page.click('[data-m=next]'); await page.wait_for_timeout(700)
    ok(f'{name}: next-day sheet keeps the production', await page.input_value('#f-title') == 'Second unit' and await page.input_value('#f-date') == '')
    if wide: await page.click('#sidebar .side-h')
    else: await page.click('#topbar .tb-sheets')
    await page.wait_for_selector('.view-sheets'); await page.wait_for_timeout(300)
    ok(f'{name}: four sheets, search appears', await page.locator('.sl-card').count() == 4 and await page.is_visible('#sheet-q'))
    await page.fill('#sheet-q', 'second'); await page.wait_for_timeout(300)
    ok(f'{name}: search filters sheets', await page.locator('.sl-card').count() == 2)
    await page.fill('#sheet-q', 'nothing like this'); await page.wait_for_timeout(300)
    ok(f'{name}: search with no match explains', 'No sheets match' in await page.inner_text('#main'))
    await page.click('[data-action=clear-search]'); await page.wait_for_timeout(300)
    ok(f'{name}: clearing search shows all', await page.locator('.sl-card').count() == 4)
    await page.screenshot(path=f'{OUT}{name}-11b-sheets.png')
    first_title = (await page.locator('.sl-title').first.inner_text())
    await page.click('.sl-card >> nth=0 >> [data-action=trash-sheet]'); await page.wait_for_timeout(700)
    ok(f'{name}: delete moves the sheet to Trash', await page.locator('.sl-card').count() == 3 and 'moved to Trash' in await page.inner_text('#toasts'))
    await page.click('.toast .toast-act'); await page.wait_for_timeout(600)
    ok(f'{name}: undo brings the sheet back', await page.locator('.sl-card').count() == 4 and first_title in await page.inner_text('#main'))
    for _ in range(2):
        await page.click('.sl-card >> nth=0 >> [data-action=trash-sheet]'); await page.wait_for_timeout(700)
    # Trash: restore, delete forever, empty
    await page.click('#main .trash-row'); await page.wait_for_selector('.view-trash'); await page.wait_for_timeout(400)
    tr_txt = await page.inner_text('#main')
    ok(f'{name}: Trash lists deleted sheets with days left', await page.locator('.tr-card').count() == 3 and '30 days left' in tr_txt and 'removed for good 30 days' in tr_txt, tr_txt[:200])
    await no_overflow(page, f'{name} trash')
    await page.screenshot(path=f'{OUT}{name}-11c-trash.png')
    restored = await page.locator('.tr-card >> nth=0 >> .sl-title').inner_text()
    await page.click('.tr-card >> nth=0 >> [data-action=restore-sheet]'); await page.wait_for_timeout(700)
    ok(f'{name}: restore takes the sheet out of Trash', await page.locator('.tr-card').count() == 2 and 'restored' in await page.inner_text('#toasts'))
    await page.click('#toasts .toast-act:has-text("Open")'); await page.wait_for_timeout(700)
    ok(f'{name}: the restored sheet opens', restored in await page.inner_text('#main') and not page.url.endswith('#/trash'), page.url)
    if wide: await page.click('#sidebar [data-action=trash-open]')
    else: await page.click('#topbar [data-action=trash-open]')
    await page.wait_for_selector('.view-sheets'); await page.wait_for_timeout(500)
    ok(f'{name}: deleted again from the open sheet', await page.locator('.sl-card').count() == 2)
    if wide: await page.click('#sidebar .side-trash')
    else: await page.click('#topbar .tb-trash')
    await page.wait_for_selector('.view-trash'); await page.wait_for_timeout(400)
    await page.click('.tr-card >> nth=0 >> [data-action=purge-sheet]'); await page.wait_for_selector('#sheet[open] [data-confirm]'); await page.wait_for_timeout(300)
    ok(f'{name}: delete forever asks first', 'can’t be undone' in await page.inner_text('#sheet'))
    await page.click('[data-confirm]'); await wait_closed(page); await page.wait_for_timeout(600)
    ok(f'{name}: delete forever removes it from Trash', await page.locator('.tr-card').count() == 2)
    await page.click('.vh-actions [data-action=empty-trash]'); await page.wait_for_selector('#sheet[open] [data-confirm]'); await page.wait_for_timeout(300)
    await page.click('[data-confirm]'); await wait_closed(page); await page.wait_for_timeout(600)
    lib1 = json.loads(await page.evaluate('localStorage.getItem("evide:sheets:v2")'))
    ok(f'{name}: Empty Trash clears it', 'Trash is empty' in await page.inner_text('#main') and len(lib1['trash']) == 0 and len(lib1['sheets']) == 2)
    await page.click('#main [data-action=go-sheets]'); await page.wait_for_selector('.view-sheets'); await page.wait_for_timeout(400)
    await page.click('.sl-card:has-text("മഴയോർമ്മ") .sl-open'); await page.wait_for_timeout(600)
    ok(f'{name}: opening a sheet switches to it', 'മഴയോർമ്മ' in await page.inner_text('#main .hero') and (await page.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--brand-600").trim()')).upper() == '#0F6E80')
    lib = json.loads(await page.evaluate('localStorage.getItem("evide:sheets:v2")'))
    ok(f'{name}: sheets saved together on this device', len(lib['sheets']) == 2 and lib['activeId'] == next(x['id'] for x in lib['sheets'] if 'മഴയോർമ്മ' in x['state']['day']['title']))
    await page.reload(); await page.wait_for_selector('#intro', state='detached', timeout=5000); await page.wait_for_timeout(300)
    ok(f'{name}: the open sheet is remembered after reload', 'മഴയോർമ്മ' in await page.inner_text('#main'))

    # AI reader and voice: Sarvam, mocked here (the real service is checked by tests/ai-live.mjs)
    calls = {'chat': 0, 'auth': None, 'key': None, 'path': None, 'stt': 0, 'stt_forms': [], 'stt_key': None}
    mode = {'status': 200}
    canned = {"scenes": [
        {"line": 2, "number": "61", "time": "07:15", "description": "Jaison and Josemon test his strength on the mango tree.", "setting": "EXT", "story_time": "DAY", "location": "mango tree", "characters": ["Jaison", "Josemon"]},
        {"line": 3, "number": "62", "time": "10:30", "description": "ഷിബു ചായക്കടയിൽ നിന്ന് ഉഷയെ കാണാൻ ഇറങ്ങുന്നു.", "setting": None, "story_time": "DAY", "location": "ചായക്കട", "characters": ["ഷിബു"]},
        {"line": 4, "number": "63", "time": "13:00", "description": "Biji travel agency-il ticket book cheyyunnu.", "setting": "INT", "story_time": "DAY", "location": "travel agency", "characters": ["Biji"]},
        {"line": 6, "number": "64", "time": "15:00", "description": "Saajan and Jaison at the police station, after lunch", "setting": None, "story_time": None, "location": "police station", "characters": ["Saajan", "Arjun"]}],
        "skipped": [{"line": 1, "reason": "day heading"}, {"line": 5, "reason": "lunch break"}]}
    cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type,api-subscription-key', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS'}
    heard = [("Scene 23. Exterior day, 9:30 a.m. Jaison runs along the river.", 'en-IN'), ("സീൻ 31, രാവിലെ 11:30. ഷിബു ചായക്കടയിൽ ചായ അടിക്കുന്നു.", 'ml-IN')]
    def multipart(req):
        body = req.post_data_buffer or b''
        ct = req.headers.get('content-type', '')
        b = ct.split('boundary=')[-1].strip('"').encode()
        out = {}
        for part in body.split(b'--' + b)[1:]:
            if part.startswith(b'--'): break
            head, _, val = part.partition(b'\r\n\r\n')
            m = re.search(rb'name="([^"]+)"', head)
            if m: out[m.group(1).decode()] = val[:-2] if val.endswith(b'\r\n') else val
        return out
    async def r_config(route):
        await route.fulfill(status=200, content_type='text/javascript', body="export const CONFIG = { aiBase: '', aiKey: 'test-key' };")
    async def r_sarvam(route):
        req = route.request
        if req.method == 'OPTIONS':
            await route.fulfill(status=204, headers=cors); return
        if req.url.endswith('/speech-to-text'):
            calls['stt_key'] = req.headers.get('api-subscription-key')
            form = multipart(req)
            i = calls['stt']; calls['stt'] += 1
            calls['stt_forms'].append(form)
            if i < 2 and SEG_OUT and 'file' in form:
                with open(SEG_OUT.replace('{i}', str(i + 1)), 'wb') as fh: fh.write(form['file'])
            text, lang = heard[i % 2]
            await asyncio.sleep(0.3)
            await route.fulfill(status=200, headers=cors, content_type='application/json', body=json.dumps({"request_id": "t", "transcript": text, "language_code": lang, "language_probability": 0.99}, ensure_ascii=False)); return
        calls['chat'] += 1
        calls['auth'] = req.headers.get('authorization')
        calls['key'] = req.headers.get('api-subscription-key')
        calls['path'] = req.url
        calls['body'] = json.loads(req.post_data or '{}')
        if mode['status'] != 200:
            await route.fulfill(status=mode['status'], headers=cors, content_type='application/json', body=json.dumps({"error": {"message": "busy"}})); return
        await asyncio.sleep(0.6)
        await route.fulfill(status=200, headers=cors, content_type='application/json', body=json.dumps({"model": "sarvam-105b", "choices": [{"message": {"content": json.dumps(canned)}}]}))
    await page.route('**/js/config.js', r_config)
    await page.route('https://api.sarvam.ai/**', r_sarvam)
    await page.goto(URL + '#/scenes'); await page.reload(); await page.wait_for_selector('#intro', state='detached', timeout=5000)
    await page.click('.vh-actions [data-action=paste]'); await page.wait_for_selector('#sheet[open] #paste-input'); await page.wait_for_timeout(400)
    sheet_txt = await page.inner_text('#sheet')
    ok(f'{name}: paste sheet has no reader switch, language switch, settings or provider name', await page.locator('#sheet [data-reader], #sheet [data-ai-settings], #sheet [data-lang]').count() == 0 and 'Sarvam' not in sheet_txt and 'Groq' not in sheet_txt and 'Built-in' not in sheet_txt)
    ok(f'{name}: paste sheet header is just the title', await page.locator('#sheet .sh-sub').count() == 0 and 'AI reads' not in sheet_txt and 'Malayalam' not in sheet_txt and 'English' not in sheet_txt, sheet_txt[:200])
    await page.click('#sheet [data-example]'); await page.click('#sheet [data-send]')
    await page.wait_for_selector('#chat .bubble.typing', timeout=3000)
    ok(f'{name}: typing indicator while AI reads', 'Sarvam' not in await page.inner_text('#chat .bubble.typing'))
    await page.wait_for_selector('#chat .bubble.result'); await page.wait_for_timeout(400)
    chat_txt = await page.inner_text('#chat')
    ok(f'{name}: list goes to Sarvam chat with the subscription key header', calls['chat'] == 1 and calls['auth'] is None and calls['key'] == 'test-key' and calls['path'] == 'https://api.sarvam.ai/v1/chat/completions', str(calls['path']))
    ok(f'{name}: Sarvam request uses sarvam-105b with reasoning off and strict JSON', calls['body'].get('model') == 'sarvam-105b' and calls['body'].get('reasoning_effort', 'x') is None and calls['body']['response_format']['json_schema']['strict'] is True)
    ok(f'{name}: AI result found 6 lines, 3 ready', 'Found 6 lines. 3 are ready to add.' in chat_txt, chat_txt[-400:])
    ok(f'{name}: AI result shows sets and matched cast', 'mango tree' in chat_txt and 'Not in your cast yet: Jaison, Josemon' in chat_txt and 'Ravi' in chat_txt, chat_txt[-500:])
    ok(f'{name}: invented time is dropped', 'Scene 64' in chat_txt and 'No time found' in chat_txt)
    ok(f'{name}: skipped lines explained', 'Not a scene: lunch break' in chat_txt)
    ok(f'{name}: result credits AI without a brand', 'Read by AI in' in chat_txt and 'Sarvam' not in chat_txt and 'Groq' not in chat_txt)
    await page.screenshot(path=f'{OUT}{name}-06b-ai.png')
    await page.uncheck('#chat [data-pick="2"]'); await page.uncheck('#chat [data-pick="3"]')
    await page.click('#sheet [data-add]'); await wait_closed(page); await page.wait_for_timeout(600)
    card = await page.inner_text('.sc-card:has-text("Scene 61")')
    ok(f'{name}: AI scene saved with set and tags', 'mango tree' in card and 'EXT / DAY' in card, card)
    mode['status'] = 503
    await page.click('.vh-actions [data-action=paste]'); await page.wait_for_selector('#sheet[open] #paste-input'); await page.wait_for_timeout(400)
    await page.fill('#paste-input', 'Scene 70 — rain on the bridge 4 PM'); await page.click('#sheet [data-send]')
    await page.wait_for_selector('#chat .bubble.result'); await page.wait_for_timeout(300)
    chat_txt = await page.inner_text('#chat')
    ok(f'{name}: AI failure explained and list still read', 'having trouble' in chat_txt and 'read without AI' in chat_txt and 'Scene 70, 4:00 PM' in chat_txt, chat_txt[-300:])
    await page.keyboard.press('Escape'); await wait_closed(page)
    mode['status'] = 200

    # voice through Sarvam: the fake microphone plays an English scene, a pause, then a Malayalam scene
    await page.click('.vh-actions [data-action=paste]'); await page.wait_for_selector('#sheet[open] [data-mic]'); await page.wait_for_timeout(400)
    calls['chat'] = 0
    await page.click('#sheet [data-mic]')
    await page.wait_for_function('document.querySelector("#sheet [data-mic]").getAttribute("aria-pressed") === "true"', timeout=5000)
    ok(f'{name}: mic records with no language switch', await page.is_visible('#sheet [data-voice-bar]') and await page.locator('#sheet [data-lang], #sheet .voice-langs').count() == 0)
    for _ in range(120):
        if calls['stt'] >= 2: break
        await page.wait_for_timeout(250)
    await page.wait_for_timeout(600)
    ok(f'{name}: each pause sends one piece to Sarvam', calls['stt'] >= 2, str(calls['stt']))
    live = (await page.inner_text('#sheet [data-voice-bar]')).strip()
    ok(f'{name}: voice bar only says Listening', live == 'Listening' and await page.input_value('#paste-input') == '' and await page.locator('#chat .bubble.out').count() == 0, repr(live))
    await page.screenshot(path=f'{OUT}{name}-06e-voice-sarvam.png')
    await page.click('#sheet [data-mic]')
    await page.wait_for_function('document.querySelector("#sheet [data-voice-bar]").hidden', timeout=8000)
    await page.wait_for_selector('#chat .bubble.out p.pre', timeout=15000)
    spoken = await page.inner_text('#chat .bubble.out p.pre')
    lines = spoken.split('\n')
    ok(f'{name}: what was said shows in the chat, in the order spoken', len(lines) >= 2 and lines[0] == 'Scene 23. EXT DAY, 9:30 a.m. Jaison runs along the river.' and lines[1] == 'സീൻ 31, രാവിലെ 11:30. ഷിബു ചായക്കടയിൽ ചായ അടിക്കുന്നു.', repr(spoken))
    sh_txt = await page.inner_text('#sheet')
    ok(f'{name}: no language is named anywhere', all(w not in sh_txt for w in ('Heard', 'Malayalam', 'English')), sh_txt[:200])
    await page.wait_for_selector('#chat .bubble.result', timeout=10000)
    ok(f'{name}: spoken scenes are read right away', calls['chat'] == 1)
    await page.click('#chat .bubble.out [data-edit]')
    ok(f'{name}: Edit puts the spoken text back in the box', (await page.input_value('#paste-input')).startswith('Scene 23.'))
    await page.screenshot(path=f'{OUT}{name}-06f-voice-chat.png')
    f0 = calls['stt_forms'][0] if calls['stt_forms'] else {}
    terms = json.loads(f0.get('keyterms', b'[]').decode() or '[]')
    ok(f'{name}: speech request asks Sarvam to detect the language', f0.get('model') == b'saaras:v4' and f0.get('language_code') == b'unknown' and f0.get('mode') == b'transcribe' and calls['stt_key'] == 'test-key', str({k: (v[:20] if k != 'file' else len(v)) for k, v in f0.items()}))
    ok(f'{name}: sheet names go along as key terms', len(terms) > 0 and all(',' not in t and ';' not in t for t in terms), str(terms[:6]))
    ok(f'{name}: recording is a real audio file', f0.get('file', b'')[:4] == b'\x1a\x45\xdf\xa3' and len(f0.get('file', b'')) > 2000, str(len(f0.get('file', b''))))
    await page.keyboard.press('Escape'); await wait_closed(page)

    # the sample recording: plays like a voice note, and "Try it" sends it through the same steps as a recording
    await page.click('.vh-actions [data-action=paste]'); await page.wait_for_selector('#sheet[open] [data-sample]'); await page.wait_for_timeout(400)
    vn = page.locator('#chat [data-sample]')
    ok(f'{name}: sample recording sits in the chat as a voice note', await vn.locator('[data-vn-play]').count() == 1 and await vn.locator('.vn-wave i').count() == 40 and (await vn.locator('[data-vn-time]').inner_text()) == '0:17' and await vn.locator('[data-vn-try]').count() == 1)
    ok(f'{name}: sample audio is not downloaded until played', await page.evaluate('document.querySelector("[data-vn-audio]").readyState') == 0)
    await vn.locator('[data-vn-play]').click()
    await page.wait_for_function('document.querySelector("[data-vn-audio]").currentTime > 1', timeout=8000)
    st = await page.evaluate('(() => { const a = document.querySelector("[data-vn-audio]"); return [a.paused, Math.round(a.duration), document.querySelectorAll(".vn-wave i.on").length, document.querySelector("[data-vn-play]").getAttribute("aria-label"), document.querySelector("[data-vn-time]").textContent]; })()')
    ok(f'{name}: the sample plays, the wave fills in and the time counts up', st[0] is False and st[1] == 17 and st[2] >= 2 and st[3] == 'Pause the sample recording' and st[4].startswith('0:0'), str(st))
    await page.screenshot(path=f'{OUT}{name}-06g-sample-voice.png')
    await vn.locator('[data-vn-play]').click(); await page.wait_for_timeout(200)
    ok(f'{name}: tapping again pauses the sample', await page.evaluate('document.querySelector("[data-vn-audio]").paused') and await vn.locator('[data-vn-play]').get_attribute('aria-label') == 'Play a sample recording')
    bb = await vn.locator('.vn-wave').bounding_box()
    await page.mouse.click(bb['x'] + bb['width'] * 0.75, bb['y'] + bb['height'] / 2); await page.wait_for_timeout(200)
    seek, seekable = await page.evaluate('(() => { const a = document.querySelector("[data-vn-audio]"); return [a.currentTime, a.seekable.length > 0 && a.seekable.end(0) > 1]; })()')
    # Seeking needs a server that answers range requests (GitHub Pages does; python -m http.server does not).
    ok(f'{name}: tapping the wave jumps to that point' + ('' if seekable else ' (skipped: this server cannot seek)'), (11.5 < seek < 14.5) if seekable else True, str(seek))
    calls['chat'] = 0
    stt0 = calls['stt']
    await vn.locator('[data-vn-try]').click()
    await page.wait_for_selector('#chat .bubble.result', timeout=15000); await page.wait_for_timeout(300)
    forms = calls['stt_forms'][stt0:]
    ok(f'{name}: Try sends the sample to Sarvam in two pieces, like a recording', calls['stt'] - stt0 == 2 and all(f.get('language_code') == b'unknown' and f.get('model') == b'saaras:v4' and f.get('file', b'')[:3] in (b'ID3', b'\xff\xfb', b'\xff\xf3') for f in forms), str([(k, len(v)) for f in forms for k, v in f.items() if k == 'file']))
    said = await page.inner_text('#chat .bubble.out p.pre')
    ok(f'{name}: the sample’s text shows in the chat and is read', len(said.split('\n')) == 2 and calls['chat'] == 1 and await page.locator('#chat .bubble.result').count() == 1, repr(said))
    ok(f'{name}: the sample stopped playing for Try', await page.evaluate('document.querySelector("[data-vn-audio]").paused'))
    await page.keyboard.press('Escape'); await wait_closed(page)
    await page.unroute('**/js/config.js'); await page.unroute('https://api.sarvam.ai/**')
    await page.goto(URL + '#/sheet'); await page.reload(); await page.wait_for_selector('#intro', state='detached', timeout=5000)
    await page.wait_for_timeout(300)

    # voice without the AI service: the browser's own voice typing in Indian English, then smart order
    if wide: await page.click('#sidebar a[href="#/scenes"]')
    else: await page.click('#tabbar a[href="#/scenes"]')
    await page.wait_for_timeout(300)
    await page.evaluate('window.__said = ["scene twenty five exterior day at seven thirty a m Jaison runs to the river", "scene twenty six interior night Saajan waits at the police station"]')
    await page.click('.vh-actions [data-action=paste]'); await page.wait_for_selector('#sheet[open] [data-mic]'); await page.wait_for_timeout(400)
    await page.click('#sheet [data-mic]'); await page.wait_for_timeout(500)
    ok(f'{name}: without the AI service the mic uses browser voice typing', await page.get_attribute('#sheet [data-mic]', 'aria-pressed') == 'true' and await page.is_visible('#sheet [data-voice-bar]') and (await page.evaluate('window.__recLangs'))[-1] == 'en-IN')
    ok(f'{name}: no language switch on the voice bar', await page.locator('#sheet [data-lang]').count() == 0)
    ok(f'{name}: without the AI service the sample can be heard but not sent', await page.locator('#chat [data-sample] [data-vn-play]').count() == 1 and await page.locator('#chat [data-vn-try]').count() == 0)
    await page.screenshot(path=f'{OUT}{name}-06c-voice.png')
    await page.click('#sheet [data-mic]'); await page.wait_for_timeout(300)
    ok(f'{name}: tapping again stops listening', await page.get_attribute('#sheet [data-mic]', 'aria-pressed') == 'false' and not await page.is_visible('#sheet [data-voice-bar]'))
    await page.wait_for_selector('#chat .bubble.result'); await page.wait_for_timeout(300)
    said = await page.inner_text('#chat .bubble.out p.pre')
    ok(f'{name}: speech shows in the chat as scene lines', said == 'Scene 25 EXT DAY at 7:30 AM Jaison runs to the river\nScene 26 INT NIGHT Saajan waits at the police station', repr(said))
    chat_txt = await page.inner_text('#chat')
    ok(f'{name}: spoken list read, one needs a time', 'Found 2 lines. 1 is ready to add.' in chat_txt and '1 scene has no time' in chat_txt, chat_txt[-300:])
    await page.fill('#chat [data-plan-start]', '17:00'); await page.fill('#chat [data-plan-min]', '45')
    await page.click('#chat [data-plan]'); await page.wait_for_timeout(500)
    chat_txt = await page.inner_text('#chat')
    ok(f'{name}: smart order proposes a time after sunset for the night scene', 'Scene 26, 6:05 PM' in chat_txt and 'Proposed' in chat_txt and 'Add 2 scenes' in await page.inner_text('#sheet [data-add]'), chat_txt[-300:])
    await page.screenshot(path=f'{OUT}{name}-06d-plan.png')
    await page.click('#sheet [data-add]'); await wait_closed(page); await page.wait_for_timeout(600)
    sc = await page.inner_text('#main')
    ok(f'{name}: proposed scenes saved', 'Scene 26' in sc and '6:05 PM' in sc and 'Scene 25' in sc)
    await page.click('.toast .toast-act'); await page.wait_for_timeout(400)

    # mobile drag to dismiss
    if not wide:
        await page.click('#tabbar a[href="#/scenes"]'); await page.wait_for_timeout(300)
        await page.click('#fab'); await page.wait_for_selector('#sheet[open] .sh-grab'); await page.wait_for_timeout(500)
        box = await page.locator('#sheet .sh-grab').bounding_box()
        x = box['x'] + box['width'] / 2; y = box['y'] + box['height'] / 2
        await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 80, steps=5); await page.mouse.move(x, y + 260, steps=8); await page.mouse.up()
        await wait_closed(page)
        ok(f'{name}: drag down dismisses sheet', True)

    # corrupt storage recovery
    await page.evaluate('localStorage.setItem("evide:sheets:v2", "{broken")')
    await page.reload(); await page.wait_for_timeout(700)
    ok(f'{name}: corrupt data shows recovery toast', 'couldn’t be read' in await page.inner_text('#toasts'))
    await ctx.close()

async def layout_pass(browser, name, vp, mobile):
    ctx = await browser.new_context(viewport=vp, device_scale_factor=2 if mobile else 1, is_mobile=mobile, has_touch=mobile)
    await no_ai(ctx)
    page = await ctx.new_page()
    page.on('pageerror', lambda e: errors.append(f'{name} pageerror: {e}'))
    await page.goto(URL); await page.wait_for_selector('#intro', state='detached', timeout=5000); await page.wait_for_timeout(1200)
    for r in ['sheet', 'day', 'scenes', 'cast', 'sheets', 'trash']:
        await page.goto(URL + '#/' + r); await page.wait_for_timeout(400)
        await no_overflow(page, f'{name} {r}')
    await page.goto(URL + '#/sheet'); await page.wait_for_timeout(300)
    await page.click('[data-action=view][data-view=grid]'); await page.wait_for_timeout(300)
    await no_overflow(page, f'{name} grid')
    await page.screenshot(path=f'{OUT}{name}-grid.png', full_page=True)
    await page.click('[data-action=view][data-view=list]')
    await page.goto(URL + '#/scenes'); await page.wait_for_timeout(300)
    await page.click('.sc-card >> nth=0'); await page.wait_for_selector('#sheet[open]'); await page.wait_for_timeout(500)
    await no_overflow(page, f'{name} scene dialog')
    r = await page.evaluate('(() => { const b = document.querySelector("#sheet .sh").getBoundingClientRect(); return [b.left, b.right, innerWidth, b.top, b.bottom, innerHeight]; })()')
    ok(f'{name}: dialog fits viewport', r[0] >= -1 and r[1] <= r[2] + 1 and r[3] >= -1 and r[4] <= r[5] + 1, str(r))
    await page.screenshot(path=f'{OUT}{name}-dialog.png')
    await ctx.close()

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}), args=['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', f'--use-file-for-fake-audio-capture={VOICE_WAV}', '--autoplay-policy=no-user-gesture-required'])
        await flow(browser, 'phone390', {'width': 390, 'height': 844}, True)
        await flow(browser, 'laptop1440', {'width': 1440, 'height': 900}, False)
        for nm, vp, mob in [('phone360', {'width': 360, 'height': 740}, True), ('phone430', {'width': 430, 'height': 932}, True), ('tablet768', {'width': 768, 'height': 1024}, True), ('laptop1024', {'width': 1024, 'height': 768}, False), ('laptop1280', {'width': 1280, 'height': 800}, False), ('wide1920', {'width': 1920, 'height': 1080}, False)]:
            await layout_pass(browser, nm, vp, mob)
        # someone who deleted the filled sample before: it comes back once, then never again
        ctx = await browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        await no_ai(ctx)
        page = await ctx.new_page(); page.on('pageerror', lambda e: errors.append(f'sample-back pageerror: {e}'))
        await page.goto(URL); await page.wait_for_selector('#intro', state='detached', timeout=8000)
        ok('sample back: a first visit sets the flag (the demo opens anyway)', await page.evaluate("localStorage.getItem('evide:sample-back:v1')") == '1')
        old = {'v': 2, 'activeId': 'u1', 'sheets': [{'id': 'u1', 'createdAt': '2026-12-12T10:00:00Z', 'updatedAt': '2026-12-12T10:00:00Z', 'state': {'v': 1, 'day': {'title': 'Second unit', 'date': '2026-12-20', 'location': 'Kochi', 'generalCall': '07:00'}, 'scenes': [], 'cast': []}}], 'trash': []}
        await page.evaluate("lib => { localStorage.setItem('evide:sheets:v2', JSON.stringify(lib)); localStorage.removeItem('evide:sample-back:v1'); }", old)
        await page.goto(URL + '#/sheets'); await page.reload(); await page.wait_for_selector('#intro', state='detached', timeout=8000); await page.wait_for_timeout(600)
        lib = json.loads(await page.evaluate("localStorage.getItem('evide:sheets:v2')"))
        sample = [x for x in lib['sheets'] if 'Minnal Murali' in x['state']['day']['title']]
        ok('sample back: the filled Minnal Murali sheet is added once for an old browser', len(lib['sheets']) == 2 and len(sample) == 1 and len(sample[0]['state']['scenes']) == 6 and len(sample[0]['state']['cast']) == 6 and lib['activeId'] == 'u1', str([x['state']['day']['title'] for x in lib['sheets']]))
        ok('sample back: a message says so, with Open', 'Minnal Murali sheet is back' in await page.inner_text('#toasts') and await page.locator('#toasts .toast-act:has-text("Open")').count() == 1)
        await page.click('#toasts .toast-act:has-text("Open")'); await page.wait_for_timeout(700)
        ok('sample back: Open shows it', 'മിന്നൽ മുരളി' in await page.inner_text('#main'))
        await page.reload(); await page.wait_for_selector('#intro', state='detached', timeout=8000); await page.wait_for_timeout(400)
        lib = json.loads(await page.evaluate("localStorage.getItem('evide:sheets:v2')"))
        ok('sample back: never added twice', len(lib['sheets']) == 2)
        # waiting in Trash: restored rather than copied
        lib['trash'] = [dict(x, deletedAt='2026-12-13T10:00:00Z') for x in lib['sheets'] if 'Minnal Murali' in x['state']['day']['title']]
        lib['sheets'] = [x for x in lib['sheets'] if 'Minnal Murali' not in x['state']['day']['title']]
        lib['activeId'] = 'u1'
        await page.evaluate("lib => { localStorage.setItem('evide:sheets:v2', JSON.stringify(lib)); localStorage.removeItem('evide:sample-back:v1'); }", lib)
        await page.reload(); await page.wait_for_selector('#intro', state='detached', timeout=8000); await page.wait_for_timeout(600)
        lib = json.loads(await page.evaluate("localStorage.getItem('evide:sheets:v2')"))
        ok('sample back: one waiting in Trash is restored, not copied', len(lib['sheets']) == 2 and len(lib['trash']) == 0 and 'back from Trash' in await page.inner_text('#toasts'))
        await ctx.close()

        # reduced motion
        ctx = await browser.new_context(viewport={'width': 390, 'height': 844}, reduced_motion='reduce')
        await no_ai(ctx)
        page = await ctx.new_page(); page.on('pageerror', lambda e: errors.append(f'reduced pageerror: {e}'))
        await page.goto(URL); await page.wait_for_timeout(800)
        ok('reduced motion: no launch overlay', await page.locator('#intro').count() == 0 or not await page.is_visible('#intro'))
        ok('reduced motion: sheet renders', await page.locator('#main .schedule > li').count() == 15)
        await ctx.close()
        await browser.close()
    passed = sum(1 for r in results if r[0])
    print(f'\n{passed}/{len(results)} checks passed')
    for e in errors: print('ERR', e)
    if passed != len(results) or errors: sys.exit(1)

asyncio.run(main())
