// Evide core: pure logic with no DOM access, so it can be unit tested in Node.

export const STORAGE_KEY = 'evide:v1';
export const LIBRARY_KEY = 'evide:sheets:v2';
export const MAX_SHEETS = 200;
export const MAX_TRASH = 200;
/** Deleted sheets wait in Trash this long, like Recently Deleted in a notes app. */
export const TRASH_DAYS = 30;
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
// Words said or written before a clock time that tell morning from evening, in Malayalam and English.
const PERIOD_RE = /(രാവിലെ|പുലർച്ചെ|പുലർച്ച|ഉച്ചയ്ക്ക്|ഉച്ചക്ക്|ഉച്ചയ്|ഉച്ച|പകൽ|വൈകുന്നേരം|വൈകിട്ട്|വൈകീട്ട്|സന്ധ്യയ്ക്ക്|സന്ധ്യക്ക്|രാത്രി|early morning|morning|noon|afternoon|evening|night)[\s,:-]*$/i;
function applyPeriod(h, word) {
  const w = String(word || '').toLowerCase();
  if (!w) return h;
  if (/രാവിലെ|പുലർച്ച|morning/.test(w)) return h === 12 ? 0 : h;
  if (/ഉച്ച|noon|afternoon|പകൽ/.test(w)) return h >= 1 && h <= 6 ? h + 12 : h;
  if (/വൈകുന്നേരം|വൈകിട്ട്|വൈകീട്ട്|സന്ധ്യ|evening/.test(w)) return h >= 1 && h <= 11 ? h + 12 : h;
  if (/രാത്രി|night/.test(w)) return h >= 6 && h <= 11 ? h + 12 : h === 12 ? 0 : h;
  return h;
}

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
  // 14:30, 7.15, or "7 മണി" / "7.30 മണി" (Malayalam for o'clock); a period word just before it sets AM or PM.
  const clock = /(^|[^\d:.])([01]?\d|2[0-3])(?:[:.]([0-5]\d)(?![\d:.]*\d)(\s*മണി(?!ക്കൂ)(?:ക്ക്)?)?|\s*മണി(?!ക്കൂ)(?:ക്ക്)?)/;
  // Spoken Malayalam often comes back as "10 മണി 30 മിനിറ്റ്" (10 o'clock, 30 minutes).
  const mlHourMin = /(^|[^\d:.])([01]?\d|2[0-3])\s*മണി(?:ക്ക്)?[\s,]*([0-5]?\d)\s*മിനിറ്റ(?:ിന്|ിൽ|്)?/;
  m = mlHourMin.exec(s) || clock.exec(s);
  if (m) {
    let h = Number(m[2]);
    const min = m[3] ? Number(m[3]) : 0;
    const start = m.index + m[1].length;
    const from = Math.max(0, start - 24);
    const before = PERIOD_RE.exec(s.slice(from, start));
    const end = m.index + m[0].length;
    if (h <= 12 && before) {
      // The period word belongs to the time ("രാവിലെ 11:30"), so it is taken out of the line with it.
      h = applyPeriod(h, before[1]);
      const at = from + before.index;
      return { value: fromMinutes(h * 60 + min), index: at, length: end - at, period: before[1] };
    }
    return { value: fromMinutes(h * 60 + min), index: start, length: end - start };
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
  return {
    date: '', location: '', generalCall: '', title: '', dayNumber: '', wrapTime: '', notes: '', company: '', director: '',
    producer: '', firstAd: '', contact: '', totalDays: '', shootingCall: '', hospital: '', weather: '', sunrise: '', sunset: ''
  };
}

export function emptyState() {
  return { v: SCHEMA_VERSION, color: '', day: emptyDay(), scenes: [], cast: [] };
}

/** Page count in eighths, the way scripts are timed: "1", "3/8", "1 3/8". */
const PAGES_RE = /^(?:(\d{1,2})(?:\s+([1-7])\/8)?|([1-7])\/8)$/;
export function isValidPages(value) {
  return PAGES_RE.test(String(value || '').trim());
}
export function pagesToNumber(value) {
  const m = PAGES_RE.exec(String(value || '').trim());
  if (!m) return 0;
  if (m[3]) return Number(m[3]) / 8;
  return Number(m[1]) + (m[2] ? Number(m[2]) / 8 : 0);
}
export function formatPages(total) {
  const eighths = Math.round(total * 8);
  const whole = Math.floor(eighths / 8), rest = eighths % 8;
  if (!eighths) return '';
  return whole && rest ? `${whole} ${rest}/8` : whole ? String(whole) : `${rest}/8`;
}

const HEX_RE = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i;
export function normalizeColor(value) {
  const m = HEX_RE.exec(String(value || '').trim());
  if (!m) return '';
  const h = m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1];
  return '#' + h.toUpperCase();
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
    pages: isValidPages(raw.pages) ? trimmed(raw.pages, 8).replace(/\s+/g, ' ') : '',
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
    callTime: isValidTime(raw.callTime) ? raw.callTime : '',
    makeup: isValidTime(raw.makeup) ? raw.makeup : '',
    onSet: isValidTime(raw.onSet) ? raw.onSet : ''
  };
  if (!member.name && !member.character) return null;
  return member;
}

