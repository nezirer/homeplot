// PUFF (catalog.js): plump upholstery for model sources fills exactly its box; stripes are crisp vertex colours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PUFF } from '../src/catalog.js';

const box = (m) => new THREE.Box3().setFromObject(m).getSize(new THREE.Vector3());

test('PUFF fills w × h × d for any puff, thin axis and rounding', () => {
  for (const o of [{}, { puff: 1 }, { puff: 0, round: 0.1 }, { thin: 'x', round: 0.08 }, { stripes: { color: '#000000', n: 7, along: 'z' } }]) {
    const g = new THREE.Group(), m = PUFF(g, 0.9, 0.25, 0.8, 0.1, 0.3, -0.2, '#c27a4a', o);
    const s = box(m);
    for (const [got, want] of [[s.x, 0.9], [s.y, 0.25], [s.z, 0.8]]) assert.ok(Math.abs(got - want) < 1e-6, JSON.stringify({ o, got, want }));
    assert.deepEqual(m.position.toArray(), [0.1, 0.3, -0.2]);
    const n = m.geometry.attributes.normal; // no degenerate normals, even for a pillow pinched to a seam
    for (let i = 0; i < n.count; i++) assert.ok(Math.abs(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) - 1) < 1e-3, JSON.stringify(o));
  }
});

test('PUFF edges are thinner than its centre; stripes give exactly two colours with edges on the grid', () => {
  const m = PUFF(new THREE.Group(), 1, 0.2, 1, 0, 0, 0, '#ffffff', { puff: 0.5, stripes: { color: '#000000', n: 5, along: 'x' } });
  const p = m.geometry.attributes.position, c = m.geometry.attributes.color;
  let edge = 0;
  for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i)) > 0.49 && Math.abs(p.getZ(i)) < 0.01) edge = Math.max(edge, Math.abs(p.getY(i)));
  assert.ok(edge < 0.07, `edge half-thickness ${edge}`);
  const seen = new Set();
  for (let i = 0; i < c.count; i++) seen.add(c.getX(i) > 0.5 ? 'w' : 'b');
  assert.deepEqual([...seen].sort(), ['b', 'w']);
  for (let i = 0; i < p.count; i++) { // the middle band (x in -0.1 … 0.1 undeformed) is the 3rd band = the call's colour
    if (Math.abs(p.getX(i)) < 0.09 && Math.abs(p.getY(i)) > 0.09) assert.ok(c.getX(i) > 0.5);
  }
  assert.equal(m.material.vertexColors, true);
});
