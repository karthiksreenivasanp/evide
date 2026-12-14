import * as C from './core.js';
import { icon } from './icons.js';
import { CONFIG } from './config.js';
import { initCardPhysics, cascade, playIntro } from './motion.js';

/* ============ helpers ============ */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mq = q => window.matchMedia(q).matches;
const reduceMotion = () => mq('(prefers-reduced-motion: reduce)');
const isWide = () => mq('(min-width: 960px)');
const hasPreviewPane = () => mq('(min-width: 1280px)');
const EASE = 'cubic-bezier(.2,.8,.2,1)';
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const t12 = v => C.formatTime12(v);

function safeStorage() {
  try {
    const k = '__evide_probe';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    return { store: window.localStorage, persistent: true };
  } catch {
    const m = new Map();
    return { store: { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }, persistent: false };
  }
}

/* ============ app state ============ */
const { store, persistent } = safeStorage();
const UI_KEY = 'evide:ui';
const loaded = C.loadLibrary(store);
let lib = loaded.lib;
let state = C.activeSheet(lib)?.state || C.emptyState();
let ui = (() => { try { return { view: 'list', ...JSON.parse(store.getItem(UI_KEY) || '{}') }; } catch { return { view: 'list' }; } })();
// The AI key never reaches the browser: requests go to a small server that holds it (see worker/).
const aiBase = () => String(CONFIG.aiBase || '').trim().replace(/\/+$/, '') || C.SARVAM_BASE;
const aiKey = () => String(CONFIG.aiKey || '').trim();
const aiReady = () => !!(aiKey() || String(CONFIG.aiBase || '').trim());
try { store.removeItem('evide:ai'); } catch { /* older builds kept a key here; remove it */ }
let route = { name: 'day' };
let personId = null;
let shared = null;
let saveTimer = null;
let lastSaved = null;
let saveFailed = false;
let tabChanged = false;

// The finished call sheet comes first: it is the tab people open on set, so it sits at the bottom left.
const NAV = [
  { id: 'sheet', label: 'Call sheet', short: 'Sheet', ml: 'കോൾ ഷീറ്റ്', icon: 'scroll-text' },
  { id: 'day', label: 'Day', ml: 'ദിവസം', icon: 'calendar' },
  { id: 'scenes', label: 'Scenes', ml: 'സീനുകൾ', icon: 'clapperboard', count: () => state.scenes.length },
  { id: 'cast', label: 'Cast', ml: 'അഭിനേതാക്കൾ', icon: 'users-round', count: () => state.cast.length }
];
const ROUTE_NAMES = [...NAV.map(n => n.id), 'sheets', 'trash'];

function saveUi() { try { store.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* ignore */ } }

/** The open sheet always lives in the library; the first save creates it. */
function syncActive() {
  let sh = C.activeSheet(lib);
  if (!sh) {
    const now = new Date().toISOString();
    sh = { id: C.uid(), createdAt: now, updatedAt: now, state };
    lib.sheets.push(sh);
    lib.activeId = sh.id;
  }
  sh.state = state;
  return sh;
}
function writeLibrary({ touch = true } = {}) {
  const sh = syncActive();
  if (touch) sh.updatedAt = new Date().toISOString();
  return C.saveLibrary(store, lib);
}

function persist(debounce = false) {
  clearTimeout(saveTimer);
  const run = () => {
    saveTimer = null;
    const ok = writeLibrary();
    saveFailed = !ok;
    lastSaved = new Date();
    renderSaveStatus(true);
    if (!ok) toast('Couldn’t save on this device. Storage may be full or blocked.', { tone: 'danger' });
  };
  if (debounce) saveTimer = setTimeout(run, 350); else run();
}
function flushSave() { if (saveTimer) { clearTimeout(saveTimer); writeLibrary(); saveTimer = null; } }

/**
 * Apply a change, save it, and redraw. Lists animate to their new order (FLIP).
 */
function commit(mutate, { debounce = false, render = true, highlight = null, message = null, undoable = false } = {}) {
  dismissUndoToasts();
  const before = structuredClone(state);
  const list = render ? $('#main [data-flip]') : null;
  const rects = list ? captureRects(list) : null;
  mutate(state);
  state = C.normalizeState(state);
  persist(debounce);
  if (render) {
    renderAll();
    const after = $('#main [data-flip]');
    if (after) playFlip(after, rects || new Map(), highlight);
  } else {
    renderChrome();
    renderPreview();
  }
  if (message) toast(message, undoable ? { actionLabel: 'Undo', onAction: () => restore(before) } : {});
  return before;
}

function restore(prev, message = 'Change undone') {
  dismissUndoToasts();
  const list = $('#main [data-flip]');
  const rects = list ? captureRects(list) : null;
  state = C.normalizeState(prev);
  persist();
  renderAll();
  const after = $('#main [data-flip]');
  if (after && rects) playFlip(after, rects, null);
  toast(message);
}

/* ============ motion ============ */
function captureRects(container) {
  const m = new Map();
  for (const el of container.querySelectorAll('[data-key]')) m.set(el.dataset.key, el.getBoundingClientRect());
  return m;
}

function playFlip(container, before, highlight) {
  const items = [...container.querySelectorAll('[data-key]')];
  items.forEach((el, i) => {
    const b = before.get(el.dataset.key);
    const a = el.getBoundingClientRect();
    if (!reduceMotion()) {
      if (b) {
        const dy = b.top - a.top;
        if (Math.abs(dy) > 1) el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 480, easing: EASE });
      } else if (before.size) {
        el.animate([{ opacity: 0, transform: 'translateY(10px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 360, easing: EASE, delay: Math.min(i, 6) * 18 });
      }
    }
    if (highlight && (el.dataset.key === highlight || (Array.isArray(highlight) && highlight.includes(el.dataset.key)))) {
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
    }
  });
}

function animateCollapse(el) {
  return new Promise(resolve => {
    if (!el || reduceMotion()) return resolve();
    const h = el.getBoundingClientRect().height;
    el.style.overflow = 'hidden';
    const anim = el.animate([
      { height: h + 'px', opacity: 1, transform: 'none' },
      { height: '0px', opacity: 0, transform: 'translateX(-24px)', marginTop: '0px', marginBottom: '0px' }
    ], { duration: 260, easing: EASE, fill: 'forwards' });
    anim.onfinish = resolve;
  });
}

/* ============ routing ============ */
function parseRoute() {
  const h = location.hash.replace(/^#\/?/, '');
  if (h.startsWith('s/')) return { name: 'shared', token: h.slice(2) };
  const n = h.split('/')[0];
  return { name: ROUTE_NAMES.includes(n) ? n : homeRoute() };
}

// With no sheets left (all deleted), home is the list, which offers a new sheet and Trash.
function homeRoute() { return !lib.sheets.length && !hasData() ? 'sheets' : C.dayIsReady(state.day) ? 'sheet' : 'day'; }

function go(name) {
  if (location.hash === '#/' + name) onRoute();
  else location.hash = '#/' + name;
}

let pendingDemo = false;
function useDemoOnce() {
  if (!pendingDemo) return;
  pendingDemo = false;
  if (lib.sheets.length) return;
  state = C.demoState();
  persist();
}

async function onRoute() {
  const prev = route;
  if (pendingDemo && !location.hash.startsWith('#/s/')) useDemoOnce();
  route = parseRoute();
  if (route.name !== 'shared' && location.hash !== '#/' + route.name) history.replaceState(null, '', '#/' + route.name);
  if (route.name === 'shared') await loadShared(route.token);
  tabChanged = prev.name !== route.name;
  if (tabChanged) personId = null;
  renderAll();
  if (tabChanged) {
    window.scrollTo({ top: 0 });
    const main = $('#main');
    if (!reduceMotion() && main.firstElementChild) {
      const from = ROUTE_NAMES.indexOf(prev.name), to = ROUTE_NAMES.indexOf(route.name);
      const dx = from === -1 || to === -1 ? 0 : (to > from ? 18 : -18);
      main.firstElementChild.animate([{ opacity: 0, transform: `translateX(${dx}px)` }, { opacity: 1, transform: 'none' }], { duration: 300, easing: EASE });
    }
    const h1 = $('#main h1, #main h2');
    if (h1 && document.activeElement && document.activeElement !== document.body) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: true }); }
  }
  tabChanged = false;
}

async function loadShared(token) {
  if (shared && shared.token === token) return;
  try {
    const res = await C.decodeShare(decodeURIComponent(token));
    shared = { token, state: res.state, generatedAt: res.generatedAt, error: null };
  } catch (err) {
    shared = { token, state: null, error: err.message || 'This link is damaged.' };
  }
}

/* ============ sheet colour ============ */
function applyColor(st) {
  const pal = C.accentPalette(st?.color || C.DEFAULT_COLOR);
  const root = document.documentElement.style;
  for (const [k, v] of Object.entries(pal)) if (k.startsWith('--')) root.setProperty(k, v);
}
const sheetHex = st => C.accentPalette(st?.color || C.DEFAULT_COLOR)['--brand-600'];

/* ============ render: chrome ============ */
function renderAll() {
  const isShared = route.name === 'shared';
  applyColor(isShared && shared?.state ? shared.state : state);
  document.body.classList.toggle('is-shared', isShared);
  document.body.dataset.route = route.name;
  renderChrome();
  renderMain();
  renderPreview();
  document.title = titleFor();
}

function titleFor() {
  const st = route.name === 'shared' && shared?.state ? shared.state : state;
  const t = C.splitTitle(st.day.title).main;
  const base = route.name === 'shared' ? 'Shared call sheet' : route.name === 'sheets' ? 'All call sheets' : route.name === 'trash' ? 'Trash' : (NAV.find(n => n.id === route.name)?.label || 'Evide');
  return `${t ? t + ' · ' : ''}${base} · Evide`;
}

function prodMeta(st = state) {
  const parts = [];
  if (st.day.dayNumber) parts.push(`Day ${st.day.dayNumber}`);
  if (st.day.date) parts.push(C.formatDate(st.day.date, 'short'));
  return parts.join(', ') || 'Set the shoot day';
}

function titleBlock(st, cls) {
  const t = C.splitTitle(st.day.title);
  return `<span class="${cls}"><span class="pt-main ${t.main ? '' : 'is-empty'}">${t.main ? esc(t.main) : 'Untitled production'}</span><span class="pt-meta">${esc(prodMeta(st))}</span></span>`;
}

function renderChrome() {
  const isShared = route.name === 'shared';
  const recent = C.sortSheets(lib.sheets.length || hasData() ? (lib.sheets.length ? lib.sheets : [{ id: '', state, updatedAt: '' }]) : []);
  const nTrash = (lib.trash || []).length;
  const shown = recent.slice(0, 6);
  if (lib.activeId && !shown.some(x => x.id === lib.activeId)) shown[shown.length - 1] = recent.find(x => x.id === lib.activeId);
  $('#sidebar').innerHTML = isShared ? '' : `
    <div class="side-head"><a class="side-h" href="#/sheets" ${route.name === 'sheets' ? 'aria-current="page"' : ''}>Call sheets<span class="count">${recent.length}</span></a>
      <button type="button" class="icon-btn icon-btn-sm" data-action="new-sheet" aria-label="New call sheet">${icon('plus', 18)}</button></div>
    <nav class="side-sheets" aria-label="Call sheets">
      ${shown.map(x => `<button type="button" class="side-sheet ${x.id === lib.activeId || !x.id ? 'is-active' : ''}" data-action="open-sheet" data-id="${esc(x.id)}" style="--c:${sheetHex(x.state)}" ${x.id === lib.activeId ? 'aria-current="true"' : ''}>
        <span class="side-dot" aria-hidden="true"></span>${titleBlock(x.state, 'side-title')}</button>`).join('')}
      ${recent.length > shown.length ? `<a class="side-all" href="#/sheets">See all ${recent.length}</a>` : ''}
      <a class="side-trash ${route.name === 'trash' ? 'is-active' : ''}" href="#/trash" ${route.name === 'trash' ? 'aria-current="page"' : ''}>${icon('trash-2', 16)}<span>Trash</span>${nTrash ? `<span class="count">${nTrash}</span>` : ''}</a>
    </nav>
    <hr class="side-rule">
    <nav class="side-nav" aria-label="Sections">
      ${NAV.map(n => `<a href="#/${n.id}" class="nav-item ${route.name === n.id ? 'is-active' : ''}" ${route.name === n.id ? 'aria-current="page"' : ''}>
        ${icon(n.icon, 18)}<span class="nav-label">${n.label}</span>${n.count ? `<span class="count">${n.count()}</span>` : ''}</a>`).join('')}
    </nav>
    <hr class="side-rule">
    <div class="side-actions">
      <button type="button" class="nav-item" data-action="paste">${icon('clipboard-paste', 18)}<span class="nav-label">Paste scene list</span></button>
      <button type="button" class="nav-item" data-action="share">${icon('share-2', 18)}<span class="nav-label">Share sheet</span></button>
      <button type="button" class="nav-item" data-action="print">${icon('printer', 18)}<span class="nav-label">Print or save PDF</span></button>
      ${lib.activeId ? `<button type="button" class="nav-item nav-danger" data-action="trash-open">${icon('trash-2', 18)}<span class="nav-label">Delete sheet</span></button>` : ''}
    </div>
    <div class="side-foot" id="save-status-side"></div>`;

  const tbState = isShared && shared?.state ? shared.state : state;
  const page = NAV.find(n => n.id === route.name);
  const barTitle = route.name === 'sheet' || isShared ? titleBlock(tbState, 'tb-title') : `<span class="tb-title"><span class="pt-main">${route.name === 'sheets' ? 'Call sheets' : route.name === 'trash' ? 'Trash' : page ? (page.id === 'day' ? 'Shoot day' : page.label) : ''}</span></span>`;
  const sheetsBtn = `<a class="icon-btn tb-sheets" href="#/sheets" aria-label="All call sheets">${icon('files', 20)}<span class="tb-count">${recent.length || 1}</span></a>`;
  $('#topbar').innerHTML = isShared ? `
    ${barTitle}
    <button type="button" class="icon-btn" data-action="print" aria-label="Print or save PDF">${icon('printer', 20)}</button>` : route.name === 'sheets' ? `
    ${barTitle}
    <a class="icon-btn tb-trash" href="#/trash" aria-label="Trash${nTrash ? `, ${plural(nTrash, 'sheet', 'sheets')}` : ''}">${icon('trash-2', 20)}${nTrash ? `<span class="tb-count">${nTrash}</span>` : ''}</a>` : route.name === 'trash' ? `
    <a class="icon-btn" href="#/sheets" aria-label="Back to call sheets">${icon('arrow-left', 20)}</a>
    ${barTitle}` : `
    ${sheetsBtn}
    ${barTitle}
    <span class="save-pill" id="save-status-top" aria-live="polite"></span>
    <button type="button" class="icon-btn" data-action="share" aria-label="Share call sheet">${icon('share-2', 20)}</button>
    ${lib.activeId || hasData() ? `<button type="button" class="icon-btn" data-action="trash-open" aria-label="Delete this call sheet">${icon('trash-2', 20)}</button>` : ''}`;

  $('#tabbar').innerHTML = isShared ? '' : NAV.map(n => {
    const on = route.name === n.id;
    return `<a href="#/${n.id}" class="tab ${on ? 'is-active' : ''} ${on && tabChanged ? 'just-activated' : ''}" ${on ? 'aria-current="page"' : ''}>
      <span class="tab-pill">${icon(n.icon, 20)}</span><span class="tab-label">${n.short || n.label}</span></a>`;
  }).join('');
  renderSaveStatus(false);
}

function renderSaveStatus(pulse) {
  const side = $('#save-status-side');
  const top = $('#save-status-top');
  let text, ic, cls;
  if (!persistent) { text = 'Private mode: changes last until you close this tab'; ic = 'info'; cls = 'warn'; }
  else if (saveFailed) { text = 'Not saved. Storage is full or blocked'; ic = 'triangle-alert'; cls = 'warn'; }
  else { text = 'Saved on this device'; ic = 'check'; cls = 'ok'; }
  // Saving is quiet; the sidebar only speaks up when something is wrong.
  if (side) side.innerHTML = cls === 'ok' ? '' : `<span class="save ${cls} ${pulse ? 'pulse' : ''}">${icon(ic, 16)}<span>${text}</span></span>`;
  if (top) {
    top.className = `save-pill ${cls} ${pulse ? 'show' : ''}`;
    top.innerHTML = pulse ? `${icon(ic, 14)}<span>${cls === 'ok' ? 'Saved' : 'Not saved'}</span>` : '';
    if (pulse) { clearTimeout(top._t); top._t = setTimeout(() => top.classList.remove('show'), 1600); }
  }
}

