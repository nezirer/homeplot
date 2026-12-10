import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveWall, setThickness, moveOpening, hostWall, pick, frame, itemsOnWall, deleteWall, addWall, snapToWall } from '../src/structure-geo.js';
import { buildWalls, toCentreLines } from '../src/plan.js';

// 4 x 3 box (face lines run clockwise so the body is outside... left of travel), plus a T wall at x=2 from the south wall.
const plan = () => ({
  faceWalls: [[0, 0, 0, 3, 0.1], [0, 3, 4, 3, 0.1], [4, 3, 4, 0, 0.1], [4, 0, 0, 0, 0.1], [2, 0.05, 2, 3, 0.1]],
  openings: [['D', 2.05, 3.05, 0, 0.9, 2.1, 0], ['W', -0.05, 1.5, 1, 1, 1.2, 90]],
  rooms: [['A', 'Meşe', [0, 0, 0, 3, 4, 3, 4, 0]]],
});
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

test('moving the north wall: joined walls, room corners and its door follow', () => {
  const p0 = plan(), p = moveWall(p0, 1, 0.5); // wall 1 runs +x, left normal is +y... (0,3)->(4,3): n = (-0, 1)
  assert.deepEqual(p.faceWalls[1].slice(0, 4), [0, 3.5, 4, 3.5]);
  assert.deepEqual(p.faceWalls[0].slice(0, 4), [0, 0, 0, 3.5]); // west wall end follows
  assert.deepEqual(p.faceWalls[2].slice(0, 4), [4, 3.5, 4, 0]); // east wall start follows
  assert.deepEqual(p.faceWalls[3], p0.faceWalls[3]); // south wall untouched
  assert.deepEqual(p.faceWalls[4].slice(0, 4), [2, 0.05, 2, 3.5]); // T wall ending on the body follows
  assert.deepEqual(p.rooms[0][2], [0, 0, 0, 3.5, 4, 3.5, 4, 0]);
  near(p.openings[0][2], 3.55); near(p.openings[0][1], 2.05);
  assert.equal(p.openings[1][2], 1.5); // window on another wall stays
  assert.deepEqual(p0, plan()); // input not mutated
});

test('moving a wall back and forth is lossless', () => {
  const p = moveWall(moveWall(plan(), 1, 0.3), 1, -0.3);
  p.faceWalls.flat().forEach((v, i) => near(v, plan().faceWalls.flat()[i]));
});

test('parallel neighbours stay put', () => {
  const p = moveWall({ ...plan(), faceWalls: [[0, 0, 2, 0, 0.1], [2, 0, 4, 0, 0.1]], openings: [], rooms: [] }, 0, 0.2);
  assert.deepEqual(p.faceWalls[1], [2, 0, 4, 0, 0.1]);
});

test('thickness: far-face corners and hosted openings follow', () => {
  const p0 = plan(); p0.rooms.push(['B', 'Meşe', [0, 3.1, 4, 3.1, 4, 5, 0, 5]]); // room behind the north wall (far face)
  const p = setThickness(p0, 1, 0.2);
  assert.equal(p.faceWalls[1][4], 0.2);
  near(p.openings[0][2], 3.1); // door stays centred
  assert.deepEqual(p.rooms[1][2].slice(0, 4), [0, 3.2, 4, 3.2]); // far-face corners follow
  assert.deepEqual(p.rooms[0][2], p0.rooms[0][2]); // near-face room does not
});

test('opening slides along its wall and stays inside it', () => {
  const p = moveOpening(plan(), 0, 3.9, 9);
  near(p.openings[0][1], 3.55); near(p.openings[0][2], 3.05); // clamped: 0.45 m door half-width from the end at x=4
  assert.equal(hostWall(plan(), plan().openings[1]), 0);
});

test('pick prefers openings, then walls, else nothing', () => {
  const p = plan(), c = buildWalls({ ...p, rooms: p.rooms });
  assert.deepEqual(pick(p, c, 2.05, 3.05), { opening: 0 });
  assert.equal(pick(p, c, 3.5, 3.05).wall, 1);
  assert.equal(pick(p, c, 1, 1), null);
});

test('moveWall carries coffer/drop edges lying in its body', () => {
  const p0 = plan(); p0.rooms[0][3] = { coffer: [1, 1, 3, 3] }; // north edge y=3 sits on wall 1's face
  const p = moveWall(p0, 1, 0.5);
  assert.deepEqual(p.rooms[0][3].coffer, [1, 1, 3, 3.5]);
  assert.deepEqual(moveWall(p0, 3, -0.2).rooms[0][3].coffer, [1, 1, 3, 3]); // south wall: coffer edge y=1 is not on it
});

test('itemsOnWall: items flush with either face, not ones further away or beside the wall', () => {
  const sq = (x, y, s = 0.5) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];
  const items = [
    { uid: 1, poly: sq(1, 2.5) }, // against the inside face of the north wall (face y=3)
    { uid: 2, poly: sq(1, 3.1) }, // against the outside (far) face y=3.1
    { uid: 3, poly: sq(1, 2) }, // 50 cm away
    { uid: 4, poly: sq(5, 2.5) }, // past the wall's end
  ];
  assert.deepEqual(itemsOnWall(plan(), 1, items), [1, 2]);
});

test('deleteWall drops the wall and only its own openings', () => {
  const p = deleteWall(plan(), 1);
  assert.equal(p.faceWalls.length, 4);
  assert.deepEqual(p.openings.map((o) => o[0]), ['W']);
});

test('addWall stores the drawn centre line as a face line, body on its left', () => {
  const p = addWall(plan(), [2, 0], [2, 3], 0.1), w = p.faceWalls.at(-1);
  assert.deepEqual(w, [2.05, 0, 2.05, 3, 0.1]);
  const [c] = toCentreLines([w]); near(c[0], 2); near(c[2], 2); // centre line is where it was drawn
  assert.equal(addWall(plan(), [1, 1], [1.05, 1], 0.1), null); // too short
});

test('snapToWall pulls an endpoint onto a nearby centre line', () => {
  const centres = buildWalls(plan());
  const [x, y] = snapToWall(centres, 1, 2.98);
  near(x, 1); near(y, 3.05);
  assert.deepEqual(snapToWall(centres, 1, 2), [1, 2]);
});

test('deleting a wall renumbers wall paint; later walls keep their colour', async () => {
  const { renumberPaint } = await import('../src/structure-geo.js');
  assert.deepEqual(renumberPaint({ '0:4': 'a', '1:4': 'b', '1:5': 'c', '3:5': 'd' }, 1), { '0:4': 'a', '2:5': 'd' });
  assert.deepEqual(renumberPaint(undefined, 0), {});
});

test('shiftDefaults moves only the chosen defaults, without mutating the input', async () => {
  const { shiftDefaults } = await import('../src/structure-geo.js');
  const list = [{ type: 'a', x: 1, z: 1 }, { type: 'b', x: 2, z: 2 }], out = shiftDefaults(list, [1], 0.5, -0.25);
  assert.deepEqual(out, [{ type: 'a', x: 1, z: 1 }, { type: 'b', x: 2.5, z: 1.75 }]);
  assert.equal(list[1].x, 2);
});
