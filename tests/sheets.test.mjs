import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../js/core.js';

const memStore = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m };
};

test('a single sheet saved by an older Evide becomes the first of many', () => {
  const store = memStore({ [C.STORAGE_KEY]: JSON.stringify(C.demoState()) });
  const { lib, status } = C.loadLibrary(store);
  assert.equal(status, 'migrated');
  assert.equal(lib.sheets.length, 1);
  assert.equal(lib.activeId, lib.sheets[0].id);
  assert.equal(lib.sheets[0].state.scenes.length, 6);
});

test('many sheets save and load with the open one remembered', () => {
  const store = memStore();
  assert.equal(C.loadLibrary(store).status, 'empty');
  const lib = C.emptyLibrary();
  const a = { id: 'a', createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z', state: C.demoState() };
  const b = { id: 'b', createdAt: '2026-12-02T10:00:00Z', updatedAt: '2026-12-03T10:00:00Z', state: C.newSheetState(a.state) };
  lib.sheets = [a, b]; lib.activeId = 'b';
  assert.ok(C.saveLibrary(store, lib));
  const back = C.loadLibrary(store);
  assert.equal(back.status, 'ok');
  assert.equal(back.lib.activeId, 'b');
  assert.deepEqual(C.sortSheets(back.lib.sheets).map(x => x.id), ['b', 'a']);
});

test('deleted sheets wait in Trash, come back, and leave for good after 30 days', () => {
  const store = memStore();
  const lib = C.emptyLibrary();
  const mk = (id, upd) => ({ id, createdAt: '2026-12-01T10:00:00Z', updatedAt: upd, state: C.newSheetState() });
  lib.sheets = [mk('a', '2026-12-01T10:00:00Z'), mk('b', '2026-12-03T10:00:00Z'), mk('c', '2026-12-02T10:00:00Z')];
  lib.activeId = 'b';
  const gone = C.trashSheet(lib, 'b', new Date('2026-12-10T09:00:00Z'));
  assert.equal(gone.deletedAt, '2026-12-10T09:00:00.000Z');
  assert.deepEqual(lib.sheets.map(x => x.id), ['a', 'c']);
  assert.equal(lib.activeId, 'c', 'the most recently edited sheet left opens');
  assert.equal(C.trashDaysLeft(gone.deletedAt, new Date('2026-12-11T09:00:00Z')), 29);
  C.trashSheet(lib, 'a', new Date('2026-12-12T09:00:00Z'));
  assert.deepEqual(C.sortTrash(lib.trash).map(x => x.id), ['a', 'b']);
  assert.ok(C.saveLibrary(store, lib));
  const back = C.loadLibrary(store).lib;
  assert.deepEqual(back.trash.map(x => x.id).sort(), ['a', 'b']);
  const r = C.restoreSheet(back, 'b');
  assert.equal(r.deletedAt, undefined);
  assert.deepEqual(back.sheets.map(x => x.id).sort(), ['b', 'c']);
  assert.deepEqual(back.trash.map(x => x.id), ['a']);
  assert.equal(C.restoreSheet(back, 'zz'), null);
  assert.equal(C.purgeTrash(back, new Date('2027-01-10T09:00:00Z')), 0, 'day 29: still there');
  assert.equal(C.purgeTrash(back, new Date('2027-01-11T09:00:01Z')), 1, 'after 30 days it goes');
  C.trashSheet(back, 'b'); C.trashSheet(back, 'c');
  assert.equal(back.activeId, '');
  assert.ok(C.deleteForever(back, 'b'));
  assert.equal(C.emptyTrash(back), 1);
  assert.ok(C.saveLibrary(store, back));
  assert.equal(C.loadLibrary(store).status, 'cleared', 'all deleted is not a first visit: the demo does not come back');
});

test('the filled sample comes back: from Trash if it is there, otherwise as a new sheet, never twice', () => {
  const mk = (id, state) => ({ id, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z', state });
  const other = C.newSheetState();
  other.day.title = 'Second unit';
  // deleted for good: added as a new sheet; the open sheet stays open
  const lib = C.emptyLibrary();
  lib.sheets = [mk('a', other)]; lib.activeId = 'a';
  const r = C.bringSampleBack(lib, new Date('2026-12-14T09:00:00Z'));
  assert.equal(r.action, 'added');
  assert.equal(lib.sheets.length, 2);
  const back = lib.sheets.find(x => x.id === r.id);
  assert.equal(back.state.scenes.length, C.demoState().scenes.length);
  assert.equal(back.updatedAt, '2026-12-14T09:00:00.000Z');
  assert.equal(lib.activeId, 'a');
  assert.deepEqual(C.bringSampleBack(lib), { action: 'none' }, 'already there: nothing added');
  // waiting in Trash: restored instead of copied
  const lib2 = C.emptyLibrary();
  lib2.sheets = [mk('a', other)]; lib2.activeId = 'a';
  C.trashSheet(lib2, (lib2.sheets.push(mk('s', C.demoState())), 's'));
  const r2 = C.bringSampleBack(lib2);
  assert.deepEqual([r2.action, lib2.sheets.length, lib2.trash.length], ['restored', 2, 0]);
  // every sheet deleted: the sample becomes the open sheet
  const lib3 = C.emptyLibrary();
  const r3 = C.bringSampleBack(lib3);
  assert.equal(lib3.activeId, r3.id);
  // a next-day copy (same title, no scenes) is not the filled sample
  const next = C.newSheetState(C.demoState());
  assert.equal(C.isSampleSheet(mk('n', next)), false);
  assert.equal(C.isSampleSheet(mk('d', C.demoState())), true);
});

test('a sheet in Trash older than 30 days is removed when Evide opens', () => {
  const store = memStore({ [C.LIBRARY_KEY]: JSON.stringify({ v: 2, activeId: 'a', sheets: [{ id: 'a', state: C.emptyState() }], trash: [{ id: 'old', deletedAt: '2020-01-01T00:00:00Z', state: C.emptyState() }, { id: 'new', deletedAt: new Date().toISOString(), state: C.emptyState() }] }) });
  const r = C.loadLibrary(store);
  assert.equal(r.purged, 1);
  assert.deepEqual(r.lib.trash.map(x => x.id), ['new']);
});

test('broken saved sheets are kept aside and a blank list starts', () => {
  const store = memStore({ [C.LIBRARY_KEY]: '{oops' });
  const r = C.loadLibrary(store);
  assert.equal(r.status, 'corrupt');
  assert.ok([...store.m.keys()].some(k => k.startsWith(C.LIBRARY_KEY + ':corrupt-')));
});

test('next day keeps the production and cast, not the day', () => {
  const from = C.demoState();
  from.color = '#0F6E80';
  const next = C.newSheetState(from);
  assert.equal(next.day.title, from.day.title);
  assert.equal(next.day.producer, 'Sophia Paul');
  assert.equal(next.day.dayNumber, '28');
  assert.equal(next.color, '#0F6E80');
  assert.equal(next.day.date, '');
  assert.equal(next.day.generalCall, '');
  assert.equal(next.scenes.length, 0);
  assert.equal(next.cast.length, from.cast.length);
  assert.ok(next.cast.every(c => c.callTime === ''));
  assert.ok(next.cast.every(c => !from.cast.some(o => o.id === c.id)));
});

test('a copy shares no ids with the original', () => {
  const from = C.demoState();
  const copy = C.copySheetState(from);
  assert.equal(copy.scenes.length, from.scenes.length);
  assert.ok(copy.scenes.every(s => !from.scenes.some(o => o.id === s.id)));
  const ids = new Set(copy.cast.map(c => c.id));
  assert.ok(copy.scenes.every(s => s.castIds.every(id => ids.has(id))));
});

test('any picked colour keeps white text readable', () => {
  for (const hex of ['#FFE000', '#B4461A', '#7FFFD4', '#FFFFFF', '#000000', '#0F6E80', '#ff69b4']) {
    const p = C.accentPalette(hex);
    assert.ok(C.contrastRatio(p['--brand-600'], '#FFFFFF') >= 4.5, hex + ' ' + p['--brand-600']);
    assert.ok(C.contrastRatio(p['--brand-700'], p['--brand-100']) >= 4.5, hex + ' tint text');
  }
  assert.equal(C.normalizeColor('b4461a'), '#B4461A');
  assert.equal(C.normalizeColor('#abc'), '#AABBCC');
  assert.equal(C.normalizeColor('red'), '');
});

test('dictated scene lines become shorthand the reader understands', () => {
  const said = C.normalizeSpoken('scene twenty three interior day at seven thirty a m Jaison runs to the river');
  assert.equal(said, 'Scene 23 INT DAY at 7:30 AM Jaison runs to the river');
  const row = C.parseSceneLine(said);
  assert.equal(row.number, '23');
  assert.equal(row.time, '07:30');
  assert.equal(row.setting, 'INT');
  assert.equal(row.storyTime, 'DAY');
  assert.equal(C.normalizeSpoken('scene number twelve a exterior night ten p.m. carnival'), 'Scene 12A EXT NIGHT 10:00 PM carnival');
  assert.equal(C.normalizeSpoken('seen forty six half past three p m police station'), 'Scene 46 3:30 PM police station');
  assert.equal(C.normalizeSpoken('scene 58 quarter to six pm wheel lights'), 'Scene 58 5:45 PM wheel lights');
  assert.equal(C.normalizeSpoken('scene one hundred and four at fourteen thirty tea shop'), 'Scene 104 at 14:30 tea shop');
  assert.equal(C.normalizeSpoken('scene 9 at 11 o\'clock new line scene ten 2 pm'), 'Scene 9 at 11:00\nScene 10 2:00 PM');
  // Words that are not scene numbers or times are left alone.
  assert.equal(C.normalizeSpoken('two men fight near the tea shop'), 'two men fight near the tea shop');
  assert.equal(C.normalizeSpoken('സീൻ 62 ഷിബു ചായക്കടയിൽ 10.30'), 'സീൻ 62 ഷിബു ചായക്കടയിൽ 10.30');
});

test('smart order puts day exteriors first, keeps sets together, nights last and fits around fixed times', () => {
  const rows = [
    { number: '1', time: '', setting: 'INT', storyTime: 'DAY', location: 'Tea shop' },
    { number: '2', time: '', setting: 'EXT', storyTime: 'NIGHT', location: 'Carnival' },
    { number: '3', time: '', setting: 'EXT', storyTime: 'DAY', location: 'River' },
    { number: '4', time: '10:00', setting: 'INT', storyTime: 'DAY', location: 'Police station', duration: 60 },
    { number: '5', time: '', setting: 'INT', storyTime: 'DAY', location: 'River', duration: 30 },
    { number: '6', time: '', setting: 'INT', storyTime: 'DAY', location: 'Tea shop', pages: '1 4/8' }
  ];
  const plan = C.planTimes(rows, { start: '08:00', minutes: 60, sunset: '18:10' });
  const at = Object.fromEntries(plan.map(p => [rows[p.index].number, p.time]));
  assert.deepEqual(plan.map(p => rows[p.index].number), ['3', '5', '1', '6', '2']);
  assert.equal(at['3'], '08:00');
  assert.equal(at['5'], '09:00');
  assert.equal(at['1'], '11:00'); // 9:30 + 60 would hit the fixed 10:00 scene, so it moves after it
  assert.equal(at['6'], '12:00');
  assert.equal(at['2'], '18:10'); // night waits for sunset
  assert.equal(plan.find(p => rows[p.index].number === '6').minutes, 90);
  assert.equal(at['4'], undefined);
  assert.deepEqual(C.planTimes(rows, { start: '' }), []);
});

test('new fields: pages, shooting call, sun times, total days, makeup and on-set', () => {
  assert.ok(C.isValidPages('1 3/8') && C.isValidPages('3/8') && C.isValidPages('2'));
  assert.ok(!C.isValidPages('1.5') && !C.isValidPages('9/8'));
  assert.equal(C.pagesToNumber('1 3/8'), 1.375);
  assert.equal(C.formatPages(2.625), '2 5/8');
  const day = { date: '2026-12-15', location: 'Byrakuppa', generalCall: '06:00', shootingCall: '05:30', sunrise: '18:00', sunset: '06:00', dayNumber: '27', totalDays: '20' };
  const e = C.validateDay(day);
  assert.ok(e.shootingCall && e.sunset && e.totalDays);
  assert.deepEqual(C.validateDay({ ...day, shootingCall: '07:30', sunrise: '06:30', sunset: '18:05', totalDays: '45' }), {});
  const c = C.validateCast({ name: 'A', character: 'B', callTime: '07:00', makeup: '06:30', onSet: '06:45' });
  assert.ok(c.makeup && c.onSet);
  assert.deepEqual(C.validateCast({ name: 'A', character: 'B', callTime: '07:00', makeup: '07:15', onSet: '08:00' }), {});
  assert.ok(C.validateScene({ number: '1', description: 'x', time: '07:00', pages: '1.5' }).pages);
});

test('shooting call joins the schedule after the crew call', () => {
  const st = C.demoState();
  const ev = C.buildSchedule(st).slice(0, 3).map(e => e.kind + '@' + e.time);
  assert.deepEqual(ev, ['crew@06:00', 'cast@06:30', 'cast@07:00']);
  const all = C.buildSchedule(st).map(e => e.kind + '@' + e.time);
  assert.ok(all.indexOf('shoot@07:30') < all.indexOf('scene@07:30'));
});

test('share links carry the colour and the new fields', async () => {
  const st = C.demoState();
  st.color = '#3949AB';
  st.day.hospital = 'Taluk hospital, Kushalnagar';
  st.cast[0].makeup = '06:45';
  st.scenes[0].pages = '1 2/8';
  const back = await C.decodeShare(await C.encodeShare(st));
  assert.equal(back.state.color, '#3949AB');
  assert.equal(back.state.day.hospital, 'Taluk hospital, Kushalnagar');
  assert.equal(back.state.day.producer, 'Sophia Paul');
  assert.equal(back.state.day.shootingCall, '07:30');
  assert.equal(back.state.cast[0].makeup, '06:45');
  assert.equal(back.state.scenes[0].pages, '1 2/8');
});

test('cast ID numbers follow the order artists were added', () => {
  const st = C.demoState();
  const n = C.castNumbers(st);
  assert.equal(n.get(st.cast[0].id), 1);
  assert.equal(n.get(st.cast[5].id), 6);
});