/* ============ render: main views ============ */
function vhead(title, ml, sub, actions = '') {
  return `<header class="vh">
    <div class="vh-text"><h1 class="vh-title">${title}</h1>${sub ? `<p class="vh-sub">${sub}</p>` : ''}</div>
    ${actions ? `<div class="vh-actions">${actions}</div>` : ''}
  </header>`;
}

const btn = (label, ic, attrs = '', kind = 'secondary') => `<button type="button" class="btn btn-${kind}" ${attrs}>${ic ? icon(ic, 18) : ''}<span>${label}</span></button>`;

function renderMain() {
  const main = $('#main');
  const v = route.name;
  let html = '';
  if (v === 'day') html = viewDay();
  else if (v === 'scenes') html = viewScenes();
  else if (v === 'cast') html = viewCast();
  else if (v === 'sheet') html = `<div class="view view-sheet">${sheetDoc(state, { mode: 'own' })}</div>`;
  else if (v === 'shared') html = viewShared();
  else if (v === 'sheets') html = viewSheets();
  else if (v === 'trash') html = viewTrash();
  main.innerHTML = html;
  main.dataset.view = v;
  if (v === 'day') bindDay();
  if (v === 'sheets') bindSheets();
  watchHeroForTopbar();
  renderFab();
}

function renderFab() {
  const fab = $('#fab');
  const map = { scenes: ['Add scene', 'add-scene'], cast: ['Add cast', 'add-cast'], sheets: ['New sheet', 'new-sheet'] };
  const conf = map[route.name];
  if (!conf || isWide()) { fab.hidden = true; fab.innerHTML = ''; return; }
  fab.hidden = false;
  fab.dataset.action = conf[1];
  fab.innerHTML = `${icon('plus', 20)}<span>${conf[0]}</span>`;
}

/* ---------- Day ---------- */
const DAY_GROUPS = [
  { id: 'production', title: 'Production', fields: [
    { key: 'title', label: 'Production title', icon: 'clapperboard', type: 'text', placeholder: 'മിന്നൽ മുരളി (Minnal Murali)', hint: 'Add an English name in brackets to show it underneath.', max: 120 },
    { key: 'company', label: 'Production company', icon: 'building-2', type: 'text', placeholder: 'Weekend Blockbusters', max: 120 },
    { key: 'director', label: 'Director', icon: 'megaphone', type: 'text', placeholder: 'Basil Joseph', max: 120 },
    { key: 'producer', label: 'Producer', icon: 'user-round', type: 'text', placeholder: 'Sophia Paul', max: 120 },
    { key: 'firstAd', label: '1st AD', icon: 'user-cog', type: 'text', placeholder: 'Name and phone', max: 120 },
    { key: 'contact', label: 'Production contact', icon: 'phone', type: 'text', placeholder: 'Production office or manager, with phone', max: 120 }
  ] },
  { id: 'day', title: 'Shoot day', fields: [
    { key: 'dayNumber', label: 'Shooting day', icon: 'list', type: 'text', placeholder: '04', hint: 'Day number in the schedule.', max: 8, mode: 'numeric', short: true },
    { key: 'totalDays', label: 'Total days', icon: 'list-ordered', type: 'text', placeholder: '45', hint: 'Printed as Day 4 of 45.', max: 3, mode: 'numeric', short: true },
    { key: 'date', label: 'Date', icon: 'calendar', type: 'date', required: true }
  ] },
  { id: 'calls', title: 'Calls', fields: [
    { key: 'generalCall', label: 'General call', icon: 'clock-3', type: 'time', required: true, hint: 'When the crew reports.' },
    { key: 'shootingCall', label: 'Shooting call', icon: 'camera', type: 'time', hint: 'When the first shot is expected.' },
    { key: 'wrapTime', label: 'Wrap / end', icon: 'flag-triangle-right', type: 'time', hint: 'When shooting ends for the day (pack-up). Optional.' }
  ] },
  { id: 'where', title: 'Location and safety', fields: [
    { key: 'location', label: 'Base location', icon: 'map-pin', type: 'text', placeholder: 'Ollur, Thrissur', hint: 'Where the unit reports.', required: true, max: 160 },
    { key: 'hospital', label: 'Nearest hospital', icon: 'hospital', type: 'text', placeholder: 'Name, address and phone', max: 200 },
    { key: 'weather', label: 'Weather', icon: 'cloud-sun', type: 'text', placeholder: 'Sunny, 31°C', hint: 'From your forecast. Evide doesn’t fill this in.', max: 80 },
    { key: 'sunrise', label: 'Sunrise', icon: 'sunrise', type: 'time' },
    { key: 'sunset', label: 'Sunset', icon: 'sunset', type: 'time', hint: 'Night scenes are planned after this.' }
  ] },
  { id: 'notes', title: 'Notes', fields: [
    { key: 'notes', label: 'Notes for the unit', icon: 'notebook-pen', type: 'textarea', placeholder: 'Report to the indicated set. Follow costume continuity notes.', max: 2000 }
  ] }
];
const DAY_FIELDS = DAY_GROUPS.flatMap(g => g.fields);

function readinessHTML() {
  const errs = C.validateDay(state.day);
  const items = [['date', 'Shoot date'], ['location', 'Base location'], ['generalCall', 'General call']];
  const done = items.filter(([k]) => !errs[k]).length;
  const ready = done === items.length;
  return `<section class="ready ${ready ? 'is-ready' : ''}" id="ready" aria-live="polite">
    <div class="ready-head">
      <p class="ready-title">${ready ? 'Ready to share' : 'Before you share'}</p>
      <p class="ready-count"><span class="ready-bar"><span style="--p:${done / items.length}"></span></span>${done} of ${items.length}</p>
    </div>
    <ul class="ready-list">${items.map(([k, l]) => `<li class="${errs[k] ? '' : 'ok'}">${icon(errs[k] ? 'clock-3' : 'circle-check', 16)}<span>${l}</span></li>`).join('')}</ul>
    ${ready ? `<a class="btn btn-primary ready-go" href="#/sheet">${icon('scroll-text', 18)}<span>Open call sheet</span></a>` : ''}
  </section>`;
}

function colorPickerHTML() {
  const cur = state.color || C.DEFAULT_COLOR;
  const preset = C.SHEET_COLORS.some(c => c.hex === cur);
  return `<section class="props-sec" aria-labelledby="g-colour">
    <h2 class="props-h" id="g-colour">Sheet colour</h2>
    <div class="swatches" role="radiogroup" aria-labelledby="g-colour">
      ${C.SHEET_COLORS.map(c => `<button type="button" role="radio" class="swatch ${cur === c.hex ? 'is-on' : ''}" aria-checked="${cur === c.hex}" data-action="color" data-hex="${c.hex}" style="--c:${c.hex}" title="${c.name}"><span class="sr-only">${c.name}</span>${icon('check', 16)}</button>`).join('')}
      <label class="swatch swatch-custom ${preset ? '' : 'is-on'}" style="--c:${preset ? '#ffffff' : sheetHex(state)}" title="Pick any colour">
        <input type="color" value="${cur.toLowerCase()}" data-color-input aria-label="Pick any colour">${icon(preset ? 'pipette' : 'check', 16)}</label>
    </div>
    <p class="hint">Used for this sheet’s header card, buttons, share link and print. Light colours are deepened so white text stays readable.</p>
  </section>`;
}

function viewDay() {
  const d = state.day;
  const field = f => {
    const id = 'f-' + f.key;
    const val = esc(d[f.key] || '');
    const hint = f.hint ? `<p class="hint" id="${id}-hint">${f.hint}</p>` : '';
    const describedby = `aria-describedby="${f.hint ? id + '-hint ' : ''}${id}-err"`;
    const req = f.required ? 'required aria-required="true"' : '';
    const input = f.type === 'textarea'
      ? `<textarea id="${id}" name="${f.key}" rows="3" maxlength="${f.max}" placeholder="${esc(f.placeholder || '')}" ${describedby}>${val}</textarea>`
      : `<input id="${id}" name="${f.key}" type="${f.type}" value="${val}" ${f.max ? `maxlength="${f.max}"` : ''} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''} ${f.mode ? `inputmode="${f.mode}"` : ''} autocomplete="off" ${req} ${describedby} ${f.short ? 'class="is-short"' : ''}>`;
    return `<div class="prop" data-field="${f.key}">
      <label class="prop-label" for="${id}">${icon(f.icon, 18)}<span>${f.label}</span>${f.required ? '<span class="req">Required</span>' : ''}</label>
      <div class="prop-input">${input}${hint}<p class="err" id="${id}-err" role="alert"></p></div>
    </div>`;
  };
  return `<div class="view view-day">
    ${vhead('Shoot day', '', 'What the whole unit needs first')}
    ${readinessHTML()}
    <form class="day-form" id="day-form" novalidate autocomplete="off">
      ${DAY_GROUPS.map(g => `<section class="props-sec" aria-labelledby="g-${g.id}"><h2 class="props-h" id="g-${g.id}">${g.title}</h2><div class="props">${g.fields.map(field).join('')}</div></section>`).join('')}
    </form>
    ${colorPickerHTML()}
  </div>`;
}

function bindDay() {
  const form = $('#day-form');
  if (!form) return;
  form.addEventListener('submit', e => e.preventDefault());
  form.addEventListener('input', e => {
    const el = e.target;
    if (!el.name) return;
    commit(s => { s.day[el.name] = el.value; }, { render: false, debounce: true });
    const err = C.validateDay({ ...state.day, [el.name]: el.value });
    const box = el.closest('.prop');
    if (box && box.classList.contains('has-error') && !err[el.name]) setFieldError(box, '');
    for (const k of ['wrapTime', 'shootingCall', 'sunset', 'totalDays']) {
      const wb = $(`.prop[data-field="${k}"]`, form);
      if (wb && wb.classList.contains('has-error') && !err[k]) setFieldError(wb, '');
    }
    $('#ready').outerHTML = readinessHTML();
  });
  form.addEventListener('focusout', e => {
    const el = e.target;
    if (!el.name) return;
    const err = C.validateDay(state.day);
    const box = el.closest('.prop');
    const required = DAY_FIELDS.find(f => f.key === el.name)?.required;
    if (err[el.name] && (required || el.value)) setFieldError(box, err[el.name]);
  });
  bindColorInput();
}

function setSheetColor(hex, { live = false } = {}) {
  const c = C.normalizeColor(hex);
  if (!c) return;
  commit(s => { s.color = c === C.DEFAULT_COLOR ? '' : c; }, { render: false, debounce: live });
  applyColor(state);
  const sec = $('#main .swatches')?.closest('.props-sec');
  if (sec && !live) sec.outerHTML = colorPickerHTML(), bindColorInput();
  else if (sec) {
    $$('.swatch', sec).forEach(b => { const on = b.dataset.hex === c; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on); });
    const custom = $('.swatch-custom', sec);
    const preset = C.SHEET_COLORS.some(x => x.hex === c);
    custom.classList.toggle('is-on', !preset);
    custom.style.setProperty('--c', preset ? '#ffffff' : sheetHex(state));
  }
}
function bindColorInput() {
  const picker = $('[data-color-input]');
  if (!picker) return;
  picker.addEventListener('input', () => setSheetColor(picker.value, { live: true }));
  picker.addEventListener('change', () => setSheetColor(picker.value));
}

function setFieldError(box, msg) {
  if (!box) return;
  box.classList.toggle('has-error', !!msg);
  const err = $('.err', box);
  if (err) err.textContent = msg;
  const input = $('input, textarea', box);
  if (input) input.setAttribute('aria-invalid', msg ? 'true' : 'false');
}

