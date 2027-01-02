import test from 'node:test';
import assert from 'node:assert/strict';
import { orbit, pan, zoom, mPerPx, fovFromMm, mmFromFov, lens, walk, collide } from '../src/frame-geo.js';

const near = (a, b, e = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < e, `${a} vs ${b}`));
const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const p = { pos: [0, 2, 5], target: [0, 1, 0], fov: 60 };

test('orbit keeps distance and target', () => {
  const q = orbit(p, 2, 0.3, 0.1);
  near(q.target, p.target);
  assert.ok(Math.abs(len(q.pos, q.target) - len(p.pos, p.target)) < 1e-9);
  assert.ok(q.pos[0] > 0 === false); // dragging right moves the camera left
});
test('walk look keeps position and distance, clamps pitch', () => {
  const w = { pos: [1, 1.6, 1], target: [1, 1.6, 0], fov: 72 };
  const q = orbit(w, 3, 0.2, 9);
  near(q.pos, w.pos);
  assert.ok(Math.abs(len(q.pos, q.target) - 1) < 1e-9);
  assert.ok(q.target[1] - 1.6 < Math.sin(1.4) + 1e-9);
});
test('orbit never goes under the floor', () => {
  assert.ok(orbit(p, 2, 0, -9).pos[1] >= 1);
});
test('pan moves both ends the same way', () => {
  const q = pan(p, 1, 0);
  near(q.pos.map((v, i) => v - p.pos[i]), q.target.map((v, i) => v - p.target[i]));
  near(q.pos, [1, 2, 5]);
});
test('zoom: dolly in orbit, fov in walk, both clamped', () => {
  assert.ok(Math.abs(len(zoom(p, 2, 2).pos, p.target) * 2 - len(p.pos, p.target)) < 1e-9);
  assert.equal(zoom(p, 3, 1.25).fov, 48);
  assert.equal(zoom(p, 3, 100).fov, 30);
  assert.ok(len(zoom(p, 2, 1e6).pos, p.target) >= 0.5 - 1e-9);
  assert.ok(mPerPx(p, 500) > 0);
});
test('lens: mm round trip; 3D keeps the subject size, Gez keeps the spot', () => {
  for (const aspect of [0.6, 1.5]) assert.ok(Math.abs(mmFromFov(fovFromMm(24, aspect), aspect) - 24) < 1e-9);
  const size = (q) => len(q.pos, q.target) * Math.tan((q.fov * Math.PI) / 360);
  assert.ok(Math.abs(size(lens(p, 2, 40)) - size(p)) < 1e-9);
  near(lens(p, 3, 40).pos, p.pos);
});
test('walking stays level and stops at a wall', () => {
  const w = { pos: [0, 1.6, 0], target: [0, 1, -1], fov: 60 };
  near(walk(w, 1, 0).pos, [0, 1.6, -1]);
  near(walk(w, 0, 1).pos, [1, 1.6, 0]);
  const q = collide(w, walk(w, 3, 0), (x, z) => z < -1.02);
  assert.ok(q.pos[2] >= -1.02 && q.pos[2] < -0.9, q.pos[2]);
  near(q.target.map((v, i) => v - q.pos[i]), [0, -0.6, -1]);
});
