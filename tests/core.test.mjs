import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../js/core.js';

test('formats 24-hour times as 12-hour, including midnight and noon', () => {
  assert.equal(C.formatTime12('00:00'), '12:00 AM');
  assert.equal(C.formatTime12('12:00'), '12:00 PM');
  assert.equal(C.formatTime12('06:05'), '6:05 AM');
  assert.equal(C.formatTime12('23:59'), '11:59 PM');
  assert.equal(C.formatTime12('24:00'), '');
  assert.equal(C.formatTime12('7:30'), '');
});

test('sorts scenes by shooting time, not scene number', () => {
  const scenes = [{ number: '32', time: '14:00' }, { number: '18', time: '08:30' }, { number: '24', time: '10:30' }];
  assert.deepEqual(C.sortScenes(scenes).map(s => s.time), ['08:30', '10:30', '14:00']);
});

test('equal times fall back to natural scene number order', () => {
  const scenes = [{ number: '18B', time: '09:00' }, { number: '9', time: '09:00' }, { number: '18A', time: '09:00' }, { number: '18', time: '09:00' }];
  assert.deepEqual(C.sortScenes(scenes).map(s => s.number), ['9', '18', '18A', '18B']);
});

test('scene numbers stay text, so 18A is valid', () => {
  assert.deepEqual(C.validateScene({ number: '18A', description: 'Courtyard', time: '10:30' }), {});
});

test('blank required fields and bad times are rejected', () => {
  const e = C.validateScene({ number: ' ', description: '', time: '25:00' });
  assert.ok(e.number && e.description && e.time);
  const c = C.validateCast({ name: '', character: '', callTime: '' });
  assert.ok(c.name && c.character && c.callTime);
  const d = C.validateDay({ date: '2026-02-30', location: '', generalCall: '' });
  assert.ok(d.date && d.location && d.generalCall);
  assert.equal(C.validateDay({ date: '2026-12-15', location: 'Ollur', generalCall: '06:00', wrapTime: '05:00' }).wrapTime, 'Wrap / end must be after the general call.');
});

test('schedule merges crew call, artist calls, scenes and wrap in time order', () => {
  const st = C.demoState();
  const kinds = C.buildSchedule(st).map(e => `${e.kind}@${e.time}`);
  assert.deepEqual(kinds, ['crew@06:00', 'cast@06:30', 'cast@07:00', 'shoot@07:30', 'scene@07:30', 'cast@09:30', 'scene@09:30', 'cast@10:00', 'scene@11:30', 'cast@12:30', 'scene@13:30', 'cast@14:30', 'scene@15:30', 'scene@18:00', 'wrap@19:30']);
});

test('filtering by one artist keeps only their call and their scenes', () => {
  const st = C.demoState();
  const shibu = st.cast.find(c => c.name === 'Guru Somasundaram');
  const evs = C.buildSchedule(st, { personId: shibu.id });
  assert.deepEqual(evs.map(e => e.kind), ['crew', 'shoot', 'cast', 'scene', 'wrap']);
  assert.equal(evs[3].scene.number, '31');
});

test('warns when an artist is called after their first scene', () => {
  const st = C.demoState();
  const jaison = st.cast.find(c => c.name === 'Tovino Thomas');
  jaison.callTime = '08:00';
  const w = C.castWarnings(st);
  assert.match(w[jaison.id], /after Scene 12 starts at 7:30 AM/);
});

test('removing a cast member drops their stale ids from scenes on normalise', () => {
  const st = C.demoState();
  const jaison = st.cast.find(c => c.name === 'Tovino Thomas');
  st.cast = st.cast.filter(c => c !== jaison);
  const n = C.normalizeState(st);
  assert.ok(n.scenes.every(s => !s.castIds.includes(jaison.id)));
});

test('Malayalam, English and Manglish survive a storage round trip', () => {
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const st = C.demoState();
  st.scenes[0].description = 'Ravi veettil ethunnu — ഏറെ നാളുകൾക്കുശേഷം.';
  assert.equal(C.saveState(storage, st), true);
  const back = C.loadState(storage);
  assert.equal(back.status, 'ok');
  assert.equal(back.state.scenes[0].description, 'Ravi veettil ethunnu — ഏറെ നാളുകൾക്കുശേഷം.');
  assert.equal(back.state.day.title, 'മിന്നൽ മുരളി (Minnal Murali)');
  assert.equal(back.state.day.director, 'Basil Joseph');
});

