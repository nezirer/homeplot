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
