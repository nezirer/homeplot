import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lampOf, lampPoints } from '../src/lamps.js';

const square = (x0, y0, s) => [x0, y0, x0 + s, y0, x0 + s, y0 + s, x0, y0 + s];
const rooms = [['Salon', 'wood', square(0, 0, 4)], ['Oda', 'wood', square(5, 0, 3)]];
const catalog = {
  sofa: { name: 'Kanepe', cat: 'Salon', w: 2, d: 1, h: 0.8 },
  floorlamp: { name: 'Lambader', cat: 'Salon', w: 0.4, d: 0.4, h: 1.6 },
  pendant: { name: 'Sarkıt avize', cat: 'Salon', w: 0.5, d: 0.5, h: 0.6, y: 1.9 },
  spotless: { name: 'Spot dolap', cat: 'Mutfak', w: 1, d: 0.5, h: 2, light: false },
  glb: { name: 'Model 7', cat: 'Salon', w: 0.3, d: 0.3, h: 0.5, light: { kind: 'stand', y: 0.4 } },
};
const near = (a, b) => Math.abs(a - b) < 1e-9;

test('lamps are found by their light field or by name, light: false opts out', () => {
  assert.equal(lampOf(catalog.sofa), null);
  assert.equal(lampOf(catalog.spotless), null);
  assert.equal(lampOf(undefined), null);
  assert.equal(lampOf(catalog.floorlamp).kind, 'stand');
  assert.equal(lampOf(catalog.pendant).kind, 'hang');
  assert.deepEqual(lampOf(catalog.glb), { kind: 'stand', y: 0.4 });
  assert.equal(lampOf({ name: 'Floor lamp', h: 1.5 }).kind, 'stand');
});

test('bulbs sit near the top of standing lamps, near the bottom of hanging ones, scaled with the item', () => {
  const items = [
    { uid: 1, type: 'floorlamp', x: 1, z: -1 },
    { uid: 2, type: 'pendant', x: 2, z: -2, h: 0.4 },
    { uid: 3, type: 'glb', x: 3, z: -3, h: 1 },
    { uid: 4, type: 'sofa', x: 2, z: -1 },
    { uid: 5, type: 'missing', x: 2, z: -1 },
  ];
  const p = lampPoints(items, catalog, rooms.slice(0, 1), 2.8);
  assert.deepEqual(p.map((q) => q.uid), [1, 2, 3]); // the room has lamps: no ceiling fallback
  assert.ok(near(p[0].y, 1.36) && near(p[1].y, 1.96) && near(p[2].y, 0.8), JSON.stringify(p));
});

test('rooms without a lamp get one ceiling light; switched-off lamps do not count', () => {
  const p = lampPoints([{ uid: 1, type: 'floorlamp', x: 1, z: -1 }], catalog, rooms, 2.8);
  assert.equal(p.length, 2);
  const c = p.find((q) => q.room === 1);
  assert.ok(c && near(c.y, 2.55) && c.x > 5 && c.x < 8 && -c.z > 0 && -c.z < 3, JSON.stringify(c));
  const off = lampPoints([{ uid: 1, type: 'floorlamp', x: 1, z: -1, lightOff: true }], catalog, rooms, 2.8);
  assert.deepEqual(off.map((q) => q.room), [0, 1]);
});