/* ---------- Call sheets (many, like notes) ---------- */
function agoText(iso) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return 'Edited just now';
  if (min < 60) return `Edited ${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `Edited ${h} h ago`;
  return `Edited ${C.formatStamp(iso).split(',').slice(0, 3).join(',')}`;
}

function sheetCardMeta(st) {
  const d = st.day;
  return [d.dayNumber ? `Day ${d.dayNumber}${d.totalDays ? ` of ${d.totalDays}` : ''}` : '', d.date ? C.formatDate(d.date, 'short') : 'No date yet'].filter(Boolean).join(', ');
}

function trashRow() {
  const n = (lib.trash || []).length;
  return `<a class="trash-row" href="#/trash">${icon('trash-2', 20)}<span class="trash-row-text"><strong>Trash</strong><span>Deleted sheets stay here for ${C.TRASH_DAYS} days</span></span>${n ? `<span class="count">${n}</span>` : ''}${icon('chevron-right', 18)}</a>`;
}

function viewSheets() {
  const all = C.sortSheets(lib.sheets.length ? lib.sheets : hasData() ? [{ id: '', state, updatedAt: new Date().toISOString() }] : []);
  const q = C.trimmed(ui.sheetQuery || '').toLowerCase();
  const match = x => !q || [x.state.day.title, x.state.day.location, x.state.day.dayNumber && 'day ' + x.state.day.dayNumber, x.state.day.date && C.formatDate(x.state.day.date)].join(' ').toLowerCase().includes(q);
  const list = all.filter(match);
  const actions = `<span class="wide-only">${btn('New call sheet', 'plus', 'data-action="new-sheet"', 'primary')}</span>`;
  if (!all.length) {
    return `<div class="view view-sheets">${vhead('Call sheets', '', '', actions)}
      ${emptyState('files', 'No call sheets', 'Start a new sheet for your next shoot day. Deleted sheets are in Trash.', btn('New call sheet', 'plus', 'data-action="new-sheet"', 'primary'))}
      ${trashRow()}</div>`;
  }
  return `<div class="view view-sheets">
    ${vhead('Call sheets', '', `${plural(all.length, 'sheet', 'sheets')} on this device, last edited first. Press and hold a sheet for more.`, actions)}
    ${all.length > 3 ? `<div class="search"><label class="sr-only" for="sheet-q">Search call sheets</label>${icon('search', 18)}<input id="sheet-q" type="search" placeholder="Search by title, day, date or place" value="${esc(ui.sheetQuery || '')}" autocomplete="off"></div>` : ''}
    ${list.length ? `<ol class="cards sheet-list" data-flip aria-label="Call sheets">${list.map(x => {
      const st = x.state, d = st.day;
      const t = C.splitTitle(d.title);
      const meta = sheetCardMeta(st);
      const on = x.id === lib.activeId || !x.id;
      return `<li data-key="${esc(x.id || 'only')}"><div class="card sl-card ${on ? 'is-active' : ''}" style="--c:${sheetHex(st)}" ${x.id ? `data-menu-id="${esc(x.id)}"` : ''}>
        <button type="button" class="sl-open" data-action="open-sheet" data-id="${esc(x.id)}" aria-label="Open ${esc(t.main || 'Untitled production')}, ${esc(meta)}${on ? ', open now' : ''}">
          <span class="sl-title">${t.main ? esc(t.main) : '<span class="is-empty">Untitled production</span>'}</span>
          <span class="sl-meta">${esc(meta)}</span>
          <span class="sl-foot"><span>${plural(st.scenes.length, 'scene', 'scenes')}</span><span>${plural(st.cast.length, 'artist', 'artists')}</span>${d.location ? `<span class="sl-loc">${icon('map-pin', 14)}${esc(d.location)}</span>` : ''}</span>
          <span class="sl-when">${on ? '<span class="sl-open-tag">Open</span>' : ''}${esc(agoText(x.updatedAt))}</span>
        </button>
        ${x.id ? `<button type="button" class="icon-btn sl-del" data-action="trash-sheet" data-id="${esc(x.id)}" aria-label="Delete ${esc(t.main || 'this sheet')}">${icon('trash-2', 19)}</button>` : ''}
      </div></li>`;
    }).join('')}</ol>` : emptyState('search', 'No sheets match', 'Try the production title, a day number or a place.', btn('Clear search', 'x', 'data-action="clear-search"'))}
    ${trashRow()}
  </div>`;
}

function viewTrash() {
  const items = C.sortTrash(lib.trash);
  const now = new Date();
  const actions = items.length ? btn('Empty Trash', 'trash-2', 'data-action="empty-trash"', 'danger') : '';
  if (!items.length) {
    return `<div class="view view-trash">${vhead('Trash', '', '')}
      ${emptyState('trash-2', 'Trash is empty', `Deleted call sheets stay here for ${C.TRASH_DAYS} days, then they are removed for good.`, btn('All call sheets', 'files', 'data-action="go-sheets"'))}</div>`;
  }
  return `<div class="view view-trash">
    ${vhead('Trash', '', `Sheets here are removed for good ${C.TRASH_DAYS} days after you delete them.`, actions)}
    <ol class="cards sheet-list" data-flip aria-label="Deleted call sheets">${items.map(x => {
      const t = C.splitTitle(x.state.day.title);
      const left = C.trashDaysLeft(x.deletedAt, now);
      return `<li data-key="${esc(x.id)}"><div class="card sl-card tr-card" style="--c:${sheetHex(x.state)}">
        <div class="sl-open tr-body">
          <span class="sl-title">${t.main ? esc(t.main) : '<span class="is-empty">Untitled production</span>'}</span>
          <span class="sl-meta">${esc(sheetCardMeta(x.state))}</span>
          <span class="sl-foot"><span>Deleted ${esc(agoText(x.deletedAt).replace(/^Edited /, ''))}</span><span class="tr-left ${left <= 3 ? 'is-soon' : ''}">${left === 1 ? '1 day left' : `${left} days left`}</span></span>
        </div>
        <div class="tr-actions">
          ${btn('Restore', 'rotate-ccw', `data-action="restore-sheet" data-id="${esc(x.id)}"`)}
          <button type="button" class="icon-btn tr-purge" data-action="purge-sheet" data-id="${esc(x.id)}" aria-label="Delete ${esc(t.main || 'this sheet')} forever">${icon('trash-2', 19)}</button>
        </div>
      </div></li>`;
    }).join('')}</ol>
  </div>`;
}

function bindSheets() {
  const q = $('#sheet-q');
  if (!q) return;
  q.addEventListener('input', () => {
    ui.sheetQuery = q.value;
    const pos = q.selectionStart;
    renderMain();
    const again = $('#sheet-q');
    if (again) { again.focus(); again.setSelectionRange(pos, pos); }
  });
}

function sheetSnapshot() { flushSave(); return structuredClone({ lib, state }); }
function restoreSnapshot(snap, message) {
  dismissUndoToasts();
  lib = C.normalizeLibrary(snap.lib);
  state = C.activeSheet(lib)?.state || C.emptyState();
  C.saveLibrary(store, lib);
  personId = null;
  renderAll();
  toast(message);
}

function openSheetById(id, { to = null } = {}) {
  const target = lib.sheets.find(x => x.id === id);
  if (!target) { go(to || 'sheet'); return; }
  flushSave();
  if (lib.activeId !== id) {
    lib.activeId = id;
    state = target.state;
    personId = null;
    writeLibrary({ touch: false });
  }
  go(to || (C.dayIsReady(state.day) ? 'sheet' : 'day'));
}

async function newSheet({ from = null, copy = null, demo = false, message = 'New call sheet' } = {}) {
  if (dlg().open) await closeSheet();
  const snap = sheetSnapshot();
  if (lib.sheets.length || hasData()) syncActive();
  const now = new Date().toISOString();
  const st = demo ? C.demoState() : copy ? C.copySheetState(copy) : C.newSheetState(from);
  const sh = { id: C.uid(), createdAt: now, updatedAt: now, state: st };
  lib.sheets.push(sh);
  lib.activeId = sh.id;
  state = st;
  personId = null;
  const ok = C.saveLibrary(store, lib);
  if (!ok) toast('Couldn’t save on this device. Storage may be full or blocked.', { tone: 'danger' });
  go(demo || copy ? 'sheet' : 'day');
  if (demo || copy) cascade($('#main'));
  toast(message, { actionLabel: 'Undo', onAction: () => restoreSnapshot(snap, 'Sheet removed') });
}

function openSheetMenu(id) {
  const x = lib.sheets.find(y => y.id === id);
  if (!x) return;
  const t = C.splitTitle(x.state.day.title).main || 'Untitled production';
  const next = /^\d+$/.test(x.state.day.dayNumber) ? `Day ${Number(x.state.day.dayNumber) + 1}` : 'the next day';
  openSheet({
    title: esc(t), sub: esc(prodMeta(x.state)), cls: 'sheet-menu',
    body: `<div class="menu">
      <button type="button" class="menu-item" data-m="open">${icon('folder-open', 20)}<span><strong>Open</strong><span>Edit this call sheet</span></span></button>
      <button type="button" class="menu-item" data-m="next">${icon('calendar-plus', 20)}<span><strong>New sheet for ${esc(next)}</strong><span>Keeps the production, colour and cast names. Date, calls and scenes start empty.</span></span></button>
      <button type="button" class="menu-item" data-m="copy">${icon('copy-plus', 20)}<span><strong>Duplicate</strong><span>An exact copy you can change</span></span></button>
      <button type="button" class="menu-item is-danger" data-m="delete">${icon('trash-2', 20)}<span><strong>Delete</strong><span>Moves it to Trash for ${C.TRASH_DAYS} days</span></span></button>
    </div>`,
    onMount: sh => sh.addEventListener('click', async e => {
      const b = e.target.closest('[data-m]');
      if (!b) return;
      const m = b.dataset.m;
      if (m === 'open') { await closeSheet(); openSheetById(id); }
      if (m === 'next') newSheet({ from: x.state, message: `New sheet for ${next}` });
      if (m === 'copy') newSheet({ copy: x.state, message: 'Sheet duplicated' });
      if (m === 'delete') { await closeSheet(); deleteSheet(id); }
    })
  });
}

/** Moves a sheet to Trash. Deleting the open sheet goes back to the list, like a notes app. */
async function deleteSheet(id, { fromOpen = false } = {}) {
  if (dlg().open) await closeSheet();
  if (!id && !lib.sheets.length) { if (!hasData()) return; syncActive(); id = lib.activeId; }
  const x = lib.sheets.find(y => y.id === id);
  if (!x) return;
  flushSave();
  const snap = sheetSnapshot();
  const el = $(`#main [data-key="${CSS.escape(id)}"]`);
  if (el) await animateCollapse(el);
  const wasOpen = lib.activeId === id;
  C.trashSheet(lib, id);
  if (wasOpen) {
    state = C.activeSheet(lib)?.state || C.emptyState();
    personId = null;
  }
  const ok = C.saveLibrary(store, lib);
  if (!ok) toast('Couldn’t save on this device. Storage may be full or blocked.', { tone: 'danger' });
  if (fromOpen && route.name !== 'sheets') go('sheets'); else renderAll();
  const t = C.splitTitle(x.state.day.title).main || 'Untitled sheet';
  toast(`${t} moved to Trash`, { actionLabel: 'Undo', onAction: () => restoreSnapshot(snap, 'Sheet restored') });
}

async function restoreFromTrash(id) {
  const el = $(`#main [data-key="${CSS.escape(id)}"]`);
  const snap = sheetSnapshot();
  if (el) await animateCollapse(el);
  const sh = C.restoreSheet(lib, id);
  if (!sh) return;
  if (lib.activeId === sh.id) { state = sh.state; personId = null; }
  C.saveLibrary(store, lib);
  renderAll();
  const t = C.splitTitle(sh.state.day.title).main || 'Untitled sheet';
  toast(`${t} restored`, { actionLabel: 'Open', onAction: () => { dismissUndoToasts(); openSheetById(sh.id); } });
  void snap;
}

async function purgeFromTrash(id) {
  const x = (lib.trash || []).find(y => y.id === id);
  if (!x) return;
  const t = C.splitTitle(x.state.day.title).main || 'Untitled sheet';
  const ok = await confirmSheet({ title: 'Delete forever?', body: `${esc(t)} will be removed from this device. This can’t be undone.`, confirm: 'Delete forever', danger: true, ic: 'trash-2' });
  if (!ok) return;
  const el = $(`#main [data-key="${CSS.escape(id)}"]`);
  if (el) await animateCollapse(el);
  C.deleteForever(lib, id);
  C.saveLibrary(store, lib);
  renderAll();
  toast('Deleted forever');
}

async function emptyTrashNow() {
  const n = (lib.trash || []).length;
  if (!n) return;
  const ok = await confirmSheet({ title: 'Empty Trash?', body: `${plural(n, 'sheet', 'sheets')} will be removed from this device. This can’t be undone.`, confirm: 'Empty Trash', danger: true, ic: 'trash-2' });
  if (!ok) return;
  C.emptyTrash(lib);
  C.saveLibrary(store, lib);
  renderAll();
  toast('Trash emptied');
}

/* ---------- avatars ---------- */
function avatar(member, size = 32) {
  const tone = C.toneFor(member.id + member.character);
  return `<span class="av tone-${tone}" style="--s:${size}px" aria-hidden="true">${esc(C.initials(member.name))}</span>`;
}

function avatarStack(members, max = 3) {
  if (!members.length) return '';
  const shown = members.slice(0, max).map(m => avatar(m, 28)).join('');
  const more = members.length > max ? `<span class="av av-more" style="--s:28px">+${members.length - max}</span>` : '';
  return `<span class="av-stack">${shown}${more}</span>`;
}

const sceneTags = s => [s.setting, s.storyTime].filter(Boolean).join(' / ');
const charShort = c => C.trimmed(c.character).split('/').pop().trim() || c.character;

/* ---------- Scenes ---------- */
function viewScenes() {
  const scenes = C.sortScenes(state.scenes);
  const warn = C.sceneWarnings(state);
  const actions = btn('Paste list', 'clipboard-paste', 'data-action="paste"') + `<span class="wide-only">${btn('Add scene', 'plus', 'data-action="add-scene"', 'primary')}</span>`;
  if (!scenes.length) {
    return `<div class="view">${vhead('Scenes', '', 'Sorted by shooting time', actions)}
      ${emptyState('clapperboard', 'No scenes yet', 'Add the scenes you are shooting today, or paste them from your one-line order.', btn('Add scene', 'plus', 'data-action="add-scene"', 'primary') + btn('Paste list', 'clipboard-paste', 'data-action="paste"'))}</div>`;
  }
  return `<div class="view">${vhead('Scenes', '', 'Sorted by shooting time', actions)}
    <ol class="cards" data-flip aria-label="Scenes in shooting order">
      ${scenes.map(s => {
        const cast = C.castNames(state, s.castIds);
        return `<li data-key="${esc(s.id)}"><button type="button" class="card sc-card" data-action="edit-scene" data-id="${esc(s.id)}" aria-label="Edit scene ${esc(s.number)} at ${t12(s.time)}">
          <span class="sc-top"><span class="badge badge-scene">Scene ${esc(s.number)}</span>${sceneTags(s) ? `<span class="tags">${sceneTags(s)}</span>` : ''}${s.pages ? `<span class="tags">${esc(s.pages)} pg</span>` : ''}<span class="sc-time">${icon('clock-3', 16)}${t12(s.time)}</span></span>
          <span class="sc-desc">${esc(s.description)}</span>
          ${s.location || cast.length ? `<span class="sc-foot">${s.location ? `<span class="meta">${icon('map-pin', 16)}<span>${esc(s.location)}</span></span>` : '<span></span>'}${avatarStack(cast)}</span>` : ''}
          ${warn[s.id] ? `<span class="warn">${icon('triangle-alert', 16)}<span>${esc(warn[s.id])}</span></span>` : ''}
        </button></li>`;
      }).join('')}
    </ol></div>`;
}

/* ---------- Cast ---------- */
function viewCast() {
  const cast = C.sortCast(state.cast);
  const warn = C.castWarnings(state);
  const actions = `<span class="wide-only">${btn('Add cast', 'plus', 'data-action="add-cast"', 'primary')}</span>`;
  if (!cast.length) {
    return `<div class="view">${vhead('Cast', '', 'Sorted by call time', actions)}
      ${emptyState('users-round', 'No cast yet', 'Add each artist with the character they play and when they report.', btn('Add cast', 'plus', 'data-action="add-cast"', 'primary'))}</div>`;
  }
  return `<div class="view">${vhead('Cast', '', 'Sorted by call time', actions)}
    <ol class="cards" data-flip aria-label="Cast in call order">
      ${cast.map(c => {
        const scenes = C.scenesForCast(state, c.id);
        return `<li data-key="${esc(c.id)}"><button type="button" class="card cast-card" data-action="edit-cast" data-id="${esc(c.id)}" aria-label="Edit ${esc(c.name)}, call ${t12(c.callTime)}">
          <span class="cast-row">${avatar(c, 44)}
            <span class="cast-text"><span class="cast-name">${esc(c.name)}</span><span class="cast-char">as ${esc(c.character)}</span></span>
            <span class="cast-call"><span class="cast-time">${t12(c.callTime)}</span><span class="cast-call-label">Call time</span></span>
          </span>
          ${c.makeup || c.onSet ? `<span class="cast-times">${c.makeup ? `<span>Hair and makeup <strong>${t12(c.makeup)}</strong></span>` : ''}${c.onSet ? `<span>On set <strong>${t12(c.onSet)}</strong></span>` : ''}</span>` : ''}
          <span class="cast-scenes">${scenes.length ? scenes.map(s => `<span class="mini">Sc ${esc(s.number)}, ${t12(s.time)}</span>`).join('') : '<span class="mini mini-empty">Not in any scene yet</span>'}</span>
          ${warn[c.id] ? `<span class="warn">${icon('triangle-alert', 16)}<span>${esc(warn[c.id])}</span></span>` : ''}
        </button></li>`;
      }).join('')}
    </ol></div>`;
}

function emptyState(ic, title, body, actions) {
  return `<section class="empty"><span class="empty-ic">${icon(ic, 28)}</span><h2 class="empty-title">${title}</h2><p>${body}</p><div class="empty-actions">${actions}</div></section>`;
}

/* ---------- Call sheet document ---------- */
function heroHTML(st, { mode }) {
  const d = st.day;
  const t = C.splitTitle(d.title);
  const missing = (txt, field) => mode === 'own' || mode === 'preview' ? `<a class="hero-missing" href="#/day" data-focus="${field}">${txt}</a>` : `<span class="hero-missing">${txt}</span>`;
  const kicker = d.dayNumber ? `Day ${esc(d.dayNumber)} call sheet` : 'Call sheet';
  const call = C.splitTime12(d.generalCall);
  return `<section class="hero" aria-labelledby="hero-title-${mode}">
    <p class="hero-kicker">${kicker}</p>
    <h${mode === 'own' || mode === 'shared' ? 1 : 2} class="hero-title" id="hero-title-${mode}">${t.main ? esc(t.main) : 'Untitled production'}</h${mode === 'own' || mode === 'shared' ? 1 : 2}>
    ${t.sub ? `<p class="hero-sub">${esc(t.sub)}</p>` : ''}
    ${heroCredit(d) ? `<p class="hero-credit">${esc(heroCredit(d))}</p>` : ''}
    <p class="hero-date">${icon('calendar', 15)}${d.date ? esc(C.formatDate(d.date)) : missing('Add the shoot date', 'date')}</p>
    <div class="hero-rule"></div>
    <div class="hero-ww">
      <div class="ww"><p class="ww-label">Where</p><p class="ww-value">${d.location ? esc(d.location) : missing('Add a location', 'location')}</p><p class="ww-sub">Unit base</p></div>
      <div class="ww"><p class="ww-label">When</p><p class="ww-time">${call ? `${call.time}<small>${call.period}</small>` : missing('Set call time', 'generalCall')}</p><p class="ww-sub">General crew call</p></div>
    </div>
    <ul class="hero-stats" aria-label="Day summary">
      ${d.wrapTime ? `<li>${icon('flag-triangle-right', 15)}Wrap / end ${t12(d.wrapTime)}</li>` : ''}
      <li>${icon('clapperboard', 15)}${plural(st.scenes.length, 'scene', 'scenes')}</li>
      <li>${icon('users-round', 15)}${plural(st.cast.length, 'artist', 'artists')}</li>
    </ul>
  </section>`;
}

