import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WALLS, OPENINGS, ROOMS, roundPlan } from '../src/plan.js';
import { project, distToBody } from './helpers.mjs';

test('every opening sits in exactly one wall and fits inside its length', () => {
  for (const [kind, x, y, , width] of OPENINGS) {
    // Only walls whose segment contains the opening count.
    const hosts = WALLS.filter((w) => { const p = project(w, x, y); return p.n < w[4] / 2 + 0.02 && p.s >= 0 && p.s <= p.L; });
    assert.equal(hosts.length, 1, `${kind} at (${x}, ${y}) has ${hosts.length} host walls`);
    const { s, L } = project(hosts[0], x, y);
    assert.ok(s - width / 2 > -0.02 && s + width / 2 < L + 0.02, `${kind} at (${x}, ${y}) overhangs its wall`);
  }
});

// Room edges with no wall: rooms that open into each other.
const OPEN_EDGES = []; // the sample flat has none: every room is closed by walls (openings are doors/passages)

test('every room edge longer than 0.3 m lies on a wall face unless it is a known open edge', () => {
  const open = [];
  for (const [name, , p] of ROOMS) for (let k = 0; k < p.length; k += 2) {
    const ax = p[k], ay = p[k + 1], bx = p[(k + 2) % p.length], by = p[(k + 3) % p.length];
    if (Math.hypot(bx - ax, by - ay) <= 0.3) continue;
    const onFace = WALLS.some((w) => {
      const pts = [project(w, ax, ay), project(w, bx, by), project(w, (ax + bx) / 2, (ay + by) / 2)];
      return pts.every((q) => Math.abs(q.n - w[4] / 2) < 0.02) && pts[2].s > 0 && pts[2].s < pts[2].L;
    });
    if (!onFace) open.push(`${name} ${k / 2}`);
  }
  assert.deepEqual(open, OPEN_EDGES);
});

// Wall ends that touch no other wall: all are door/opening jambs.
const FREE_ENDS = []; // the sample flat has none

test('wall joints are closed except at known free ends', () => {
  const free = [];
  WALLS.forEach((w, i) => [0, 1].forEach((end) => {
    const [x1, y1, x2, y2, t] = w, L = Math.hypot(x2 - x1, y2 - y1);
    const nx = -(y2 - y1) / L * t / 2, ny = (x2 - x1) / L * t / 2, x = w[end * 2], y = w[end * 2 + 1];
    // Sample across the end cap so an L corner covered by the other wall still counts as joined.
    const gap = Math.min(...[-1, -0.5, 0, 0.5, 1].flatMap((k) => WALLS.map((o, j) => (j === i ? Infinity : distToBody(o, x + k * nx, y + k * ny)))));
    if (gap > 0.02) free.push(`${i}:${end}`);
  }));
  assert.deepEqual(free, FREE_ENDS);
});

test('roundPlan rounds every edited plan number to mm, in place, and keeps strings', () => {
  const items = [{ type: 'sofa', x: 1.2345678, z: -0.30000000000000004, fitted: true }];
  const p = { name: 'x', wallH: 2.8, faceWalls: [[0, 0, 5.2860000000000005, 0, 0.1]], openings: [['D', 1.0000000001, 2, 0, 0.9, 2.1, 89.99999999]],
    rooms: [['Salon', 'Laminat meşe', [0, 0, 3.3000000000000003, 0, 3.3, 4], { coffer: [0.1, 0.2, 1.0004, 2], trim: true }]], defaultItems: items };
  assert.equal(roundPlan(p), p);
  assert.deepEqual(p.faceWalls, [[0, 0, 5.286, 0, 0.1]]);
  assert.deepEqual(p.openings, [['D', 1, 2, 0, 0.9, 2.1, 90]]);
  assert.deepEqual(p.rooms, [['Salon', 'Laminat meşe', [0, 0, 3.3, 0, 3.3, 4], { coffer: [0.1, 0.2, 1, 2], trim: true }]]);
  assert.equal(p.defaultItems, items); // same array: DEFAULT_ITEMS is shared by reference
  assert.deepEqual(items, [{ type: 'sofa', x: 1.235, z: -0.3, fitted: true }]);
  assert.equal(p.wallH, 2.8);
});

test('plan edits update shared arrays in place and keep starting furniture when omitted', async () => {
  const { PLAN, applyPlan, DEFAULT_ITEMS, ROOMS, OPENINGS } = await import('../src/plan.js?edit');
  const geometry = { faceWalls: [], rooms: [], openings: [] };
  const item = { type: 'chair', x: 1.2345, z: 0 };
  applyPlan({ ...geometry, defaultItems: [item] });
  assert.equal(PLAN.rooms, ROOMS);
  assert.equal(PLAN.openings, OPENINGS);
  assert.equal(PLAN.defaultItems, DEFAULT_ITEMS);
  assert.equal(ROOMS.length, 0);
  assert.equal(OPENINGS.length, 0);
  assert.equal(DEFAULT_ITEMS.length, 1);
  assert.equal(DEFAULT_ITEMS[0].x, 1.235);
  applyPlan(geometry);
  assert.deepEqual(DEFAULT_ITEMS, [item]);
  applyPlan({ ...geometry, defaultItems: [] });
  assert.equal(DEFAULT_ITEMS.length, 0);
});
