import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffDesigns, pairItems, finish } from '../src/compare-diff.js';

const deps = {
  catalog: { sofa: { name: 'Kanepe', w: 2, d: 1, h: 0.8, color: '#111111' }, chair: { name: 'Sandalye', w: 0.5, d: 0.5, h: 0.9, color: '#222222', price: 100 } },
  rooms: [['Salon', 'Laminat meşe', [0, 0, 4, 0, 4, 4, 0, 4]], ['Oda', 'Laminat meşe', [4, 0, 8, 0, 8, 4, 4, 4]]],
  walls: [[0, 0, 8, 0, 0.1], [4, 0, 4, 4, 0.1]],
  wallColor: '#a8a7a4', wallH: 2.7,
};
const design = (items, extra = {}) => ({ items, paint: {}, floors: {}, wallColor: '#a8a7a4', ...extra });
const sofa = (o = {}) => ({ uid: 1, type: 'sofa', x: 1, z: -1, rot: 0, ...o });

test('identical designs have no rows and no cost', () => {
  const r = diffDesigns(design([sofa()]), design([sofa()]), deps);
  assert.deepEqual(r.rows, []);
  assert.equal(r.cost.any, false);
});

test('moved, turned, resized and recoloured items make one row with Turkish text', () => {
  const r = diffDesigns(design([sofa()]), design([sofa({ x: 2.5, rot: 90, w: 2.4, color: '#ff0000' })]), deps);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].status, 'changed');
  assert.equal(r.rows[0].room, 'Salon');
  assert.equal(r.rows[0].detail, '1,5 m taşındı · 90° döndürüldü · ölçü 200×100×80 → 240×100×80 cm · rengi değişti');
  assert.deepEqual(r.rows[0].colors, ['#111111', '#ff0000']);
});

test('added and removed items carry their price into the cost difference', () => {
  const r = diffDesigns(design([sofa({ price: 1000 })]), design([{ uid: 2, type: 'chair', x: 5, z: -1 }]), deps);
  assert.deepEqual(r.rows.map((x) => [x.title, x.status, x.price, x.room]), [['Sandalye', 'added', 100, 'Oda'], ['Kanepe', 'removed', -1000, 'Salon']]);
  assert.deepEqual([r.cost.a, r.cost.b, r.cost.delta, r.cost.any], [1000, 100, -900, true]);
});

test('a room change keeps the piece (shared uid); other uids pair only within a room', () => {
  const moved = diffDesigns(design([sofa()]), design([sofa({ x: 6 })]), deps);
  assert.deepEqual(moved.rows.map((x) => x.detail), ['Salon → Oda taşındı']);
  assert.equal(pairItems([sofa()], [sofa({ uid: 9, x: 1.1 })], deps.rooms).length, 1);
  assert.equal(pairItems([sofa()], [sofa({ uid: 9, x: 6 })], deps.rooms).length, 2);
});

test('paint, general wall colour, floor and light', () => {
  const b = design([], { paint: { '0:5': '#ff0000' }, floors: { 1: 'Meşe' }, renderLight: { lamps: 'on' } });
  const r = diffDesigns(design([]), b, deps);
  assert.deepEqual(r.rows.map((x) => [x.kind, x.room]), [['light', 'Tüm ev'], ['paint', 'Oda'], ['floor', 'Oda'], ['paint', 'Salon']]);
  const whole = diffDesigns(design([]), design([], { wallColor: '#ffffff' }), deps);
  assert.deepEqual(whole.rows.map((x) => x.title), ['Genel duvar rengi'], 'unpainted faces are not listed room by room');
  assert.deepEqual(finish({ name: 'Carrara', width: 1.2, height: 0.6 }), { text: 'Carrara 120×60' });
});