test('corrupt saved data falls back to a blank sheet and keeps a backup', () => {
  const mem = new Map([[C.STORAGE_KEY, '{not json']]);
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const res = C.loadState(storage);
  assert.equal(res.status, 'corrupt');
  assert.deepEqual(res.state, C.emptyState());
  assert.ok([...mem.keys()].some(k => k.startsWith(C.STORAGE_KEY + ':corrupt-')));
});

test('normaliseState survives garbage input', () => {
  for (const junk of [null, 42, 'x', [], { scenes: 'no', cast: [null, 3, {}] }, { day: { date: 'tomorrow', generalCall: '6am' } }]) {
    const s = C.normalizeState(junk);
    assert.ok(Array.isArray(s.scenes) && Array.isArray(s.cast));
    assert.equal(s.day.date, '');
  }
});

test('paste importer reads numbers and times and keeps the wording', () => {
  const rows = C.parseSceneList(`Scene 18 — Ravi veettil ethunnu, Meera aayi samsarikkunnu. Interior, day. 8:30 AM
Scene 24 — വീടിന്റെ മുറ്റം. രവിയും മീരയും. 10:30 AM
Scene 32 — Ravi meets Suresh at chayakada. 2 PM
18A - Courtyard rain, EXT night - 19:45`);
  assert.deepEqual(rows.map(r => [r.number, r.time]), [['18', '08:30'], ['24', '10:30'], ['32', '14:00'], ['18A', '19:45']]);
  assert.equal(rows[0].description, 'Ravi veettil ethunnu, Meera aayi samsarikkunnu.', 'the heading at the end shows as tags, not in the text');
  assert.equal(rows[3].description, 'Courtyard rain');
  assert.equal(rows[1].description, 'വീടിന്റെ മുറ്റം. രവിയും മീരയും.');
  assert.deepEqual([rows[0].setting, rows[0].storyTime], ['INT', 'DAY']);
  assert.deepEqual([rows[3].setting, rows[3].storyTime], ['EXT', 'NIGHT']);
  assert.ok(rows.every(r => r.ok));
});

test('paste importer flags missing times instead of guessing', () => {
  const [row] = C.parseSceneList('Scene 40 — Night market crowd. Evening.');
  assert.equal(row.ok, false);
  assert.equal(row.time, '');
  assert.equal(row.storyTime, '');
  assert.deepEqual(row.issues, ['No time found']);
});

test('share link round-trips public fields and leaves notes out by default', async () => {
  const st = C.demoState();
  const token = await C.encodeShare(st);
  const { state: back } = await C.decodeShare(token);
  assert.equal(back.day.title, st.day.title);
  assert.equal(back.day.company, 'Weekend Blockbusters');
  assert.deepEqual(back.scenes.map(s => [s.number, s.time, s.description]), st.scenes.map(s => [s.number, s.time, s.description]));
  assert.deepEqual(back.cast.map(c => c.name), st.cast.map(c => c.name));
  assert.equal(back.scenes[0].castIds.length, 2);
  assert.equal(back.scenes[5].castIds.length, 3);
  assert.ok(back.scenes.every(s => s.notes === ''));
  const withNotes = await C.decodeShare(await C.encodeShare(st, { includeNotes: true }));
  assert.equal(withNotes.state.scenes[0].notes, st.scenes[0].notes);
});

test('damaged share links fail with a clear message', async () => {
  await assert.rejects(C.decodeShare('z.@@@'), /damaged/);
  await assert.rejects(C.decodeShare('z.AAAA'), /damaged/);
  await assert.rejects(C.decodeShare(''), /empty or too long/);
  await assert.rejects(C.decodeShare('j.' + Buffer.from('{"v":2}').toString('base64url')), /isn’t an Evide call sheet/);
});

test('day grid puts overlapping events side by side', () => {
  const evs = [
    { kind: 'scene', time: '09:00', scene: { duration: 60 } },
    { kind: 'cast', time: '09:30' },
    { kind: 'scene', time: '11:00', scene: { duration: 30 } }
  ];
  const laid = C.layoutDayGrid(evs);
  assert.deepEqual(laid.map(i => [i.col, i.cols]), [[0, 2], [1, 2], [0, 1]]);
});

