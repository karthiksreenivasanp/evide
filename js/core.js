// Evide core: pure logic with no DOM access, so it can be unit tested in Node.

export const STORAGE_KEY = 'evide:v1';
export const SCHEMA_VERSION = 1;
export const SETTINGS = ['INT', 'EXT', 'INT/EXT'];
export const STORY_TIMES = ['DAY', 'NIGHT'];
export const MAX_SHARE_TOKEN = 24000;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/* ---------- ids ---------- */
export function uid() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/* ---------- text ---------- */
export const clean = (v, max = 2000) => (typeof v === 'string' ? v : v == null ? '' : String(v)).replace(/\r\n?/g, '\n').slice(0, max);
export const trimmed = (v, max) => clean(v, max).trim();

/* ---------- time ---------- */
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTime(value) {
  return typeof value === 'string' && TIME_RE.test(value);
}

export function toMinutes(value) {
  const m = TIME_RE.exec(value || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function fromMinutes(total) {
  const t = ((Math.round(total) % 1440) + 1440) % 1440;
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
}

export function splitTime12(value) {
  const mins = toMinutes(value);
  if (mins == null) return null;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const period = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return { time: `${h12}:${String(m).padStart(2, '0')}`, period };
}

export function formatTime12(value) {
  const parts = splitTime12(value);
  return parts ? `${parts.time} ${parts.period}` : '';
}

/**
 * Find a clock time inside free text. Returns { value: 'HH:mm', index, length } or null.
 * Accepts "8:30 AM", "8.30am", "2 PM", "2pm", "14:00", "14.30".
 */
export function findTimeInText(text) {
  const s = String(text || '');
  const twelve = /(^|[^\d:.])(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?\s*m\b\.?/i;
  let m = twelve.exec(s);
  if (m) {
    let h = Number(m[2]);
    const min = m[3] ? Number(m[3]) : 0;
    if (h >= 1 && h <= 12 && min <= 59) {
      const pm = m[4].toLowerCase() === 'p';
      if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12;
      const start = m.index + m[1].length;
      return { value: fromMinutes(h * 60 + min), index: start, length: m[0].length - m[1].length };
    }
  }
  const twentyFour = /(^|[^\d:.])([01]?\d|2[0-3])[:.]([0-5]\d)(?![\d:.]*\d)/;
  m = twentyFour.exec(s);
  if (m) {
    const start = m.index + m[1].length;
    return { value: fromMinutes(Number(m[2]) * 60 + Number(m[3])), index: start, length: m[0].length - m[1].length };
  }
  return null;
}

export function parseLooseTime(text) {
  const t = String(text || '').trim();
  if (isValidTime(t)) return t;
  const found = findTimeInText(t);
  return found ? found.value : null;
}

/* ---------- dates ---------- */
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidDate(value) {
  const m = DATE_RE.exec(value || '');
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function formatDate(value, style = 'long') {
  if (!isValidDate(value)) return '';
  const [y, mo, d] = value.split('-').map(Number);
  const wd = WEEKDAYS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()];
  if (style === 'short') return `${wd.slice(0, 3)}, ${d} ${MONTHS[mo - 1].slice(0, 3)} ${y}`;
  return `${wd}, ${d} ${MONTHS[mo - 1]} ${y}`;
}

export function todayISO(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function formatStamp(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const date = formatDate(todayISO(d), 'short');
  const hh = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  return `${date}, ${formatTime12(hh)}`;
}

/* ---------- model ---------- */
export function emptyDay() {
  return { date: '', location: '', generalCall: '', title: '', dayNumber: '', wrapTime: '', notes: '' };
}

export function emptyState() {
  return { v: SCHEMA_VERSION, day: emptyDay(), scenes: [], cast: [] };
}

function normScene(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const scene = {
    id: trimmed(raw.id, 80) || uid(),
    number: trimmed(raw.number, 12),
    description: trimmed(raw.description, 600),
    time: isValidTime(raw.time) ? raw.time : '',
    setting: SETTINGS.includes(raw.setting) ? raw.setting : '',
    storyTime: STORY_TIMES.includes(raw.storyTime) ? raw.storyTime : '',
    location: trimmed(raw.location, 160),
    duration: Number.isFinite(Number(raw.duration)) && Number(raw.duration) > 0 ? Math.min(720, Math.round(Number(raw.duration))) : null,
    castIds: Array.isArray(raw.castIds) ? raw.castIds.filter(x => typeof x === 'string').slice(0, 60) : [],
    notes: trimmed(raw.notes, 2000)
  };
  if (!scene.number && !scene.description && !scene.time) return null;
  return scene;
}

function normCast(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const member = {
    id: trimmed(raw.id, 80) || uid(),
    name: trimmed(raw.name, 120),
    character: trimmed(raw.character, 120),
    callTime: isValidTime(raw.callTime) ? raw.callTime : ''
  };
  if (!member.name && !member.character) return null;
  return member;
}

/** Accept anything, return a well-formed state. Never throws. */
export function normalizeState(raw) {
  const state = emptyState();
  if (!raw || typeof raw !== 'object') return state;
  const d = raw.day && typeof raw.day === 'object' ? raw.day : {};
  state.day = {
    date: isValidDate(d.date) ? d.date : '',
    location: trimmed(d.location, 160),
    generalCall: isValidTime(d.generalCall) ? d.generalCall : '',
    title: trimmed(d.title, 120),
    dayNumber: trimmed(d.dayNumber, 8),
    wrapTime: isValidTime(d.wrapTime) ? d.wrapTime : '',
    notes: trimmed(d.notes, 2000)
  };
  const seen = new Set();
  state.cast = (Array.isArray(raw.cast) ? raw.cast : []).map(normCast).filter(Boolean).filter(c => (seen.has(c.id) ? false : seen.add(c.id)));
  const castIds = new Set(state.cast.map(c => c.id));
  const seenScenes = new Set();
  state.scenes = (Array.isArray(raw.scenes) ? raw.scenes : []).map(normScene).filter(Boolean)
    .filter(s => (seenScenes.has(s.id) ? false : seenScenes.add(s.id)))
    .map(s => ({ ...s, castIds: [...new Set(s.castIds.filter(id => castIds.has(id)))] }));
  return state;
}

/* ---------- validation ---------- */
export function validateDay(day) {
  const e = {};
  if (!day.date) e.date = 'Pick the shoot date.';
  else if (!isValidDate(day.date)) e.date = 'Use a real calendar date.';
  if (!trimmed(day.location)) e.location = 'Add where the unit reports.';
  if (!day.generalCall) e.generalCall = 'Set the general call time.';
  else if (!isValidTime(day.generalCall)) e.generalCall = 'Use a time like 06:00.';
  if (day.wrapTime && !isValidTime(day.wrapTime)) e.wrapTime = 'Use a time like 17:30.';
  if (day.wrapTime && isValidTime(day.generalCall) && toMinutes(day.wrapTime) <= toMinutes(day.generalCall)) e.wrapTime = 'Wrap must be after the general call.';
  return e;
}

export function validateScene(scene) {
  const e = {};
  if (!trimmed(scene.number)) e.number = 'Add the scene number.';
  else if (trimmed(scene.number).length > 12) e.number = 'Keep it under 12 characters.';
  if (!trimmed(scene.description)) e.description = 'Add a one-line description.';
  if (!scene.time) e.time = 'Set the shooting time.';
  else if (!isValidTime(scene.time)) e.time = 'Use a time like 08:30.';
  if (scene.duration != null && scene.duration !== '' && !(Number(scene.duration) > 0 && Number(scene.duration) <= 720)) e.duration = 'Use minutes between 1 and 720.';
  return e;
}

export function validateCast(member) {
  const e = {};
  if (!trimmed(member.name)) e.name = 'Add the artist’s name.';
  if (!trimmed(member.character)) e.character = 'Add the character they play.';
  if (!member.callTime) e.callTime = 'Set their call time.';
  else if (!isValidTime(member.callTime)) e.callTime = 'Use a time like 06:30.';
  return e;
}

export function dayIsReady(day) {
  return Object.keys(validateDay(day)).length === 0;
}

/* ---------- sorting ---------- */
export function compareSceneNumber(a, b) {
  return String(a || '').localeCompare(String(b || ''), 'en', { numeric: true, sensitivity: 'base' });
}

function stableSort(list, compare) {
  return list.map((item, i) => [item, i]).sort((x, y) => compare(x[0], y[0]) || x[1] - y[1]).map(x => x[0]);
}

const timeKey = t => (isValidTime(t) ? toMinutes(t) : Number.POSITIVE_INFINITY);

export function sortScenes(scenes) {
  return stableSort(scenes, (a, b) => {
    const d = timeKey(a.time) - timeKey(b.time);
    return d === 0 || Number.isNaN(d) ? compareSceneNumber(a.number, b.number) : d;
  });
}

export function sortCast(cast) {
  return stableSort(cast, (a, b) => {
    const d = timeKey(a.callTime) - timeKey(b.callTime);
    return d === 0 || Number.isNaN(d) ? a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) : d;
  });
}

/* ---------- schedule ---------- */
const KIND_ORDER = { crew: 0, cast: 1, scene: 2, wrap: 3 };

export function castNames(state, ids) {
  const byId = new Map(state.cast.map(c => [c.id, c]));
  return (ids || []).map(id => byId.get(id)).filter(Boolean);
}

/**
 * Merge crew call, artist calls, scenes and wrap into one time-ordered list.
 * personId limits it to what one artist needs: crew call, their own call, their scenes and wrap.
 */
export function buildSchedule(state, { personId = null } = {}) {
  const events = [];
  const { day } = state;
  if (isValidTime(day.generalCall)) events.push({ kind: 'crew', key: 'crew', time: day.generalCall });
  for (const c of state.cast) {
    if (!isValidTime(c.callTime)) continue;
    if (personId && c.id !== personId) continue;
    events.push({ kind: 'cast', key: 'cast-' + c.id, time: c.callTime, cast: c });
  }
  for (const s of state.scenes) {
    if (!isValidTime(s.time)) continue;
    if (personId && !s.castIds.includes(personId)) continue;
    events.push({ kind: 'scene', key: 'scene-' + s.id, time: s.time, scene: s });
  }
  if (isValidTime(day.wrapTime)) events.push({ kind: 'wrap', key: 'wrap', time: day.wrapTime });
  return stableSort(events, (a, b) => {
    const d = toMinutes(a.time) - toMinutes(b.time);
    if (d) return d;
    const k = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (k) return k;
    if (a.kind === 'scene') return compareSceneNumber(a.scene.number, b.scene.number);
    return 0;
  });
}

/** Default length in minutes used to draw blocks on the day grid. */
export function eventDuration(ev) {
  if (ev.kind === 'scene') return ev.scene.duration || 60;
  if (ev.kind === 'crew') return 30;
  return 20;
}

/**
 * Lay out events on a day grid: returns [{ev, start, end, col, cols}].
 * Overlapping events share the width in columns, like a calendar day view.
 */
export function layoutDayGrid(events) {
  const items = events.map(ev => {
    const start = toMinutes(ev.time);
    return { ev, start, end: start + eventDuration(ev), col: 0, cols: 1 };
  }).sort((a, b) => a.start - b.start || b.end - a.end);
  let cluster = [];
  let clusterEnd = -1;
  const flush = () => {
    const colEnds = [];
    for (const it of cluster) {
      let c = colEnds.findIndex(end => end <= it.start);
      if (c === -1) { c = colEnds.length; colEnds.push(it.end); } else colEnds[c] = it.end;
      it.col = c;
    }
    for (const it of cluster) it.cols = colEnds.length;
    cluster = [];
  };
  for (const it of items) {
    if (cluster.length && it.start >= clusterEnd) { flush(); clusterEnd = -1; }
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.end);
  }
  if (cluster.length) flush();
  return items;
}

/* ---------- warnings ---------- */
export function castWarnings(state) {
  const out = {};
  for (const c of state.cast) {
    if (!isValidTime(c.callTime)) continue;
    const scenes = sortScenes(state.scenes.filter(s => s.castIds.includes(c.id) && isValidTime(s.time)));
    if (scenes.length && toMinutes(c.callTime) > toMinutes(scenes[0].time)) {
      out[c.id] = `Called at ${formatTime12(c.callTime)}, after Scene ${scenes[0].number} starts at ${formatTime12(scenes[0].time)}.`;
    }
  }
  return out;
}

export function sceneWarnings(state) {
  const out = {};
  const call = toMinutes(state.day.generalCall);
  for (const s of state.scenes) {
    const t = toMinutes(s.time);
    if (call != null && t != null && t < call) out[s.id] = `Starts before the ${formatTime12(state.day.generalCall)} general call.`;
  }
  return out;
}

export function scenesForCast(state, castId) {
  return sortScenes(state.scenes.filter(s => s.castIds.includes(castId)));
}

/** "മഴയോർമ്മ (Mazhayorma)" -> { main: "മഴയോർമ്മ", sub: "Mazhayorma" } */
export function splitTitle(title) {
  const t = trimmed(title);
  const m = /^(.+?)\s*\(([^()]+)\)\s*$/.exec(t);
  return m ? { main: m[1], sub: m[2] } : { main: t, sub: '' };
}

/* ---------- people ---------- */
export function initials(name) {
  const words = trimmed(name).split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const first = w => {
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      const it = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(w)[Symbol.iterator]().next();
      return it.value ? it.value.segment : '';
    }
    return Array.from(w)[0] || '';
  };
  const out = words.length === 1 ? first(words[0]) : first(words[0]) + first(words[words.length - 1]);
  return out.toUpperCase();
}

export const TONES = ['hand', 'sky', 'felt', 'plum', 'gold'];
export function toneFor(key) {
  let h = 0;
  for (const ch of String(key || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return TONES[h % TONES.length];
}

/* ---------- rule-based scene list importer ---------- */
const SCENE_WORD = '(?:scene|scn|sc|seen|സീൻ|സീന്‍|സീന്|രംഗം)';
const NUM = '(\\d{1,3}[a-z]?)';

export function parseSceneLine(line) {
  const original = String(line || '');
  let text = original.replace(/^\s*(?:[-*•▪◦]+)\s*/, '');
  const issues = [];
  const time = findTimeInText(text);
  if (time) text = text.slice(0, time.index) + ' ' + text.slice(time.index + time.length);
  let number = '';
  let m = new RegExp(`(^|[\\s(\\[])${SCENE_WORD}\\.?\\s*(?:no\\.?|#)?\\s*${NUM}\\b`, 'i').exec(text);
  if (m) {
    number = m[2].toUpperCase();
    text = text.slice(0, m.index) + m[1] + text.slice(m.index + m[0].length);
  } else {
    m = new RegExp(`^\\s*#?${NUM}(?=\\s*[-—–:.)|]|\\s)`, 'i').exec(text);
    if (m) { number = m[1].toUpperCase(); text = text.slice(m[0].length); }
  }
  // Only read INT/EXT and DAY/NIGHT when written like a scene heading, so "night market" is not taken as story time.
  let setting = '';
  if (/\bINT\.?\s*[/-]\s*EXT\b/i.test(original)) setting = 'INT/EXT';
  else if (/\bINT\b/.test(original) || /\binterior\b/i.test(original)) setting = 'INT';
  else if (/\bEXT\b/.test(original) || /\bexterior\b/i.test(original)) setting = 'EXT';
  let storyTime = '';
  const heading = /\b(?:int|ext|interior|exterior)\b\.?[\s,./–—-]*\b(day|night)\b/i.exec(original);
  const caps = /\b(DAY|NIGHT)\b/.exec(original);
  const ml = /[—–-]\s*(പകൽ|രാത്രി)/.exec(original);
  if (heading) storyTime = heading[1].toUpperCase();
  else if (caps) storyTime = caps[1];
  else if (ml) storyTime = ml[1] === 'പകൽ' ? 'DAY' : 'NIGHT';
  const description = text
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/([.,;])(?:\s*\1)+/g, '$1')
    .replace(/^[\s\-—–:.,;|)]+/, '')
    .replace(/[\s\-—–:,;|(]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!number) issues.push('No scene number found');
  if (!time) issues.push('No time found');
  if (!description) issues.push('No description found');
  return { line: original.trim(), number, time: time ? time.value : '', description, setting, storyTime, issues, ok: issues.length === 0 };
}

export function parseSceneList(text) {
  return String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 200).map(parseSceneLine);
}

/* ---------- storage ---------- */
export function loadState(storage) {
  let raw = null;
  try { raw = storage.getItem(STORAGE_KEY); } catch { return { state: emptyState(), status: 'unavailable' }; }
  if (raw == null) return { state: emptyState(), status: 'empty' };
  try {
    return { state: normalizeState(JSON.parse(raw)), status: 'ok' };
  } catch {
    try { storage.setItem(`${STORAGE_KEY}:corrupt-${Date.now()}`, raw); } catch { /* ignore */ }
    return { state: emptyState(), status: 'corrupt' };
  }
}

export function saveState(storage, state) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ ...state, v: SCHEMA_VERSION, savedAt: new Date().toISOString() }));
    return true;
  } catch {
    return false;
  }
}

