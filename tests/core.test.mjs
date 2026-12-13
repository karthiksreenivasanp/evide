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
  assert.equal(C.validateDay({ date: '2026-12-15', location: 'Ollur', generalCall: '06:00', wrapTime: '05:00' }).wrapTime, 'Wrap must be after the general call.');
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
  assert.equal(rows[0].description, 'Ravi veettil ethunnu, Meera aayi samsarikkunnu. Interior, day.');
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
  const body = C.buildAiRequest(LIST, CAST, 'openai/gpt-oss-20b');
  assert.equal(body.model, 'openai/gpt-oss-20b');
  assert.equal(body.temperature, 0);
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
  assert.equal(rows[2].description, 'ഷിബു ചായക്കടയിൽ നിന്ന് ഇറങ്ങുന്നു. പകൽ', 'a translated description is replaced by the words on the line');
  assert.deepEqual(rows[2].castIds, ['s']);
  assert.equal(rows[3].time, '', 'a time the model made up is dropped');
  assert.equal(rows[3].ok, false);
  assert.deepEqual(rows[3].issues, ['No time found']);
  assert.deepEqual(rows[3].unknownCast, ['Saajan']);
});

test('lines the model left out fall back to the built-in reader', () => {
  const rows = C.rowsFromAi({ scenes: [], skipped: [] }, 'Scene 7 — kitchen 6 PM', CAST);
  assert.deepEqual([rows[0].source, rows[0].number, rows[0].time], ['rule', '7', '18:00']);
});

test('cast matching handles Malayalam suffixes and English spellings', () => {
  const { ids, unknown } = C.matchCast(['ജോസ്മോനും', 'ജെയ്സണും', 'shibu', 'Pothan'], CAST);
  assert.deepEqual(ids, ['o', 'j', 's']);
  assert.deepEqual(unknown, ['Pothan']);
});

const fakeFetch = (status, payload) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => payload });

test('AI request returns checked rows from the model reply', async () => {
  const reply = { model: 'openai/gpt-oss-120b', choices: [{ message: { content: JSON.stringify({ scenes: [{ line: 1, number: '7', time: '18:00', description: 'kitchen', setting: 'INT', story_time: null, location: null, characters: [] }], skipped: [] }) } }] };
  let sent;
  const res = await C.requestAiScenes({ text: 'Scene 7 — kitchen 6 PM', key: 'gsk_test', fetchImpl: async (url, init) => { sent = { url, init }; return fakeFetch(200, reply)(); } });
  assert.equal(sent.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(sent.init.headers.Authorization, 'Bearer gsk_test');
  assert.equal(res.model, 'openai/gpt-oss-120b');
  assert.deepEqual([res.rows[0].number, res.rows[0].time, res.rows[0].setting], ['7', '18:00', 'INT']);
});

test('AI errors turn into plain messages', async () => {
  await assert.rejects(C.requestAiScenes({ text: 'x', key: 'bad', fetchImpl: fakeFetch(401, { error: { message: 'Invalid API Key' } }) }), e => /isn’t set up correctly/.test(C.aiErrorMessage(e)));
  await assert.rejects(C.requestAiScenes({ text: 'x', key: 'k', fetchImpl: fakeFetch(429, {}) }), e => /AI is busy/.test(C.aiErrorMessage(e)));
  await assert.rejects(C.requestAiScenes({ text: 'x', key: 'k', fetchImpl: fakeFetch(200, { choices: [{ message: { content: 'not json' } }] }) }), e => /couldn’t read/.test(C.aiErrorMessage(e)));
  await assert.rejects(C.requestAiScenes({ text: 'x', key: 'k', fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }), e => /Couldn’t reach the AI service/.test(C.aiErrorMessage(e)));
  assert.deepEqual(await C.checkAiKey({ key: 'k', fetchImpl: fakeFetch(200, { data: [{ id: 'openai/gpt-oss-120b' }] }) }), ['openai/gpt-oss-120b']);
});