function heroCredit(d) {
  if (d.company && d.director) return `${d.company}, directed by ${d.director}`;
  if (d.director) return `Directed by ${d.director}`;
  return d.company || '';
}

function eventHTML(ev, st, { interactive }) {
  const tp = C.splitTime12(ev.time);
  let kind = '', title = '', meta = '', extra = '', action = '';
  if (ev.kind === 'crew') { kind = 'Crew call'; title = 'Unit reports'; meta = st.day.location ? `${icon('map-pin', 15)}<span>${esc(st.day.location)}</span>` : ''; }
  if (ev.kind === 'wrap') { kind = 'Wrap / end'; title = 'Shooting ends for the day'; meta = '<span>Pack-up</span>'; }
  if (ev.kind === 'shoot') { kind = 'Shooting call'; title = 'First shot'; const first = C.sortScenes(st.scenes).find(x => x.time >= ev.time); meta = first ? `<span>Scene ${esc(first.number)}${first.location ? `, ${esc(first.location)}` : ''}</span>` : '<span>Camera ready</span>'; }
  if (ev.kind === 'cast') {
    const c = ev.cast;
    const firstScene = C.scenesForCast(st, c.id)[0];
    kind = 'Artist call'; title = esc(c.name);
    meta = `<span>as ${esc(c.character)}${firstScene && firstScene.location ? `, ${esc(firstScene.location)}` : ''}</span>`;
    action = `data-action="edit-cast" data-id="${esc(c.id)}"`;
  }
  if (ev.kind === 'scene') {
    const s = ev.scene;
    const cast = C.castNames(st, s.castIds);
    kind = `Scene ${esc(s.number)}${sceneTags(s) ? `<span class="ev-tags">${sceneTags(s)}</span>` : ''}`;
    title = esc(s.description);
    meta = [s.location ? `<span class="ev-m">${icon('map-pin', 15)}<span>${esc(s.location)}</span></span>` : '', cast.length ? `<span class="ev-m">${icon('users-round', 15)}<span>${cast.map(c => esc(charShort(c))).join(', ')}</span></span>` : ''].join('');
    if (s.notes) extra = `<span class="ev-notes">${icon('notebook-pen', 15)}<span>${esc(s.notes)}</span></span>`;
    action = `data-action="edit-scene" data-id="${esc(s.id)}"`;
  }
  const tag = interactive && action ? 'button' : 'div';
  return `<li class="ev ev-${ev.kind}" data-key="${esc(ev.key)}">
    <span class="ev-time"><span class="ev-t">${tp.time}</span><span class="ev-p">${tp.period}</span></span>
    <${tag} class="ev-card" ${tag === 'button' ? `type="button" ${action}` : ''}>
      <span class="ev-kind">${kind}</span>
      <span class="ev-title">${title}</span>
      ${meta ? `<span class="ev-meta">${meta}</span>` : ''}
      ${extra}
    </${tag}>
  </li>`;
}

function gridHTML(events, st, { interactive }) {
  if (!events.length) return '';
  const laid = C.layoutDayGrid(events);
  let start = Math.floor(Math.min(...laid.map(i => i.start)) / 60) * 60;
  let end = Math.ceil(Math.max(...laid.map(i => i.end)) / 60) * 60;
  if (end - start < 240) end = Math.min(start + 240, 1440);
  const hours = [];
  for (let m = start; m <= end; m += 60) hours.push(m);
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const showNow = st.day.date === C.todayISO(now) && nowMin >= start && nowMin <= end;
  const label = it => {
    const ev = it.ev;
    if (ev.kind === 'crew') return 'Crew call';
    if (ev.kind === 'wrap') return 'Wrap / end';
    if (ev.kind === 'shoot') return 'Shooting call';
    if (ev.kind === 'cast') return `${esc(ev.cast.name)} <span class="ge-sub">${esc(charShort(ev.cast))}</span>`;
    return `Sc ${esc(ev.scene.number)} <span class="ge-sub">${esc(ev.scene.description)}</span>`;
  };
  return `<div class="grid" style="--span:${end - start}" role="list" aria-label="Day view">
    ${hours.map(m => `<div class="grid-hour" style="--m:${m - start}" aria-hidden="true"><span>${t12(C.fromMinutes(m)).replace(':00', '')}</span></div>`).join('')}
    <div class="grid-lane">
      ${laid.map((it, i) => {
        const ev = it.ev;
        const action = interactive ? (ev.kind === 'scene' ? `data-action="edit-scene" data-id="${esc(ev.scene.id)}"` : ev.kind === 'cast' ? `data-action="edit-cast" data-id="${esc(ev.cast.id)}"` : '') : '';
        const tag = action ? 'button' : 'div';
        return `<${tag} ${tag === 'button' ? 'type="button"' : ''} role="listitem" class="ge ge-${ev.kind} ${it.end - it.start <= 30 ? 'is-short' : ''}" style="--m:${it.start - start};--d:${it.end - it.start};--col:${it.col};--cols:${it.cols};--i:${i}" ${action}>
          <span class="ge-time">${t12(ev.time)}</span><span class="ge-label">${label(it)}</span></${tag}>`;
      }).join('')}
      ${showNow ? `<div class="grid-now" style="--m:${nowMin - start}"><span>Now</span></div>` : ''}
    </div>
  </div>`;
}

function personCardHTML(st, id) {
  const c = st.cast.find(x => x.id === id);
  if (!c) return '';
  const scenes = C.scenesForCast(st, id);
  const where = scenes.find(s => s.location)?.location || st.day.location;
  return `<section class="me">
    ${avatar(c, 44)}
    <div class="me-text">
      <p class="me-title">${esc(c.name)} <span>as ${esc(c.character)}</span></p>
      <p class="me-body">Report at <strong>${t12(c.callTime) || 'time not set'}</strong>${where ? ` to ${esc(where)}` : ''}. ${scenes.length ? `${plural(scenes.length, 'scene', 'scenes')}: ${scenes.map(s => esc(s.number)).join(', ')}.` : 'Not in any scene yet.'}</p>
    </div>
  </section>`;
}

function sheetDoc(st, { mode }) {
  const interactive = mode === 'own' || mode === 'preview';
  const pid = mode === 'own' || mode === 'shared' ? personId : null;
  const events = C.buildSchedule(st, { personId: pid && st.cast.some(c => c.id === pid) ? pid : null });
  const view = mode === 'own' || mode === 'shared' ? ui.view : 'list';
  const hasContent = st.scenes.length || st.cast.length || st.day.generalCall;
  const chips = (mode === 'own' || mode === 'shared') && st.cast.length ? `<section class="people" aria-label="Show calls for">
      <p class="label">Show calls for</p>
      <div class="chips" role="radiogroup" aria-label="Show calls for">
        <button type="button" role="radio" class="chip ${!pid ? 'is-on' : ''}" aria-checked="${!pid}" data-action="person" data-id="">Everyone</button>
        ${C.sortCast(st.cast).map(c => `<button type="button" role="radio" class="chip ${pid === c.id ? 'is-on' : ''}" aria-checked="${pid === c.id}" data-action="person" data-id="${esc(c.id)}">${avatar(c, 22)}<span>${esc(c.name.split(' ')[0])}, ${esc(charShort(c))}</span></button>`).join('')}
      </div></section>` : '';
  const viewSwitch = (mode === 'own' || mode === 'shared') && events.length ? `<div class="seg" role="tablist" aria-label="Schedule view">
      <span class="seg-thumb" style="--x:${view === 'grid' ? 1 : 0}"></span>
      <button type="button" role="tab" class="seg-btn ${view === 'list' ? 'is-on' : ''}" aria-selected="${view === 'list'}" data-action="view" data-view="list">${icon('list', 16)}<span>Schedule</span></button>
      <button type="button" role="tab" class="seg-btn ${view === 'grid' ? 'is-on' : ''}" aria-selected="${view === 'grid'}" data-action="view" data-view="grid">${icon('calendar-days', 16)}<span>Day view</span></button>
    </div>` : '';
  const actions = mode === 'own' ? `<div class="sheet-actions">${btn('Share', 'share-2', 'data-action="share"', 'primary')}${btn('Print', 'printer', 'data-action="print"')}</div>` : '';
  const body = events.length
    ? (view === 'grid' ? gridHTML(events, st, { interactive }) : `<ol class="schedule" data-flip aria-label="Schedule in time order">${events.map(ev => eventHTML(ev, st, { interactive })).join('')}</ol>`)
    : `<section class="empty empty-soft"><span class="empty-ic">${icon('scroll-text', 26)}</span><h2 class="empty-title">${hasContent ? 'Nothing for this person yet' : 'The schedule is empty'}</h2><p>${mode === 'shared' ? 'This sheet has no timings yet.' : 'Set the general call, then add scenes and cast. They appear here in time order.'}</p>${mode === 'own' ? `<div class="empty-actions">${btn('Add scene', 'plus', 'data-action="add-scene"', 'primary')}${btn('Add cast', 'plus', 'data-action="add-cast"')}</div>` : ''}</section>`;
  const notes = st.day.notes ? `<section class="notes">${icon('notebook-pen', 20)}<div><p class="notes-title">Notes for the unit</p><p class="notes-body">${esc(st.day.notes)}</p></div></section>` : '';
  return `<article class="doc doc-${mode}">
    ${heroHTML(st, { mode })}
    ${actions}
    ${chips}
    ${pid ? personCardHTML(st, pid) : ''}
    ${viewSwitch}
    ${body}
    ${notes}
  </article>`;
}

// On the call sheet the top bar title appears once the big header card scrolls away.
let heroObserver = null;
function watchHeroForTopbar() {
  if (heroObserver) { heroObserver.disconnect(); heroObserver = null; }
  const bar = $('#topbar');
  const hero = $('#main .hero, #main .vh');
  if (!hero || !('IntersectionObserver' in window)) { bar.classList.remove('title-hidden'); return; }
  bar.classList.add('title-hidden');
  heroObserver = new IntersectionObserver(([en]) => bar.classList.toggle('title-hidden', en.isIntersecting), { rootMargin: '-64px 0px 0px 0px', threshold: 0 });
  heroObserver.observe(hero);
}

/* ---------- Shared view ---------- */
function viewShared() {
  if (!shared || shared.error) {
    return `<div class="view">${emptyState('link', 'This link can’t be opened', esc(shared?.error || 'This link is damaged.') + ' Ask the sender for a new link.', `<a class="btn btn-primary" href="#/sheet">${icon('house', 18)}<span>Open Evide</span></a>`)}</div>`;
  }
  return `<div class="view view-sheet">
    <section class="shared-banner">${icon('link', 20)}<div><p class="sb-title">Shared call sheet, read only</p><p class="sb-body">Snapshot${shared.generatedAt ? ` made ${esc(C.formatStamp(shared.generatedAt))}` : ''}. Changes made after that are not in this link.</p></div></section>
    ${sheetDoc(shared.state, { mode: 'shared' })}
    <section class="shared-foot">
      ${btn('Print or save PDF', 'printer', 'data-action="print"')}
      ${btn('Save a copy to edit', 'download', 'data-action="save-copy"')}
      <a class="btn btn-ghost" href="#/sheet">${icon('house', 18)}<span>Open my Evide</span></a>
    </section>
  </div>`;
}

/* ---------- Preview pane ---------- */
function renderPreview() {
  const pane = $('#preview');
  const show = route.name !== 'sheet' && route.name !== 'shared';
  pane.hidden = !show;
  if (!show) { pane.innerHTML = ''; return; }
  pane.innerHTML = `<header class="pv-head"><div><p class="pv-title">Live call sheet</p><p class="pv-sub">Updates as you type</p></div><a class="pv-link" href="#/sheet">Open full sheet${icon('chevron-right', 16)}</a></header>
    ${sheetDoc(state, { mode: 'preview' })}`;
}

/* ============ dialogs (bottom sheet on phones, centred on wider screens) ============ */
const dlg = () => $('#sheet');
let sheetOpener = null;
let sheetOnClose = null;

function openSheet({ title, sub = '', body, footer = '', cls = '', form = false, onMount, onClose, header = null }) {
  const d = dlg();
  const wasOpen = d.open;
  if (!wasOpen) sheetOpener = document.activeElement;
  if (wasOpen && sheetOnClose) sheetOnClose();
  sheetOnClose = onClose || null;
  const tag = form ? 'form' : 'div';
  d.className = `sheet ${cls}`;
  d.innerHTML = `<${tag} class="sh" tabindex="-1" autofocus ${form ? 'novalidate autocomplete="off"' : ''}>
    <div class="sh-grab" aria-hidden="true"><span></span></div>
    ${header || `<header class="sh-head"><div class="sh-titles"><h2 class="sh-title" id="sheet-title">${title}</h2>${sub ? `<p class="sh-sub">${sub}</p>` : ''}</div>
      <button type="button" class="icon-btn icon-btn-soft" data-close aria-label="Close">${icon('x', 20)}</button></header>`}
    <div class="sh-body">${body}</div>
    ${footer ? `<footer class="sh-foot">${footer}</footer>` : ''}
  </${tag}>`;
  d.setAttribute('aria-labelledby', 'sheet-title');
  if (!wasOpen) {
    d.showModal();
    d.classList.remove('is-closing');
    requestAnimationFrame(() => d.classList.add('is-open'));
  } else {
    d.classList.add('is-open');
    if (!reduceMotion()) $('.sh', d).animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 200 });
  }
  bindDrag(d);
  if (onMount) onMount($('.sh', d));
  // Focus the sheet itself so no control shows a focus ring on open; jump to the first field only with a mouse or trackpad.
  const first = $('[data-autofocus]', d);
  if (first && !mq('(pointer: coarse)')) first.focus({ preventScroll: true });
  else $('.sh', d).focus({ preventScroll: true });
}

function closeSheet() {
  const d = dlg();
  if (!d.open || d.classList.contains('is-closing')) return Promise.resolve();
  if (sheetOnClose) { const f = sheetOnClose; sheetOnClose = null; f(); }
  return new Promise(resolve => {
    const done = () => {
      d.classList.remove('is-open', 'is-closing');
      d.style.removeProperty('--drag');
      d.close();
      d.innerHTML = '';
      if (sheetOpener && document.contains(sheetOpener)) sheetOpener.focus({ preventScroll: true });
      sheetOpener = null;
      resolve();
    };
    if (reduceMotion()) return done();
    d.classList.add('is-closing');
    d.classList.remove('is-open');
    setTimeout(done, 260);
  });
}

function bindDrag(d) {
  const grab = $('.sh-grab', d);
  const head = $('.sh-head', d) || $('.chat-head', d);
  const sh = $('.sh', d);
  let startY = null, dy = 0, t0 = 0;
  const down = e => {
    if (isWide() || e.target.closest('button, a, input, textarea')) return;
    startY = e.clientY; dy = 0; t0 = performance.now();
    sh.setPointerCapture?.(e.pointerId);
    d.classList.add('is-dragging');
  };
  const move = e => {
    if (startY == null) return;
    dy = Math.max(0, e.clientY - startY);
    d.style.setProperty('--drag', dy + 'px');
  };
  const up = () => {
    if (startY == null) return;
    const v = dy / Math.max(1, performance.now() - t0);
    startY = null;
    d.classList.remove('is-dragging');
    if (dy > 120 || v > 0.6) closeSheet(); else d.style.setProperty('--drag', '0px');
  };
  for (const el of [grab, head].filter(Boolean)) el.addEventListener('pointerdown', down);
  sh.addEventListener('pointermove', move);
  sh.addEventListener('pointerup', up);
  sh.addEventListener('pointercancel', up);
}