/* ---------- share links ---------- */
function bytesToB64url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlToBytes(str) {
  if (!/^[A-Za-z0-9_-]*$/.test(str)) throw new Error('bad-chars');
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(bytes, Stream, format) {
  const s = new Blob([bytes]).stream().pipeThrough(new Stream(format));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

/** Only the fields a crew member needs. Preparation notes are opt-in. */
export function sharePayload(state, { includeNotes = false, now = new Date() } = {}) {
  const idx = new Map(state.cast.map((c, i) => [c.id, i]));
  const d = state.day;
  return {
    v: 1,
    g: now.toISOString(),
    d: [d.date, d.location, d.generalCall, d.title, d.dayNumber, d.wrapTime, d.notes],
    c: state.cast.map(c => [c.name, c.character, c.callTime]),
    s: state.scenes.map(s => [s.number, s.description, s.time, s.setting, s.storyTime, s.location, s.castIds.map(id => idx.get(id)).filter(i => i != null), s.duration || 0, includeNotes ? s.notes : ''])
  };
}

export function stateFromPayload(p) {
  if (!p || p.v !== 1 || !Array.isArray(p.d) || !Array.isArray(p.c) || !Array.isArray(p.s)) throw new Error('bad-shape');
  const cast = p.c.map((r, i) => ({ id: 'c' + i, name: r[0], character: r[1], callTime: r[2] }));
  const raw = {
    day: { date: p.d[0], location: p.d[1], generalCall: p.d[2], title: p.d[3], dayNumber: p.d[4], wrapTime: p.d[5], notes: p.d[6] },
    cast,
    scenes: p.s.map((r, i) => ({ id: 's' + i, number: r[0], description: r[1], time: r[2], setting: r[3], storyTime: r[4], location: r[5], castIds: (Array.isArray(r[6]) ? r[6] : []).map(n => 'c' + n), duration: r[7] || null, notes: r[8] || '' }))
  };
  return { state: normalizeState(raw), generatedAt: typeof p.g === 'string' ? p.g : null };
}

export async function encodeShare(state, opts = {}) {
  const json = JSON.stringify(sharePayload(state, opts));
  const bytes = new TextEncoder().encode(json);
  if (typeof CompressionStream === 'function') {
    try { return 'z.' + bytesToB64url(await pipe(bytes, CompressionStream, 'deflate-raw')); } catch { /* fall through */ }
  }
  return 'j.' + bytesToB64url(bytes);
}

export async function decodeShare(token) {
  const t = String(token || '').trim();
  if (!t || t.length > MAX_SHARE_TOKEN) throw new Error('This link is empty or too long.');
  const [kind, body] = [t.slice(0, 2), t.slice(2)];
  let bytes;
  try { bytes = b64urlToBytes(body); } catch { throw new Error('This link is damaged.'); }
  if (kind === 'z.') {
    if (typeof DecompressionStream !== 'function') throw new Error('This browser can’t open compressed links. Try Chrome, Safari or Firefox.');
    try { bytes = await pipe(bytes, DecompressionStream, 'deflate-raw'); } catch { throw new Error('This link is damaged.'); }
  } else if (kind !== 'j.') {
    throw new Error('This link is damaged.');
  }
  if (bytes.length > 400000) throw new Error('This link is too large to open.');
  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new Error('This link is damaged.'); }
  try { return stateFromPayload(payload); } catch { throw new Error('This link isn’t an Evide call sheet.'); }
}

export function shareMessage(state, url) {
  const d = state.day;
  const lines = [];
  const head = [d.title, d.dayNumber ? `Day ${d.dayNumber} call sheet` : 'Call sheet'].filter(Boolean).join(', ');
  lines.push(head);
  if (d.date) lines.push(formatDate(d.date, 'short'));
  if (d.generalCall) lines.push(`General call ${formatTime12(d.generalCall)}${d.location ? ' at ' + d.location : ''}`);
  lines.push('', `Open the call sheet: ${url}`);
  return lines.join('\n');
}

/* ---------- demo ---------- */
export function demoState() {
  const ravi = uid(), meera = uid(), suresh = uid();
  return normalizeState({
    day: {
      date: '2026-12-15', location: 'Ollur, Thrissur', generalCall: '06:00', title: 'മഴയോർമ്മ (Mazhayorma)', dayNumber: '04', wrapTime: '17:30',
      notes: 'Report to the indicated set. Follow costume continuity notes. Confirm revised timings with the production coordinator.'
    },
    cast: [
      { id: ravi, name: 'Arjun Krishnan', character: 'രവി / Ravi', callTime: '06:30' },
      { id: meera, name: 'Anjali Lakshmi', character: 'മീര / Meera', callTime: '07:00' },
      { id: suresh, name: 'Vishnu Menon', character: 'സുരേഷ് / Suresh', callTime: '13:00' }
    ],
    scenes: [
      { id: uid(), number: '18', description: 'ഏറെ നാളുകൾക്കുശേഷം രവി വീട്ടിലെത്തുന്നു. മീരയുമായി സംസാരിക്കുന്നു.', time: '08:30', setting: 'INT', storyTime: 'DAY', location: 'Location A, Ollur', duration: 90, castIds: [ravi, meera], notes: 'Old photograph, table, travel bag. Soft window light. Ravi in blue shirt and mundu.' },
      { id: uid(), number: '24', description: 'രവിയും മീരയും വീട്ടുമുറ്റത്ത് സംസാരിക്കുന്നു.', time: '10:30', setting: 'EXT', storyTime: 'DAY', location: 'Location A, Ollur', duration: 75, castIds: [ravi, meera], notes: 'Courtyard, chair, natural daylight. Keep Scene 18 costume.' },
      { id: uid(), number: '32', description: 'രവി പഴയ സുഹൃത്തായ സുരേഷിനെ ചായക്കടയിൽ കണ്ടുമുട്ടുന്നു.', time: '14:00', setting: 'EXT', storyTime: 'DAY', location: 'Location B, tea shop', duration: 120, castIds: [ravi, suresh], notes: 'Tea glasses, newspaper, benches, three background customers. Manage roadside noise.' }
    ]
  });
}
