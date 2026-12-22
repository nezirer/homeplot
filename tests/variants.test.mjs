import { test } from 'node:test';
import assert from 'node:assert/strict';
import { variantStore, INDEX, BASE } from '../src/variants.js';

const STORE = 'ev-tasarim-v1';
const memLS = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};
const design = (extra = {}) => ({ v: 9, items: [{ uid: 1, type: 'sofa', x: 1, z: 2, rot: 0 }], paint: { a: '#fff' }, floors: {}, wallColor: '#aaa', notes: [{ id: 1, text: 'n1' }], requests: [{ id: 1, name: 'TV' }], views: [{ x: 1 }], ...extra });
const setup = (s = design()) => { const ls = memLS({ [STORE]: JSON.stringify(s) }); return { ls, st: variantStore(() => ls, STORE) }; };

test('plain old save without an index loads unchanged and saves to the same key', () => {
  const raw = JSON.stringify(design());
  const { ls, st } = setup();
  assert.equal(st.active(), BASE);
  assert.equal(st.key(), STORE);
  assert.equal(JSON.stringify(st.read()), raw);
  st.write(raw);
  assert.equal(ls.getItem(STORE), raw);
  assert.equal(ls.getItem(INDEX), null); // no index written until a variant is made
  assert.equal(ls.m.size, 1);
});

test('create from copy and from empty; base save stays byte-for-byte', () => {
  const { ls, st } = setup(), raw = ls.getItem(STORE);
  const a = st.create('Kopya', raw);
  const b = st.create('Boş', JSON.stringify({ v: 9, items: [], paint: {}, floors: {}, wallColor: '#fff', notes: [] }));
  assert.equal(ls.getItem(STORE), raw);
  assert.deepEqual(st.index().list.map((v) => v.name), ['Tasarım 1', 'Kopya', 'Boş']);
  assert.ok(!('notes' in JSON.parse(ls.getItem(STORE + ':' + a)))); // notes are stored only in the base save
  assert.deepEqual(st.read(a), design()); // copy reads back as the full design
  assert.deepEqual(st.read(b).notes, design().notes); // empty plan still sees the house's notes
  assert.deepEqual(st.read(b).items, []);
});

test('switch, rename and previous variant', () => {
  const { st, ls } = setup(), a = st.create('B', ls.getItem(STORE));
  st.setActive(a);
  assert.equal(st.active(), a);
  assert.equal(st.index().prev, BASE);
  assert.equal(st.key(), STORE + ':' + a);
  st.rename(a, 'Yeni ad');
  assert.equal(st.index().list[1].name, 'Yeni ad');
});

test('notes and requests stay shared whichever variant is active', () => {
  const { st, ls } = setup(), a = st.create('B', ls.getItem(STORE));
  st.setActive(a);
  const s = st.read();
  s.items.push({ uid: 2, type: 'coffee', x: 0, z: 0 });
  s.notes.push({ id: 2, text: 'n2' });
  s.requests = [];
  st.write(JSON.stringify(s));
  const base = JSON.parse(ls.getItem(STORE));
  assert.equal(base.notes.length, 2); // written to the owner
  assert.deepEqual(base.requests, []);
  assert.equal(base.items.length, 1); // base design untouched
  assert.ok(!('notes' in JSON.parse(ls.getItem(STORE + ':' + a))));
  st.setActive(BASE);
  assert.equal(st.read().notes.length, 2);
  assert.equal(st.read(a).items.length, 2);
});

test('writing a variant with unchanged notes leaves the base save byte-for-byte', () => {
  const { st, ls } = setup(), raw = ls.getItem(STORE), a = st.create('B', raw);
  st.setActive(a);
  const s = st.read(); s.items = [];
  st.write(JSON.stringify(s));
  assert.equal(ls.getItem(STORE), raw);
});

test('an unreadable base save is never overwritten by a variant save', () => {
  const { st, ls } = setup(), a = st.create('B', ls.getItem(STORE));
  st.setActive(a);
  ls.setItem(STORE, '{broken');
  assert.throws(() => st.write(JSON.stringify(design())));
  assert.equal(ls.getItem(STORE), '{broken');
  assert.deepEqual(st.shared(), {});
});

test('delete: last one protected, active falls back, unknown fields kept', () => {
  const { st, ls } = setup(), a = st.create('B', ls.getItem(STORE));
  st.setActive(a);
  assert.equal(st.remove(a), true);
  assert.equal(ls.getItem(STORE + ':' + a), null);
  assert.equal(st.active(), BASE);
  assert.equal(st.remove(BASE), false); // last one
  assert.deepEqual(st.read(), design());
});

