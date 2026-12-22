import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addWall, createsOpeningConflict, addOpening, setOpening, freeAlong, wallUnder, openingRot, hostWall, frame, pick, OPENING_GAP } from '../src/structure-geo.js';
import { buildWalls } from '../src/plan.js';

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

test('moveOpening keeps OPENING_GAP from the other openings on its wall (hops to the nearest free spot)', async () => {
  const { moveOpening } = await import('../src/structure-geo.js');
  const p0 = plan(); p0.openings.push(['W', 0.7, 3.05, 0.9, 1.2, 1.4, 0]); // window x 0.1..1.3, door x 1.6..2.5
  const x = (p, i) => p.openings[i][1]; // the north wall's face runs along x from 0
  near(x(moveOpening(p0, 1, 1.0, 3), 1), 0.95); // free up to door edge 1.6 - 0.05 - 0.6
  near(x(moveOpening(p0, 1, 1.7, 3), 1), 0.95); // nearer the left free stretch than the right one (from 3.15)
  near(x(moveOpening(p0, 1, 2.9, 3), 1), 3.15); // past the door: the next free stretch
  near(x(moveOpening(p0, 0, 0.2, 3), 0), 1.3 + 0.05 + 0.45); // the door stops at the window
  near(x(moveOpening(p0, 0, 3.9, 3), 0), 3.55); // and inside the wall
});

test('a wall drag that shortens a wall keeps its door inside it', async () => {
  const { moveWall } = await import('../src/structure-geo.js');
  const p0 = plan(); p0.openings = [['D', 3.4, 3.05, 0, 0.9, 2.1, 0]]; // door x 2.95..3.85 on the north wall
  const p = moveWall(p0, 2, -0.8); // east wall (4,3)->(4,0): its left (body side) is +x, so -0.8 moves it in to x 3.2
  const east = p.faceWalls[2][0];
  assert.ok(east < 4, `east wall moved in to ${east}`);
  const o = p.openings[0];
  assert.ok(o[1] + 0.45 <= east + 1e-9, `door right edge ${o[1] + 0.45} inside ${east}`);
  near(o[1], 3.2 - 0.45); assert.deepEqual(moveWall(p0, 2, 0.3).openings, p0.openings); // longer wall: door stays
});

test('appearance survives resizing and movement, and changing kind removes incompatible appearance', () => {
  const original = plan();
  const styled = setOpening(original, 0, { style: { door: 'glazed', frame: 'black' } });
  assert.equal(original.openings[0].length, 7);
  const resized = setOpening(styled, 0, { h: 2 });
  assert.deepEqual(resized.openings[0][7], { door: 'glazed', frame: 'black' });
  const recoloured = setOpening(resized, 0, { style: { frame: 'wood' } });
  assert.deepEqual(recoloured.openings[0][7], { door: 'glazed', frame: 'wood' });
  assert.equal(setOpening(recoloured, 0, { kind: 'W' }).openings[0].length, 7);
});

test('room partitions cannot cut an opening and precise opening offsets are honoured or refused', () => {
  const p = plan(), crossing = addWall(p, [2.05, 1], [2.05, 3.05], 0.1);
  assert.equal(createsOpeningConflict(p, crossing), true);
  const clear = addWall(p, [0.9, 1], [0.9, 3.05], 0.1);
  assert.equal(createsOpeningConflict(p, clear), false);
  assert.equal(setOpening(clear, 0, { start: 0.35 }), null); // its jamb would land across the partition
  const moved = setOpening(clear, 0, { start: 2.25 });
  near(moved.openings[0][1], 2.7);
  assert.equal(setOpening(clear, 0, { start: 3.65 }), null); // do not silently move an exact request
  assert.equal(addOpening(clear, 'W', 0.9, 3.05), null);
});

test('addOpening keeps a card style (not on a passage)', () => {
  const style = { door: 'sliding' };
  const o = addOpening(plan(), 'D', -0.04, 1.5, { style }).plan.openings[1];
  assert.deepEqual(o[7], { door: 'sliding' });
  assert.notEqual(o[7], style); // copied, so the card's object is never shared with the plan
  assert.equal(addOpening(plan(), 'P', -0.04, 1.5, { style }).plan.openings[1].length, 7);
});

import { pocketLayout, sashLayout, validOpeningStyle } from '../src/opening-style.js';
test('pocket leaves reserve a cavity on the available side and never share one', () => {
  const door = (s) => ({ kind: 'D', s, e: s + 0.9, style: { door: 'pocket' } });
  const [first, second] = pocketLayout([door(0.1), door(2)], 3, 0.1);
  assert.equal(first.side, 1);
  assert.ok(first.depth > 0.04 && first.depth < 0.1);
  assert.ok(first.end < second.start);
  assert.ok(first.recess + second.recess <= 1);
  const [single] = pocketLayout([door(2)], 3, 0.1);
  assert.equal(single.side, -1);
  near(single.end, 2.075);
  assert.ok(single.start >= 2 - single.recess);
});
test('sliding panels occupy separate tracks and tilt-and-turn chooses just one axis', () => {
  const [fixed, open] = sashLayout(0, 1.2, 'sliding', 'open');
  near(fixed.a, open.a); near(fixed.b, open.b);
  assert.notEqual(fixed.track, open.track);
  const [tilted] = sashLayout(0, 1, 'tilt', 'tilt');
  assert.ok(tilted.tilt && !tilted.turn);
  assert.ok(sashLayout(0, 1, 'tilt', 'open')[0].turn);
  assert.ok(validOpeningStyle({ window: 'tilt', sash: 'tilt' }));
  assert.ok(!validOpeningStyle({ sash: 'invalid' }));
});

test('setOpening: a window turned into a door stands on the floor, a door turned into a window gets a sill', () => {
  const p = { wallH: 2.7, faceWalls: [[0, 0, 5, 0, 0.2]], openings: [['W', 2.5, 0.1, 0.9, 1.2, 1.4, 0]], rooms: [] };
  const door = setOpening(p, 0, { kind: 'D' });
  assert.deepEqual(door.openings[0].slice(3, 6), [0, 1.2, 2.1]);
  assert.deepEqual(setOpening(door, 0, { kind: 'W' }).openings[0].slice(3, 6), [0.9, 1.2, 1.4]);
  assert.equal(setOpening(door, 0, { kind: 'P' }).openings[0][5], 2.1);
  assert.equal(setOpening({ ...p, wallH: 2 }, 0, { kind: 'D' }).openings[0][5], 2);
  const { wallH, ...bare } = door; // the Yapı tool edits a plan without wallH and passes it separately
  assert.equal(setOpening(bare, 0, { kind: 'W' }).openings[0][5], 1.4);
  assert.equal(setOpening(bare, 0, { kind: 'W', wallH: 2 }).openings[0][5], 1.1);
});
