import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VERSION, OLD_WALL_COLOR, freshState, migrate, resnap, mm, shiftSnapshot, addShift, importDesign } from '../src/state.js';
import { WALLS, DEFAULT_ITEMS } from '../src/plan.js';
import { distToBody } from './helpers.mjs';

// Stub of CATALOG (catalog.js imports three): wall flag and depth copied from the real entries.
const W = (d) => ({ wall: true, d }), F = (d) => ({ d });
const CATALOG = {
  desk: W(0.7), officechair: F(0.65), plant: F(0.45), vanity: W(0.46), mirrorcab: W(0.14), toilet: W(0.56), shower: F(0.9),
  kcounter: W(0.62), sink: W(0.48), wallpanel: W(0.01), kupper: W(0.35), pantry: W(0.6), fridge: W(0.68), oven: W(0.62), ovencol: W(0.6), hob: F(0.52), hood: W(0.3),
  wardrobe: W(0.6), vestiyer: W(0.55), laundry: W(0.6), washer: W(0.6), sofa: W(1.0), coffee: F(0.6),
};
const WALL_COLOR = '#ffffff';

function makeDeps(extra = {}) {
  let uid = 1000;
  return { defaults: DEFAULT_ITEMS, catalog: CATALOG, walls: WALLS, wallColor: WALL_COLOR, newItem: (o) => ({ uid: uid++, rot: 0, ...o }), ...extra };
}
const userItems = () => [{ uid: 1, type: 'coffee', x: 3, z: -3, rot: 0 }, { uid: 2, type: 'sofa', x: 2.5, z: -4.5, rot: 30 }];

test('v1 save keeps user items and ends at VERSION', () => {
  const s = migrate({ items: userItems() }, makeDeps());
  assert.equal(s.v, VERSION);
  assert.deepEqual(s.items.slice(0, 2), userItems());
});

test('migrating twice adds nothing', () => {
  const deps = makeDeps(), s = migrate({ items: userItems() }, deps), n = s.items.length;
  assert.equal(migrate(s, deps).items.length, n);
});

test('current save is left untouched', () => {
  const s = { v: VERSION, items: [{ uid: 1, type: 'vanity', x: 0, z: 0.1, rot: 0 }], paint: {}, floors: {}, wallColor: OLD_WALL_COLOR };
  const before = structuredClone(s);
  assert.deepEqual(migrate(s, makeDeps()), before);
});

test('pre-v3 default wall colour is replaced, a custom one is kept', () => {
  assert.equal(migrate({ v: 2, items: [], wallColor: OLD_WALL_COLOR }, makeDeps()).wallColor, WALL_COLOR);
  assert.equal(migrate({ v: 2, items: [], wallColor: '#123456' }, makeDeps()).wallColor, '#123456');
});

test('backup is called once before re-seating a pre-v6 save, never for v6', () => {
  const calls = [];
  migrate({ v: 5, items: userItems() }, makeDeps({ backup: (s) => calls.push(structuredClone(s)) }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].v, 5);
  calls.length = 0;
  migrate({ v: 6, items: [] }, makeDeps({ backup: (s) => calls.push(s) }));
  assert.equal(calls.length, 0);
});

// One wall along plan x at y=0 (three.js z=0), 0.2 thick: faces at z=±0.1.
const WALL = [[0, 0, 4, 0, 0.2]];
const deps1 = { catalog: CATALOG, walls: WALL };

test('resnap moves an item facing away from a wall flush against it', () => {
  const it = resnap({ type: 'wardrobe', x: 2, z: 0.1 + 0.3 + 0.05, rot: 0 }, deps1); // 5 cm gap, front faces +z
  assert.equal(it.x, 2);
  assert.ok(Math.abs(it.z - 0.3 - (0.1 + 0.005)) < 1e-9, `back at ${it.z - 0.3}`);
});

test('resnap leaves an item facing the wall alone', () => {
  const it = resnap({ type: 'wardrobe', x: 2, z: 0.45, rot: 180 }, deps1);
  assert.equal(it.z, 0.45);
});

test('resnap leaves non-wall types alone', () => {
  const it = resnap({ type: 'officechair', x: 2, z: 0.45, rot: 0 }, deps1);
  assert.deepEqual(it, { type: 'officechair', x: 2, z: 0.45, rot: 0 });
});

test('freshState has VERSION, every default, and no wall item centre inside a wall', () => {
  const s = freshState(makeDeps());
  assert.equal(s.v, VERSION);
  assert.equal(s.wallColor, WALL_COLOR);
  assert.equal(s.items.length, DEFAULT_ITEMS.length);
  s.items.forEach((it, k) => assert.equal(it.type, DEFAULT_ITEMS[k].type));
  for (const it of s.items.filter((i) => CATALOG[i.type].wall)) {
    for (const w of WALLS) assert.ok(distToBody(w, it.x, -it.z) > 0, `${it.type} at (${it.x}, ${it.z}) is inside a wall`);
  }
});

test('mm rounds to whole millimetres', () => {
  assert.equal(mm(5.2860000000000005), 5.286);
  assert.equal(mm(0.1 + 0.2), 0.3);
  assert.equal(mm(-1.23449), -1.234);
});

test('wall-move deltas reach every history snapshot, so undo keeps carried items at the wall (A4)', () => {
  const at = (x, z) => [{ uid: 1, type: 'sofa', x, z }, { uid: 2, type: 'coffee', x: 3, z: -3 }];
  const hist = [JSON.stringify({ items: at(1, 2) }), JSON.stringify({ items: [{ uid: 3, type: 'desk', x: 0, z: 0 }] })];
  const live = at(1, 2);
  const pend = new Map();
  addShift(pend, [[1, 0.1, 0]], live); addShift(pend, [[1, 0.1, -0.05], [9, 1, 1]], live); // two drag steps; uid 9 is gone
  assert.deepEqual([...pend], [[1, { type: 'sofa', dx: 0.2, dz: -0.05 }]]);
  const out = hist.map((h) => shiftSnapshot(h, pend));
  assert.deepEqual(JSON.parse(out[0]).items, at(1.2, 1.95));
  assert.equal(out[1], hist[1]); // untouched snapshot: same string
  // the Yapı undo applies minus the delta: exact original place
  const back = shiftSnapshot(out[0], addShift(new Map(), [[1, -0.2, 0.05]], live));
  assert.deepEqual(JSON.parse(back).items, at(1, 2));
});

test('shiftSnapshot skips an item that only shares the uid (imported design)', () => {
  const h = JSON.stringify({ items: [{ uid: 1, type: 'desk', x: 0, z: 0 }] });
  assert.equal(shiftSnapshot(h, new Map([[1, { type: 'sofa', dx: 1, dz: 1 }]])), h);
});

test('importDesign keeps the house notes/requests when the file has none (A2)', () => {
  const cur = { items: [], notes: [{ id: 1, text: 'a' }], requests: [{ id: 2 }] }, def = { paint: {}, floors: {} };
  const a = importDesign({ items: [{ uid: 5 }] }, cur, def);
  assert.deepEqual(a, { paint: {}, floors: {}, items: [{ uid: 5 }], notes: cur.notes, requests: cur.requests });
  const b = importDesign({ items: [], notes: [], requests: [{ id: 7 }], paint: { '1:4': '#fff' } }, cur, def);
  assert.deepEqual(b.notes, []); assert.deepEqual(b.requests, [{ id: 7 }]); assert.deepEqual(b.paint, { '1:4': '#fff' });
  assert.deepEqual(importDesign({ items: [] }, { items: [] }, def).notes, []);
});