test('deleting the base variant promotes the next one with the house notes', () => {
  const { st, ls } = setup(), a = st.create('B', JSON.stringify(design({ items: [], notes: [] })));
  assert.equal(st.remove(BASE), true);
  assert.deepEqual(st.index().list, [{ id: BASE, name: 'B' }]);
  assert.equal(ls.getItem(STORE + ':' + a), null);
  const s = st.read();
  assert.deepEqual(s.items, []);
  assert.deepEqual(s.notes, design().notes);
  assert.deepEqual(s.requests, design().requests);
});

test('a tab keeps writing its own variant after another tab switches the shared index', () => {
  const { ls, st } = setup(), b = st.create('B', ls.getItem(STORE));
  const other = variantStore(() => ls, STORE);
  const s = st.read(); // tab 1 shows the base design
  other.setActive(b); // tab 2 picks B
  s.items[0].x = 9;
  st.write(JSON.stringify(s));
  assert.equal(JSON.parse(ls.getItem(STORE)).items[0].x, 9);
  assert.equal(JSON.parse(ls.getItem(STORE + ':' + b)).items[0].x, 1); // B untouched
  assert.equal(st.active(), BASE);
});

test('a write over another tab’s newer save of the same variant is refused', async () => {
  const { VariantConflict } = await import('../src/variants.js');
  const { ls, st } = setup(), other = variantStore(() => ls, STORE);
  const mine = st.read(), theirs = other.read();
  theirs.items[0].x = 5; other.write(JSON.stringify(theirs));
  mine.items[0].x = 7;
  assert.throws(() => st.write(JSON.stringify(mine)), VariantConflict);
  assert.equal(JSON.parse(ls.getItem(STORE)).items[0].x, 5);
  const b = other.create('B', ls.getItem(STORE)); other.setActive(b);
  const t3 = variantStore(() => ls, STORE); t3.read();
  other.remove(b); // deleted while tab 3 shows it
  assert.throws(() => t3.write(JSON.stringify(design())), VariantConflict);
});

test('stale house notes from a variant tab never overwrite newer ones', async () => {
  const { VariantConflict } = await import('../src/variants.js');
  const { ls, st } = setup(), b = st.create('B', ls.getItem(STORE)); st.setActive(b);
  const base = variantStore(() => ls, STORE); base.setActive(BASE);
  const v = st.read(), h = base.read();
  h.notes.push({ id: 2, text: 'new' }); base.write(JSON.stringify(h));
  v.items[0].x = 4; st.write(JSON.stringify(v)); // same notes as before: still fine, base keeps the new note
  assert.equal(JSON.parse(ls.getItem(STORE)).notes.length, 2);
  v.notes = [{ id: 3, text: 'mine' }];
  assert.throws(() => st.write(JSON.stringify(v)), VariantConflict);
  assert.equal(JSON.parse(ls.getItem(STORE)).notes.length, 2);
});

test('create rolls its save back when the index cannot be written', () => {
  const { ls, st } = setup(), set = ls.setItem;
  ls.setItem = (k, v) => { if (k === INDEX) throw new Error('quota'); set(k, v); };
  assert.throws(() => st.create('B', ls.getItem(STORE)), /quota/);
  assert.deepEqual([...ls.m.keys()], [STORE]);
});

test('inactive wall shifts preserve shared data and reject stale snapshots or partial writes', () => {
  const { st, ls } = setup(), original = ls.getItem(STORE);
  const ids = ['A', 'B'].map((name) => st.create(name, JSON.stringify(design())));
  const moves = ids.map((variant) => ({ variant, uid: 1, dx: 0.3, dz: -0.1 }));
  const initial = st.inactiveSnapshot();
  st.shiftInactive(initial, moves);
  for (const id of ids) {
    assert.equal(st.read(id).items[0].x, 1.3);
    assert.equal(st.read(id).items[0].z, 1.9);
    assert.equal(JSON.parse(ls.getItem(st.key(id))).notes, undefined);
  }
  assert.equal(ls.getItem(STORE), original);
  assert.throws(() => st.shiftInactive(initial, moves), /changed/);
  const save = ls.setItem, snapshot = st.inactiveSnapshot();
  ls.setItem = (k, v) => { if (k === st.key(ids[1])) throw Error('quota'); save(k, v); };
  assert.throws(() => st.shiftInactive(snapshot, moves), /quota/);
  assert.deepEqual(st.inactiveSnapshot(), snapshot);
});

test('removing main while the next variant has no save keeps the notes and requests', () => {
  const m = new Map([['S', JSON.stringify({ items: [], notes: [{ id: 1 }], requests: [{ id: 2 }] })], ['X', JSON.stringify({ active: 'main', list: [{ id: 'main', name: 'A' }, { id: 'v1', name: 'B' }] })]]);
  const ls = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  assert.equal(variantStore(() => ls, 'S', 'X').remove('main'), true);
  const s = JSON.parse(m.get('S'));
  assert.deepEqual([s.notes, s.requests], [[{ id: 1 }], [{ id: 2 }]]);
});