function confirmSheet({ title, body, confirm, danger = false, ic = 'triangle-alert' }) {
  return new Promise(resolve => {
    let answered = false;
    openSheet({
      title, cls: 'sheet-confirm',
      body: `<div class="confirm-body"><span class="confirm-ic ${danger ? 'is-danger' : ''}">${icon(ic, 24)}</span><p>${body}</p></div>`,
      footer: `${btn('Cancel', '', 'data-close')}${btn(confirm, danger ? 'trash-2' : 'check', 'data-confirm', danger ? 'danger-solid' : 'primary')}`,
      onMount: sh => $('[data-confirm]', sh).addEventListener('click', () => { answered = true; closeSheet().then(() => resolve(true)); }),
      onClose: () => { if (!answered) resolve(false); }
    });
  });
}

/* ---------- field helpers for dialog forms ---------- */
function fieldHTML({ name, label, type = 'text', value = '', required = false, placeholder = '', max = 200, hint = '', autofocus = false, ic = '', mode = '', rows = 3, cls = '' }) {
  const id = 'd-' + name;
  const input = type === 'textarea'
    ? `<textarea id="${id}" name="${name}" rows="${rows}" maxlength="${max}" placeholder="${esc(placeholder)}" ${required ? 'required aria-required="true"' : ''} aria-describedby="${id}-err ${hint ? id + '-hint' : ''}" ${autofocus ? 'data-autofocus' : ''}>${esc(value)}</textarea>`
    : `<input id="${id}" name="${name}" type="${type}" value="${esc(value)}" ${type === 'text' ? `maxlength="${max}"` : ''} placeholder="${esc(placeholder)}" ${mode ? `inputmode="${mode}"` : ''} ${required ? 'required aria-required="true"' : ''} aria-describedby="${id}-err ${hint ? id + '-hint' : ''}" ${autofocus ? 'data-autofocus' : ''} autocomplete="off">`;
  return `<div class="field ${cls}" data-field="${name}">
    <label for="${id}">${label}${required ? '' : ' <span class="opt">optional</span>'}</label>
    <div class="control ${ic ? 'has-icon' : ''}">${ic ? icon(ic, 18) : ''}${input}</div>
    ${hint ? `<p class="hint" id="${id}-hint">${hint}</p>` : ''}
    <p class="err" id="${id}-err" role="alert"></p>
  </div>`;
}

function segHTML(name, label, options, value) {
  return `<div class="field" data-field="${name}"><span class="label" id="seg-${name}">${label} <span class="opt">optional</span></span>
    <div class="seg seg-input" role="radiogroup" aria-labelledby="seg-${name}">
      ${options.map(o => `<button type="button" role="radio" class="seg-btn ${value === o ? 'is-on' : ''}" aria-checked="${value === o}" data-seg="${name}" data-value="${o}">${o}</button>`).join('')}
    </div><input type="hidden" name="${name}" value="${esc(value || '')}"></div>`;
}

function bindSegs(root) {
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-seg]');
    if (!b) return;
    const name = b.dataset.seg;
    const hidden = $(`input[name="${name}"]`, root);
    const turnOn = b.getAttribute('aria-checked') !== 'true';
    $$(`[data-seg="${name}"]`, root).forEach(x => { x.classList.remove('is-on'); x.setAttribute('aria-checked', 'false'); });
    if (turnOn) { b.classList.add('is-on'); b.setAttribute('aria-checked', 'true'); }
    hidden.value = turnOn ? b.dataset.value : '';
  });
}

function showErrors(root, errs) {
  let first = null;
  $$('.field', root).forEach(f => {
    const msg = errs[f.dataset.field] || '';
    f.classList.toggle('has-error', !!msg);
    const p = $('.err', f);
    if (p) p.textContent = msg;
    const input = $('input:not([type=hidden]), textarea, select', f);
    if (input) input.setAttribute('aria-invalid', msg ? 'true' : 'false');
    if (msg && !first) first = input;
  });
  if (first) { first.focus(); if (!reduceMotion()) first.closest('.field').animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }], { duration: 320 }); }
  return !first;
}

function clearErrorOnInput(root) {
  root.addEventListener('input', e => {
    const f = e.target.closest('.field');
    if (f && f.classList.contains('has-error')) { f.classList.remove('has-error'); $('.err', f).textContent = ''; e.target.setAttribute('aria-invalid', 'false'); }
  });
}

function submitOnModEnter(root, fn) {
  root.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); fn(); } });
}

/* ---------- scene editor ---------- */
function openSceneForm(id = null) {
  const existing = id ? state.scenes.find(s => s.id === id) : null;
  if (id && !existing) { toast('That scene was removed.'); return; }
  const s = existing || { number: '', description: '', time: '', setting: '', storyTime: '', location: '', duration: null, pages: '', castIds: [], notes: '' };
  const hasMore = !!(s.setting || s.storyTime || s.location || s.duration || s.pages || s.castIds.length || s.notes);
  const castChips = state.cast.length
    ? `<div class="chips chips-wrap" role="group" aria-label="Cast in this scene">${C.sortCast(state.cast).map(c => `<button type="button" class="chip ${s.castIds.includes(c.id) ? 'is-on' : ''}" aria-pressed="${s.castIds.includes(c.id)}" data-cast="${esc(c.id)}">${avatar(c, 22)}<span>${esc(charShort(c))}</span></button>`).join('')}</div>`
    : `<p class="hint">No cast yet. Add cast first, then pick who is in this scene.</p>`;
  openSheet({
    form: true,
    title: existing ? `Edit scene ${esc(s.number)}` : 'Add scene',
    sub: existing ? '' : 'Number, one line and the time are enough.',
    body: `<div class="row-2">
        ${fieldHTML({ name: 'number', label: 'Scene no.', value: s.number, required: true, placeholder: '18 or 18A', max: 12, autofocus: !existing, cls: 'is-narrow' })}
        ${fieldHTML({ name: 'time', label: 'Shooting time', type: 'time', value: s.time, required: true, ic: 'clock-3' })}
      </div>
      ${fieldHTML({ name: 'description', label: 'Short description', type: 'textarea', value: s.description, required: true, placeholder: 'ഏറെ നാളുകൾക്കുശേഷം രവി വീട്ടിലെത്തുന്നു.', max: 600, rows: 2, hint: 'Malayalam, English or Manglish. Saved exactly as you type it.' })}
      <details class="more" ${hasMore ? 'open' : ''}>
        <summary><span>More details</span><span class="opt">optional</span>${icon('chevron-down', 18, 'more-chev')}</summary>
        <div class="more-body">
          <div class="row-2">${segHTML('setting', 'Set', C.SETTINGS, s.setting)}${segHTML('storyTime', 'Story time', C.STORY_TIMES, s.storyTime)}</div>
          ${fieldHTML({ name: 'location', label: 'Set or location', value: s.location, placeholder: 'Location A, Ollur', max: 160, ic: 'map-pin' })}
          <div class="row-2">
            ${fieldHTML({ name: 'pages', label: 'Pages', type: 'text', value: s.pages || '', placeholder: '1 3/8', max: 8, hint: 'In eighths, as on the script.' })}
            ${fieldHTML({ name: 'duration', label: 'Minutes', type: 'text', value: s.duration ? String(s.duration) : '', placeholder: '60', mode: 'numeric', max: 3, hint: 'Shooting time it needs.' })}
          </div>
          <div class="field"><span class="label">Cast in this scene <span class="opt">optional</span></span>${castChips}</div>
          ${fieldHTML({ name: 'notes', label: 'Preparation notes', type: 'textarea', value: s.notes, placeholder: 'Props, costume continuity, lighting, sound…', max: 2000, rows: 2 })}
        </div>
      </details>`,
    footer: `${existing ? btn('Delete', 'trash-2', 'data-delete', 'danger') : btn('Cancel', '', 'data-close')}<button type="submit" class="btn btn-primary btn-grow">${icon('check', 18)}<span>${existing ? 'Save scene' : 'Add scene'}</span></button>`,
    onMount: form => {
      bindSegs(form);
      clearErrorOnInput(form);
      const selected = new Set(s.castIds);
      form.addEventListener('click', e => {
        const chip = e.target.closest('[data-cast]');
        if (!chip) return;
        const cid = chip.dataset.cast;
        if (selected.has(cid)) selected.delete(cid); else selected.add(cid);
        chip.classList.toggle('is-on', selected.has(cid));
        chip.setAttribute('aria-pressed', selected.has(cid));
      });
      const numberInput = $('[name=number]', form);
      numberInput.addEventListener('input', () => {
        const val = C.trimmed(numberInput.value).toUpperCase();
        const dupe = state.scenes.find(x => x.id !== id && C.trimmed(x.number).toUpperCase() === val && val);
        const hintP = $('.field[data-field=number] .dupe', form) || Object.assign(document.createElement('p'), { className: 'hint dupe' });
        hintP.textContent = dupe ? `Scene ${dupe.number} is already on the sheet at ${t12(dupe.time)}.` : '';
        if (!hintP.isConnected) $('.field[data-field=number]', form).appendChild(hintP);
      });
      const submit = () => {
        const fd = new FormData(form);
        const draft = {
          number: C.trimmed(fd.get('number'), 12), time: fd.get('time') || '', description: C.trimmed(fd.get('description'), 600),
          setting: fd.get('setting') || '', storyTime: fd.get('storyTime') || '', location: C.trimmed(fd.get('location'), 160),
          duration: C.trimmed(fd.get('duration')) === '' ? null : Number(C.trimmed(fd.get('duration'))), notes: C.trimmed(fd.get('notes'), 2000),
          pages: C.trimmed(fd.get('pages'), 8).replace(/\s+/g, ' '),
          castIds: [...selected]
        };
        const errs = C.validateScene(draft);
        if (errs.duration || errs.pages) $('details.more', form).open = true;
        if (!showErrors(form, errs)) return;
        const sceneId = existing ? existing.id : C.uid();
        closeSheet();
        if (route.name !== 'scenes' && route.name !== 'sheet') go('scenes');
        commit(st => {
          if (existing) Object.assign(st.scenes.find(x => x.id === sceneId), draft);
          else st.scenes.push({ id: sceneId, ...draft });
        }, { highlight: [sceneId, 'scene-' + sceneId], message: existing ? `Scene ${draft.number} saved` : `Scene ${draft.number} added at ${t12(draft.time)}`, undoable: true });
      };
      form.addEventListener('submit', e => { e.preventDefault(); submit(); });
      submitOnModEnter(form, submit);
      const del = $('[data-delete]', form);
      if (del) del.addEventListener('click', async () => {
        await closeSheet();
        const el = $(`#main [data-key="${CSS.escape(existing.id)}"], #main [data-key="scene-${CSS.escape(existing.id)}"]`);
        await animateCollapse(el);
        commit(st => { st.scenes = st.scenes.filter(x => x.id !== existing.id); }, { message: `Scene ${existing.number} deleted`, undoable: true });
      });
    }
  });
}

/* ---------- cast editor ---------- */
function openCastForm(id = null) {
  const existing = id ? state.cast.find(c => c.id === id) : null;
  if (id && !existing) { toast('That artist was removed.'); return; }
  const c = existing || { name: '', character: '', callTime: '', makeup: '', onSet: '' };
  const inScenes = existing ? new Set(state.scenes.filter(s => s.castIds.includes(existing.id)).map(s => s.id)) : new Set();
  const sceneChips = state.scenes.length
    ? `<div class="chips chips-wrap" role="group" aria-label="Scenes for this artist">${C.sortScenes(state.scenes).map(s => `<button type="button" class="chip ${inScenes.has(s.id) ? 'is-on' : ''}" aria-pressed="${inScenes.has(s.id)}" data-scene="${esc(s.id)}"><span>Sc ${esc(s.number)}</span><span class="chip-sub">${t12(s.time)}</span></button>`).join('')}</div>`
    : `<p class="hint">No scenes yet. You can assign scenes later.</p>`;
  openSheet({
    form: true,
    title: existing ? `Edit ${esc(existing.name)}` : 'Add cast',
    sub: existing ? '' : 'Who, which character, and when they report.',
    body: `${fieldHTML({ name: 'name', label: 'Artist name', value: c.name, required: true, placeholder: 'Arjun Krishnan', max: 120, autofocus: !existing, ic: 'user-round' })}
      ${fieldHTML({ name: 'character', label: 'Character', value: c.character, required: true, placeholder: 'രവി / Ravi', max: 120 })}
      ${fieldHTML({ name: 'callTime', label: 'Call time', type: 'time', value: c.callTime, required: true, ic: 'clock-3', hint: 'When they report, often before their first scene for makeup and costume.' })}
      <div class="row-2">
        ${fieldHTML({ name: 'makeup', label: 'Hair and makeup', type: 'time', value: c.makeup || '', ic: 'paintbrush' })}
        ${fieldHTML({ name: 'onSet', label: 'On set', type: 'time', value: c.onSet || '', ic: 'clapperboard' })}
      </div>
      <div class="field"><span class="label">Scenes <span class="opt">optional</span></span>${sceneChips}</div>`,
    footer: `${existing ? btn('Delete', 'trash-2', 'data-delete', 'danger') : btn('Cancel', '', 'data-close')}<button type="submit" class="btn btn-primary btn-grow">${icon('check', 18)}<span>${existing ? 'Save artist' : 'Add artist'}</span></button>`,
    onMount: form => {
      clearErrorOnInput(form);
      const selected = new Set(inScenes);
      form.addEventListener('click', e => {
        const chip = e.target.closest('[data-scene]');
        if (!chip) return;
        const sid = chip.dataset.scene;
        if (selected.has(sid)) selected.delete(sid); else selected.add(sid);
        chip.classList.toggle('is-on', selected.has(sid));
        chip.setAttribute('aria-pressed', selected.has(sid));
      });
      const submit = () => {
        const fd = new FormData(form);
        const draft = { name: C.trimmed(fd.get('name'), 120), character: C.trimmed(fd.get('character'), 120), callTime: fd.get('callTime') || '', makeup: fd.get('makeup') || '', onSet: fd.get('onSet') || '' };
        if (!showErrors(form, C.validateCast(draft))) return;
        const castId = existing ? existing.id : C.uid();
        closeSheet();
        if (route.name !== 'cast' && route.name !== 'sheet') go('cast');
        commit(st => {
          if (existing) Object.assign(st.cast.find(x => x.id === castId), draft);
          else st.cast.push({ id: castId, ...draft });
          for (const sc of st.scenes) {
            const has = sc.castIds.includes(castId);
            if (selected.has(sc.id) && !has) sc.castIds.push(castId);
            if (!selected.has(sc.id) && has) sc.castIds = sc.castIds.filter(x => x !== castId);
          }
        }, { highlight: [castId, 'cast-' + castId], message: existing ? `${draft.name} saved` : `${draft.name} added, call ${t12(draft.callTime)}`, undoable: true });
      };
      form.addEventListener('submit', e => { e.preventDefault(); submit(); });
      submitOnModEnter(form, submit);
      const del = $('[data-delete]', form);
      if (del) del.addEventListener('click', async () => {
        await closeSheet();
        const el = $(`#main [data-key="${CSS.escape(existing.id)}"], #main [data-key="cast-${CSS.escape(existing.id)}"]`);
        await animateCollapse(el);
        if (personId === existing.id) personId = null;
        commit(st => {
          st.cast = st.cast.filter(x => x.id !== existing.id);
          for (const sc of st.scenes) sc.castIds = sc.castIds.filter(x => x !== existing.id);
        }, { message: `${existing.name} removed`, undoable: true });
      });
    }
  });
}

/* ---------- paste importer (chat style, AI or built-in reader) ---------- */
const EXAMPLE = `DAY 28, Kurukkanmoola
Sc 61 — Jaison and Josemon test his strength on the mango tree. EXT, day. 7:15 AM
സീൻ 62 — ഷിബു ചായക്കടയിൽ നിന്ന് ഉഷയെ കാണാൻ ഇറങ്ങുന്നു. പകൽ 10.30
Scene 63 - Biji travel agency-il ticket book cheyyunnu. Interior, day 1 PM
Lunch break 1:30 PM
Scene 64 - Saajan and Jaison at the police station, after lunch`;


const SpeechRec = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition || null) : null;
// Spoken scenes go to Sarvam in short pieces, one per pause; Sarvam works out the language of each piece.
const wait_ = ms => new Promise(r => setTimeout(r, ms));
const VOICE_PAUSE_MS = 900;
const VOICE_MAX_MS = 25000;
const canRecord = () => typeof window !== 'undefined' && typeof window.MediaRecorder === 'function'
  && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && !!(window.AudioContext || window.webkitAudioContext);
