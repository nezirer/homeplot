import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { toCentreLines, trimOrphanEnds } from '../src/plan.js';
import { localIds, keys, copyData, removeData, markOpened, readList, lastProject, isHomeHidden, setHomeHidden, slug, blankPlan, LIST, cleanName } from '../src/projects.js';
import { variantStore } from '../src/variants.js';
import { project } from './helpers.mjs';

const memLS = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k),
    key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, m };
};

test('the frozen sample plan matches projects/ev/plan.json and builds closed centre-line walls', () => {
  // ev-plan.json = frozen copy of projects/ev/plan.json, so a Yapı edit of the sample does not fail the other tests
  const plan = JSON.parse(fs.readFileSync(new URL('./fixtures/ev-plan.json', import.meta.url), 'utf8'));
  const WALLS = trimOrphanEnds(toCentreLines(plan.faceWalls), plan.rooms);
  assert.equal(WALLS.length, plan.faceWalls.length);
  assert.ok(WALLS.every((w) => w.length === 6 && w.slice(0, 5).every(Number.isFinite)));
});

test('project ev keeps the original storage keys; others are namespaced', () => {
  assert.deepEqual(keys('ev'), { store: 'ev-tasarim-v1', index: 'ev-variants', photos: 'ev-photos', prefix: null });
  assert.deepEqual(keys('yazlik'), { store: 'ev-p:yazlik:tasarim-v1', index: 'ev-p:yazlik:variants', photos: 'ev-photos:yazlik', prefix: 'ev-p:yazlik:' });
});

test('variant store on a project uses only that project\'s keys', () => {
  const ls = memLS({ 'ev-tasarim-v1': '{"v":9,"items":[],"notes":[{"id":1}]}', 'ev-variants': '{"active":"main","list":[{"id":"main","name":"A"}]}' });
  const k = keys('yazlik'), st = variantStore(() => ls, k.store, k.index);
  st.write('{"v":9,"items":[],"notes":[]}');
  st.create('Kopya', '{"v":9,"items":[]}');
  assert.equal(ls.getItem('ev-tasarim-v1'), '{"v":9,"items":[],"notes":[{"id":1}]}');
  assert.equal(ls.getItem('ev-variants'), '{"active":"main","list":[{"id":"main","name":"A"}]}');
  assert.ok([...ls.m.keys()].filter((n) => !n.startsWith('ev-tasarim-v1') && n !== 'ev-variants').every((n) => n.startsWith(k.prefix)));
});

test('copy maps every variant key; delete removes only that project and never ev', () => {
  const ls = memLS({ 'ev-tasarim-v1': 'A', 'ev-tasarim-v1:v1': 'B', 'ev-variants': 'I', 'ev-tasarim-v1-backup-v8': 'old', 'ev-quality': 'hq', 'ev-p:x:tasarim-v1': 'X' });
  copyData(ls, 'ev', 'kopya');
  assert.equal(ls.getItem('ev-p:kopya:tasarim-v1'), 'A');
  assert.equal(ls.getItem('ev-p:kopya:tasarim-v1:v1'), 'B');
  assert.equal(ls.getItem('ev-p:kopya:variants'), 'I');
  assert.equal(ls.getItem('ev-p:kopya:tasarim-v1-backup-v8'), null);
  copyData(ls, 'kopya', 'k2');
  assert.equal(ls.getItem('ev-p:k2:tasarim-v1:v1'), 'B');
  markOpened(ls, 'kopya', 5);
  assert.equal(removeData(ls, 'ev'), false);
  assert.equal(removeData(ls, 'kopya'), true);
  assert.deepEqual([...ls.m.keys()].filter((n) => n.includes('kopya')), []);
  assert.equal(ls.getItem('ev-tasarim-v1'), 'A');
  assert.equal(ls.getItem('ev-p:x:tasarim-v1'), 'X');
  assert.deepEqual(readList(ls), { opened: {} });
});

test('copy rolls back when the storage is full', () => {
  const ls = memLS({ 'ev-tasarim-v1': 'A', 'ev-tasarim-v1:v1': 'B' }), set = ls.setItem;
  let n = 0; ls.setItem = (k, v) => { if (++n === 2) throw new Error('quota'); set(k, v); };
  assert.throws(() => copyData(ls, 'ev', 'c'));
  assert.deepEqual([...ls.m.keys()].sort(), ['ev-tasarim-v1', 'ev-tasarim-v1:v1']);
});

