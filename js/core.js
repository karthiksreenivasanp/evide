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
  return { date: '', location: '', generalCall: '', title: '', dayNumber: '', wrapTime: '', notes: '', company: '', director: '' };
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
    notes: trimmed(d.notes, 2000),
    company: trimmed(d.company, 120),
    director: trimmed(d.director, 120)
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

/* ---------- AI scene reader (Groq, OpenAI-compatible API) ---------- */
export const AI_ENDPOINT = 'https://api.groq.com/openai/v1';
export const AI_MODELS = [
  { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B, most accurate' },
  { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B, fastest' }
];
export const AI_DEFAULT_MODEL = AI_MODELS[0].id;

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
For each scene:
- line: the line number it came from.
- number: the scene number exactly as written (for example "18" or "18A"), or null.
- time: the shooting time as 24-hour HH:mm, only when a clock time is written on that line ("8:30 AM" is "08:30", "2 PM" is "14:00", "14.30" is "14:30"). Words like morning, noon, evening or after lunch are not times: return null. Never guess a time.
- description: the scene description copied word for word from the line, without the scene number and the time. Keep the original language, script and spelling.
- setting: INT, EXT or INT/EXT only if the line says so (int, ext, interior, exterior, inside, outside, അകത്ത്, പുറത്ത്), otherwise null.
- story_time: DAY or NIGHT only if the line gives the story time (day, night, പകൽ, രാത്രി), otherwise null. "Night market" or "night bus" are names, not story time.
- location: the set or place named on the line, copied as written, otherwise null.
- characters: names of characters on the line, reduced to the base name (രവിയും becomes രവി, Meerayum becomes Meera). Prefer the spelling from the known cast list when a name matches it.
Never invent anything that is not on the line.`;

export function aiLines(text) {
  return String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 200);
}

export function buildAiRequest(text, cast = [], model = AI_DEFAULT_MODEL) {
  const lines = aiLines(text);
  const known = cast.length
    ? 'Known cast (character, then actor):\n' + cast.map(c => `- ${c.character} (${c.name})`).join('\n')
    : 'Known cast: none yet.';
  return {
    model,
    temperature: 0,
    max_completion_tokens: 4096,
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
    const hit = table.find(t => t.keys.some(k => k === n || (k.length >= 3 && (n.startsWith(k) || k.startsWith(n) && n.length >= 3))));
    if (hit) { if (!ids.includes(hit.id)) ids.push(hit.id); } else if (!unknown.includes(raw.trim())) unknown.push(raw.trim());
  }
  return { ids, unknown };
}

/**
 * Turn the model's JSON into rows, checking it against the pasted text:
 * a time is kept only if it is written on that line, and wording is kept only if it was copied, not rewritten.
 */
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
    if (Number.isInteger(i) && lines[i] != null) skipped.set(i, trimmed(s.reason, 160));
  }
  return lines.map((line, i) => {
    const rule = parseSceneLine(line);
    const it = items.get(i);
    if (!it) {
      if (skipped.has(i)) return { ...rule, number: '', time: '', setting: '', storyTime: '', description: line, castIds: [], unknownCast: [], location: '', source: 'ai', ok: false, issues: [`Not a scene: ${skipped.get(i) || 'skipped'}`] };
      return { ...rule, castIds: [], unknownCast: [], location: '', source: 'rule' };
    }
    const flat = fold(line);
    const num = trimmed(it.number, 12).toUpperCase();
    const number = num && flat.includes(num.toLowerCase()) ? num : rule.number;
    const times = allTimesInText(line);
    const time = isValidTime(it.time) && times.includes(it.time) ? it.time : (times[0] || '');
    const desc = trimmed(it.description, 600);
    const description = desc && flat.includes(fold(desc)) ? desc : rule.description;
    const setting = SETTINGS.includes(it.setting) ? it.setting : rule.setting;
    const storyTime = STORY_TIMES.includes(it.story_time) ? it.story_time : rule.storyTime;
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

export class AiError extends Error {
  constructor(status, detail = '') { super(detail || `AI request failed (${status})`); this.status = status; this.detail = detail; }
}

export function aiErrorMessage(err) {
  if (err && err.name === 'AbortError') return 'Groq took too long to answer.';
  const s = err && err.status;
  if (s === 401 || s === 403) return 'Groq rejected the API key. Check it in AI helper.';
  if (s === 429) return 'Groq’s rate limit was reached. Wait a minute and try again.';
  if (s === 404 || (s === 400 && /model/i.test(err.detail || ''))) return 'That Groq model isn’t available. Pick another one in AI helper.';
  if (s >= 500) return 'Groq is having trouble right now. Try again shortly.';
  if (s === 0 || s == null) return err && err.detail === 'bad-json' ? 'Groq sent back something Evide couldn’t read.' : 'Couldn’t reach Groq. Check the internet connection.';
  return `Groq couldn’t read the list (${s}).`;
}

function aiHeaders(key) {
  const h = { 'Content-Type': 'application/json' };
  if (key) h.Authorization = `Bearer ${key}`;
  return h;
}

export async function requestAiScenes({ text, cast = [], key = '', model = AI_DEFAULT_MODEL, endpoint = AI_ENDPOINT, fetchImpl = globalThis.fetch, signal } = {}) {
  let res;
  try {
    res = await fetchImpl(`${endpoint}/chat/completions`, { method: 'POST', headers: aiHeaders(key), body: JSON.stringify(buildAiRequest(text, cast, model)), signal });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new AiError(0, 'network');
  }
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json())?.error?.message || ''; } catch { /* ignore */ }
    throw new AiError(res.status, detail);
  }
  let parsed;
  let data;
  try {
    data = await res.json();
    parsed = JSON.parse(data?.choices?.[0]?.message?.content || '');
  } catch { throw new AiError(0, 'bad-json'); }
  if (!parsed || !Array.isArray(parsed.scenes)) throw new AiError(0, 'bad-json');
  return { rows: rowsFromAi(parsed, text, cast), model: data.model || model };
}

export async function checkAiKey({ key = '', endpoint = AI_ENDPOINT, fetchImpl = globalThis.fetch, signal } = {}) {
  let res;
  try { res = await fetchImpl(`${endpoint}/models`, { headers: aiHeaders(key), signal }); } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new AiError(0, 'network');
  }
  if (!res.ok) throw new AiError(res.status);
  try { const j = await res.json(); return (j.data || []).map(m => m.id); } catch { return []; }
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
    d: [d.date, d.location, d.generalCall, d.title, d.dayNumber, d.wrapTime, d.notes, d.company, d.director],
    c: state.cast.map(c => [c.name, c.character, c.callTime]),
    s: state.scenes.map(s => [s.number, s.description, s.time, s.setting, s.storyTime, s.location, s.castIds.map(id => idx.get(id)).filter(i => i != null), s.duration || 0, includeNotes ? s.notes : ''])
  };
}

export function stateFromPayload(p) {
  if (!p || p.v !== 1 || !Array.isArray(p.d) || !Array.isArray(p.c) || !Array.isArray(p.s)) throw new Error('bad-shape');
  const cast = p.c.map((r, i) => ({ id: 'c' + i, name: r[0], character: r[1], callTime: r[2] }));
  const raw = {
    day: { date: p.d[0], location: p.d[1], generalCall: p.d[2], title: p.d[3], dayNumber: p.d[4], wrapTime: p.d[5], notes: p.d[6], company: p.d[7], director: p.d[8] },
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
