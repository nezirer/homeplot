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

test('PUFF survives bad options: non-finite numbers, unknown axes, huge band counts, bad pattern colours', () => {
  const warn = console.warn; let warned = 0; console.warn = () => { warned++; };
  try {
    for (const o of [{ puff: NaN, round: Infinity, cell: -1 }, { thin: 'w' }, { stripes: { color: '#000000', n: 1e6, along: 'x' } },
      { stripes: { color: '#000000', n: 3, along: 'q' } }, { stripes: { color: '#000000', n: -4, along: 'y' } }, { pattern: () => 'nonsense' }]) {
      const m = PUFF(new THREE.Group(), 0.5, 0.2, 0.4, 0, 0, 0, '#c27a4a', o), s = box(m);
      for (const [got, want] of [[s.x, 0.5], [s.y, 0.2], [s.z, 0.4]]) assert.ok(Math.abs(got - want) < 1e-6, JSON.stringify({ o, got, want }));
      assert.ok(m.geometry.attributes.position.count < 200000, JSON.stringify(o));
    }
    const m = PUFF(new THREE.Group(), 0.5, 0.2, 0.4, 0, 0, 0, '#ff0000', { pattern: (x) => (x > 0 ? '#0000ff' : 'nonsense') });
    const c = m.geometry.attributes.color; let red = 0, blue = 0;
    for (let i = 0; i < c.count; i++) { if (c.getX(i) > 0.9 && c.getZ(i) < 0.1) red++; if (c.getZ(i) > 0.9 && c.getX(i) < 0.1) blue++; }
    assert.ok(red > 0 && blue > 0 && red + blue === c.count, `${red} red, ${blue} blue of ${c.count}`);
    assert.equal(warned, 0, 'no colour warnings');
  } finally { console.warn = warn; }
});

test('rgbaColors turns RGB colour attributes into RGBA for the path tracer (it mixes item sizes in one buffer)', async () => {
  const { rgbaColors } = await import('../src/catalog.js');
  const g = new THREE.Group(), geo = new THREE.BoxGeometry(1, 1, 1);
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3).fill(0.5), 3));
  g.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial()), new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)));
  rgbaColors(g); rgbaColors(g); // idempotent; meshes without colours stay as they are
  const c = geo.attributes.color;
  assert.equal(c.itemSize, 4);
  assert.deepEqual([c.getX(3), c.getY(3), c.getZ(3), c.getW(3)], [0.5, 0.5, 0.5, 1]);
  assert.equal(g.children[1].geometry.attributes.color, undefined);
});
