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
  assert.deepEqual(kinds, ['crew@06:00', 'cast@06:30', 'cast@07:00', 'scene@08:30', 'scene@10:30', 'cast@13:00', 'scene@14:00', 'wrap@17:30']);
});

test('filtering by one artist keeps only their call and their scenes', () => {
  const st = C.demoState();
  const suresh = st.cast.find(c => c.name === 'Vishnu Menon');
  const evs = C.buildSchedule(st, { personId: suresh.id });
  assert.deepEqual(evs.map(e => e.kind), ['crew', 'cast', 'scene', 'wrap']);
  assert.equal(evs[2].scene.number, '32');
});

test('warns when an artist is called after their first scene', () => {
  const st = C.demoState();
  const ravi = st.cast.find(c => c.name === 'Arjun Krishnan');
  ravi.callTime = '09:00';
  const w = C.castWarnings(st);
  assert.match(w[ravi.id], /after Scene 18 starts at 8:30 AM/);
});

test('removing a cast member drops their stale ids from scenes on normalise', () => {
  const st = C.demoState();
  const ravi = st.cast.find(c => c.name === 'Arjun Krishnan');
  st.cast = st.cast.filter(c => c !== ravi);
  const n = C.normalizeState(st);
  assert.ok(n.scenes.every(s => !s.castIds.includes(ravi.id)));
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
  assert.equal(back.state.day.title, 'മഴയോർമ്മ (Mazhayorma)');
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
  assert.deepEqual(back.scenes.map(s => [s.number, s.time, s.description]), st.scenes.map(s => [s.number, s.time, s.description]));
  assert.deepEqual(back.cast.map(c => c.name), st.cast.map(c => c.name));
  assert.equal(back.scenes[0].castIds.length, 2);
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
