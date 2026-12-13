import * as C from './core.js';
import { icon } from './icons.js';
import { CONFIG } from './config.js';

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
let loaded = C.loadState(store);
let state = loaded.state;
let ui = (() => { try { return { view: 'list', ...JSON.parse(store.getItem(UI_KEY) || '{}') }; } catch { return { view: 'list' }; } })();
const AI_STORE = 'evide:ai';
let aiConf = (() => { try { return { key: '', model: C.AI_DEFAULT_MODEL, ...JSON.parse(store.getItem(AI_STORE) || '{}') }; } catch { return { key: '', model: C.AI_DEFAULT_MODEL }; } })();
if (!C.AI_MODELS.some(m => m.id === aiConf.model)) aiConf.model = C.AI_DEFAULT_MODEL;
const aiEndpoint = () => (CONFIG.aiProxy ? CONFIG.aiProxy.replace(/\/+$/, '') : C.AI_ENDPOINT);
const aiReady = () => !!CONFIG.aiProxy || !!aiConf.key;
function saveAi() { try { store.setItem(AI_STORE, JSON.stringify(aiConf)); } catch { /* ignore */ } }
let route = { name: 'day' };
let personId = null;
let shared = null;
let saveTimer = null;
let lastSaved = null;
let saveFailed = false;
let sheetIntroPlayed = false;
let tabChanged = false;

const NAV = [
  { id: 'day', label: 'Day', ml: 'ദിവസം', icon: 'calendar' },
  { id: 'scenes', label: 'Scenes', ml: 'സീനുകൾ', icon: 'clapperboard', count: () => state.scenes.length },
  { id: 'cast', label: 'Cast', ml: 'അഭിനേതാക്കൾ', icon: 'users-round', count: () => state.cast.length },
  { id: 'sheet', label: 'Call sheet', short: 'Sheet', ml: 'കോൾ ഷീറ്റ്', icon: 'scroll-text' }
];
const ROUTE_NAMES = NAV.map(n => n.id);

function saveUi() { try { store.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* ignore */ } }

function persist(debounce = false) {
  clearTimeout(saveTimer);
  const run = () => {
    saveTimer = null;
    const ok = C.saveState(store, state);
    saveFailed = !ok;
    lastSaved = new Date();
    renderSaveStatus(true);
    if (!ok) toast('Couldn’t save on this device. Storage may be full or blocked.', { tone: 'danger' });
  };
  if (debounce) saveTimer = setTimeout(run, 350); else run();
}
function flushSave() { if (saveTimer) { clearTimeout(saveTimer); C.saveState(store, state); saveTimer = null; } }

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
  return { name: ROUTE_NAMES.includes(n) ? n : (C.dayIsReady(state.day) ? 'sheet' : 'day') };
}

function go(name) {
  if (location.hash === '#/' + name) onRoute();
  else location.hash = '#/' + name;
}

