import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addOpening, setOpening, freeAlong, wallUnder, openingRot, hostWall, frame, pick, OPENING_GAP } from '../structure-geo.js';
import { buildWalls } from '../plan.js';

// 4 x 3 box, 10 cm walls (face lines = inner faces, body outside), a door on the north wall at x 2.05 (0.9 wide).
const plan = () => ({
  faceWalls: [[0, 0, 0, 3, 0.1], [0, 3, 4, 3, 0.1], [4, 3, 4, 0, 0.1], [4, 0, 0, 0, 0.1]],
  openings: [['D', 2.05, 3.05, 0, 0.9, 2.1, 0]],
  rooms: [['A', 'Meşe', [0, 0, 0, 3, 4, 3, 4, 0]]],
});
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);

test('wallUnder finds the wall body under a point (with slack), else -1', () => {
  assert.equal(wallUnder(plan(), 1, 3.05), 1);
  assert.equal(wallUnder(plan(), 1, 2.95), 1); // 5 cm inside the room: still the north wall
  assert.equal(wallUnder(plan(), -0.05, 1.5), 0);
  assert.equal(wallUnder(plan(), 2, 1.5), -1);
});

test('openingRot folds the wall direction into [0, 180): 0 on x walls, 90 on y walls', () => {
  assert.equal(openingRot(frame([0, 0, 4, 0, 0.1])), 0);
  assert.equal(openingRot(frame([4, 0, 0, 0, 0.1])), 0);
  assert.equal(openingRot(frame([0, 3, 0, 0, 0.1])), 90);
  assert.equal(openingRot(frame([0, 0, 0, 3, 0.1])), 90);
});

test('a window lands on the wall centre line with the defaults and is hosted and picked there', () => {
  const r = addOpening(plan(), 'W', 1.5, -0.02); // south wall face runs (4,0)->(0,0): body below y=0
  assert.equal(r.wall, 3);
  const o = r.plan.openings[r.index];
  assert.deepEqual(o, ['W', 1.5, -0.05, 0.9, 1.2, 1.4, 0]);
  assert.equal(hostWall(r.plan, o), 3);
  assert.deepEqual(pick(r.plan, buildWalls(r.plan), 1.5, -0.05), { opening: r.index });
  assert.equal(plan().openings.length, 1); // input untouched
  const d = addOpening(plan(), 'D', -0.04, 1.5).plan.openings[1];
  assert.deepEqual(d, ['D', -0.05, 1.5, 0, 0.9, 2.1, 90]); // door defaults, y wall
});

test('a new opening stays inside its wall and clear of the other openings', () => {
  const end = addOpening(plan(), 'W', 3.95, 3.02).plan.openings[1]; // near the east end: pulled in to 4 - 0.6
  near(end[1], 3.4); near(end[2], 3.05);
  const r = addOpening(plan(), 'W', 2.2, 3.05); // onto the door: nearest free spot on either side
  const o = r.plan.openings[1], gap = Math.abs(o[1] - 2.05) - 0.45 - 0.6;
  near(gap, OPENING_GAP, 1e-6);
  near(o[1], 2.05 + 0.45 + OPENING_GAP + 0.6, 1e-6); // the right side is nearer to 2.2
  assert.equal(addOpening(plan(), 'D', 2, 1.5), null); // not on a wall
  assert.equal(addOpening(plan(), 'W', 1, 3.05, { w: 4.5 }), null); // longer than the wall
  const full = addOpening(addOpening(plan(), 'W', 0.7, 3.05, { w: 1.3 }).plan, 'W', 3.3, 3.05, { w: 1.3 }).plan;
  assert.equal(addOpening(full, 'D', 1, 3.05), null); // no 0.9 m gap left on the north wall
});

test('freeAlong ignores openings on other walls and the one being resized', () => {
  const p = plan();
  near(freeAlong(p, 1, 2.05, 0.9, 0), 2.05);
  near(freeAlong(p, 3, 2, 1), 2);
  assert.equal(freeAlong(p, 1, 2.05, 4.1), null);
});

test('setOpening edits sizes and kind; a wider opening shifts to fit or is refused', () => {
  const p0 = addOpening(plan(), 'W', 3.4, 3.05, { w: 1 }).plan; // window 2.9..3.9, door 1.6..2.5
  const p = setOpening(p0, 1, { sill: 0.5, h: 1.8 });
  assert.deepEqual(p.openings[1].slice(3, 6), [0.5, 1, 1.8]);
  const wide = setOpening(p0, 1, { w: 1.4 }).openings[1]; // 1.4 m: centre between 2.5 + 0.05 + 0.7 and 4 - 0.7
  near(wide[1], 3.3, 1e-6); assert.equal(wide[4], 1.4);
  assert.equal(setOpening(p0, 1, { w: 2 }), null);
  assert.equal(setOpening(p0, 0, { kind: 'P' }).openings[0][0], 'P');
  assert.deepEqual(p0.openings[1], addOpening(plan(), 'W', 3.4, 3.05, { w: 1 }).plan.openings[1]); // input untouched
});