test('title splits into Malayalam and English parts', () => {
  assert.deepEqual(C.splitTitle('മഴയോർമ്മ (Mazhayorma)'), { main: 'മഴയോർമ്മ', sub: 'Mazhayorma' });
  assert.deepEqual(C.splitTitle('Kaathal'), { main: 'Kaathal', sub: '' });
});

/* ---------- AI reader ---------- */
const CAST = [
  { id: 'j', name: 'Tovino Thomas', character: 'ജെയ്സൺ / Jaison', callTime: '06:30' },
  { id: 'o', name: 'Vasisht Umesh', character: 'ജോസ്മോൻ / Josemon', callTime: '07:00' },
  { id: 's', name: 'Guru Somasundaram', character: 'ഷിബു / Shibu', callTime: '09:30' }
];
const LIST = `DAY 28, Kurukkanmoola
Sc 61 — Jaison and Josemon test his strength on the mango tree. EXT, day. 7:15 AM
സീൻ 62 — ഷിബു ചായക്കടയിൽ നിന്ന് ഇറങ്ങുന്നു. പകൽ 10.30
Scene 64 - Saajan and Jaison at the police station, after lunch`;

test('AI request numbers each line, lists the cast and asks for strict JSON', () => {
  const body = C.buildAiRequest(LIST, CAST);
  assert.equal(body.model, 'sarvam-105b');
  assert.equal(body.temperature, 0);
  assert.equal(body.reasoning_effort, null);
  assert.equal(body.max_tokens, 4096);
  assert.match(body.messages[0].content, /is always a scene/);
  assert.match(body.messages[0].content, /"DAY 28" is not a scene number/);
  assert.equal(body.response_format.type, 'json_schema');
  assert.equal(body.response_format.json_schema.strict, true);
  const user = body.messages[1].content;
  assert.match(user, /1\| DAY 28, Kurukkanmoola/);
  assert.match(user, /4\| Scene 64/);
  assert.match(user, /ജെയ്സൺ \/ Jaison \(Tovino Thomas\)/);
});

test('AI rows keep only times written on the line and copied wording', () => {
  const ai = {
    scenes: [
      { line: 2, number: '61', time: '07:15', description: 'Jaison and Josemon test his strength on the mango tree.', setting: 'EXT', story_time: 'DAY', location: 'mango tree', characters: ['Jaison', 'Josemon'] },
      { line: 3, number: '62', time: '10:30', description: 'Shibu leaves the tea shop', setting: null, story_time: 'DAY', location: 'ചായക്കട', characters: ['ഷിബു'] },
      { line: 4, number: '64', time: '14:00', description: 'Saajan and Jaison at the police station, after lunch', setting: null, story_time: null, location: 'police station', characters: ['Saajan', 'Jaison'] }
    ],
    skipped: [{ line: 1, reason: 'heading' }]
  };
  const rows = C.rowsFromAi(ai, LIST, CAST);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].ok, false);
  assert.match(rows[0].issues[0], /Not a scene: heading/);
  assert.deepEqual([rows[1].number, rows[1].time, rows[1].setting, rows[1].storyTime, rows[1].location], ['61', '07:15', 'EXT', 'DAY', 'mango tree']);
  assert.deepEqual(rows[1].castIds, ['j', 'o']);
  assert.equal(rows[2].time, '10:30');
  assert.equal(rows[2].description, 'ഷിബു ചായക്കടയിൽ നിന്ന് ഇറങ്ങുന്നു.', 'a translated description is replaced by the words on the line');
  assert.deepEqual(rows[2].castIds, ['s']);
  assert.equal(rows[3].time, '', 'a time the model made up is dropped');
  assert.equal(rows[3].ok, false);
  assert.deepEqual(rows[3].issues, ['No time found']);
  assert.deepEqual(rows[3].unknownCast, ['Saajan']);
});

test('a line with a scene number that the model skipped stays a scene', () => {
  const rows = C.rowsFromAi({ scenes: [], skipped: [{ line: 1, reason: 'no clock time' }, { line: 2, reason: 'heading' }] }, 'Scene 64 - police station, after lunch\nDAY 28', CAST);
  assert.deepEqual([rows[0].source, rows[0].number, rows[0].time, rows[0].ok], ['rule', '64', '', false]);
  assert.deepEqual([rows[1].source, rows[1].ok], ['ai', false]);
  assert.match(rows[1].issues[0], /Not a scene: heading/);
  const dotted = C.rowsFromAi({ scenes: [], skipped: [{ line: 1, reason: 'Shooting-day heading.' }] }, 'DAY 28', CAST);
  assert.equal(dotted[0].issues[0], 'Not a scene: Shooting-day heading', 'no double full stop in the message');
});