/** Accept anything, return a well-formed state. Never throws. */
export function normalizeState(raw) {
  const state = emptyState();
  if (!raw || typeof raw !== 'object') return state;
  const d = raw.day && typeof raw.day === 'object' ? raw.day : {};
  state.color = normalizeColor(raw.color);
  state.day = {
    date: isValidDate(d.date) ? d.date : '',
    location: trimmed(d.location, 160),
    generalCall: isValidTime(d.generalCall) ? d.generalCall : '',
    title: trimmed(d.title, 120),
    dayNumber: trimmed(d.dayNumber, 8),
    wrapTime: isValidTime(d.wrapTime) ? d.wrapTime : '',
    notes: trimmed(d.notes, 2000),
    company: trimmed(d.company, 120),
    director: trimmed(d.director, 120),
    producer: trimmed(d.producer, 120),
    firstAd: trimmed(d.firstAd, 120),
    contact: trimmed(d.contact, 120),
    totalDays: /^\d{1,3}$/.test(trimmed(d.totalDays)) ? trimmed(d.totalDays) : '',
    shootingCall: isValidTime(d.shootingCall) ? d.shootingCall : '',
    hospital: trimmed(d.hospital, 200),
    weather: trimmed(d.weather, 80),
    sunrise: isValidTime(d.sunrise) ? d.sunrise : '',
    sunset: isValidTime(d.sunset) ? d.sunset : ''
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
  if (day.wrapTime && isValidTime(day.generalCall) && toMinutes(day.wrapTime) <= toMinutes(day.generalCall)) e.wrapTime = 'Wrap / end must be after the general call.';
  if (day.shootingCall && !isValidTime(day.shootingCall)) e.shootingCall = 'Use a time like 07:30.';
  else if (day.shootingCall && isValidTime(day.generalCall) && toMinutes(day.shootingCall) < toMinutes(day.generalCall)) e.shootingCall = 'Shooting call can’t be before the general call.';
  if (day.sunrise && !isValidTime(day.sunrise)) e.sunrise = 'Use a time like 06:24.';
  if (day.sunset && !isValidTime(day.sunset)) e.sunset = 'Use a time like 18:05.';
  if (isValidTime(day.sunrise) && isValidTime(day.sunset) && toMinutes(day.sunset) <= toMinutes(day.sunrise)) e.sunset = 'Sunset must be after sunrise.';
  const total = trimmed(day.totalDays);
  if (total && !/^\d{1,3}$/.test(total)) e.totalDays = 'Use a whole number, like 45.';
  else if (total && /^\d+$/.test(trimmed(day.dayNumber)) && Number(day.dayNumber) > Number(total)) e.totalDays = `Day ${trimmed(day.dayNumber)} is past ${total} days.`;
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
  if (scene.pages && !isValidPages(scene.pages)) e.pages = 'Write pages in eighths, like 1 3/8.';
  return e;
}

export function validateCast(member) {
  const e = {};
  if (!trimmed(member.name)) e.name = 'Add the artist’s name.';
  if (!trimmed(member.character)) e.character = 'Add the character they play.';
  if (!member.callTime) e.callTime = 'Set their call time.';
  else if (!isValidTime(member.callTime)) e.callTime = 'Use a time like 06:30.';
  for (const [k, label] of [['makeup', 'Hair and makeup'], ['onSet', 'On set']]) {
    if (!member[k]) continue;
    if (!isValidTime(member[k])) e[k] = 'Use a time like 07:15.';
    else if (isValidTime(member.callTime) && toMinutes(member[k]) < toMinutes(member.callTime)) e[k] = `${label} can’t be before their call time.`;
  }
  if (!e.onSet && isValidTime(member.makeup) && isValidTime(member.onSet) && toMinutes(member.onSet) < toMinutes(member.makeup)) e.onSet = 'On set can’t be before hair and makeup.';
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
const KIND_ORDER = { crew: 0, shoot: 1, cast: 2, scene: 3, wrap: 4 };

/** Cast ID numbers, as printed on call sheets: the order artists were added to the sheet. */
export function castNumbers(state) {
  return new Map(state.cast.map((c, i) => [c.id, i + 1]));
}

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
  if (isValidTime(day.shootingCall)) events.push({ kind: 'shoot', key: 'shoot', time: day.shootingCall });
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

export const TONES = ['coral', 'teal', 'olive', 'plum', 'amber'];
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
  if (time) {
    // "at 7:30 AM" leaves a dangling "at" behind; drop it with the time.
    const before = text.slice(0, time.index).replace(/\b(?:at|by|from|around)\s*$/i, '');
    text = before + ' ' + text.slice(time.index + time.length);
  }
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
  else if (time && (time.period === 'പകൽ' || time.period === 'രാത്രി')) storyTime = time.period === 'പകൽ' ? 'DAY' : 'NIGHT';
  const description = text
    // A heading written right after the number ("Sc 12 INT/EXT DAY …") is shown as tags, not repeated in the description.
    .replace(/^[\s\-—–:.,;|)]*(?:(?:INT\.?\s*[/-]\s*EXT|INT|EXT)\b\.?[\s,./–—-]*)?(?:(?:DAY|NIGHT)\b\.?)?(?=[\s,.;:]|$)/, '')
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/([.,;])(?:\s*\1)+/g, '$1')
    .replace(/^[\s\-—–:.,;|)]+/, '')
    .replace(/[\s\-—–:,;|(]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    // …and one written at the end ("… cheyyunnu. Interior, day") is shown as tags too.
    .replace(HEAD_END, '')
    .replace(/[\s\-—–:,;|(]+$/, '')
    .trim();
  if (!number) issues.push('No scene number found');
  if (!time) issues.push('No time found');
  if (!description) issues.push('No description found');
  return { line: original.trim(), number, time: time ? time.value : '', description, setting, storyTime, issues, ok: issues.length === 0 };
}

export function parseSceneList(text) {
  return String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 200).map(parseSceneLine);
}

/* ---------- AI: Sarvam reads scene lists (sarvam-105b) and transcribes speech (saaras:v4) ---------- */
export const SARVAM_BASE = 'https://api.sarvam.ai';
export const AI_MODEL = 'sarvam-105b';
export const STT_MODEL = 'saaras:v4';

export const LANGUAGES = {
  'ml-IN': 'Malayalam', 'en-IN': 'English', 'hi-IN': 'Hindi', 'ta-IN': 'Tamil', 'te-IN': 'Telugu', 'kn-IN': 'Kannada',
  'bn-IN': 'Bengali', 'mr-IN': 'Marathi', 'gu-IN': 'Gujarati', 'pa-IN': 'Punjabi', 'od-IN': 'Odia'
};
export const languageName = code => LANGUAGES[code] || (code ? String(code) : '');

const nullable = (type, extra = {}) => ({ type: [type, 'null'], ...extra });
export const AI_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['scenes', 'skipped'],
  properties: {
    scenes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['line', 'number', 'time', 'description', 'setting', 'story_time', 'location', 'characters'],
        properties: {
          line: { type: 'integer' },
          number: nullable('string'),
          time: nullable('string'),
          description: { type: 'string' },
          setting: nullable('string', { enum: ['INT', 'EXT', 'INT/EXT', null] }),
          story_time: nullable('string', { enum: ['DAY', 'NIGHT', null] }),
          location: nullable('string'),
          characters: { type: 'array', items: { type: 'string' } }
        }
      }
    },
    skipped: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['line', 'reason'], properties: { line: { type: 'integer' }, reason: { type: 'string' } } }
    }
  }
};