async function onRoute() {
  const prev = route;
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

/* ============ render: chrome ============ */
function renderAll() {
  const isShared = route.name === 'shared';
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
  const base = route.name === 'shared' ? 'Shared call sheet' : (NAV.find(n => n.id === route.name)?.label || 'Evide');
  return `${t ? t + ' · ' : ''}${base} · Evide`;
}

function prodMeta(st = state) {
  const parts = [];
  if (st.day.dayNumber) parts.push(`Day ${st.day.dayNumber}`);
  if (st.day.date) parts.push(C.formatDate(st.day.date, 'short'));
  return parts.join(', ') || 'Set the shoot day';
}

function brandHTML() {
  return `<a class="brand" href="#/sheet" aria-label="Evide home">
    <img class="brand-logo" src="assets/img/logo-64.png" srcset="assets/img/logo-64.png 1x, assets/img/logo-192.png 3x" alt="" width="36" height="36">
    <span class="brand-text"><span class="wm">evide</span><span class="tag" lang="ml">എവിടെ, എപ്പോൾ</span></span>
  </a>`;
}

function renderChrome() {
  const isShared = route.name === 'shared';
  const t = C.splitTitle(state.day.title);
  $('#sidebar').innerHTML = isShared ? '' : `
    ${brandHTML()}
    <a class="prod" href="#/day">
      <span class="prod-title ${t.main ? '' : 'is-empty'}">${t.main ? esc(t.main) : 'Untitled production'}</span>
      <span class="prod-meta">${esc(prodMeta())}</span>
    </a>
    <nav class="side-nav" aria-label="Sections">
      ${NAV.map(n => `<a href="#/${n.id}" class="nav-item ${route.name === n.id ? 'is-active' : ''}" ${route.name === n.id ? 'aria-current="page"' : ''}>
        ${icon(n.icon, 18)}<span class="nav-label">${n.label}</span>${n.count ? `<span class="count">${n.count()}</span>` : ''}</a>`).join('')}
    </nav>
    <hr class="side-rule">
    <div class="side-actions">
      <button type="button" class="nav-item" data-action="paste">${icon('clipboard-paste', 18)}<span class="nav-label">Paste scene list</span></button>
      <button type="button" class="nav-item" data-action="share">${icon('share-2', 18)}<span class="nav-label">Share sheet</span></button>
      <button type="button" class="nav-item" data-action="print">${icon('printer', 18)}<span class="nav-label">Print or save PDF</span></button>
      <button type="button" class="nav-item" data-action="more">${icon('ellipsis', 18)}<span class="nav-label">More</span></button>
    </div>
    <div class="side-foot" id="save-status-side"></div>`;

  $('#topbar').innerHTML = isShared ? `
    ${brandHTML()}
    <span class="topbar-title">Shared call sheet</span>
    <button type="button" class="icon-btn" data-action="print" aria-label="Print or save PDF">${icon('printer', 20)}</button>` : `
    ${brandHTML()}
    <span class="topbar-spacer"></span>
    <span class="save-pill" id="save-status-top" aria-live="polite"></span>
    <button type="button" class="icon-btn" data-action="share" aria-label="Share call sheet">${icon('share-2', 20)}</button>
    <button type="button" class="icon-btn" data-action="more" aria-label="More options">${icon('ellipsis', 20)}</button>`;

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
  if (side) side.innerHTML = `<span class="save ${cls} ${pulse ? 'pulse' : ''}">${icon(ic, 16)}<span>${text}</span></span>`;
  if (top) {
    top.className = `save-pill ${cls} ${pulse ? 'show' : ''}`;
    top.innerHTML = pulse ? `${icon(ic, 14)}<span>${cls === 'ok' ? 'Saved' : 'Not saved'}</span>` : '';
    if (pulse) { clearTimeout(top._t); top._t = setTimeout(() => top.classList.remove('show'), 1600); }
  }
}

/* ============ render: main views ============ */
function vhead(title, ml, sub, actions = '') {
  return `<header class="vh">
    <div class="vh-text"><h1 class="vh-title">${title}</h1><p class="vh-sub"><span lang="ml">${ml}</span>${sub ? `<span class="vh-sep">, </span>${sub}` : ''}</p></div>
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
  main.innerHTML = html;
  main.dataset.view = v;
  if (v === 'day') bindDay();
  if ((v === 'sheet' || v === 'shared') && !sheetIntroPlayed) { playSheetIntro(main); sheetIntroPlayed = true; }
  renderFab();
}

function renderFab() {
  const fab = $('#fab');
  const map = { scenes: ['Add scene', 'add-scene'], cast: ['Add cast', 'add-cast'] };
  const conf = map[route.name];
  if (!conf || isWide()) { fab.hidden = true; fab.innerHTML = ''; return; }
  fab.hidden = false;
  fab.dataset.action = conf[1];
  fab.innerHTML = `${icon('plus', 20)}<span>${conf[0]}</span>`;
}

/* ---------- Day ---------- */
const DAY_FIELDS = [
  { key: 'title', label: 'Production title', icon: 'clapperboard', type: 'text', placeholder: 'മിന്നൽ മുരളി (Minnal Murali)', hint: 'Add an English name in brackets to show it underneath.', max: 120, auto: 'off' },
  { key: 'company', label: 'Production company', icon: 'building-2', type: 'text', placeholder: 'Weekend Blockbusters', max: 120 },
  { key: 'director', label: 'Director', icon: 'megaphone', type: 'text', placeholder: 'Basil Joseph', max: 120 },
  { key: 'dayNumber', label: 'Shooting day', icon: 'list', type: 'text', placeholder: '04', hint: 'Day number in the schedule.', max: 8, mode: 'numeric', short: true },
  { key: 'date', label: 'Date', icon: 'calendar', type: 'date', required: true },
  { key: 'location', label: 'Base location', icon: 'map-pin', type: 'text', placeholder: 'Ollur, Thrissur', hint: 'Where the unit reports.', required: true, max: 160 },
  { key: 'generalCall', label: 'General call', icon: 'clock-3', type: 'time', required: true, hint: 'When the crew reports.' },
  { key: 'wrapTime', label: 'Expected wrap', icon: 'flag-triangle-right', type: 'time', hint: 'Optional pack-up time.' },
  { key: 'notes', label: 'Notes for the unit', icon: 'notebook-pen', type: 'textarea', placeholder: 'Report to the indicated set. Follow costume continuity notes.', max: 2000 }
];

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

function viewDay() {
  const d = state.day;
  const isEmpty = !d.title && !d.date && !d.location && !d.generalCall && !state.scenes.length && !state.cast.length;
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
    ${vhead('Shoot day', 'ദിവസം', 'what the whole unit needs first')}
    ${isEmpty ? `<section class="callout">
      <span class="callout-ic" aria-hidden="true">${icon('clapperboard', 22)}</span>
      <div><p class="callout-title">New here?</p><p>Fill in the day below, or load a sample day for <span lang="ml">മിന്നൽ മുരളി</span> (Minnal Murali) to see a finished sheet.</p></div>
      ${btn('Load demo day', 'clapperboard', 'data-action="demo"')}
    </section>` : ''}
    ${readinessHTML()}
    <form class="props" id="day-form" novalidate autocomplete="off">${DAY_FIELDS.map(field).join('')}</form>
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
    if (el.name === 'generalCall' || el.name === 'wrapTime') {
      const wb = $('.prop[data-field="wrapTime"]', form);
      if (wb && wb.classList.contains('has-error') && !err.wrapTime) setFieldError(wb, '');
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
}

function setFieldError(box, msg) {
  if (!box) return;
  box.classList.toggle('has-error', !!msg);
  const err = $('.err', box);
  if (err) err.textContent = msg;
  const input = $('input, textarea', box);
  if (input) input.setAttribute('aria-invalid', msg ? 'true' : 'false');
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
    return `<div class="view">${vhead('Scenes', 'സീനുകൾ', 'sorted by shooting time', actions)}
      ${emptyState('clapperboard', 'No scenes yet', 'Add the scenes you are shooting today, or paste them from your one-line order.', btn('Add scene', 'plus', 'data-action="add-scene"', 'primary') + btn('Paste list', 'clipboard-paste', 'data-action="paste"'))}</div>`;
  }
  return `<div class="view">${vhead('Scenes', 'സീനുകൾ', 'sorted by shooting time', actions)}
    <ol class="cards" data-flip aria-label="Scenes in shooting order">
      ${scenes.map(s => {
        const cast = C.castNames(state, s.castIds);
        return `<li data-key="${esc(s.id)}"><button type="button" class="card sc-card" data-action="edit-scene" data-id="${esc(s.id)}" aria-label="Edit scene ${esc(s.number)} at ${t12(s.time)}">
          <span class="sc-top"><span class="badge badge-scene">Scene ${esc(s.number)}</span>${sceneTags(s) ? `<span class="tags">${sceneTags(s)}</span>` : ''}<span class="sc-time">${icon('clock-3', 16)}${t12(s.time)}</span></span>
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
    return `<div class="view">${vhead('Cast', 'അഭിനേതാക്കൾ', 'sorted by call time', actions)}
      ${emptyState('users-round', 'No cast yet', 'Add each artist with the character they play and when they report.', btn('Add cast', 'plus', 'data-action="add-cast"', 'primary'))}</div>`;
  }
  return `<div class="view">${vhead('Cast', 'അഭിനേതാക്കൾ', 'sorted by call time', actions)}
    <ol class="cards" data-flip aria-label="Cast in call order">
      ${cast.map(c => {
        const scenes = C.scenesForCast(state, c.id);
        return `<li data-key="${esc(c.id)}"><button type="button" class="card cast-card" data-action="edit-cast" data-id="${esc(c.id)}" aria-label="Edit ${esc(c.name)}, call ${t12(c.callTime)}">
          <span class="cast-row">${avatar(c, 44)}
            <span class="cast-text"><span class="cast-name">${esc(c.name)}</span><span class="cast-char">as ${esc(c.character)}</span></span>
            <span class="cast-call"><span class="cast-time">${t12(c.callTime)}</span><span class="cast-call-label">Call time</span></span>
          </span>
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
    <span class="hero-hand" aria-hidden="true"></span>
    <p class="hero-kicker">${kicker}</p>
    <h${mode === 'own' || mode === 'shared' ? 1 : 2} class="hero-title" id="hero-title-${mode}">${t.main ? esc(t.main) : 'Untitled production'}</h${mode === 'own' || mode === 'shared' ? 1 : 2}>
    ${t.sub ? `<p class="hero-sub">${esc(t.sub)}</p>` : ''}
    ${heroCredit(d) ? `<p class="hero-credit">${esc(heroCredit(d))}</p>` : ''}
    <p class="hero-date">${icon('calendar', 15)}${d.date ? esc(C.formatDate(d.date)) : missing('Add the shoot date', 'date')}</p>
    <div class="hero-rule"></div>
    <div class="hero-ww">
      <div class="ww"><p class="ww-label"><span lang="ml">എവിടെ</span> Where</p><p class="ww-value">${d.location ? esc(d.location) : missing('Add a location', 'location')}</p><p class="ww-sub">Unit base</p></div>
      <div class="ww"><p class="ww-label"><span lang="ml">എപ്പോൾ</span> When</p><p class="ww-time">${call ? `${call.time}<small>${call.period}</small>` : missing('Set call time', 'generalCall')}</p><p class="ww-sub">General crew call</p></div>
    </div>
    <ul class="hero-stats" aria-label="Day summary">
      ${d.wrapTime ? `<li>${icon('flag-triangle-right', 15)}Wrap ${t12(d.wrapTime)}</li>` : ''}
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
  if (ev.kind === 'wrap') { kind = 'Pack-up'; title = 'Expected wrap'; meta = '<span>End of shooting day</span>'; }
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
    if (ev.kind === 'wrap') return 'Wrap';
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

function playSheetIntro(root) {
  if (reduceMotion()) return;
  const hand = $('.hero-hand', root);
  if (hand) hand.classList.add('reach');
  const parts = $$('.hero-kicker, .hero-title, .hero-sub, .hero-date, .hero-ww .ww, .hero-stats li', root);
  parts.forEach((el, i) => el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 520, delay: 120 + i * 45, easing: EASE, fill: 'backwards' }));
  $$('.schedule > li, .ge', root).forEach((el, i) => el.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: 360 + Math.min(i, 10) * 40, easing: EASE, fill: 'backwards' }));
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
  const s = existing || { number: '', description: '', time: '', setting: '', storyTime: '', location: '', duration: null, castIds: [], notes: '' };
  const hasMore = !!(s.setting || s.storyTime || s.location || s.duration || s.castIds.length || s.notes);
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
          <div class="row-2 row-loc">
            ${fieldHTML({ name: 'location', label: 'Set or location', value: s.location, placeholder: 'Location A, Ollur', max: 160, ic: 'map-pin' })}
            ${fieldHTML({ name: 'duration', label: 'Minutes', type: 'text', value: s.duration ? String(s.duration) : '', placeholder: '60', mode: 'numeric', max: 3, cls: 'is-narrow' })}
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
          castIds: [...selected]
        };
        const errs = C.validateScene(draft);
        if (errs.duration) $('details.more', form).open = true;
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
  const c = existing || { name: '', character: '', callTime: '' };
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
        const draft = { name: C.trimmed(fd.get('name'), 120), character: C.trimmed(fd.get('character'), 120), callTime: fd.get('callTime') || '' };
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

const readerSub = r => r === 'ai'
  ? 'Groq AI reads numbers, times, sets and characters. Nothing is added until you confirm.'
  : 'The built-in reader picks out scene numbers and times. Nothing is added until you confirm.';

function currentReader() {
  if (ui.reader === 'rule') return 'rule';
  return aiReady() ? 'ai' : 'rule';
}

const skippedRow = r => r.source === 'ai' && /^Not a scene/.test((r.issues || [])[0] || '');

function resultRowHTML(r, i) {
  const dupe = r.number && state.scenes.find(s => s.number.toUpperCase() === r.number);
  const cast = C.castNames(state, r.castIds || []);
  const tags = [r.setting, r.storyTime].filter(Boolean).join(' / ');
  const extra = [
    r.location ? `<span class="res-m">${icon('map-pin', 14)}<span>${esc(r.location)}</span></span>` : '',
    cast.length ? `<span class="res-m">${icon('users-round', 14)}<span>${cast.map(c => esc(charShort(c))).join(', ')}</span></span>` : ''
  ].join('');
  return `<li class="res ${r.ok ? 'ok' : 'bad'}">
    <label class="res-row">
      ${r.ok ? `<input type="checkbox" data-pick="${i}" checked aria-label="Add scene ${esc(r.number)}">` : `<span class="res-ic">${icon('triangle-alert', 18)}</span>`}
      <span class="res-text">
        <span class="res-head">${skippedRow(r) ? 'Skipped' : `${r.number ? `Scene ${esc(r.number)}` : 'No scene number'}${r.time ? `, ${t12(r.time)}` : ''}${tags ? `<span class="tags">${tags}</span>` : ''}`}</span>
        <span class="res-desc">${esc(r.description || r.line)}</span>
        ${extra ? `<span class="res-meta">${extra}</span>` : ''}
        ${r.unknownCast && r.unknownCast.length ? `<span class="res-note">Not in your cast yet: ${r.unknownCast.map(esc).join(', ')}</span>` : ''}
        ${r.ok ? '' : `<span class="res-issue">${esc(r.issues.join('. '))}.${skippedRow(r) ? '' : ' Fix the line and send it again, or add it by hand.'}</span>`}
        ${r.ok && dupe ? `<span class="res-note">Scene ${esc(dupe.number)} is already on the sheet. Adding makes a second entry.</span>` : ''}
      </span>
    </label></li>`;
}

function openPaste({ draft = '' } = {}) {
  let parsed = [];
  let ctrl = null;
  const reader = currentReader();
  const header = `<header class="sh-head chat-head">
      <button type="button" class="icon-btn icon-btn-on-dark" data-close aria-label="Close">${icon('x', 22)}</button>
      <span class="chat-avatar" aria-hidden="true">${icon(reader === 'ai' ? 'sparkles' : 'clipboard-paste', 20)}</span>
      <div class="sh-titles"><h2 class="sh-title" id="sheet-title">Paste a scene list</h2><p class="sh-sub" id="reader-sub">${readerSub(reader)}</p></div>
    </header>`;
  openSheet({
    cls: 'sheet-chat', header,
    onClose: () => { if (ctrl) ctrl.abort(); },
    body: `<div class="chat" id="chat" aria-live="polite">
        <p class="chat-day"><span>Today</span></p>
        <div class="bubble in"><p>Paste your one-line order, one scene per line, in Malayalam, English or Manglish. Times can sit anywhere in the line, like <strong>8:30 AM</strong>, <strong>2 PM</strong> or <strong>14:00</strong>.</p>
          <button type="button" class="link-btn" data-example>${icon('clipboard-paste', 16)}<span>Use an example list</span></button></div>
      </div>`,
    footer: `<div class="reader-row">
        <span class="reader-label" id="reader-label">Read with</span>
        <div class="seg seg-mini" role="radiogroup" aria-labelledby="reader-label">
          <span class="seg-thumb" style="--x:${reader === 'ai' ? 0 : 1}"></span>
          <button type="button" role="radio" class="seg-btn ${reader === 'ai' ? 'is-on' : ''}" aria-checked="${reader === 'ai'}" data-reader="ai">${icon('sparkles', 15)}<span>AI (Groq)</span></button>
          <button type="button" role="radio" class="seg-btn ${reader === 'rule' ? 'is-on' : ''}" aria-checked="${reader === 'rule'}" data-reader="rule"><span>Built-in</span></button>
        </div>
        <button type="button" class="link-btn reader-setup" data-ai-settings>${icon('key-round', 15)}<span>${aiReady() ? 'AI settings' : 'Set up AI'}</span></button>
      </div>
      <div class="chat-actions"><button type="button" class="btn btn-primary btn-block" data-add disabled>${icon('plus', 18)}<span>Add scenes</span></button></div>
      <div class="composer">
        <label class="sr-only" for="paste-input">Scene list</label>
        <textarea id="paste-input" rows="1" placeholder="Paste or type, one scene per line" data-autofocus>${esc(draft)}</textarea>
        <button type="button" class="send" data-send aria-label="Read the list">${icon('send-horizontal', 20)}</button>
      </div>`,
    onMount: sh => {
      const ta = $('#paste-input', sh);
      const chat = $('#chat', sh);
      const addBtn = $('[data-add]', sh);
      const sendBtn = $('[data-send]', sh);
      const body = () => $('.sh-body', sh);
      const scrollDown = () => requestAnimationFrame(() => body().scrollTo({ top: body().scrollHeight, behavior: reduceMotion() ? 'auto' : 'smooth' }));
      const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 150) + 'px'; };
      ta.addEventListener('input', grow);
      grow();
      const pop = (el, delay = 0) => { if (!reduceMotion()) el.animate([{ opacity: 0, transform: 'translateY(12px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 300, delay, easing: EASE, fill: 'backwards' }); };
      const bubble = (cls, html) => { const el = document.createElement('div'); el.className = `bubble ${cls}`; el.innerHTML = html; chat.appendChild(el); return el; };
      const updateAdd = () => {
        const n = $$('[data-pick]:checked', chat).length;
        addBtn.disabled = n === 0;
        $('span', addBtn).textContent = n ? `Add ${plural(n, 'scene', 'scenes')}` : 'Add scenes';
      };
      const setReader = r => {
        ui.reader = r; saveUi();
        $$('[data-reader]', sh).forEach(b => { const on = b.dataset.reader === r; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on); });
        $('.seg-mini .seg-thumb', sh).style.setProperty('--x', r === 'ai' ? 0 : 1);
        $('#reader-sub', sh).textContent = readerSub(r);
        $('.chat-avatar', sh).innerHTML = icon(r === 'ai' ? 'sparkles' : 'clipboard-paste', 20);
      };
      sh.addEventListener('click', e => {
        const b = e.target.closest('[data-reader]');
        if (!b) return;
        if (b.dataset.reader === 'ai' && !aiReady()) { openAiSettings({ returnTo: () => openPaste({ draft: ta.value }) }); return; }
        setReader(b.dataset.reader);
      });
      $('[data-ai-settings]', sh).addEventListener('click', () => openAiSettings({ returnTo: () => openPaste({ draft: ta.value }) }));
      const showResults = (rows, meta, notice) => {
        parsed = rows;
        if (notice) pop(bubble('in notice', `<p>${icon('triangle-alert', 16)}<span>${esc(notice)}</span></p>`));
        const ready = rows.filter(r => r.ok).length;
        const res = bubble('in result', `<p class="res-title">${rows.length ? `Found ${plural(rows.length, 'line', 'lines')}. ${ready === rows.length ? (ready === 1 ? 'It is' : 'All are') + ' ready to add.' : `${ready} ${ready === 1 ? 'is' : 'are'} ready to add.`}` : 'No lines found.'}</p>
          <ul class="res-list">${rows.map(resultRowHTML).join('')}</ul>
          <span class="bubble-meta res-by">${icon(meta.ai ? 'sparkles' : 'clipboard-paste', 13)}<span>${esc(meta.text)}</span></span>`);
        pop(res, 80);
        updateAdd();
        scrollDown();
      };
      const send = async () => {
        const text = ta.value.trim();
        if (!text || sendBtn.disabled) { ta.focus(); return; }
        const r = currentReader();
        $$('.bubble.result, .bubble.out, .bubble.notice, .bubble.typing', chat).forEach(b => b.remove());
        parsed = []; updateAdd();
        const now = C.formatTime12(C.fromMinutes(new Date().getHours() * 60 + new Date().getMinutes()));
        pop(bubble('out', `<p class="pre">${esc(text)}</p><span class="bubble-meta">${now}${icon('check', 14)}</span>`));
        ta.value = ''; grow();
        const rule = () => C.parseSceneList(text).map(x => ({ ...x, castIds: [], unknownCast: [], location: '', source: 'rule' }));
        if (r !== 'ai') { showResults(rule(), { text: 'Read by the built-in reader', ai: false }); return; }
        const typing = bubble('in typing', `<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span>Reading with Groq…</span>`);
        pop(typing);
        scrollDown();
        sendBtn.disabled = true;
        ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 30000);
        const t0 = performance.now();
        try {
          const res = await C.requestAiScenes({ text, cast: state.cast, key: aiConf.key, model: aiConf.model, endpoint: aiEndpoint(), signal: ctrl.signal });
          if (!sh.isConnected) return;
          typing.remove();
          showResults(res.rows, { text: `Read by Groq, ${res.model.split('/').pop()}, ${((performance.now() - t0) / 1000).toFixed(1)} s. Times are kept only when written in the line.`, ai: true });
        } catch (err) {
          if (!sh.isConnected) return;
          typing.remove();
          showResults(rule(), { text: 'Read by the built-in reader', ai: false }, `${C.aiErrorMessage(err)} The built-in reader was used instead.`);
        } finally {
          clearTimeout(timer);
          ctrl = null;
          if (sh.isConnected) sendBtn.disabled = false;
        }
      };
      sendBtn.addEventListener('click', send);
      ta.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); send(); } });
      chat.addEventListener('change', e => { if (e.target.matches('[data-pick]')) updateAdd(); });
      $('[data-example]', sh).addEventListener('click', () => { ta.value = EXAMPLE; grow(); ta.focus(); });
      addBtn.addEventListener('click', () => {
        const picks = $$('[data-pick]:checked', chat).map(x => parsed[Number(x.dataset.pick)]).filter(row => row && row.ok);
        if (!picks.length) return;
        const ids = picks.map(() => C.uid());
        closeSheet();
        if (route.name !== 'scenes') go('scenes');
        commit(st => {
          picks.forEach((row, i) => st.scenes.push({ id: ids[i], number: row.number, time: row.time, description: row.description, setting: row.setting, storyTime: row.storyTime, location: row.location || '', duration: null, castIds: row.castIds || [], notes: '' }));
        }, { highlight: ids, message: `Added ${plural(picks.length, 'scene', 'scenes')}`, undoable: true });
      });
    }
  });
}

/* ---------- AI helper settings ---------- */
function openAiSettings({ returnTo = null } = {}) {
  const viaProxy = !!CONFIG.aiProxy;
  const saved = !!aiConf.key;
  openSheet({
    form: true,
    title: 'AI helper',
    sub: 'Groq reads pasted scene lists for you.',
    body: `<div class="ai-intro"><span class="ai-badge" aria-hidden="true">${icon('sparkles', 22)}</span>
        <p>When you paste a one-line order, Groq picks out each scene number, time, INT/EXT, DAY/NIGHT, set and character, and matches characters to your cast. A time is used only if it is written in the line. Nothing is added until you confirm.</p></div>
      ${viaProxy ? `<p class="ai-status on">${icon('circle-check', 18)}<span>This site provides the AI. No key is needed.</span></p>` : `
        <p class="ai-status ${saved ? 'on' : ''}">${icon(saved ? 'circle-check' : 'key-round', 18)}<span>${saved ? `A key is saved on this device (ends in ${esc(aiConf.key.slice(-4))}).` : 'No Groq key on this device yet.'}</span></p>
        <div class="field" data-field="key">
          <label for="d-key">Groq API key${saved ? ' <span class="opt">leave empty to keep the saved key</span>' : ''}</label>
          <div class="control has-icon has-action">${icon('key-round', 18)}<input id="d-key" name="key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="gsk_…" ${saved ? '' : 'data-autofocus'} aria-describedby="d-key-err d-key-hint"><button type="button" class="ctl-btn" data-reveal aria-label="Show key" aria-pressed="false">${icon('eye', 18)}</button></div>
          <p class="hint" id="d-key-hint">Create one at <a href="https://console.groq.com/keys" target="_blank" rel="noopener">console.groq.com/keys</a>.</p>
          <p class="err" id="d-key-err" role="alert"></p>
        </div>`}
      <div class="field" data-field="model">
        <label for="d-model">Model</label>
        <div class="control"><select id="d-model" name="model">${C.AI_MODELS.map(m => `<option value="${m.id}" ${aiConf.model === m.id ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></div>
        <p class="err" id="d-model-err" role="alert"></p>
      </div>
      <p class="hint share-hint">${icon('info', 16)}<span>${viaProxy ? 'Pasted lists go to this site’s server and on to Groq.' : 'The key stays in this browser. Evide sends it only to api.groq.com when you read a list. It is never put in share links or printouts.'}</span></p>`,
    footer: `${saved && !viaProxy ? btn('Remove key', 'trash-2', 'data-remove', 'danger') : btn('Cancel', '', 'data-close')}<button type="submit" class="btn btn-primary btn-grow" data-save>${icon('check', 18)}<span>Save and test</span></button>`,
    onMount: form => {
      clearErrorOnInput(form);
      const input = $('#d-key', form);
      $('[data-reveal]', form)?.addEventListener('click', e => {
        const b = e.currentTarget;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        b.setAttribute('aria-pressed', show);
        b.setAttribute('aria-label', show ? 'Hide key' : 'Show key');
        b.innerHTML = icon(show ? 'eye-off' : 'eye', 18);
      });
      const saveBtn = $('[data-save]', form);
      form.addEventListener('submit', async e => {
        e.preventDefault();
        if (saveBtn.disabled) return;
        const key = viaProxy ? '' : (C.trimmed(input.value) || aiConf.key);
        const model = $('#d-model', form).value;
        if (!viaProxy && !key) { showErrors(form, { key: 'Paste your Groq API key.' }); return; }
        saveBtn.disabled = true;
        $('span', saveBtn).textContent = 'Testing…';
        try {
          const models = await C.checkAiKey({ key, endpoint: aiEndpoint() });
          if (models.length && !models.includes(model)) { showErrors(form, { model: 'This model isn’t available for this key. Pick the other one.' }); return; }
          aiConf = { key, model };
          saveAi();
          ui.reader = 'ai'; saveUi();
          toast('AI helper is on');
          if (returnTo) returnTo(); else closeSheet();
        } catch (err) {
          showErrors(form, { key: C.aiErrorMessage(err) });
        } finally {
          if (form.isConnected) { saveBtn.disabled = false; $('span', saveBtn).textContent = 'Save and test'; }
        }
      });
      $('[data-remove]', form)?.addEventListener('click', () => {
        aiConf = { key: '', model: aiConf.model };
        saveAi();
        toast('Groq key removed from this device');
        if (returnTo) returnTo(); else openAiSettings();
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

/* ---------- print ---------- */
function printSheet() {
  const st = route.name === 'shared' && shared?.state ? shared.state : state;
  const root = $('#print-root');
  root.innerHTML = sheetDoc(st, { mode: 'print' }) + `<p class="print-foot">Made with Evide. Printed ${esc(C.formatStamp(new Date().toISOString()))}.</p>`;
  window.print();
}
window.addEventListener('afterprint', () => { $('#print-root').innerHTML = ''; });

/* ---------- more menu ---------- */
function openMore() {
  openSheet({
    title: 'More',
    cls: 'sheet-menu',
    body: `<div class="menu">
      <button type="button" class="menu-item" data-m="ai">${icon('sparkles', 20)}<span><strong>AI helper</strong><span>${aiReady() ? `On: Groq reads pasted scene lists (${esc((C.AI_MODELS.find(m => m.id === aiConf.model) || C.AI_MODELS[0]).label.split(',')[0])})` : 'Add a Groq key so AI can read pasted scene lists'}</span></span></button>
      <button type="button" class="menu-item" data-m="demo">${icon('clapperboard', 20)}<span><strong>Load demo day</strong><span>A sample day for <span lang="ml">മിന്നൽ മുരളി</span> (Minnal Murali), from public cast and crew details</span></span></button>
      <button type="button" class="menu-item" data-m="paste">${icon('clipboard-paste', 20)}<span><strong>Paste scene list</strong><span>Turn your one-line order into scenes</span></span></button>
      <button type="button" class="menu-item" data-m="print">${icon('printer', 20)}<span><strong>Print or save PDF</strong><span>A clean paper copy of the sheet</span></span></button>
      <button type="button" class="menu-item is-danger" data-m="clear">${icon('trash-2', 20)}<span><strong>Clear everything</strong><span>Start a blank day on this device</span></span></button>
    </div>
    <p class="menu-foot">Evide keeps your sheet in this browser only. Nothing is uploaded.</p>`,
    onMount: sh => sh.addEventListener('click', async e => {
      const b = e.target.closest('[data-m]');
      if (!b) return;
      const m = b.dataset.m;
      if (m === 'demo') loadDemo();
      if (m === 'ai') openAiSettings();
      if (m === 'paste') openPaste();
      if (m === 'print') { await closeSheet(); printSheet(); }
      if (m === 'clear') clearAll();
    })
  });
}

function hasData() {
  const d = state.day;
  return !!(d.title || d.date || d.location || d.generalCall || d.notes || state.scenes.length || state.cast.length);
}

async function loadDemo() {
  if (hasData()) {
    const ok = await confirmSheet({ title: 'Replace this sheet?', body: 'The demo day replaces what is on this device now. You can undo right after.', confirm: 'Load demo day', ic: 'clapperboard' });
    if (!ok) return;
  } else if (dlg().open) await closeSheet();
  dismissUndoToasts();
  const before = structuredClone(state);
  state = C.demoState();
  persist();
  sheetIntroPlayed = false;
  personId = null;
  go('sheet');
  renderAll();
  toast('Demo day loaded', { actionLabel: 'Undo', onAction: () => restore(before) });
}

async function clearAll() {
  const ok = await confirmSheet({ title: 'Clear everything?', body: 'This removes the day, all scenes and all cast from this device. You can undo right after.', confirm: 'Clear everything', danger: true });
  if (!ok) return;
  dismissUndoToasts();
  const before = structuredClone(state);
  state = C.emptyState();
  persist();
  personId = null;
  go('day');
  renderAll();
  toast('Sheet cleared', { actionLabel: 'Undo', onAction: () => restore(before) });
}

async function saveSharedCopy() {
  if (!shared?.state) return;
  if (hasData()) {
    const ok = await confirmSheet({ title: 'Replace your sheet?', body: 'Saving this copy replaces the sheet on this device. You can undo right after.', confirm: 'Save copy', ic: 'download' });
    if (!ok) return;
  }
  dismissUndoToasts();
  const before = structuredClone(state);
  const map = new Map(shared.state.cast.map(c => [c.id, C.uid()]));
  state = C.normalizeState({
    day: { ...shared.state.day },
    cast: shared.state.cast.map(c => ({ ...c, id: map.get(c.id) })),
    scenes: shared.state.scenes.map(s => ({ ...s, id: C.uid(), castIds: s.castIds.map(x => map.get(x)).filter(Boolean) }))
  });
  persist();
  go('sheet');
  toast('Copy saved. You can edit it now.', { actionLabel: 'Undo', onAction: () => restore(before) });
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
  el.innerHTML = `<span class="toast-msg">${esc(message)}</span>${actionLabel ? `<button type="button" class="toast-act">${icon('undo-2', 16)}<span>${esc(actionLabel)}</span></button>` : ''}`;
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
    case 'more': openMore(); break;
    case 'demo': loadDemo(); break;
    case 'save-copy': saveSharedCopy(); break;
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
  if (e.key !== C.STORAGE_KEY) return;
  const next = C.loadState(store);
  if (next.status === 'ok' || next.status === 'empty') { state = next.state; renderAll(); toast('Updated from another tab'); }
});
let lastWide = isWide();
let lastPane = hasPreviewPane();
window.addEventListener('resize', () => {
  const w = isWide(), p = hasPreviewPane();
  if (w !== lastWide || p !== lastPane) { lastWide = w; lastPane = p; renderFab(); }
});

/* ============ boot ============ */
function boot() {
  dlg().addEventListener('cancel', e => { e.preventDefault(); closeSheet(); });
  if (!location.hash) history.replaceState(null, '', '#/' + (C.dayIsReady(state.day) ? 'sheet' : 'day'));
  route = { name: '' };
  onRoute().then(() => {
    document.documentElement.classList.add('is-ready');
    if (loaded.status === 'corrupt') toast('Saved data couldn’t be read, so a blank sheet was started. The old data is kept as a backup in this browser.', { tone: 'danger', timeout: 9000 });
    if (!persistent) toast('This browser blocks storage. Your sheet lasts until you close the tab.', { tone: 'danger', timeout: 8000 });
  });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