test('lines the model left out fall back to the built-in reader', () => {
  const rows = C.rowsFromAi({ scenes: [], skipped: [] }, 'Scene 7 — kitchen 6 PM', CAST);
  assert.deepEqual([rows[0].source, rows[0].number, rows[0].time], ['rule', '7', '18:00']);
});

test('INT/EXT and DAY/NIGHT from the model are kept only when the line says so', () => {
  const ai = { scenes: [
    { line: 1, number: '31', time: null, description: 'ഷിബു ചായക്കടയിൽ', setting: 'EXT', story_time: 'DAY', location: null, characters: [] },
    { line: 2, number: '32', time: null, description: 'ഷിബു ചായക്കടയുടെ പുറത്ത്', setting: 'EXT', story_time: 'NIGHT', location: null, characters: [] }], skipped: [] };
  const rows = C.rowsFromAi(ai, 'സീൻ 31, ഷിബു ചായക്കടയിൽ\nസീൻ 32, രാത്രി, ഷിബു ചായക്കടയുടെ പുറത്ത്', []);
  assert.deepEqual([rows[0].setting, rows[0].storyTime], ['', '']);
  assert.deepEqual([rows[1].setting, rows[1].storyTime], ['EXT', 'NIGHT']);
});

test('time and heading copied into an AI description are taken out', () => {
  const c = C.cleanAiDescription;
  assert.equal(c('Jaison and Josemon test his strength on the mango tree. EXT, day.'), 'Jaison and Josemon test his strength on the mango tree.');
  assert.equal(c('ഷിബു ചായക്കടയിൽ നിന്ന് ഉഷയെ കാണാൻ ഇറങ്ങുന്നു. പകൽ 10.30'), 'ഷിബു ചായക്കടയിൽ നിന്ന് ഉഷയെ കാണാൻ ഇറങ്ങുന്നു.');
  assert.equal(c('Biji travel agency-il ticket book cheyyunnu. Interior, day 1 PM'), 'Biji travel agency-il ticket book cheyyunnu.');
  assert.equal(c('INT/EXT DAY Jaison runs, 7:30 AM'), 'Jaison runs');
  assert.deepEqual(['Scene 63 - Biji travel agency-il ticket book cheyyunnu. Interior, day 1 PM', 'Sc 61 — Jaison climbs the mango tree. EXT, day. 7:15 AM'].map(l => C.parseSceneLine(l).description), ['Biji travel agency-il ticket book cheyyunnu.', 'Jaison climbs the mango tree.'], 'the built-in reader takes a heading off the end too');
  assert.equal(C.parseSceneLine('Scene 70 — rain on the bridge at night 4 PM').description, 'rain on the bridge at night');
  for (const keep of ['Night market crowd scatters', 'Usha waits at the bus stop at night', 'Interior design shop', 'Extra crowd gathers', 'Saajan and Jaison at the police station, after lunch']) assert.equal(c(keep), keep);
  const rows = C.rowsFromAi({ scenes: [{ line: 1, number: '61', time: '07:15', description: 'Jaison climbs the mango tree. EXT, day. 7:15 AM', setting: 'EXT', story_time: 'DAY', location: null, characters: [] }], skipped: [] }, 'Sc 61 — Jaison climbs the mango tree. EXT, day. 7:15 AM', []);
  assert.equal(rows[0].description, 'Jaison climbs the mango tree.');
});

test('a spoken name spelt the usual way still finds the artist', () => {
  assert.deepEqual(C.matchCast(['Jason'], CAST).ids, ['j']);
  assert.deepEqual(C.matchCast(['Jason', 'Josemon'], CAST).ids, ['j', 'o']);
  assert.deepEqual(C.matchCast(['Jasmine'], CAST).unknown, ['Jasmine'], 'Josemon has the same consonants but not the same first vowel');
  assert.deepEqual(C.matchCast(['Ravi'], CAST).unknown, ['Ravi'], 'different consonants do not match');
  const twins = [{ id: 'a', name: 'Jaison', character: '' }, { id: 'b', name: 'Jayson', character: '' }];
  assert.deepEqual(C.matchCast(['Jason'], twins).unknown, ['Jason'], 'no guess when two artists sound alike');
});