const AI_SYSTEM = `You read scene lists for a Malayalam film call sheet. Lines may be in Malayalam, English, Manglish (Malayalam in Latin letters) or a mix. Each input line starts with its line number and "|".
Return one item in "scenes" for every line that describes a scene to shoot, and one item in "skipped" for every other line (headings, breaks, notes), with a short reason.
A line that names a scene (Scene, Sc, Sc. or സീൻ followed by a number) is always a scene, even when it has no clock time or says "after lunch": put it in "scenes" with time null. A shooting-day heading such as "DAY 28" is not a scene number.
For each scene:
- line: the line number it came from.
- number: the scene number exactly as written (for example "18" or "18A"), or null.
- time: the shooting time as 24-hour HH:mm, only when a clock time is written on that line ("8:30 AM" is "08:30", "2 PM" is "14:00", "14.30" is "14:30"). Words like morning, noon, evening or after lunch are not times: return null. Never guess a time.
- description: the scene description copied word for word from the line, without the scene number, the time (with its രാവിലെ / പകൽ / രാത്രി word) and the INT/EXT, DAY/NIGHT heading. Keep the original language, script and spelling.
- setting: INT, EXT or INT/EXT only if the line says so (int, ext, interior, exterior, inside, outside, അകത്ത്, പുറത്ത്), otherwise null.
- story_time: DAY or NIGHT only if the line gives the story time (day, night, പകൽ, രാത്രി), otherwise null. "Night market" or "night bus" are names, not story time.
- location: the set or place named on the line, copied as written, otherwise null.
- characters: names of characters on the line, reduced to the base name (രവിയും becomes രവി, Meerayum becomes Meera). Prefer the spelling from the known cast list when a name matches it.
Never invent anything that is not on the line.`;

export function aiLines(text) {
  return String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 200);
}

export function buildAiRequest(text, cast = []) {
  const lines = aiLines(text);
  const known = cast.length
    ? 'Known cast (character, then actor):\n' + cast.map(c => `- ${c.character} (${c.name})`).join('\n')
    : 'Known cast: none yet.';
  return {
    model: AI_MODEL,
    temperature: 0,
    max_tokens: 4096,
    // Reasoning off: it is slower here and, at low effort, it rambled past the token limit in testing.
    reasoning_effort: null,
    response_format: { type: 'json_schema', json_schema: { name: 'scene_list', strict: true, schema: AI_SCHEMA } },
    messages: [
      { role: 'system', content: AI_SYSTEM },
      { role: 'user', content: `${known}\n\nScene list:\n${lines.map((l, i) => `${i + 1}| ${l}`).join('\n')}` }
    ]
  };
}

/** Every clock time written in a piece of text, as HH:mm. */
export function allTimesInText(text) {
  const out = [];
  let rest = String(text || '');
  for (let guard = 0; guard < 20; guard++) {
    const t = findTimeInText(rest);
    if (!t) break;
    out.push(t.value);
    rest = rest.slice(t.index + t.length);
  }
  return out;
}