test('last project: the last opened, else ev when the old save exists, else none', () => {
  assert.equal(lastProject(memLS()), null);
  assert.equal(lastProject(memLS({ 'ev-tasarim-v1': '{}' })), 'ev');
  const ls = memLS({ 'ev-tasarim-v1': '{}', [LIST]: 'broken' });
  assert.equal(lastProject(ls), 'ev');
  markOpened(ls, 'yazlik', 7);
  assert.equal(lastProject(ls), 'yazlik');
  assert.deepEqual(readList(ls).opened, { yazlik: 7 });
});

test('slug: Turkish names to valid unique ids', () => {
  assert.equal(slug('Yazlık Ev'), 'yazlik-ev');
  assert.equal(slug('Şişli Çatı Katı'), 'sisli-cati-kati');
  assert.equal(slug('İç'), 'ic');
  assert.equal(slug('!'), 'proje');
  assert.equal(slug('Ev', ['ev', 'ev-2']), 'ev-3');
  assert.match(slug('x'.repeat(100)), /^[a-z0-9-]{2,40}$/);
});

test('blank rectangle: four closed 20 cm walls around one room, the door sits in the front wall', () => {
  const p = blankPlan('Test', 4, 3), walls = trimOrphanEnds(toCentreLines(p.faceWalls), p.rooms);
  assert.equal(walls.length, 4);
  const r = (v) => +v.toFixed(6), xs = walls.flatMap((w) => [w[0], w[2]]), ys = walls.flatMap((w) => [w[1], w[3]]);
  assert.deepEqual([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map(r), [-2.2, 2.2, -1.7, 1.7]); // ends run to the far face: corners filled
  assert.deepEqual(walls.filter((w) => r(w[0]) === r(w[2])).map((w) => r(w[0])).sort(), [-2.1, 2.1]); // side centre lines 10 cm outside the room
  const [, x, y, , width] = p.openings[0], hosts = walls.filter((w) => { const q = project(w, x, y); return q.n < w[4] / 2 + 0.02 && q.s >= 0 && q.s <= q.L; });
  assert.equal(hosts.length, 1);
  assert.ok(hosts[0][1] < 0 && project(hosts[0], x, y).s > width / 2);
});

test('cleanName: no < >, no control characters, spaces collapsed, at most max characters', () => {
  assert.equal(cleanName('  Salon <b>1</b>\n\tbüyük  '), 'Salon b1/b büyük');
  assert.equal(cleanName('x'.repeat(90)).length, 80);
  assert.equal(cleanName('abc def', 4), 'abc');
  assert.equal(cleanName(null), '');
});

test('hiding the sample: only the list record changes; / skips it; opening it again unhides', () => {
  const ls = memLS({ 'ev-tasarim-v1': '{"x":1}' });
  markOpened(ls, 'ev', 5); markOpened(ls, 'yazlik', 7); markOpened(ls, 'ev', 9);
  setHomeHidden(ls, true);
  assert.equal(isHomeHidden(ls), true);
  assert.equal(lastProject(ls), null); // last was ev
  assert.equal(ls.getItem('ev-tasarim-v1'), '{"x":1}'); // design untouched
  assert.equal(readList(ls).opened.ev, 9);
  markOpened(ls, 'yazlik', 11);
  assert.equal(lastProject(ls), 'yazlik');
  assert.equal(lastProject(memLS({ 'ev-tasarim-v1': '{}', [LIST]: '{"opened":{},"homeHidden":true}' })), null); // old-save fallback
  markOpened(ls, 'ev', 12);
  assert.equal(isHomeHidden(ls), false);
  setHomeHidden(ls, true); setHomeHidden(ls, false);
  assert.equal(isHomeHidden(ls), false);
});

test('localIds: projects with a design left in this browser, so a new project never reuses their id', () => {
  const k = ['ev-tasarim-v1', 'ev-p:yazlik:tasarim-v1', 'ev-p:yazlik:tasarim-v1:v1', 'ev-p:ofis:variants', 'ev-projects', 'other'];
  assert.deepEqual(localIds({ length: k.length, key: (i) => k[i] }), ['yazlik', 'ofis']);
  assert.deepEqual(localIds(null), []);
});