test('cast matching handles Malayalam suffixes and English spellings', () => {
  const { ids, unknown } = C.matchCast(['ജോസ്മോനും', 'ജെയ്സണും', 'shibu', 'Pothan'], CAST);
  assert.deepEqual(ids, ['o', 'j', 's']);
  assert.deepEqual(unknown, ['Pothan']);
});

const fakeFetch = (status, payload) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => payload });

test('AI request returns checked rows from the model reply', async () => {
  const reply = { model: 'sarvam-105b', choices: [{ message: { content: JSON.stringify({ scenes: [{ line: 1, number: '7', time: '18:00', description: 'kitchen', setting: 'INT', story_time: null, location: null, characters: [] }], skipped: [] }) } }] };
  let sent;
  const res = await C.requestAiScenes({ text: 'Scene 7 — inside the kitchen 6 PM', key: 'test-key', fetchImpl: async (url, init) => { sent = { url, init }; return fakeFetch(200, reply)(); } });
  assert.equal(sent.url, 'https://api.sarvam.ai/v1/chat/completions');
  assert.equal(sent.init.headers['api-subscription-key'], 'test-key');
  assert.equal(sent.init.headers.Authorization, undefined);
  assert.equal(res.model, 'sarvam-105b');
  assert.deepEqual([res.rows[0].number, res.rows[0].time, res.rows[0].setting], ['7', '18:00', 'INT']);
});

test('a reply wrapped in a code fence is still read', async () => {
  const content = '```json\n' + JSON.stringify({ scenes: [{ line: 1, number: '7', time: '18:00', description: 'kitchen', setting: null, story_time: null, location: null, characters: [] }], skipped: [] }) + '\n```';
  const res = await C.requestAiScenes({ text: 'Scene 7 — kitchen 6 PM', key: 'k', fetchImpl: fakeFetch(200, { choices: [{ message: { content } }] }) });
  assert.equal(res.rows[0].number, '7');
});

test('AI errors turn into plain messages', async () => {
  await assert.rejects(C.requestAiScenes({ text: 'x', key: 'bad', fetchImpl: fakeFetch(403, { error: { message: 'Invalid API key' } }) }), e => /isn’t set up correctly/.test(C.aiErrorMessage(e)));
  await assert.rejects(C.requestAiScenes({ text: 'x', key: 'k', fetchImpl: fakeFetch(429, {}) }), e => /AI is busy/.test(C.aiErrorMessage(e)));
  await assert.rejects(C.requestAiScenes({ text: 'x', key: 'k', fetchImpl: fakeFetch(200, { choices: [{ message: { content: 'not json' } }] }) }), e => /couldn’t read/.test(C.aiErrorMessage(e)));
  await assert.rejects(C.requestAiScenes({ text: 'x', key: 'k', fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }), e => /Couldn’t reach the AI service/.test(C.aiErrorMessage(e)));
});

test('speech goes to Sarvam with language detection and the sheet names as key terms', async () => {
  let sent;
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm' });
  const res = await C.transcribeAudio({ blob, key: 'test-key', keyterms: ['Tovino Thomas', 'Jaison'], fetchImpl: async (url, init) => { sent = { url, init }; return fakeFetch(200, { transcript: 'സീൻ 31, രാവിലെ 11:30', language_code: 'ml-IN', language_probability: 0.98 })(); } });
  assert.equal(sent.url, 'https://api.sarvam.ai/speech-to-text');
  assert.equal(sent.init.headers['api-subscription-key'], 'test-key');
  assert.equal(sent.init.headers['Content-Type'], undefined, 'the browser sets the multipart boundary');
  const fd = sent.init.body;
  assert.equal(fd.get('model'), 'saaras:v4');
  assert.equal(fd.get('language_code'), 'unknown');
  assert.equal(fd.get('mode'), 'transcribe');
  assert.deepEqual(JSON.parse(fd.get('keyterms')), ['Tovino Thomas', 'Jaison']);
  assert.equal(fd.get('file').size, 3);
  assert.deepEqual(res, { text: 'സീൻ 31, രാവിലെ 11:30', language: 'ml-IN', probability: 0.98 });
  assert.equal(C.languageName(res.language), 'Malayalam');
  await assert.rejects(C.transcribeAudio({ blob, key: 'k', fetchImpl: fakeFetch(429, {}) }), e => /AI is busy/.test(C.aiErrorMessage(e)));
});