const CHILLU = { 'ൺ': 'ണ്', 'ൻ': 'ന്', 'ർ': 'ര്', 'ൽ': 'ല്', 'ൾ': 'ള്', 'ൿ': 'ക്' };
const fold = s => String(s || '').toLowerCase().normalize('NFC').replace(/[ൺൻർൽൾൿ]/g, c => CHILLU[c]).replace(/["'“”‘’.,()]/g, '').replace(/\s+/g, ' ').trim();
// Malayalam names take suffixes (ജോസ്മോൻ + ഉം = ജോസ്മോനും), so compare on the stem without a final virama.
const stem = s => s.replace(/\u0D4D$/, '');

/** Latin names reduced to their consonants and first vowel: "jaison" and "jason" both become "jsn-a". Other scripts give "". */
function soundKey(word) {
  const w = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!w || !/^[a-z .'-]+$/.test(String(word || '').toLowerCase())) return '';
  const cons = w.replace(/ph/g, 'f').replace(/th/g, 't').replace(/(.)[aeiouyhw]+/g, '$1').replace(/(.)\1+/g, '$1');
  return cons.length >= 3 ? `${cons}-${(w.match(/[aeiou]/) || [''])[0]}` : '';
}

/** Match character names (any language, inflected forms too) to cast members. */
export function matchCast(names, cast) {
  const ids = [];
  const unknown = [];
  const keysFor = c => {
    const parts = [c.name, ...String(c.character || '').split('/')].map(fold).filter(Boolean);
    const words = parts.flatMap(p => p.split(' ')).filter(w => w.length >= 3);
    return [...new Set([...parts, ...words].map(stem))];
  };
  const table = cast.map(c => ({ id: c.id, keys: keysFor(c) }));
  for (const raw of names || []) {
    const n = stem(fold(raw));
    if (!n) continue;
    let hit = table.find(t => t.keys.some(k => k === n || (k.length >= 3 && (n.startsWith(k) || k.startsWith(n) && n.length >= 3))));
    // Spoken names come back spelt the usual way ("Jason" for Jaison): match on the consonants,
    // but only when exactly one cast member sounds like it.
    if (!hit) {
      const sk = soundKey(n);
      const near = sk ? table.filter(t => t.keys.some(k => soundKey(k) === sk)) : [];
      if (near.length === 1) hit = near[0];
    }
    if (hit) { if (!ids.includes(hit.id)) ids.push(hit.id); } else if (!unknown.includes(raw.trim())) unknown.push(raw.trim());
  }
  return { ids, unknown };
}

/**
 * Turn the model's JSON into rows, checking it against the pasted text:
 * a time is kept only if it is written on that line, and wording is kept only if it was copied, not rewritten.
 */
const SETTING_HINT = /\b(?:int|ext|interior|exterior|inside|outside|indoors?|outdoors?)\b|അകത്ത്|പുറത്ത്|അകത്ത|പുറത്ത/i;
const STORY_HINT = /\b(?:day|night|morning|evening|noon|afternoon|dawn|dusk|sunset|sunrise)\b|പകൽ|രാത്രി|രാവിലെ|ഉച്ച|വൈകുന്നേരം|വൈകിട്ട്|സന്ധ്യ|പുലർച്ച/i;

export function rowsFromAi(result, text, cast = []) {
  const lines = aiLines(text);
  const items = new Map();
  for (const it of Array.isArray(result?.scenes) ? result.scenes : []) {
    const i = Number(it?.line) - 1;
    if (Number.isInteger(i) && lines[i] != null && !items.has(i)) items.set(i, it);
  }
  const skipped = new Map();
  for (const s of Array.isArray(result?.skipped) ? result.skipped : []) {
    const i = Number(s?.line) - 1;
    if (Number.isInteger(i) && lines[i] != null) skipped.set(i, trimmed(s.reason, 160).replace(/[.\s]+$/, ''));
  }
  return lines.map((line, i) => {
    const rule = parseSceneLine(line);
    const it = items.get(i);
    if (!it) {
      // A line the model skipped but that has a scene number is still a scene: keep what the line says.
      if (skipped.has(i) && !rule.number) return { ...rule, number: '', time: '', setting: '', storyTime: '', description: line, castIds: [], unknownCast: [], location: '', source: 'ai', ok: false, issues: [`Not a scene: ${skipped.get(i) || 'skipped'}`] };
      return { ...rule, castIds: [], unknownCast: [], location: '', source: 'rule' };
    }
    const flat = fold(line);
    const num = trimmed(it.number, 12).toUpperCase();
    const number = num && flat.includes(num.toLowerCase()) ? num : rule.number;
    const times = allTimesInText(line);
    const time = isValidTime(it.time) && times.includes(it.time) ? it.time : (times[0] || '');
    const desc = trimmed(it.description, 600);
    const description = desc && flat.includes(fold(desc)) ? (cleanAiDescription(desc) || rule.description) : rule.description;
    // INT/EXT and DAY/NIGHT are kept only when the line has a word that says so; otherwise the model guessed.
    const setting = SETTINGS.includes(it.setting) && SETTING_HINT.test(line) ? it.setting : rule.setting;
    const storyTime = STORY_TIMES.includes(it.story_time) && STORY_HINT.test(line) ? it.story_time : rule.storyTime;
    const loc = trimmed(it.location, 160);
    const location = loc && flat.includes(fold(loc)) ? loc : '';
    const { ids, unknown } = matchCast(it.characters, cast);
    const issues = [];
    if (!number) issues.push('No scene number found');
    if (!time) issues.push('No time found');
    if (!description) issues.push('No description found');
    return { line, number, time, description, setting, storyTime, location, castIds: ids, unknownCast: unknown, issues, ok: issues.length === 0, source: 'ai' };
  });
}

// A scene heading: INT/EXT (optionally with day/night), "interior, day" style, or DAY/NIGHT written in capitals.
const HEAD_RE = '(?:(?:INT\\.?\\s*[/-]\\s*EXT|INT|EXT)\\b\\.?(?:[\\s,./–—-]*(?:[Dd]ay|[Nn]ight|DAY|NIGHT)\\b\\.?)?|(?:[Ii]nterior|[Ee]xterior|INTERIOR|EXTERIOR)[\\s,./–—-]+(?:[Dd]ay|[Nn]ight|DAY|NIGHT)\\b\\.?|(?:DAY|NIGHT)\\b\\.?)';
const HEAD_END = new RegExp(`[\\s,;—–-]*${HEAD_RE}[\\s,;]*$`);
const HEAD_START = new RegExp(`^[\\s,;.—–-]*${HEAD_RE}[\\s,;.:—–-]*`);
/**
 * The model sometimes copies the time or the INT/EXT, DAY/NIGHT heading into the description.
 * Those already show as the time and the tags, so they come out of the description here.
 * Words like "night market" or "at night" stay: only a heading at the very start or end is taken off.
 */
export function cleanAiDescription(desc) {
  let t = String(desc || '');
  for (let k = 0; k < 3; k++) {
    const tm = findTimeInText(t);
    if (!tm) break;
    t = t.slice(0, tm.index).replace(/\b(?:at|by|from|around)\s*$/i, '') + ' ' + t.slice(tm.index + tm.length);
  }
  t = t.replace(/\s+([.,;:])/g, '$1').replace(/\s{2,}/g, ' ').trim();
  t = t.replace(HEAD_END, '').replace(HEAD_START, '');
  return t.replace(/^[\s\-—–:.,;|)]+/, '').replace(/[\s\-—–:,;|(]+$/, '').trim();
}

export class AiError extends Error {
  constructor(status, detail = '') { super(detail || `AI request failed (${status})`); this.status = status; this.detail = detail; }
}

export function aiErrorMessage(err) {
  if (err && err.name === 'AbortError') return 'The AI took too long to answer.';
  const s = err && err.status;
  if (s === 401 || s === 403) return 'The AI service isn’t set up correctly.';
  if (s === 429) return 'The AI is busy. Wait a minute and try again.';
  if (s === 404 || (s === 400 && /model/i.test(err.detail || ''))) return 'The AI model isn’t available right now.';
  if (s >= 500) return 'The AI service is having trouble right now.';
  if (s === 0 || s == null) return err && err.detail === 'bad-json' ? 'The AI sent back something Evide couldn’t read.' : 'Couldn’t reach the AI service.';
  return `The AI couldn’t read the list (${s}).`;
}

function aiHeaders(key, json = true) {
  const h = json ? { 'Content-Type': 'application/json' } : {};
  if (key) h['api-subscription-key'] = key;
  return h;
}

async function aiFail(res) {
  let detail = '';
  try { const j = await res.json(); detail = j?.error?.message || j?.detail || j?.message || ''; } catch { /* ignore */ }
  return new AiError(res.status, typeof detail === 'string' ? detail : JSON.stringify(detail));
}

export async function requestAiScenes({ text, cast = [], key = '', base = SARVAM_BASE, fetchImpl = globalThis.fetch, signal } = {}) {
  let res;
  try {
    res = await fetchImpl(`${base}/v1/chat/completions`, { method: 'POST', headers: aiHeaders(key), body: JSON.stringify(buildAiRequest(text, cast)), signal });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new AiError(0, 'network');
  }
  if (!res.ok) throw await aiFail(res);
  let parsed;
  let data;
  try {
    data = await res.json();
    const content = String(data?.choices?.[0]?.message?.content || '').replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '');
    parsed = JSON.parse(content);
  } catch { throw new AiError(0, 'bad-json'); }
  if (!parsed || !Array.isArray(parsed.scenes)) throw new AiError(0, 'bad-json');
  return { rows: rowsFromAi(parsed, text, cast), model: data.model || AI_MODEL };
}

/** Names worth biasing the speech model towards: cast, characters and sets on this sheet (Sarvam allows 50). */
export function speechKeyterms(state) {
  const out = [];
  // Sarvam wants one term per item, with no commas or semicolons inside a term.
  const add = v => String(v || '').split(/[,;/]/).forEach(part => { const t = trimmed(part, 60); if (t && !out.includes(t)) out.push(t); });
  for (const c of state?.cast || []) { add(c.name); add(c.character); }
  for (const s of state?.scenes || []) add(s.location);
  add(state?.day?.location);
  // Names in Latin letters go first: in testing, Malayalam-script terms mixed in among them made the
  // speech model spell English-sentence names oddly ("Jayasoon" for Jaison). Malayalam ones still help Malayalam speech.
  const latin = out.filter(t => /^[\x20-\x7E]+$/.test(t));
  return [...latin, ...out.filter(t => !latin.includes(t))].slice(0, 50);
}

/**
 * Speech to text with automatic language detection: language_code "unknown" lets Sarvam decide
 * whether the person spoke Malayalam, English or a mix, and it reports what it heard.
 */
export async function transcribeAudio({ blob, key = '', keyterms = [], base = SARVAM_BASE, fetchImpl = globalThis.fetch, signal, filename = 'speech.webm' } = {}) {
  const fd = new FormData();
  fd.append('file', blob, filename);
  fd.append('model', STT_MODEL);
  fd.append('language_code', 'unknown');
  fd.append('mode', 'transcribe');
  if (keyterms.length) fd.append('keyterms', JSON.stringify(keyterms.slice(0, 50)));
  let res;
  try {
    res = await fetchImpl(`${base}/speech-to-text`, { method: 'POST', headers: aiHeaders(key, false), body: fd, signal });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new AiError(0, 'network');
  }
  if (!res.ok) throw await aiFail(res);
  let j;
  try { j = await res.json(); } catch { throw new AiError(0, 'bad-json'); }
  return { text: trimmed(j?.transcript, 4000), language: typeof j?.language_code === 'string' ? j.language_code : '', probability: Number(j?.language_probability) || null };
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

/* ---------- many call sheets (like notes) ---------- */
export function emptyLibrary() {
  return { v: 2, activeId: '', sheets: [], trash: [] };
}

function normSheet(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const now = new Date().toISOString();
  const okStamp = v => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : now);
  return { id: trimmed(raw.id, 80) || uid(), createdAt: okStamp(raw.createdAt), updatedAt: okStamp(raw.updatedAt), state: normalizeState(raw.state) };
}

export function normalizeLibrary(raw) {
  const lib = emptyLibrary();
  if (!raw || typeof raw !== 'object') return lib;
  const seen = new Set();
  lib.sheets = (Array.isArray(raw.sheets) ? raw.sheets : []).map(normSheet).filter(Boolean)
    .filter(x => (seen.has(x.id) ? false : seen.add(x.id))).slice(0, MAX_SHEETS);
  lib.activeId = lib.sheets.some(x => x.id === raw.activeId) ? raw.activeId : (lib.sheets[0]?.id || '');
  lib.trash = (Array.isArray(raw.trash) ? raw.trash : []).map(t => {
    const x = normSheet(t);
    if (!x) return null;
    x.deletedAt = typeof t.deletedAt === 'string' && !Number.isNaN(Date.parse(t.deletedAt)) ? t.deletedAt : x.updatedAt;
    return x;
  }).filter(Boolean).filter(x => (seen.has(x.id) ? false : seen.add(x.id))).slice(0, MAX_TRASH);
  return lib;
}

/** Reads every sheet. A single-sheet save from an older Evide becomes the first sheet. */
export function loadLibrary(storage) {
  let raw = null;
  try { raw = storage.getItem(LIBRARY_KEY); } catch { return { lib: emptyLibrary(), status: 'unavailable' }; }
  if (raw != null) {
    try {
      const lib = normalizeLibrary(JSON.parse(raw));
      const purged = purgeTrash(lib);
      // "cleared": the person deleted every sheet; that is not a first visit, so no demo comes back.
      return { lib, status: lib.sheets.length ? 'ok' : 'cleared', purged };
    } catch {
      try { storage.setItem(`${LIBRARY_KEY}:corrupt-${Date.now()}`, raw); } catch { /* ignore */ }
      return { lib: emptyLibrary(), status: 'corrupt' };
    }
  }
  const old = loadState(storage);
  if (old.status === 'ok') {
    const lib = emptyLibrary();
    const sheet = normSheet({ state: old.state });
    lib.sheets = [sheet];
    lib.activeId = sheet.id;
    return { lib, status: 'migrated' };
  }
  return { lib: emptyLibrary(), status: old.status === 'corrupt' ? 'corrupt' : old.status === 'unavailable' ? 'unavailable' : 'empty' };
}

export function saveLibrary(storage, lib) {
  try {
    const out = x => ({ ...x, state: { ...x.state, v: SCHEMA_VERSION } });
    storage.setItem(LIBRARY_KEY, JSON.stringify({ v: 2, activeId: lib.activeId, sheets: lib.sheets.map(out), trash: (lib.trash || []).map(out) }));
    return true;
  } catch {
    return false;
  }
}

export function activeSheet(lib) {
  return lib.sheets.find(x => x.id === lib.activeId) || null;
}

/* ---------- the filled sample sheet ---------- */
/** Set once a browser has had its chance to get the Minnal Murali sample back. */
export const SAMPLE_FLAG_KEY = 'evide:sample-back:v1';
const SAMPLE_TITLE = /Minnal Murali|മിന്നൽ മുരളി/;

/** The filled Minnal Murali sample: its title plus at least one of its scenes (a next-day copy has no scenes yet). */
export function isSampleSheet(sh) {
  const st = sh && sh.state;
  if (!st || !SAMPLE_TITLE.test(st.day?.title || '')) return false;
  const nums = new Set(demoState().scenes.map(x => x.number));
  return (st.scenes || []).some(x => nums.has(x.number));
}

/**
 * Brings the filled sample back once for a browser whose copy is gone:
 * out of Trash if it is waiting there, otherwise as a fresh sheet. Does nothing if it is still in the list.
 */
export function bringSampleBack(lib, now = new Date()) {
  if (lib.sheets.some(isSampleSheet)) return { action: 'none' };
  const inTrash = sortTrash(lib.trash).find(isSampleSheet);
  if (inTrash) {
    const sh = restoreSheet(lib, inTrash.id);
    return sh ? { action: 'restored', id: sh.id } : { action: 'none' };
  }
  if (lib.sheets.length >= MAX_SHEETS) return { action: 'none' };
  const at = now.toISOString();
  const sh = { id: uid(), createdAt: at, updatedAt: at, state: demoState() };
  lib.sheets.push(sh);
  if (!lib.activeId) lib.activeId = sh.id;
  return { action: 'added', id: sh.id };
}

/* ---------- Trash ---------- */
/** Moves a sheet to Trash. If it was open, the most recently edited sheet left becomes the open one. */
export function trashSheet(lib, id, now = new Date()) {
  const i = lib.sheets.findIndex(x => x.id === id);
  if (i < 0) return null;
  const [sh] = lib.sheets.splice(i, 1);
  const gone = { ...sh, deletedAt: now.toISOString() };
  lib.trash = [gone, ...(lib.trash || []).filter(x => x.id !== id)].slice(0, MAX_TRASH);
  if (lib.activeId === id) lib.activeId = sortSheets(lib.sheets)[0]?.id || '';
  return gone;
}

/** Puts a sheet back with the others, as it was when it was deleted. */
export function restoreSheet(lib, id) {
  const i = (lib.trash || []).findIndex(x => x.id === id);
  if (i < 0) return null;
  const [t] = lib.trash.splice(i, 1);
  const { deletedAt, ...sh } = t;
  if (lib.sheets.some(x => x.id === sh.id)) sh.id = uid();
  lib.sheets.push(sh);
  if (!lib.activeId) lib.activeId = sh.id;
  return sh;
}

export function deleteForever(lib, id) {
  const before = (lib.trash || []).length;
  lib.trash = (lib.trash || []).filter(x => x.id !== id);
  return before !== lib.trash.length;
}

export function emptyTrash(lib) {
  const n = (lib.trash || []).length;
  lib.trash = [];
  return n;
}

export function trashDaysLeft(deletedAt, now = new Date(), days = TRASH_DAYS) {
  const gone = (now.getTime() - Date.parse(deletedAt)) / 86400000;
  return Math.max(0, Math.ceil(days - gone));
}

/** Removes sheets that have been in Trash for more than TRASH_DAYS. Returns how many went. */
export function purgeTrash(lib, now = new Date(), days = TRASH_DAYS) {
  const before = (lib.trash || []).length;
  lib.trash = (lib.trash || []).filter(x => trashDaysLeft(x.deletedAt, now, days) > 0);
  return before - lib.trash.length;
}

/** Deleted most recently first. */
export function sortTrash(trash) {
  return stableSort(trash || [], (a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt));
}

/** Most recently edited first, like a notes app. */
export function sortSheets(sheets) {
  return stableSort(sheets, (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

const PRODUCTION_FIELDS = ['title', 'company', 'director', 'producer', 'firstAd', 'contact', 'totalDays'];

/**
 * A fresh sheet. With `from`, it keeps the production details, the colour and the cast list,
 * and moves the day number on by one when it is a plain number. Date, calls and scenes start empty.
 */
export function newSheetState(from = null) {
  const st = emptyState();
  if (!from) return st;
  for (const k of PRODUCTION_FIELDS) st.day[k] = from.day[k] || '';
  st.color = from.color || '';
  if (/^\d+$/.test(from.day.dayNumber)) st.day.dayNumber = String(Number(from.day.dayNumber) + 1).padStart(from.day.dayNumber.length, '0');
  st.cast = from.cast.map(c => ({ id: uid(), name: c.name, character: c.character, callTime: '', makeup: '', onSet: '' }));
  return normalizeState(st);
}

/** An exact copy with new ids, so the two sheets never share scenes or cast. */
export function copySheetState(from) {
  const map = new Map(from.cast.map(c => [c.id, uid()]));
  return normalizeState({
    color: from.color,
    day: { ...from.day },
    cast: from.cast.map(c => ({ ...c, id: map.get(c.id) })),
    scenes: from.scenes.map(x => ({ ...x, id: uid(), castIds: x.castIds.map(id => map.get(id)).filter(Boolean) }))
  });
}

/* ---------- sheet colour ---------- */
export const SHEET_COLORS = [
  { hex: '#B4461A', name: 'Burnt orange' },
  { hex: '#B42345', name: 'Crimson' },
  { hex: '#7B3F8C', name: 'Plum' },
  { hex: '#3949AB', name: 'Indigo' },
  { hex: '#0F6E80', name: 'Teal' },
  { hex: '#2E7D4F', name: 'Forest' },
  { hex: '#86650A', name: 'Turmeric' },
  { hex: '#3F4650', name: 'Graphite' }
];
export const DEFAULT_COLOR = SHEET_COLORS[0].hex;

function hexToRgb(hex) {
  const h = normalizeColor(hex).slice(1);
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
}
function rgbToHex(rgb) {
  return '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
}
function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function hslToRgb([h, s, l]) {
  const k = n => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}
function luminance(rgb) {
  const [r, g, b] = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrastRatio(a, b) {
  const [l1, l2] = [luminance(hexToRgb(a)), luminance(hexToRgb(b))].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}
const mix = (rgb, other, t) => rgb.map((v, i) => v * t + other[i] * (1 - t));

/**
 * Shades for one sheet colour. The main shade is darkened until white text on it reads at 4.6:1 or better,
 * so any colour a user picks keeps buttons and the header card readable.
 */
export function accentPalette(input) {
  const base = normalizeColor(input) || DEFAULT_COLOR;
  let [h, s, l] = rgbToHsl(hexToRgb(base));
  let main = rgbToHex(hslToRgb([h, s, l]));
  for (let i = 0; i < 60 && contrastRatio(main, '#FFFFFF') < 4.6; i++) { l = Math.max(0, l - 0.01); main = rgbToHex(hslToRgb([h, s, l])); }
  const shade = dl => rgbToHex(hslToRgb([h, s, Math.max(0.04, Math.min(0.92, l + dl))]));
  const rgb = hexToRgb(main);
  const white = [255, 255, 255];
  return {
    base,
    '--brand-800': shade(-0.14),
    '--brand-700': shade(-0.07),
    '--brand-600': main,
    '--brand-500': shade(0.07),
    '--brand-400': shade(0.15),
    '--brand-100': rgbToHex(mix(rgb, white, 0.13)),
    '--brand-50': rgbToHex(mix(rgb, white, 0.06))
  };
}

/* ---------- voice: spoken scene lists ---------- */
const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const W_UNIT = `(?:${UNITS.join('|')})`;
const W_TENS = `(?:${TENS.filter(Boolean).join('|')})`;
const W_SMALL = `(?:${W_TENS}(?:[\\s-]+(?:${UNITS.slice(1, 10).join('|')}))?|${W_UNIT}|\\d{1,2})`;
const W_NUM = `(?:(?:${W_UNIT}|a|\\d)\\s+hundred(?:\\s+(?:and\\s+)?${W_SMALL})?|${W_SMALL})`;
// Minutes as spoken after an hour: "thirty", "forty five", "oh five", "15". A lone "two" is not minutes.
const W_MIN = `(?:oh\\s+${W_UNIT}|${W_TENS}(?:[\\s-]+(?:${UNITS.slice(1, 10).join('|')}))?|${UNITS.slice(10).join('|')}|\\d{2})`;

function wordsToNumber(phrase) {
  const p = String(phrase).toLowerCase().trim();
  if (/^\d+$/.test(p)) return Number(p);
  let total = 0, cur = 0;
  for (const w of p.split(/[\s-]+/)) {
    if (w === 'and') continue;
    if (w === 'a') { cur = 1; continue; }
    if (/^\d+$/.test(w)) { cur += Number(w); continue; }
    const u = UNITS.indexOf(w);
    if (u >= 0) { cur += u; continue; }
    const t = TENS.indexOf(w);
    if (t >= 2) { cur += t * 10; continue; }
    if (w === 'hundred') { cur = (cur || 1) * 100; continue; }
    return NaN;
  }
  return total + cur;
}

/**
 * Turns dictated words into the shorthand a scene list uses, so the same reader can work on speech:
 * "scene twenty three interior day at seven thirty a m" becomes "Scene 23 INT DAY at 7:30 AM".
 * Only scene numbers and times are rewritten; everything else stays as spoken.
 */
export function normalizeSpoken(text) {
  let s = String(text || '');
  const ampm = '(a\\.?\\s?m\\.?|p\\.?\\s?m\\.?)';
  const pmText = v => (/^p/i.test(v) ? 'PM' : 'AM');
  s = s.replace(/\b(?:new|next)\s+line\b[.,]?/gi, '\n');
  // scene numbers
  s = s.replace(new RegExp(`\\b(scene|seen|sc)\\.?\\s+(?:number\\s+|no\\.?\\s+)?(${W_NUM})(?:\\s?([a-d])\\b(?!\\s*\\.?\\s?m\\b))?`, 'gi'), (m, word, num, letter) => {
    const n = wordsToNumber(num);
    return Number.isFinite(n) && n > 0 && n < 1000 ? `Scene ${n}${letter ? letter.toUpperCase() : ''}` : m;
  });
  // half past seven, quarter past eight, quarter to nine
  s = s.replace(new RegExp(`\\b(half|quarter)\\s+(past|to)\\s+(${W_SMALL})(?:\\s+${ampm})?`, 'gi'), (m, part, dir, num, ap) => {
    let h = wordsToNumber(num);
    if (!(h >= 1 && h <= 12)) return m;
    let min = part.toLowerCase() === 'half' ? 30 : 15;
    if (dir.toLowerCase() === 'to') { min = 60 - min; h = h === 1 ? 12 : h - 1; }
    return `${h}:${String(min).padStart(2, '0')}${ap ? ' ' + pmText(ap) : ''}`;
  });
  // seven thirty a m / 7 30 pm / ten o'clock / seven a.m.
  s = s.replace(new RegExp(`(?<!Scene )\\b(${W_SMALL})(?:\\s+(${W_MIN}))?\\s*(?:o'?\\s?clock\\s*)?${ampm}(?![a-z])`, 'gi'), (m, hw, mw, ap) => {
    const h = wordsToNumber(hw);
    const min = mw ? wordsToNumber(String(mw).replace(/^oh\s+/i, '')) : 0;
    if (!(h >= 1 && h <= 12) || !(min >= 0 && min <= 59)) return m;
    return `${h}:${String(min).padStart(2, '0')} ${pmText(ap)}`;
  });
  s = s.replace(new RegExp(`\\b(${W_SMALL})\\s+o'?\\s?clock\\b`, 'gi'), (m, hw) => {
    const h = wordsToNumber(hw);
    return h >= 0 && h <= 23 ? `${h}:00` : m;
  });
  // "at seven thirty", "from 14 30"
  s = s.replace(new RegExp(`\\b(at|by|from|around|till|until)\\s+(${W_SMALL})\\s+(${W_MIN})\\b(?!:)`, 'gi'), (m, pre, hw, mw) => {
    const h = wordsToNumber(hw), min = wordsToNumber(String(mw).replace(/^oh\s+/i, ''));
    if (!(h >= 0 && h <= 23) || !(min >= 0 && min <= 59)) return m;
    return `${pre} ${h}:${String(min).padStart(2, '0')}`;
  });
  // scene headings
  s = s.replace(/\binterior\s*(?:\/|or|and|slash)?\s*exterior\b/gi, 'INT/EXT')
    .replace(/\binterior\b/gi, 'INT').replace(/\bexterior\b/gi, 'EXT')
    .replace(/\b(INT\/EXT|INT|EXT)\b[\s,]+(day|night|Day|Night|DAY|NIGHT)\b/g, (m, a, b) => `${a} ${b.toUpperCase()}`);
  return s.split('\n').map(l => l.replace(/[ \t]{2,}/g, ' ').trim()).filter(Boolean).join('\n');
}

/* ---------- smart order ---------- */
/**
 * Proposes times for scenes that have none, the way an AD blocks a day: day exteriors first while the light lasts,
 * scenes at the same set kept together to avoid company moves, night scenes last and not before sunset.
 * Scenes that already have a time keep it; proposed scenes are fitted around them.
 * Length: the scene's own minutes, else its pages at about an hour a page, else `minutes`.
 */
export function planTimes(rows, { start, minutes = 60, sunset = '' } = {}) {
  if (!isValidTime(start)) return [];
  const len = r => (r.duration > 0 ? r.duration : pagesToNumber(r.pages) ? Math.max(15, Math.round(pagesToNumber(r.pages) * 60 / 5) * 5) : minutes);
  const fixed = rows.map((r, i) => ({ r, i })).filter(x => isValidTime(x.r.time)).map(x => ({ from: toMinutes(x.r.time), to: toMinutes(x.r.time) + len(x.r) }));
  const todo = rows.map((r, i) => ({ r, i })).filter(x => !isValidTime(x.r.time));
  const locKey = r => trimmed(r.location).toLowerCase();
  const firstAt = new Map();
  todo.forEach((x, k) => { const key = locKey(x.r); if (!firstAt.has(key)) firstAt.set(key, k); });
  const extAt = new Map();
  todo.forEach(x => { const key = locKey(x.r); if (x.r.setting === 'EXT' && x.r.storyTime !== 'NIGHT') extAt.set(key, true); });
  const settingRank = st => (st === 'EXT' ? 0 : st === 'INT/EXT' ? 1 : st === 'INT' ? 2 : 1);
  const ordered = stableSort(todo, (a, b) =>
    (a.r.storyTime === 'NIGHT') - (b.r.storyTime === 'NIGHT') ||
    (extAt.get(locKey(b.r)) ? 1 : 0) - (extAt.get(locKey(a.r)) ? 1 : 0) ||
    firstAt.get(locKey(a.r)) - firstAt.get(locKey(b.r)) ||
    settingRank(a.r.setting) - settingRank(b.r.setting));
  let cursor = toMinutes(start);
  const out = [];
  for (const x of ordered) {
    if (x.r.storyTime === 'NIGHT' && isValidTime(sunset)) cursor = Math.max(cursor, toMinutes(sunset));
    const d = len(x.r);
    let moved = true;
    while (moved) {
      moved = false;
      for (const f of fixed) if (cursor < f.to && cursor + d > f.from) { cursor = f.to; moved = true; }
    }
    cursor = Math.ceil(cursor / 5) * 5;
    if (cursor + d > 24 * 60) break;
    out.push({ index: x.i, time: fromMinutes(cursor), minutes: d });
    fixed.push({ from: cursor, to: cursor + d });
    cursor += d;
  }
  return out;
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
    k: state.color || '',
    d: [d.date, d.location, d.generalCall, d.title, d.dayNumber, d.wrapTime, d.notes, d.company, d.director,
      d.producer, d.firstAd, d.contact, d.totalDays, d.shootingCall, d.hospital, d.weather, d.sunrise, d.sunset],
    c: state.cast.map(c => [c.name, c.character, c.callTime, c.makeup, c.onSet]),
    s: state.scenes.map(s => [s.number, s.description, s.time, s.setting, s.storyTime, s.location, s.castIds.map(id => idx.get(id)).filter(i => i != null), s.duration || 0, includeNotes ? s.notes : '', s.pages])
  };
}

export function stateFromPayload(p) {
  if (!p || p.v !== 1 || !Array.isArray(p.d) || !Array.isArray(p.c) || !Array.isArray(p.s)) throw new Error('bad-shape');
  const cast = p.c.map((r, i) => ({ id: 'c' + i, name: r[0], character: r[1], callTime: r[2], makeup: r[3], onSet: r[4] }));
  const d = p.d;
  const raw = {
    color: p.k,
    day: {
      date: d[0], location: d[1], generalCall: d[2], title: d[3], dayNumber: d[4], wrapTime: d[5], notes: d[6], company: d[7], director: d[8],
      producer: d[9], firstAd: d[10], contact: d[11], totalDays: d[12], shootingCall: d[13], hospital: d[14], weather: d[15], sunrise: d[16], sunset: d[17]
    },
    cast,
    scenes: p.s.map((r, i) => ({ id: 's' + i, number: r[0], description: r[1], time: r[2], setting: r[3], storyTime: r[4], location: r[5], castIds: (Array.isArray(r[6]) ? r[6] : []).map(n => 'c' + n), duration: r[7] || null, notes: r[8] || '', pages: r[9] || '' }))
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
/**
 * Sample day for Minnal Murali (2021). Cast, characters, crew and filming places are public
 * (film credits; Onmanorama interview with production designer Manu Jagadh, 4 Jan 2022).
 * The scene list and every timing are illustrative, written for this demo, not the production's schedule.
 */
export const DEMO_NOTE = 'Sample sheet for the Evide demo. Cast, crew and places are public details of Minnal Murali (2021); the scenes and timings are made up.';

export function demoState() {
  const jaison = uid(), josemon = uid(), shibu = uid(), usha = uid(), biji = uid(), saajan = uid();
  return normalizeState({
    day: {
      date: '2026-12-15',
      location: 'Kurukkanmoola set, Byrakuppa',
      generalCall: '06:00',
      title: 'മിന്നൽ മുരളി (Minnal Murali)',
      dayNumber: '27',
      wrapTime: '19:30',
      company: 'Weekend Blockbusters',
      director: 'Basil Joseph',
      producer: 'Sophia Paul',
      shootingCall: '07:30',
      notes: `Unit base at the junction set. Keep Jaison’s shirt and mundu from Sc 12 for Sc 23 and Sc 40. Generator and lighting check for the carnival at 17:00.\n\n${DEMO_NOTE}`
    },
    cast: [
      { id: jaison, name: 'Tovino Thomas', character: 'ജെയ്സൺ / Jaison', callTime: '06:30' },
      { id: josemon, name: 'Vasisht Umesh', character: 'ജോസ്മോൻ / Josemon', callTime: '07:00' },
      { id: shibu, name: 'Guru Somasundaram', character: 'ഷിബു / Shibu', callTime: '09:30' },
      { id: usha, name: 'Shelly Kishore', character: 'ഉഷ / Usha', callTime: '10:00' },
      { id: biji, name: 'Femina George', character: 'ബ്രൂസ് ലീ ബിജി / Bruce Lee Biji', callTime: '12:30' },
      { id: saajan, name: 'Baiju Santhosh', character: 'എസ്.ഐ. സാജൻ / S.I. Saajan', callTime: '14:30' }
    ],
    scenes: [
      { id: uid(), number: '12', description: 'ജെയ്സൺ തയ്യൽക്കടയിൽ ഒരു കോട്ട് തുന്നുന്നു. Josemon watches from the doorway.', time: '07:30', setting: 'INT', storyTime: 'DAY', location: 'Tailor shop set, junction', duration: 90, castIds: [jaison, josemon], notes: 'Treadle sewing machine, measuring tape, half-stitched shirts on hangers. Josemon’s round glasses.' },
      { id: uid(), number: '23', description: 'Jaison tests how fast he can run along the river; Josemon keeps time on a stopwatch.', time: '09:30', setting: 'EXT', storyTime: 'DAY', location: 'Riverbank, Byrakuppa', duration: 90, castIds: [jaison, josemon], notes: 'Stacked river stones by art team. Safety swimmer on standby. Keep phones and the stopwatch dry.' },
      { id: uid(), number: '31', description: 'ഷിബു ചായക്കടയിൽ ചായ അടിക്കുന്നു; ഉഷ കടയുടെ മുന്നിലൂടെ നടന്നുപോകുന്നു.', time: '11:30', setting: 'INT', storyTime: 'DAY', location: 'Tea shop set, junction', duration: 60, castIds: [shibu, usha], notes: 'Tea glasses, snack jars, kettle on the boil, transistor radio. Six background villagers.' },
      { id: uid(), number: '40', description: 'Bruce Lee Biji runs her karate class on the school ground; Jaison stops to watch.', time: '13:30', setting: 'EXT', storyTime: 'DAY', location: 'School ground set', duration: 90, castIds: [biji, jaison], notes: 'Twelve child background artists in karate uniforms, mats, whistle.' },
      { id: uid(), number: '46', description: 'S.I. Saajan questions Jaison at the police station.', time: '15:30', setting: 'INT', storyTime: 'DAY', location: 'Police station set', duration: 60, castIds: [saajan, jaison], notes: 'Police jeep parked outside, case files, wall clock set to 4:10.' },
      { id: uid(), number: '58', description: 'ക്രിസ്മസ് കാർണിവൽ: crowds, stalls and the giant wheel lit up for the night.', time: '18:00', setting: 'EXT', storyTime: 'NIGHT', location: 'Carnival ground, Byrakuppa', duration: 75, castIds: [jaison, biji, josemon], notes: 'Giant wheel lights, 80 background artists, generator check at 17:00.' }
    ]
  });
}