const recordType = () => ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
  .find(t => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } }) || '';
const audioExt = t => (/mp4|m4a|aac/.test(t) ? 'm4a' : /mpeg|mp3/.test(t) ? 'mp3' : /ogg/.test(t) ? 'ogg' : /wav/.test(t) ? 'wav' : 'webm');

/* A sample recording, made with Sarvam's text to speech: an English scene, a pause, then a Malayalam scene.
   The names in the English scene were written in Malayalam script, so they are said the Malayalam way, not as English names.
   It plays like a voice note, and "Try it" sends its two pieces through the same steps as a real recording. */
const SAMPLE_VOICE = {
  src: 'assets/audio/sample-voice.mp3',
  pieces: ['assets/audio/sample-voice-1.mp3', 'assets/audio/sample-voice-2.mp3'],
  seconds: 17,
  peaks: [0.12, 0.97, 0.79, 0.76, 0.86, 0.99, 0.86, 0.76, 0.86, 0.43, 1, 0.88, 0.99, 0.84, 0.87, 0.84, 0.86, 0.92, 0.44, 0.12, 0.12, 0.12, 0.88, 0.86, 0.78, 0.51, 0.9, 0.69, 0.78, 0.91, 0.38, 0.12, 0.87, 0.94, 0.89, 0.75, 0.94, 0.81, 0.72, 0.14]
};
const clock = sec => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const sampleVoiceHTML = () => `<div class="bubble in voice-note" data-sample>
    <div class="vn">
      <button type="button" class="vn-play" data-vn-play aria-label="Play a sample recording">${icon('play', 18)}</button>
      <div class="vn-wave" data-vn-wave role="slider" tabindex="0" aria-label="Sample recording position" aria-valuemin="0" aria-valuemax="${SAMPLE_VOICE.seconds}" aria-valuenow="0">${SAMPLE_VOICE.peaks.map(p => `<i style="--h:${p}"></i>`).join('')}</div>
      <span class="vn-time" data-vn-time>${clock(SAMPLE_VOICE.seconds)}</span>
    </div>
    <p class="vn-cap">A sample recording: two scenes, with a pause between them.</p>
    ${aiReady() ? `<button type="button" class="link-btn" data-vn-try>${icon('audio-lines', 16)}<span>Try it with this recording</span></button>` : ''}
    <audio data-vn-audio preload="none" src="${SAMPLE_VOICE.src}"></audio>
  </div>`;

const skippedRow = r => r.source === 'ai' && /^Not a scene/.test((r.issues || [])[0] || '');
const needsTime = r => !r.ok && !skippedRow(r) && !r.time && r.number && r.description;

function resultRowHTML(r, i) {
  const dupe = r.number && state.scenes.find(s => s.number.toUpperCase() === r.number);
  const cast = C.castNames(state, r.castIds || []);
  const tags = [r.setting, r.storyTime].filter(Boolean).join(' / ');
  const extra = [
    r.location ? `<span class="res-m">${icon('map-pin', 14)}<span>${esc(r.location)}</span></span>` : '',
    cast.length ? `<span class="res-m">${icon('users-round', 14)}<span>${cast.map(c => esc(charShort(c))).join(', ')}</span></span>` : ''
  ].join('');
  return `<li class="res ${r.ok ? 'ok' : 'bad'} ${r.proposed ? 'is-proposed' : ''}">
    <label class="res-row">
      ${r.ok ? `<input type="checkbox" data-pick="${i}" checked aria-label="Add scene ${esc(r.number)}">` : `<span class="res-ic">${icon('triangle-alert', 18)}</span>`}
      <span class="res-text">
        <span class="res-head">${skippedRow(r) ? 'Skipped' : `${r.number ? `Scene ${esc(r.number)}` : 'No scene number'}${r.time ? `, ${t12(r.time)}` : ''}${r.proposed ? '<span class="res-tag">Proposed</span>' : ''}${tags ? `<span class="tags">${tags}</span>` : ''}`}</span>
        <span class="res-desc">${esc(r.description || r.line)}</span>
        ${extra ? `<span class="res-meta">${extra}</span>` : ''}
        ${r.unknownCast && r.unknownCast.length ? `<span class="res-note">Not in your cast yet: ${r.unknownCast.map(esc).join(', ')}</span>` : ''}
        ${r.ok ? '' : `<span class="res-issue">${esc(r.issues.join('. '))}.${skippedRow(r) ? '' : needsTime(r) ? ' Plan a time below, or add it to the line.' : ' Fix the line and send it again, or add it by hand.'}</span>`}
        ${r.ok && dupe ? `<span class="res-note">Scene ${esc(dupe.number)} is already on the sheet. Adding makes a second entry.</span>` : ''}
      </span>
    </label></li>`;
}

function planBoxHTML(n) {
  const start = state.day.shootingCall || state.day.generalCall || '';
  return `<div class="plan" data-plan-box>
    <p class="plan-title">${icon('wand-sparkles', 18)}<span>${plural(n, 'scene has', 'scenes have')} no time</span></p>
    <p class="plan-body">Evide can propose a shooting order: day exteriors first while the light lasts, scenes at the same set together, night scenes last${state.day.sunset ? ` and after sunset (${t12(state.day.sunset)})` : ''}. Scenes already on the sheet keep their times. You check every proposed time before adding.</p>
    <div class="plan-row">
      <label class="plan-field"><span>Start at</span><input type="time" data-plan-start value="${esc(start)}"></label>
      <label class="plan-field"><span>Minutes per scene</span><input type="text" inputmode="numeric" maxlength="3" data-plan-min value="60"></label>
    </div>
    <p class="hint">A scene’s own minutes or pages win over this. Pages count as about an hour each.</p>
    <p class="err plan-err" role="alert" data-plan-err></p>
    <button type="button" class="btn btn-secondary btn-block" data-plan>${icon('wand-sparkles', 18)}<span>Plan times</span></button>
  </div>`;
}