test('key terms come from the cast, characters and sets on the sheet', () => {
  const st = { day: { location: 'Kurukkanmoola' }, cast: CAST, scenes: [{ location: 'Tea shop' }, { location: 'Kurukkanmoola' }] };
  assert.deepEqual(C.speechKeyterms(st), ['Tovino Thomas', 'Jaison', 'Vasisht Umesh', 'Josemon', 'Guru Somasundaram', 'Shibu', 'Tea shop', 'Kurukkanmoola', 'ജെയ്സൺ', 'ജോസ്മോൻ', 'ഷിബു'], 'Latin-letter names first, then Malayalam ones');
  const demo = C.speechKeyterms(C.demoState());
  assert.ok(demo.length <= 50 && demo.every(t => !/[,;]/.test(t)), 'no commas or semicolons inside a term');
  assert.ok(demo.includes('Byrakuppa') && demo.includes('Tailor shop set'));
});

test('times said in Malayalam pick morning or evening from the word before them', () => {
  const t = s => C.findTimeInText(s)?.value || null;
  assert.equal(t('സീൻ 31, രാവിലെ 11:30.'), '11:30');
  assert.equal(t('വൈകുന്നേരം 6.30'), '18:30');
  assert.equal(t('ഉച്ചയ്ക്ക് 2 മണിക്ക്'), '14:00');
  assert.equal(t('രാത്രി 9 മണി'), '21:00');
  assert.equal(t('രാത്രി 8:00 കാർണിവൽ'), '20:00');
  assert.equal(t('evening 6:30'), '18:30');
  assert.equal(t('2 മണിക്കൂർ'), null, 'hours of duration are not a clock time');
  assert.equal(t('സീൻ 62, പകൽ 10 മണി 30 മിനിറ്റ്. ഷിബു ചായക്കടയിൽ'), '10:30', 'what Sarvam writes for a spoken Malayalam time');
  assert.equal(t('വൈകുന്നേരം 6 മണിക്ക് 15 മിനിറ്റിന്'), '18:15');
  const sp = C.parseSceneLine('സീൻ 62, പകൽ 10 മണി 30 മിനിറ്റ്. ഷിബു ചായക്കടയിൽ നിന്ന് ഉഷയെ കാണാൻ ഇറങ്ങുന്നു.');
  assert.deepEqual([sp.number, sp.time, sp.storyTime, sp.description], ['62', '10:30', 'DAY', 'ഷിബു ചായക്കടയിൽ നിന്ന് ഉഷയെ കാണാൻ ഇറങ്ങുന്നു.']);
  const en2 = C.parseSceneLine(C.normalizeSpoken('Scene sixty-one, Exterior, Day seven fifteen A.M. Jaison and Josemon test his strength on the mango tree.'));
  assert.deepEqual([en2.number, en2.time, en2.setting, en2.storyTime, en2.description], ['61', '07:15', 'EXT', 'DAY', 'Jaison and Josemon test his strength on the mango tree.'], 'spoken English with a comma between exterior and day');
  const ml = C.parseSceneLine('സീൻ 31, രാവിലെ 11:30. ഷിബു ചായക്കടയിൽ ചായ അടിക്കുന്നു.');
  assert.deepEqual([ml.number, ml.time, ml.description], ['31', '11:30', 'ഷിബു ചായക്കടയിൽ ചായ അടിക്കുന്നു.'], 'the period word goes with the time');
  assert.equal(C.parseSceneLine('സീൻ 9 — ഉത്സവപ്പറമ്പ്, രാത്രി 8:00').storyTime, 'NIGHT');
  assert.equal(C.parseSceneLine('സീൻ 31 — ഷിബു ചായക്കടയിൽ, വൈകിട്ട് 5.15').time, '17:15');
  const en = C.parseSceneLine(C.normalizeSpoken('Scene 23. Exterior day, 9:30 a.m. Jaison runs along the river.'));
  assert.deepEqual([en.number, en.time, en.setting, en.storyTime, en.description], ['23', '09:30', 'EXT', 'DAY', 'Jaison runs along the river.'], 'what Sarvam writes for spoken English');
});

