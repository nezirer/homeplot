import { test } from 'node:test';
import assert from 'node:assert/strict';
import { footprint, overlapDepth, swingPoly, wallRects, edgesOf, rayHit, snapPoint, passageZones, conflicts, labelPoint, pointInPoly, freeSpot } from '../src/measure-geo.js';
import { WALLS, OPENINGS, ROOMS, DEFAULT_ITEMS } from '../src/plan.js';
import { CATALOG } from '../src/catalog.js';
import { freshState } from '../src/state.js';

const near = (a, b, eps = 1e-9) => a.every((v, i) => Math.abs(v - b[i]) < eps);

test('footprint follows three rotation: rot 90 turns the width onto the plan y axis', () => {
  const c = footprint({ x: 1, z: -2, w: 2, d: 1, rot: 0 }); // centre plan (1, 2)
  assert.ok(near(c[0], [0, 2.5]) && near(c[2], [2, 1.5]));
  const r = footprint({ x: 0, z: 0, w: 2, d: 1, rot: 90 });
  assert.ok(Math.abs(Math.max(...r.map((p) => p[1])) - 1) < 1e-9 && Math.abs(Math.max(...r.map((p) => p[0])) - 0.5) < 1e-9);
});

test('overlapDepth: apart, touching and overlapping boxes', () => {
  const sq = (x, y, s = 1) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];
  assert.equal(overlapDepth(sq(0, 0), sq(2, 0)), 0);
  assert.equal(overlapDepth(sq(0, 0), sq(1, 0)), 0);
  assert.ok(Math.abs(overlapDepth(sq(0, 0), sq(0.7, 0.2)) - 0.3) < 1e-9);
  assert.equal(overlapDepth(sq(0, 0), [[1.2, 1.5], [1.5, 1.2], [1.8, 1.5], [1.5, 1.8]]), 0); // diamond off the corner
});

test('door swing quarter circle: inside the arc conflicts, past the arc does not', () => {
  const s = swingPoly({ hx: 0, hy: 0, ox: 0, oy: 1, cx: 1, cy: 0, r: 0.8 });
  const box = (x, y) => [[x, y], [x + 0.1, y], [x + 0.1, y + 0.1], [x, y + 0.1]];
  assert.ok(overlapDepth(s, box(0.3, 0.3)) > 0.05);
  assert.equal(overlapDepth(s, box(0.65, 0.65)), 0); // inside the bounding square, outside the arc
  assert.equal(overlapDepth(s, box(-0.3, 0.3)), 0); // behind the hinge
});

test('rayHit and snapPoint on a single wall', () => {
  const segs = edgesOf(wallRects([[0, 0, 4, 0, 0.2]])); // faces at y = ±0.1
  assert.ok(Math.abs(rayHit(1, 1, 0, -1, segs) - 0.9) < 1e-9);
  assert.equal(rayHit(1, 4, 0, -1, segs, 3), null); // beyond the cap
  assert.deepEqual(snapPoint(4.03, 0.12, [[4, 0.1]], segs), [4, 0.1]);
  assert.ok(near(snapPoint(2, 0.15, [], segs), [2, 0.1]));
  assert.deepEqual(snapPoint(2.004, 1.2366, [], segs), [2, 1.24]);
});

test('passage zones cover every door/passage and no default item blocks them', () => {
  const zones = passageZones(WALLS, OPENINGS, ROOMS);
  const doors = OPENINGS.filter(([k]) => 'DEPG'.includes(k)).length;
  assert.ok(zones.length >= doors, `${zones.length} zones for ${doors} openings`);
  const fresh = freshState({ defaults: DEFAULT_ITEMS, catalog: CATALOG, walls: WALLS, wallColor: '#fff', newItem: (o) => ({ rot: 0, ...o }) }).items; // re-seated like the app
  const items = fresh.filter((it) => !CATALOG[it.type].noCollide && !it.fitted && (it.y ?? CATALOG[it.type].y ?? 0) <= 1)
    .map((it) => ({ name: CATALOG[it.type].name, poly: footprint({ x: it.x, z: it.z, w: it.w ?? CATALOG[it.type].w, d: it.d ?? CATALOG[it.type].d, rot: it.rot }) }));
  assert.deepEqual(conflicts(items, zones).map(({ item, zone }) => `${item.name} ↔ ${zone.name}`), []);
});

test('labelPoint stays inside every room and clear of the thin Giriş Hol strip edge', () => {
  for (const [name, , pts] of ROOMS) { const [x, y] = labelPoint(pts); assert.ok(pointInPoly(x, y, pts), name); }
  assert.ok(Math.abs(labelPoint([0, 0, 4, 0, 4, 2, 0, 2])[1] - 1) < 0.06); // rectangle: on the middle ridge
});

test('freeSpot: a tapped catalog item lands inside one room, clear of walls and other items, near the aimed point', () => {
  const rooms = [['A', 'x', [0, 0, 4, 0, 4, 3, 0, 3]], ['B', 'x', [4.1, 0, 8, 0, 8, 3, 4.1, 3]]];
  const walls = [[4.05, 0, 4.05, 3, 0.1]], it = { w: 1, d: 0.5, rot: 0 };
  // aimed at the partition wall: the item goes into a room, all four corners inside it, not across the wall
  const s = freeSpot({ ...it, x: 4.05, z: -1.5 }, { rooms, walls });
  const f = footprint({ ...it, ...s }), inA = f.every(([x, y]) => pointInPoly(x, y, rooms[0][2])), inB = f.every(([x, y]) => pointInPoly(x, y, rooms[1][2]));
  assert.ok(inA || inB, JSON.stringify(s));
  assert.equal(overlapDepth(f, wallRects(walls)[0]), 0);
  assert.ok(Math.hypot(s.x - 4.05, -s.z - 1.5) < 0.7, 'near the aimed point');
  // a free spot inside the room keeps the aimed point; an item already there pushes the new one aside
  assert.deepEqual(freeSpot({ ...it, x: 2, z: -1.5 }, { rooms, walls }), { x: 2, z: -1.5 });
  const other = footprint({ x: 2, z: -1.5, w: 1, d: 1, rot: 0 }), s2 = freeSpot({ ...it, x: 2, z: -1.5 }, { rooms, walls, items: [other] });
  assert.equal(overlapDepth(footprint({ ...it, ...s2 }), other), 0);
  // outside every room: the nearest room; too big for it: null
  const s3 = freeSpot({ ...it, x: -3, z: -1 }, { rooms, walls });
  assert.ok(footprint({ ...it, ...s3 }).every(([x, y]) => pointInPoly(x, y, rooms[0][2])));
  assert.equal(freeSpot({ w: 5, d: 4, rot: 0, x: 2, z: -1.5 }, { rooms, walls }), null);
});

test('freeSpot keeps grid order when two rotated placements tie at the room edge', () => {
  const rooms = [['Room', '', [0, 0, 10, 0, 10, 10, 0, 10]]];
  const spot = freeSpot({ x: 11.9, z: -5.1, w: 0.8, d: 0.8, rot: 221 }, { rooms }, 0.3);
  assert.ok(near([spot.x, spot.z], [9.15, -4.95]));
});