function openPaste({ draft = '' } = {}) {
  let parsed = [];
  let ctrl = null;
  let rec = null;
  let listening = false;
  let wantVoice = false;
  let closeVoice = () => {};
  const header = `<header class="sh-head chat-head">
      <button type="button" class="icon-btn icon-btn-on-dark" data-close aria-label="Close">${icon('x', 22)}</button>
      <span class="chat-avatar" aria-hidden="true">${icon(aiReady() ? 'sparkles' : 'clipboard-paste', 20)}</span>
      <div class="sh-titles"><h2 class="sh-title" id="sheet-title">Paste a scene list</h2></div>
    </header>`;
  openSheet({
    cls: 'sheet-chat', header,
    onClose: () => { if (ctrl) ctrl.abort(); wantVoice = false; if (rec) try { rec.abort(); } catch { /* ignore */ } closeVoice(); const a = $('[data-vn-audio]'); if (a) a.pause(); },
    body: `<div class="chat" id="chat" aria-live="polite">
        <p class="chat-day"><span>Today</span></p>
        <div class="bubble in"><p>Paste your one-line order, one scene per line. Times can sit anywhere in the line, like <strong>8:30 AM</strong>, <strong>2 PM</strong> or <strong>14:00</strong>.</p>
          <p>Or tap ${icon('mic', 15, 'inline-ic')}, say each scene with a short pause between them, and tap again to stop.</p>
          <button type="button" class="link-btn" data-example>${icon('clipboard-paste', 16)}<span>Use an example list</span></button></div>
        ${sampleVoiceHTML()}
      </div>`,
    footer: `<div class="chat-actions"><button type="button" class="btn btn-primary btn-block" data-add disabled>${icon('plus', 18)}<span>Add scenes</span></button></div>
      <div class="voice-bar" data-voice-bar hidden>
        <span class="voice-dot" aria-hidden="true"></span>
        <span class="voice-text"><strong>Listening</strong></span>
      </div>
      <div class="composer">
        <button type="button" class="mic" data-mic aria-label="Speak the scene list" aria-pressed="false">${icon('mic', 20)}</button>
        <label class="sr-only" for="paste-input">Scene list</label>
        <textarea id="paste-input" rows="1" placeholder="Paste, type or speak, one scene per line" data-autofocus>${esc(draft)}</textarea>
        <button type="button" class="send" data-send aria-label="Read the list">${icon('send-horizontal', 20)}</button>
      </div>`,
    onMount: sh => {
      const ta = $('#paste-input', sh);
      const chat = $('#chat', sh);
      const addBtn = $('[data-add]', sh);
      const sendBtn = $('[data-send]', sh);
      const micBtn = $('[data-mic]', sh);
      const vbar = $('[data-voice-bar]', sh);
      const body = () => $('.sh-body', sh);
      const scrollDown = () => requestAnimationFrame(() => body().scrollTo({ top: body().scrollHeight, behavior: reduceMotion() ? 'auto' : 'smooth' }));
      const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 150) + 'px'; };
      ta.addEventListener('input', grow);
      grow();
      const pop = (el, delay = 0) => { if (!reduceMotion()) el.animate([{ opacity: 0, transform: 'translateY(12px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 300, delay, easing: EASE, fill: 'backwards' }); };
      const bubble = (cls, html) => { const el = document.createElement('div'); el.className = `bubble ${cls}`; el.innerHTML = html; chat.appendChild(el); return el; };
      // Messages inside the dialog: a toast would sit under the dialog's backdrop.
      const chatNotice = msg => { pop(bubble('in notice', `<p>${icon('triangle-alert', 16)}<span>${esc(msg)}</span></p>`)); scrollDown(); };
      const updateAdd = () => {
        const n = $$('[data-pick]:checked', chat).length;
        addBtn.disabled = n === 0;
        $('span', addBtn).textContent = n ? `Add ${plural(n, 'scene', 'scenes')}` : 'Add scenes';
      };
      let resEl = null, resMeta = null;
      const resultTitle = rows => {
        const ready = rows.filter(r => r.ok).length;
        if (!rows.length) return 'No lines found.';
        return `Found ${plural(rows.length, 'line', 'lines')}. ${ready === rows.length ? (ready === 1 ? 'It is' : 'All are') + ' ready to add.' : `${ready} ${ready === 1 ? 'is' : 'are'} ready to add.`}`;
      };
      const drawResults = () => {
        // Rows are shown in time order once times are known; the pick index still points at `parsed`.
        const order = parsed.map((r, i) => i).sort((a, b) => (parsed[a].time && parsed[b].time ? C.toMinutes(parsed[a].time) - C.toMinutes(parsed[b].time) : 0));
        const missing = parsed.filter(needsTime).length;
        resEl.innerHTML = `<p class="res-title">${resultTitle(parsed)}</p>
          <ul class="res-list">${order.map(i => resultRowHTML(parsed[i], i)).join('')}</ul>
          ${missing ? planBoxHTML(missing) : ''}
          <span class="bubble-meta res-by">${icon(resMeta.ai ? 'sparkles' : 'clipboard-paste', 13)}<span>${esc(resMeta.text)}</span></span>`;
        updateAdd();
      };
      const showResults = (rows, meta, notice) => {
        parsed = rows;
        resMeta = meta;
        if (notice) pop(bubble('in notice', `<p>${icon('triangle-alert', 16)}<span>${esc(notice)}</span></p>`));
        resEl = bubble('in result', '');
        drawResults();
        pop(resEl, 80);
        scrollDown();
      };
      const planTimes = () => {
        const box = $('[data-plan-box]', resEl);
        const start = $('[data-plan-start]', box).value;
        const mins = Number(C.trimmed($('[data-plan-min]', box).value));
        const err = msg => { const p = $('[data-plan-err]', box); p.textContent = msg; box.classList.toggle('has-error', !!msg); };
        if (!C.isValidTime(start)) { err('Set a start time first.'); $('[data-plan-start]', box).focus(); return; }
        if (!(mins >= 5 && mins <= 720)) { err('Use minutes between 5 and 720.'); $('[data-plan-min]', box).focus(); return; }
        err('');
        const pending = parsed.map((r, i) => ({ r, i })).filter(x => needsTime(x.r) || x.r.ok);
        const rows = [...pending.map(x => ({ ...x.r, duration: null })), ...state.scenes.map(sc => ({ ...sc }))];
        const plan = C.planTimes(rows, { start, minutes: mins, sunset: state.day.sunset });
        let placed = 0;
        for (const p of plan) {
          if (p.index >= pending.length) continue;
          const r = parsed[pending[p.index].i];
          r.time = p.time; r.proposed = true;
          r.issues = r.issues.filter(x => x !== 'No time found');
          r.ok = r.issues.length === 0;
          placed++;
        }
        const left = parsed.filter(needsTime).length;
        resMeta = { ...resMeta, text: `${resMeta.text} ${placed ? `${plural(placed, 'time', 'times')} proposed by Evide; check them before adding.` : ''}`.trim() };
        drawResults();
        if (left) chatNotice(`${plural(left, 'scene', 'scenes')} didn’t fit before midnight. Try an earlier start or fewer minutes.`);
        $$('.res.is-proposed', resEl).forEach((el, k) => !reduceMotion() && el.animate([{ background: 'var(--brand-100)' }, { background: 'transparent' }], { duration: 1200, delay: k * 60 }));
      };
      const send = async () => {
        // Sending while listening ends the recording; what was said is sent with what was typed.
        if (listening) { await stopVoice(); return; }
        if (finishing) return;
        const text = ta.value.trim();
        if (!text || sendBtn.disabled) { ta.focus(); return; }
        $$('.bubble.result, .bubble.out, .bubble.notice, .bubble.typing', chat).forEach(b => b.remove());
        parsed = []; updateAdd();
        const now = C.formatTime12(C.fromMinutes(new Date().getHours() * 60 + new Date().getMinutes()));
        const out = bubble('out', `<p class="pre">${esc(text)}</p><span class="bubble-meta"><button type="button" class="bubble-edit" data-edit>Edit</button>${now}${icon('check', 14)}</span>`);
        $('[data-edit]', out).addEventListener('click', () => { ta.value = text; grow(); ta.focus(); ta.setSelectionRange(text.length, text.length); });
        pop(out);
        ta.value = ''; grow();
        const basic = () => C.parseSceneList(text).map(x => ({ ...x, castIds: [], unknownCast: [], location: '', source: 'rule' }));
        const basicMeta = { text: 'Scene numbers and times read on this device.', ai: false };
        if (!aiReady()) { showResults(basic(), basicMeta); return; }
        const typing = bubble('in typing', `<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span>Reading the list…</span>`);
        pop(typing);
        scrollDown();
        sendBtn.disabled = true;
        ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 30000);
        const t0 = performance.now();
        try {
          const res = await C.requestAiScenes({ text, cast: state.cast, key: aiKey(), base: aiBase(), signal: ctrl.signal });
          if (!sh.isConnected) return;
          typing.remove();
          showResults(res.rows, { text: `Read by AI in ${((performance.now() - t0) / 1000).toFixed(1)} s.`, ai: true });
        } catch (err) {
          if (!sh.isConnected) return;
          typing.remove();
          showResults(basic(), basicMeta, `${C.aiErrorMessage(err)} Scene numbers and times were read without AI.`);
        } finally {
          clearTimeout(timer);
          ctrl = null;
          if (sh.isConnected) sendBtn.disabled = false;
        }
      };

      /* ---- voice ----
         The bar only says "Listening". What was said shows up in the chat once you stop, and is read right away. */
      let voice = null;
      let voiceQueue = Promise.resolve();
      let voiceCtrl = null;
      let spoken = [];
      let voiceFailed = false;
      let finishing = false;
      let recEnded = Promise.resolve();
      const setListening = on => {
        listening = on;
        micBtn.classList.toggle('is-on', on);
        micBtn.setAttribute('aria-pressed', on);
        micBtn.setAttribute('aria-label', on ? 'Stop listening' : 'Speak the scene list');
        micBtn.innerHTML = icon(on ? 'square' : 'mic', on ? 16 : 20);
        vbar.hidden = !on;
      };
      const heard = said => { const line = C.normalizeSpoken(said); if (line) spoken.push(line); };

      // Sarvam: one short recording per pause, read in order; the language of each piece is detected.
      const transcribe = blob => {
        if (!voiceCtrl) voiceCtrl = new AbortController();
        const signal = voiceCtrl.signal;
        voiceQueue = voiceQueue.then(async () => {
          if (!sh.isConnected || signal.aborted || voiceFailed) return;
          try {
            const res = await C.transcribeAudio({ blob, key: aiKey(), base: aiBase(), keyterms: C.speechKeyterms(state), signal, filename: `speech.${audioExt(blob.type)}` });
            if (sh.isConnected && res.text) heard(res.text);
          } catch (err) {
            if (!sh.isConnected || (err && err.name === 'AbortError')) return;
            voiceFailed = true;
            chatNotice(`${C.aiErrorMessage(err)} Say it again or type it.`);
            if (listening) stopVoice();
          }
        });
      };
      const startRecorder = async () => {
        const AC = window.AudioContext || window.webkitAudioContext;
        let ctx;
        try { ctx = new AC(); } catch { ctx = null; } // made inside the tap so phones let it run
        let stream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
        } catch (e) {
          try { ctx && ctx.close(); } catch { /* ignore */ }
          chatNotice(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')
            ? 'The microphone is blocked. Allow it for this site in the browser settings, then tap the mic again.'
            : 'Couldn’t open the microphone. Check that one is connected, then tap the mic again.');
          return;
        }
        if (!sh.isConnected || !ctx) { stream.getTracks().forEach(t => t.stop()); try { ctx && ctx.close(); } catch { /* ignore */ } return; }
        try { await ctx.resume(); } catch { /* ignore */ }
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const buf = new Float32Array(analyser.fftSize);
        const type = recordType();
        const v = { stream, ctx, timer: 0, seg: null, floor: 0.004 };
        voice = v;
        voiceCtrl = new AbortController();
        const begin = () => {
          let mr;
          try { mr = type ? new MediaRecorder(stream, { mimeType: type }) : new MediaRecorder(stream); } catch { mr = new MediaRecorder(stream); }
          const seg = { mr, chunks: [], heard: false, start: performance.now(), lastLoud: 0, keep: false, ended: null };
          seg.ended = new Promise(res => {
            mr.ondataavailable = e => { if (e.data && e.data.size) seg.chunks.push(e.data); };
            mr.onstop = () => {
              if (seg.keep && seg.heard && seg.chunks.length) {
                const blob = new Blob(seg.chunks, { type: String(mr.mimeType || type || 'audio/webm').split(';')[0] });
                if (blob.size > 1000) transcribe(blob);
              }
              res();
            };
          });
          mr.start();
          v.seg = seg;
        };
        const cut = keep => {
          const seg = v.seg;
          if (!seg || seg.mr.state === 'inactive') return Promise.resolve();
          seg.keep = keep;
          try { seg.mr.stop(); } catch { /* ignore */ }
          return seg.ended;
        };
        v.cut = cut;
        begin();
        v.timer = setInterval(() => {
          analyser.getFloatTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
          const rms = Math.sqrt(sum / buf.length);
          const loud = rms > Math.max(0.012, v.floor * 3);
          if (!loud) v.floor = v.floor * 0.95 + rms * 0.05;
          vbar.style.setProperty('--lvl', Math.min(1, rms * 14).toFixed(2));
          const seg = v.seg;
          if (!seg) return;
          const now = performance.now();
          if (loud) { seg.heard = true; seg.lastLoud = now; }
          const len = now - seg.start;
          if ((seg.heard && now - seg.lastLoud > VOICE_PAUSE_MS && len > 700) || len > VOICE_MAX_MS) { cut(true); begin(); }
        }, 50);
        setListening(true);
      };
      const stopRecorder = async ({ keep = true } = {}) => {
        const v = voice;
        voice = null;
        if (!v) return;
        clearInterval(v.timer);
        await v.cut(keep);
        v.stream.getTracks().forEach(t => t.stop());
        try { v.ctx.close(); } catch { /* ignore */ }
      };
      closeVoice = () => { if (voiceCtrl) voiceCtrl.abort(); stopRecorder({ keep: false }); };

      // Without the AI service: the browser's own voice typing.
      const startBrowserVoice = () => {
        if (!SpeechRec) { chatNotice('Voice typing isn’t available in this browser. Use the microphone on your phone’s keyboard instead.'); return; }
        wantVoice = true;
        rec = new SpeechRec();
        rec.lang = 'en-IN';
        rec.continuous = true;
        rec.interimResults = false;
        let ended;
        recEnded = new Promise(res => { ended = res; });
        rec.onresult = e => {
          for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) heard(e.results[i][0].transcript);
        };
        rec.onerror = e => {
          if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { wantVoice = false; chatNotice('The microphone is blocked. Allow it for this site in the browser settings, then tap the mic again.'); }
          else if (e.error === 'network') { wantVoice = false; chatNotice('Voice typing needs an internet connection.'); }
          else if (e.error === 'language-not-supported') { wantVoice = false; chatNotice('This browser can’t do voice typing here. Use the microphone on your phone’s keyboard instead.'); }
        };
        // Browsers stop after a pause; keep listening until the person taps stop.
        rec.onend = () => {
          if (wantVoice && sh.isConnected) { try { rec.start(); return; } catch { /* fall through */ } }
          ended();
          if (listening && !finishing) stopVoice();
        };
        try { rec.start(); setListening(true); } catch { ended(); setListening(false); }
      };
      const startVoice = () => {
        if (vnAudio) vnAudio.pause();
        spoken = [];
        voiceFailed = false;
        return aiReady() && canRecord() ? startRecorder() : startBrowserVoice();
      };
      // While what was said is being turned into text: a typing bubble on the person's side, buttons paused.
      const beginFinishing = () => {
        finishing = true;
        sendBtn.disabled = true;
        micBtn.disabled = true;
        const wait = bubble('out typing', '<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="sr-only">Getting what you said</span>');
        pop(wait);
        scrollDown();
        return wait;
      };
      // The text appears in the chat as the person's message and is read straight away.
      const endFinishing = (wait, emptyNote) => {
        wait.remove();
        finishing = false;
        if (!sh.isConnected) return;
        sendBtn.disabled = false;
        micBtn.disabled = false;
        const said = spoken.join('\n');
        spoken = [];
        if (!said) { if (!voiceFailed && emptyNote) chatNotice(emptyNote); return; }
        ta.value = ta.value.trim() ? ta.value.replace(/\s*$/, '\n') + said : said;
        send();
      };
      const stopVoice = async () => {
        if (finishing) return;
        wantVoice = false;
        if (rec) try { rec.stop(); } catch { /* ignore */ }
        const stopping = stopRecorder({ keep: true });
        setListening(false);
        const wait = beginFinishing();
        await stopping;
        await Promise.race([recEnded, wait_(1500)]);
        await voiceQueue;
        endFinishing(wait, 'Nothing was heard. Tap the mic, speak, then tap it again to stop.');
      };

      /* ---- the sample recording ---- */
      const vnAudio = $('[data-vn-audio]', sh);
      const vnPlay = $('[data-vn-play]', sh);
      const vnWave = $('[data-vn-wave]', sh);
      const vnTime = $('[data-vn-time]', sh);
      const vnBars = [...vnWave.children];
      let vnRaf = 0;
      const vnPaint = () => {
        const dur = vnAudio.duration && Number.isFinite(vnAudio.duration) ? vnAudio.duration : SAMPLE_VOICE.seconds;
        const at = vnAudio.currentTime || 0;
        const k = Math.round((at / dur) * vnBars.length);
        vnBars.forEach((b, i) => b.classList.toggle('on', i < k));
        vnTime.textContent = clock(vnAudio.paused && at === 0 ? Math.round(dur) : at);
        vnWave.setAttribute('aria-valuenow', Math.round(at));
      };
      const vnTick = () => { vnPaint(); if (!vnAudio.paused) vnRaf = requestAnimationFrame(vnTick); };
      const vnState = playing => {
        vnPlay.innerHTML = icon(playing ? 'pause' : 'play', 18);
        vnPlay.setAttribute('aria-label', playing ? 'Pause the sample recording' : 'Play a sample recording');
        vnPlay.classList.toggle('is-on', playing);
      };
      vnAudio.addEventListener('play', () => { vnState(true); cancelAnimationFrame(vnRaf); vnTick(); });
      vnAudio.addEventListener('pause', () => { vnState(false); cancelAnimationFrame(vnRaf); vnPaint(); });
      vnAudio.addEventListener('ended', () => { vnAudio.currentTime = 0; vnPaint(); });
      vnAudio.addEventListener('error', () => { vnState(false); chatNotice('The sample recording couldn’t be played here.'); });
      vnPlay.addEventListener('click', () => {
        if (vnAudio.paused) { if (listening) return; vnAudio.play().catch(() => {}); } else vnAudio.pause();
      });
      const vnSeek = frac => {
        const dur = vnAudio.duration && Number.isFinite(vnAudio.duration) ? vnAudio.duration : SAMPLE_VOICE.seconds;
        try { vnAudio.currentTime = Math.max(0, Math.min(dur - 0.05, frac * dur)); } catch { /* not loaded yet */ }
        vnPaint();
      };
      vnWave.addEventListener('click', e => {
        const r = vnWave.getBoundingClientRect();
        if (vnAudio.readyState === 0) vnAudio.load();
        vnSeek((e.clientX - r.left) / r.width);
      });
      vnWave.addEventListener('keydown', e => {
        const dur = SAMPLE_VOICE.seconds;
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); vnSeek(((vnAudio.currentTime || 0) + (e.key === 'ArrowRight' ? 2 : -2)) / dur); }
        else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); vnPlay.click(); }
      });
      // "Try it": the sample's two pieces go through the same steps as a real recording.
      const vnTry = $('[data-vn-try]', sh);
      if (vnTry) vnTry.addEventListener('click', async () => {
        if (listening || finishing) return;
        vnAudio.pause();
        spoken = [];
        voiceFailed = false;
        voiceCtrl = new AbortController();
        vnTry.disabled = true;
        const wait = beginFinishing();
        try {
          const blobs = await Promise.all(SAMPLE_VOICE.pieces.map(async u => {
            const r = await fetch(u);
            if (!r.ok) throw new Error('missing');
            return r.blob();
          }));
          if (sh.isConnected) blobs.forEach(b => transcribe(b));
          await voiceQueue;
        } catch {
          if (sh.isConnected) chatNotice('Couldn’t load the sample recording. Check the connection and try again.');
        }
        vnTry.disabled = false;
        endFinishing(wait, '');
      });
      micBtn.addEventListener('click', () => (listening ? stopVoice() : startVoice()));

      sendBtn.addEventListener('click', () => { sendBtn.classList.remove('is-ready'); send(); });
      ta.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); send(); } });
      chat.addEventListener('change', e => { if (e.target.matches('[data-pick]')) updateAdd(); });
      chat.addEventListener('click', e => { if (e.target.closest('[data-plan]')) planTimes(); });
      $('[data-example]', sh).addEventListener('click', () => { ta.value = EXAMPLE; grow(); ta.focus(); });
      addBtn.addEventListener('click', () => {
        const picks = $$('[data-pick]:checked', chat).map(x => parsed[Number(x.dataset.pick)]).filter(row => row && row.ok);
        if (!picks.length) return;
        const ids = picks.map(() => C.uid());
        closeSheet();
        if (route.name !== 'scenes') go('scenes');
        commit(st => {
          picks.forEach((row, i) => st.scenes.push({ id: ids[i], number: row.number, time: row.time, description: row.description, setting: row.setting, storyTime: row.storyTime, location: row.location || '', duration: null, pages: '', castIds: row.castIds || [], notes: '' }));
        }, { highlight: ids, message: `Added ${plural(picks.length, 'scene', 'scenes')}`, undoable: true });
      });
    }
  });
}

/* ---------- share ---------- */
function shareUrl(token) {
  return `${location.origin}${location.pathname}#/s/${token}`;
}

async function openShare() {
  const st = route.name === 'shared' && shared?.state ? shared.state : state;
  if (route.name === 'shared') return printSheet();
  const ready = C.dayIsReady(st.day);
  const hasNotes = st.scenes.some(s => s.notes);
  let includeNotes = false;
  let url = '';
  const canNative = typeof navigator.share === 'function';
  openSheet({
    title: 'Share call sheet',
    sub: 'Anyone with the link sees a read-only copy. No sign-in.',
    body: `${ready ? '' : `<div class="inline-warn">${icon('triangle-alert', 18)}<p>The sheet is missing the date, location or general call. <a href="#/day" data-close-nav>Fill in the day</a> before you send it.</p></div>`}
      <div class="share-link"><label class="sr-only" for="share-url">Share link</label><input id="share-url" readonly value="Making link…"><button type="button" class="btn btn-secondary" data-copy>${icon('copy', 18)}<span>Copy</span></button></div>
      <div class="share-grid">
        <button type="button" class="share-opt share-wa" data-wa>${icon('message-circle-more', 22)}<span>Send on WhatsApp</span></button>
        ${canNative ? `<button type="button" class="share-opt" data-native>${icon('share-2', 22)}<span>More apps</span></button>` : ''}
        <button type="button" class="share-opt" data-print>${icon('printer', 22)}<span>Print or save PDF</span></button>
      </div>
      ${hasNotes ? `<label class="toggle"><input type="checkbox" data-notes><span class="toggle-ui" aria-hidden="true"></span><span><strong>Include preparation notes</strong><span class="hint">Off by default. Notes stay on this device unless you turn this on.</span></span></label>` : ''}
      <p class="hint share-hint">${icon('info', 16)}<span>The link is a snapshot. If you change the sheet later, send a new link.</span></p>`,
    onMount: async sh => {
      const input = $('#share-url', sh);
      const build = async () => {
        try {
          const token = await C.encodeShare(st, { includeNotes });
          url = shareUrl(token);
          input.value = url;
          if (url.length > 8000) $('.share-hint span', sh).textContent = 'This link is long. WhatsApp and most apps handle it, but some may cut it. Copy works best.';
        } catch {
          input.value = 'Could not make a link in this browser.';
        }
      };
      await build();
      $('[data-notes]', sh)?.addEventListener('change', async e => { includeNotes = e.target.checked; await build(); });
      $('[data-close-nav]', sh)?.addEventListener('click', () => closeSheet());
      $('[data-copy]', sh).addEventListener('click', async () => {
        if (!url) return;
        const ok = await copyText(url, input);
        toast(ok ? 'Link copied' : 'Select the link and copy it', { tone: ok ? 'ok' : 'danger' });
      });
      $('[data-wa]', sh).addEventListener('click', () => {
        if (!url) return;
        window.open('https://wa.me/?text=' + encodeURIComponent(C.shareMessage(st, url)), '_blank', 'noopener');
      });
      $('[data-native]', sh)?.addEventListener('click', async () => {
        if (!url) return;
        try { await navigator.share({ title: C.splitTitle(st.day.title).main || 'Call sheet', text: C.shareMessage(st, url).replace(/\n\nOpen the call sheet: .*$/s, ''), url }); } catch { /* user cancelled */ }
      });
      $('[data-print]', sh).addEventListener('click', async () => { await closeSheet(); printSheet(); });
    }
  });
}

async function copyText(text, input) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    try { input.focus(); input.select(); return document.execCommand('copy'); } catch { return false; }
  }
}

/* ---------- print: the industry call sheet layout ---------- */
const dash = '<span class="pd-none">—</span>';
const val = v => (v ? esc(v) : dash);
const tval = v => (v ? t12(v) : dash);

