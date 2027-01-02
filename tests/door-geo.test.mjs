import test from 'node:test';
import assert from 'node:assert/strict';
import { leafSeg, leafPose, segments, blocks, maxSwing, slideTravel, symbol, SWING_LIMIT } from '../src/door-geo.js';
import { swingPoly, pointInPoly } from '../src/measure-geo.js';
import { validOpeningStyle, sashLayout } from '../src/opening-style.js';

// hinge at the origin, closed along +x, opens towards +y
const leaf = { hx: 0, hy: 0, cx: 1, cy: 0, ox: 0, oy: 1, r: 0.8, th: 0.04 };
const door = { type: 'swing', leaves: [leaf], def: 90, openTo: 90, max: 170 };
const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${a} != ${b}`));

test('a swing leaf turns about its hinge and keeps its thickness behind it', () => {
  near(leafSeg(leaf, 0).flat(), [0, -0.02, 0.8, -0.02]);
  near(leafSeg(leaf, 90).flat(), [0.02, 0, 0.02, 0.8]);
  near(leafSeg(leaf, 180).flat(), [0, 0.02, -0.8, 0.02]);
  near([leafPose(leaf, 90).rot], [Math.PI / 2]);
});

test('a closed door blocks the walker, an open one does not, and it never traps', () => {
  assert.ok(blocks(door, 0, 0.4, 0.1, 0.22));
  assert.ok(!blocks(door, 90, 0.4, 0.1, 0.22));
  assert.ok(blocks(door, 0, 0.4, 0.05, 0.22, [0.4, 0.1]), 'a step deeper into the leaf');
  assert.ok(!blocks(door, 0, 0.4, 0.15, 0.22, [0.4, 0.1]), 'a step out of it');
  assert.ok(!blocks(door, null, 0.4, 0, 0.22), 'no leaf drawn');
});

test('the swing stops at a wall in the way, not at its own opening', () => {
  const host = [-1, -0.1, 2, -0.1, 0.2]; // leaf hinged on the +y face
  assert.equal(maxSwing(leaf, [host], [0, 1, 1.8]), SWING_LIMIT);
  const side = [-0.25, -1, -0.25, 2, 0.1]; // face at x = -0.2, behind the hinge
  const max = maxSwing(leaf, [host, side], [0, 1, 1.8]);
  assert.ok(max > 95 && max < 115, String(max));
  assert.ok(segments(door, max).every(([, b]) => b[0] > -0.206));
});

test('sliding doors travel towards free wall, never past it', () => {
  assert.deepEqual(slideTravel([{ s: 2, e: 3 }], 0, 5), { side: -1, travel: 0.9 });
  assert.deepEqual(slideTravel([{ s: 0.2, e: 1.2 }], 0, 5), { side: 1, travel: 0.9 });
  assert.ok(Math.abs(slideTravel([{ s: 0.5, e: 1.5 }], 0, 1.6).travel - 0.48) < 1e-9);
});

test('plan symbol: leaf outline + arc for a swing door, arrow (+ dashed pocket) for a slider', () => {
  const [rect, arc] = symbol(door, 45);
  assert.equal(rect.pts.length, 5);
  near(arc.pts.at(-1), leafSeg(leaf, 90)[1]); // the arc still shows the whole swing of a half-open door
  near(symbol(door, 150)[1].pts.at(-1), leafSeg(leaf, 150)[1]);
  const slider = { type: 'slide', a: [0, 0], b: [0.9, 0], th: 0.04, move: [-0.9, 0], pop: [0, 0], def: 100, openTo: 100, max: 100, pocket: true, wall: 0.2 };
  const out = symbol(slider, 0);
  assert.equal(out.length, 4);
  assert.ok(out[3].dash);
});

test('the clearance swing covers more than 90° only when the door is set to', () => {
  const s = { hx: 0, hy: 0, cx: 1, cy: 0, ox: 0, oy: 1, r: 0.8 };
  const at = (deg) => [0.6 * Math.cos(deg * Math.PI / 180), 0.6 * Math.sin(deg * Math.PI / 180)];
  assert.ok(!pointInPoly(...at(110), swingPoly(s).flat()));
  assert.ok(pointInPoly(...at(110), swingPoly({ ...s, a: 130 * Math.PI / 180 }).flat()));
});

test('open amount in a door style is validated; sashes can be part way', () => {
  assert.ok(validOpeningStyle({ open: 0 }) && validOpeningStyle({ door: 'panel', open: 170 }));
  for (const open of [-1, 171, '90', NaN, null]) assert.ok(!validOpeningStyle({ open }), String(open));
  assert.deepEqual(sashLayout(0, 1, 'tilt', 'open')[0].turn, true);
});