function printDoc(st) {
  const d = st.day;
  const t = C.splitTitle(d.title);
  const call = C.splitTime12(d.generalCall);
  const ids = C.castNumbers(st);
  const scenes = C.sortScenes(st.scenes);
  const totalPages = scenes.reduce((n, x) => n + C.pagesToNumber(x.pages), 0);
  const people = [['Director', d.director], ['Producer', d.producer], ['1st AD', d.firstAd], ['Production contact', d.contact]].filter(x => x[1]);
  const facts = [['Shooting call', tval(d.shootingCall)], ['Wrap / end', tval(d.wrapTime)], ['Sunrise', tval(d.sunrise)], ['Sunset', tval(d.sunset)], ['Weather', val(d.weather)]];
  const dayLine = d.dayNumber ? `Day ${esc(d.dayNumber)}${d.totalDays ? ` <span>of ${esc(d.totalDays)}</span>` : ''}` : 'Shoot day';
  const sceneNotes = scenes.filter(x => x.notes);
  const castRows = st.cast.map(c => {
    const sc = C.scenesForCast(st, c.id).map(x => esc(x.number));
    return `<tr><td class="pd-num">${ids.get(c.id)}</td><td><strong>${esc(c.name)}</strong></td><td>${esc(c.character)}</td><td class="pd-t">${tval(c.callTime)}</td><td class="pd-t">${tval(c.makeup)}</td><td class="pd-t">${tval(c.onSet)}</td><td>${sc.length ? sc.join(', ') : dash}</td></tr>`;
  }).join('');
  const sceneRows = scenes.map(x => {
    const cast = x.castIds.map(id => ids.get(id)).filter(Boolean).sort((a, b) => a - b);
    return `<tr><td class="pd-t">${tval(x.time)}</td><td class="pd-num"><strong>${esc(x.number)}</strong></td><td>${esc(x.description)}</td><td>${val(x.setting)}</td><td>${x.storyTime ? (x.storyTime === 'DAY' ? 'D' : 'N') : dash}</td><td class="pd-t">${val(x.pages)}</td><td>${cast.length ? cast.join(', ') : dash}</td><td>${val(x.location)}</td></tr>`;
  }).join('');
  return `<article class="pdoc" lang="en">
    <header class="pd-head">
      <div class="pd-left">
        ${d.company ? `<p class="pd-company">${esc(d.company)}</p>` : ''}
        <h1 class="pd-title">${t.main ? esc(t.main) : 'Untitled production'}</h1>
        ${t.sub ? `<p class="pd-sub">${esc(t.sub)}</p>` : ''}
        ${people.length ? `<dl class="pd-dl">${people.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
      </div>
      <div class="pd-mid">
        <p class="pd-kicker">Call sheet</p>
        <p class="pd-call">${call ? `${call.time}<small>${call.period}</small>` : dash}</p>
        <p class="pd-call-label">General crew call</p>
      </div>
      <div class="pd-right">
        <p class="pd-day">${dayLine}</p>
        <p class="pd-date">${d.date ? esc(C.formatDate(d.date)) : 'Date not set'}</p>
        <dl class="pd-dl pd-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
      </div>
    </header>
    <section class="pd-where">
      <div><p class="pd-label">Unit base</p><p class="pd-big">${val(d.location)}</p></div>
      <div><p class="pd-label">Nearest hospital</p><p class="pd-big">${val(d.hospital)}</p></div>
    </section>
    ${d.notes ? `<section class="pd-box"><p class="pd-label">Notes for the unit</p><p class="pd-pre">${esc(d.notes)}</p></section>` : ''}
    <section class="pd-sec">
      <h2 class="pd-h">Shooting schedule<span>${plural(scenes.length, 'scene', 'scenes')}${totalPages ? `, ${C.formatPages(totalPages)} pages` : ''}</span></h2>
      ${scenes.length ? `<table class="pd-table pd-scenes">
        <colgroup><col class="c-time"><col class="c-sc"><col><col class="c-ie"><col class="c-dn"><col class="c-pg"><col class="c-cast"><col class="c-loc"></colgroup>
        <thead><tr><th>Time</th><th>Sc.</th><th>Set and description</th><th>I/E</th><th>D/N</th><th>Pages</th><th>Cast</th><th>Location</th></tr></thead>
        <tbody>${sceneRows}</tbody>
        ${totalPages ? `<tfoot><tr><td colspan="5">Total pages</td><td class="pd-t">${C.formatPages(totalPages)}</td><td colspan="2"></td></tr></tfoot>` : ''}
      </table>` : '<p class="pd-empty">No scenes on this sheet yet.</p>'}
    </section>
    <section class="pd-sec">
      <h2 class="pd-h">Cast<span>${plural(st.cast.length, 'artist', 'artists')}</span></h2>
      ${st.cast.length ? `<table class="pd-table pd-cast">
        <colgroup><col class="c-id"><col><col><col class="c-t"><col class="c-t"><col class="c-t"><col class="c-scs"></colgroup>
        <thead><tr><th>#</th><th>Artist</th><th>Character</th><th>Call</th><th>H/MU</th><th>On set</th><th>Scenes</th></tr></thead>
        <tbody>${castRows}</tbody>
      </table>` : '<p class="pd-empty">No cast on this sheet yet.</p>'}
    </section>
    ${sceneNotes.length ? `<section class="pd-sec">
      <h2 class="pd-h">Department notes</h2>
      <table class="pd-table pd-notes"><colgroup><col class="c-sc"><col></colgroup><thead><tr><th>Sc.</th><th>Props, costume, art, safety</th></tr></thead>
      <tbody>${sceneNotes.map(x => `<tr><td class="pd-num"><strong>${esc(x.number)}</strong></td><td>${esc(x.notes)}</td></tr>`).join('')}</tbody></table>
    </section>` : ''}
    <footer class="pd-foot"><span>${t.main ? esc(t.main) + ', ' : ''}${d.dayNumber ? `Day ${esc(d.dayNumber)} call sheet` : 'Call sheet'}</span><span>Printed ${esc(C.formatStamp(new Date().toISOString()))} with Evide</span></footer>
  </article>`;
}

function printSheet() {
  const st = route.name === 'shared' && shared?.state ? shared.state : state;
  const root = $('#print-root');
  root.innerHTML = printDoc(st);
  const prevTitle = document.title;
  const t = C.splitTitle(st.day.title);
  document.title = [t.sub || t.main || 'Call sheet', st.day.dayNumber ? `Day ${st.day.dayNumber}` : '', st.day.date].filter(Boolean).join(' ').replace(/[\\/:*?"<>|]+/g, '-');
  window.print();
  setTimeout(() => { document.title = prevTitle; }, 0);
}
window.addEventListener('afterprint', () => { $('#print-root').innerHTML = ''; });

function hasData() {
  const d = state.day;
  return !!(d.title || d.date || d.location || d.generalCall || d.notes || state.scenes.length || state.cast.length);
}

async function saveSharedCopy() {
  if (!shared?.state) return;
  pendingDemo = false;
  await newSheet({ copy: shared.state, message: 'Saved as a new sheet. You can edit it now.' });
}

/* ============ toasts ============ */
// Only the latest change can be undone: an older Undo would wipe out everything made after it.
function dismissUndoToasts() {
  for (const el of $$('#toasts .toast.has-undo')) el._remove ? el._remove() : el.remove();
}

function toast(message, { actionLabel = null, onAction = null, tone = '', timeout = 5200 } = {}) {
  const host = $('#toasts');
  if (actionLabel) dismissUndoToasts();
  while (host.children.length >= 3) host.firstElementChild.remove();
  const el = document.createElement('div');
  el.className = `toast ${tone ? 'toast-' + tone : ''} ${actionLabel ? 'has-undo' : ''}`;
  el.setAttribute('role', tone === 'danger' ? 'alert' : 'status');
  el.innerHTML = `<span class="toast-msg">${esc(message)}</span>${actionLabel ? `<button type="button" class="toast-act">${actionLabel === 'Undo' ? icon('undo-2', 16) : ''}<span>${esc(actionLabel)}</span></button>` : ''}`;
  host.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  let timer;
  const remove = () => { clearTimeout(timer); el.classList.remove('in', 'has-undo'); el.classList.add('out'); setTimeout(() => el.remove(), reduceMotion() ? 0 : 240); };
  el._remove = remove;
  timer = setTimeout(remove, timeout);
  el.addEventListener('mouseenter', () => clearTimeout(timer));
  el.addEventListener('mouseleave', () => { timer = setTimeout(remove, 2000); });
  if (actionLabel) $('.toast-act', el).addEventListener('click', () => { remove(); onAction && onAction(); });
  return remove;
}

/* ============ global events ============ */
document.addEventListener('click', e => {
  const a = e.target.closest('[data-action]');
  const close = e.target.closest('[data-close]');
  if (close && dlg().contains(close)) { e.preventDefault(); closeSheet(); return; }
  const focusLink = e.target.closest('a[data-focus]');
  if (focusLink) {
    e.preventDefault();
    const field = focusLink.dataset.focus;
    go('day');
    requestAnimationFrame(() => { const el = $('#f-' + field); if (el) { el.focus(); el.scrollIntoView({ block: 'center', behavior: reduceMotion() ? 'auto' : 'smooth' }); } });
    return;
  }
  if (!a) return;
  const act = a.dataset.action;
  const id = a.dataset.id;
  switch (act) {
    case 'add-scene': openSceneForm(); break;
    case 'edit-scene': openSceneForm(id); break;
    case 'add-cast': openCastForm(); break;
    case 'edit-cast': openCastForm(id); break;
    case 'paste': openPaste(); break;
    case 'share': openShare(); break;
    case 'print': printSheet(); break;
    case 'trash-sheet': deleteSheet(id); break;
    case 'trash-open': deleteSheet(lib.activeId, { fromOpen: true }); break;
    case 'restore-sheet': restoreFromTrash(id); break;
    case 'purge-sheet': purgeFromTrash(id); break;
    case 'empty-trash': emptyTrashNow(); break;
    case 'go-sheets': go('sheets'); break;
    case 'demo': newSheet({ demo: true, message: 'Demo sheet added' }); break;
    case 'save-copy': saveSharedCopy(); break;
    case 'new-sheet': newSheet(); break;
    case 'open-sheet': if (!a.closest('.is-dragging-card')) openSheetById(id); break;
    case 'sheet-menu': openSheetMenu(id); break;
    case 'clear-search': ui.sheetQuery = ''; saveUi(); renderMain(); break;
    case 'color': setSheetColor(a.dataset.hex); break;
    case 'person': {
      const list = $('#main [data-flip]');
      const rects = list ? captureRects(list) : null;
      personId = id || null;
      renderMain();
      const after = $('#main [data-flip]');
      if (after && rects) playFlip(after, rects, null);
      break;
    }
    case 'view': {
      if (ui.view === a.dataset.view) break;
      const prevX = ui.view === 'grid' ? 1 : 0;
      ui.view = a.dataset.view;
      saveUi();
      renderMain();
      const thumb = $('#main .seg-thumb');
      if (thumb && !reduceMotion()) {
        thumb.style.transition = 'none';
        thumb.style.setProperty('--x', prevX);
        void thumb.offsetWidth;
        thumb.style.transition = '';
        thumb.style.setProperty('--x', ui.view === 'grid' ? 1 : 0);
      }
      const body = $('#main .grid, #main .schedule');
      if (body && !reduceMotion()) body.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: EASE });
      if (ui.view === 'grid') $$('#main .ge').forEach((el, i) => !reduceMotion() && el.animate([{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'none' }], { duration: 300, delay: i * 30, easing: EASE, fill: 'backwards' }));
      break;
    }
  }
});

// Backdrop click closes the dialog.
document.addEventListener('pointerdown', e => {
  const d = dlg();
  if (!d.open || e.target !== d) return;
  const r = $('.sh', d)?.getBoundingClientRect();
  if (r && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) closeSheet();
});

// Press feedback for every button-like control.
document.addEventListener('pointerdown', e => {
  const b = e.target.closest('.btn, .icon-btn, .chip, .tab, .share-opt, .menu-item, .send, #fab');
  if (b) b.classList.add('is-pressed');
});
['pointerup', 'pointercancel', 'pointerleave'].forEach(t => document.addEventListener(t, () => $$('.is-pressed').forEach(x => x.classList.remove('is-pressed')), true));

window.addEventListener('hashchange', onRoute);
window.addEventListener('pagehide', flushSave);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });
window.addEventListener('storage', e => {
  if (e.key !== C.LIBRARY_KEY) return;
  const next = C.loadLibrary(store);
  if (next.status !== 'ok' && next.status !== 'cleared') return;
  const keep = lib.activeId;
  lib = next.lib;
  if (lib.sheets.some(x => x.id === keep)) lib.activeId = keep;
  state = C.activeSheet(lib)?.state || C.emptyState();
  renderAll();
  toast('Updated from another tab');
});
/* press and hold (or right-click) a call sheet for its options: open, next day, duplicate, delete */
let holdTimer = 0;
let holdStart = null;
let holdFired = false;
const menuTarget = el => el && el.closest('[data-menu-id], #sidebar .side-sheet[data-id]');
document.addEventListener('contextmenu', e => {
  const c = menuTarget(e.target);
  const id = c && (c.dataset.menuId || c.dataset.id);
  if (!id || route.name === 'shared') return;
  e.preventDefault();
  if (!dlg().open) openSheetMenu(id);
});
document.addEventListener('pointerdown', e => {
  if (e.pointerType !== 'touch') return;
  const c = menuTarget(e.target);
  const id = c && (c.dataset.menuId || c.dataset.id);
  if (!id || e.target.closest('.sl-del')) return;
  holdFired = false;
  holdStart = { x: e.clientX, y: e.clientY };
  clearTimeout(holdTimer);
  holdTimer = setTimeout(() => {
    holdStart = null;
    if (dlg().open) return;
    holdFired = true;
    try { navigator.vibrate && navigator.vibrate(10); } catch { /* ignore */ }
    openSheetMenu(id);
  }, 550);
});
document.addEventListener('pointermove', e => {
  if (holdStart && Math.hypot(e.clientX - holdStart.x, e.clientY - holdStart.y) > 8) { clearTimeout(holdTimer); holdStart = null; }
}, { passive: true });
['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, () => { clearTimeout(holdTimer); holdStart = null; }));
// The tap that ends a hold must not also open the sheet.
document.addEventListener('click', e => {
  if (!holdFired) return;
  holdFired = false;
  if (menuTarget(e.target)) { e.preventDefault(); e.stopPropagation(); }
}, true);

let lastWide = isWide();
let lastPane = hasPreviewPane();
window.addEventListener('resize', () => {
  const w = isWide(), p = hasPreviewPane();
  if (w !== lastWide || p !== lastPane) { lastWide = w; lastPane = p; renderFab(); }
});

/* ============ boot ============ */
function boot() {
  dlg().addEventListener('cancel', e => { e.preventDefault(); closeSheet(); });
  initCardPhysics();
  // First visit: open with the Minnal Murali demo day already filled in.
  // Someone opening a shared link sees that sheet; their own Evide gets the demo when they go to it.
  if (loaded.status === 'empty') pendingDemo = true;
  if (loaded.status === 'migrated') writeLibrary({ touch: false });
  // Once per browser: if the filled Minnal Murali sample was deleted (before Trash existed, or since), it comes back.
  let sampleBack = { action: 'none' };
  try {
    if (!store.getItem(C.SAMPLE_FLAG_KEY)) {
      if (['ok', 'cleared', 'migrated'].includes(loaded.status)) {
        sampleBack = C.bringSampleBack(lib);
        if (sampleBack.action !== 'none') {
          state = C.activeSheet(lib)?.state || state;
          C.saveLibrary(store, lib);
        }
      }
      store.setItem(C.SAMPLE_FLAG_KEY, '1');
    }
  } catch { /* storage blocked: nothing to bring back */ }
  if (pendingDemo && !location.hash.startsWith('#/s/')) useDemoOnce();
  if (!location.hash) history.replaceState(null, '', '#/' + homeRoute());
  route = { name: '' };
  onRoute().then(() => {
    document.documentElement.classList.add('is-ready');
    playIntro({ onReveal: () => cascade($('#main'), { start: 160 }) });
    if (loaded.status === 'corrupt') toast('Saved data couldn’t be read, so a blank sheet was started. The old data is kept as a backup in this browser.', { tone: 'danger', timeout: 9000 });
    if (!persistent) toast('This browser blocks storage. Your sheet lasts until you close the tab.', { tone: 'danger', timeout: 8000 });
    if (sampleBack.action !== 'none') {
      const id = sampleBack.id;
      toast(sampleBack.action === 'restored' ? 'Minnal Murali is back from Trash' : 'The filled Minnal Murali sheet is back in your call sheets',
        lib.activeId === id ? { timeout: 6000 } : { timeout: 8000, actionLabel: 'Open', onAction: () => openSheetById(id) });
    }
  });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
