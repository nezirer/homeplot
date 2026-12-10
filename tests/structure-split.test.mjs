import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitRoom, splitRooms, uniqueRoomName, roomAt, polyArea, collinearChain, moveWalls, moveWall, cutIndexed, itemsOnWall } from '../src/structure-geo.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
const sgn = (p) => { let s = 0; for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; s += p[i] * p[j + 1] - p[j] * p[i + 1]; } return Math.sign(s); };
const rect = [0, 0, 0, 3, 4, 3, 4, 0]; // 4 x 3, clockwise
// L-shaped room: 4 x 4 with the top-right 2 x 2 cut out (counter-clockwise)
const L = [0, 0, 4, 0, 4, 2, 2, 2, 2, 4, 0, 4];

test('splitRoom: a wall across a rectangle gives two rectangles, larger first, same winding', () => {
  const [a, b] = splitRoom(rect, [1, 0], [1, 3]);
  near(polyArea(a), 9); near(polyArea(b), 3);
  assert.deepEqual(b, [1, 0, 0, 0, 0, 3, 1, 3]);
  assert.equal(sgn(a), sgn(rect)); assert.equal(sgn(b), sgn(rect));
});

test('splitRoom: ends a little outside or inside the boundary (wall centre line vs face) still split', () => {
  const r = splitRoom(rect, [2, -0.05], [2, 3.05]); // drawn onto the outer walls' centre lines
  near(polyArea(r[0]), 6); near(polyArea(r[1]), 6);
  assert.ok(splitRoom(rect, [2, 0.1], [2, 2.9])); // 10 cm short on both ends: still within reach
});

test('splitRoom: no split for a stub, a wall outside, or one along the boundary', () => {
  assert.equal(splitRoom(rect, [2, 0], [2, 1.5]), null); // ends in the middle of the room
  assert.equal(splitRoom(rect, [5, 0], [5, 3]), null); // outside
  assert.equal(splitRoom(rect, [0, 0], [0, 3]), null); // along the west edge
});

test('splitRoom: non-convex L room, cut through the leg and through a vertex', () => {
  const [a, b] = splitRoom(L, [3, 0], [3, 2]); // cuts the bottom-right leg off
  near(polyArea(a), 10); near(polyArea(b), 2);
  assert.equal(sgn(a), sgn(L)); assert.equal(sgn(b), sgn(L));
  const [c, d] = splitRoom(L, [2, 0], [2, 2]); // ends on the reflex vertex (2,2)
  near(polyArea(c), 8); near(polyArea(d), 4);
  const [e, f] = splitRoom(L, [0, 2], [2, 2]); // from the west edge to the reflex vertex
  near(polyArea(e), 8); near(polyArea(f), 4);
  assert.equal(splitRoom(L, [1, 3], [5, 3]), null); // runs out of the room through the notch
  const [g, h] = splitRoom(L, [1, 0], [1, 4]); // the full height of the L
  near(polyArea(g), 8); near(polyArea(h), 4);
});

test('splitRoom: U-shaped room, a line across both arms splits only where the drawn stretch is', () => {
  const U = [0, 0, 6, 0, 6, 4, 4, 4, 4, 1, 2, 1, 2, 4, 0, 4]; // arms x 0..2 and 4..6 above y=1
  const [a, b] = splitRoom(U, [0, 3], [2, 3]); // left arm only
  near(polyArea(a), 16); near(polyArea(b), 2);
  assert.equal(splitRoom(U, [0, 3], [6, 3]), null); // spans the gap between the arms
});

test('splitRooms: larger part keeps name/floor/options, new part appended with a unique name', () => {
  const plan = { faceWalls: [], openings: [], rooms: [['Salon', 'Meşe', rect, { trim: true, tile: 'x' }], ['Salon 2', 'Meşe', [10, 0, 10, 1, 11, 1, 11, 0]]] };
  const { plan: p, split } = splitRooms(plan, [3, 0], [3, 3]);
  assert.deepEqual(split, [['Salon', 'Salon 3']]);
  assert.equal(p.rooms.length, 3);
  assert.equal(p.rooms[0][0], 'Salon'); assert.deepEqual(p.rooms[0][3], { trim: true, tile: 'x' }); near(polyArea(p.rooms[0][2]), 9);
  assert.deepEqual(p.rooms[2].slice(0, 2), ['Salon 3', 'Meşe']); assert.deepEqual(p.rooms[2][3], { tile: 'x', trim: true });
  assert.equal(plan.rooms.length, 2); assert.equal(plan.rooms[0][2], rect); // input untouched
  assert.deepEqual(splitRooms(plan, [5, 0], [5, 1]).split, []);
});

test('uniqueRoomName and roomAt', () => {
  assert.equal(uniqueRoomName(['Yatak'], 'Yatak'), 'Yatak 2');
  assert.equal(uniqueRoomName(['Yatak', 'Yatak 2'], 'Yatak 2'), 'Yatak 3');
  const plan = { rooms: [['Big', 'a', [0, 0, 0, 10, 10, 10, 10, 0]], ['Small', 'a', rect]] };
  assert.equal(roomAt(plan, 1, 1), 1); assert.equal(roomAt(plan, 8, 8), 0); assert.equal(roomAt(plan, 20, 1), -1);
});

// Long south wall in three segments (one reversed), one collinear across a gap, a parallel one elsewhere.
const chainPlan = () => ({
  faceWalls: [
    [0, 0, 2, 0, 0.1], // 0
    [2, 0, 4, 0, 0.1], // 1 same face line, touching
    [6, 0.1, 4, 0.1, 0.1], // 2 reversed: its face is our far face (y=0.1), body y 0..0.1
    [8, 0, 6.5, 0, 0.2], // 3 collinear but a 0.5 m gap: not touching
    [0, 2, 4, 2, 0.1], // 4 parallel, other line
    [2, 0.1, 2, 2, 0.1], // 5 perpendicular, starts in the body at the 0/1 joint
    [5, 0.1, 5, 2, 0.1], // 6 perpendicular, starts in wall 2's body
  ],
  openings: [['W', 5.5, 0.05, 1, 0.8, 1.2, 0]],
  rooms: [['A', 'Meşe', [0, 0, 0, 2, 6, 2, 6, 0]]],
});

test('collinearChain: touching collinear walls on the same line, through each other, not across a gap', () => {
  assert.deepEqual(collinearChain(chainPlan(), 0).sort(), [0, 1, 2]);
  assert.deepEqual(collinearChain(chainPlan(), 2).sort(), [0, 1, 2]);
  assert.equal(collinearChain(chainPlan(), 2)[0], 2); // the dragged wall first
  assert.deepEqual(collinearChain(chainPlan(), 4), [4]);
  assert.deepEqual(collinearChain(chainPlan(), 3), [3]);
});

test('moveWalls moves the chain once: joints, room corners, openings on any member', () => {
  const p0 = chainPlan(), p = moveWalls(p0, collinearChain(p0, 0), -0.5); // wall 0 runs +x: left = +y, so -0.5 = south
  assert.deepEqual(p.faceWalls[0].slice(0, 4), [0, -0.5, 2, -0.5]);
  assert.deepEqual(p.faceWalls[1].slice(0, 4), [2, -0.5, 4, -0.5]);
  near(p.faceWalls[2][1], -0.4); near(p.faceWalls[2][3], -0.4);
  assert.deepEqual(p.faceWalls[3], p0.faceWalls[3]);
  near(p.faceWalls[5][1], -0.4); assert.equal(p.faceWalls[5][3], 2); // joint point moved once
  near(p.faceWalls[6][1], -0.4);
  near(p.openings[0][2], -0.45);
  assert.deepEqual(p.rooms[0][2].map((v) => Math.round(v * 1000) / 1000), [0, -0.5, 0, 2, 6, 2, 6, -0.5]);
  assert.deepEqual(p0, chainPlan()); // input not mutated
  // single wall (Shift): the old behaviour, the neighbour stays
  assert.deepEqual(moveWall(p0, 0, -0.5).faceWalls[1], p0.faceWalls[1]);
});

test('items along any chain member are collected with itemsOnWall', () => {
  const p = chainPlan(), sq = (x, y) => [[x, y], [x + 0.4, y], [x + 0.4, y + 0.4], [x, y + 0.4]];
  const items = [{ uid: 1, poly: sq(1, 0.1) }, { uid: 2, poly: sq(3, 0.1) }, { uid: 3, poly: sq(3, 1) }];
  const all = [...new Set(collinearChain(p, 0).flatMap((w) => itemsOnWall(p, w, items)))];
  assert.deepEqual(all.sort(), [1, 2]);
});

test('cutIndexed splits paint/floor keys at an index', () => {
  assert.deepEqual(cutIndexed({ '0:4': 'a', '3:5': 'b', '4:4': 'c', '12:5': 'd' }, 4), { keep: { '0:4': 'a', '3:5': 'b' }, gone: { '4:4': 'c', '12:5': 'd' } });
  assert.deepEqual(cutIndexed({ 2: 'Meşe', 5: 'Mermer' }, 3), { keep: { 2: 'Meşe' }, gone: { 5: 'Mermer' } });
  assert.deepEqual(cutIndexed(undefined, 0), { keep: {}, gone: {} });
});

test('splitRooms: the new part gets trim/tray, coffer/drop cut to it and the beam only if it keeps that side', () => {
  // 4 x 3 room, split by a vertical wall at x=1: left part 1 x 3 (new), right part 3 x 3 (keeps the room)
  const opts = { trim: true, tray: true, coffer: [0.5, 0.5, 3.5, 2.5], drop: [0, 0, 0.9, 3, 0.25], beam: 'N', note: 'x' };
  const plan = { faceWalls: [], openings: [], rooms: [['Salon', 'Meşe', rect, opts]] };
  const { plan: p, rooms } = splitRooms(plan, [1, 0], [1, 3]);
  assert.deepEqual(rooms, [[0, 1]]);
  assert.deepEqual(p.rooms[0][3], { trim: true, tray: true, coffer: [1, 0.5, 3.5, 2.5], beam: 'N', note: 'x' }); // drop lay in the cut-off part
  assert.deepEqual(p.rooms[1][3], { trim: true, tray: true, coffer: [0.5, 0.5, 1, 2.5], drop: [0, 0, 0.9, 3, 0.25], beam: 'N' });
  assert.deepEqual(plan.rooms[0][3].coffer, [0.5, 0.5, 3.5, 2.5]); // input untouched
  // horizontal split at y=1: only the top part (larger, y 1..3) keeps the north beam; a sliver of coffer is dropped
  const q = splitRooms({ ...plan, rooms: [['Salon', 'Meşe', rect, { beam: 'N', coffer: [0, 0.85, 4, 3] }]] }, [0, 1], [4, 1]).plan;
  assert.deepEqual(q.rooms[0][3], { beam: 'N', coffer: [0, 1, 4, 3] });
  assert.equal(q.rooms[1].length, 3); // coffer strip 0.15 m deep < 0.2: dropped; no N side: no beam -> no options
  const s = splitRooms({ ...plan, rooms: [['Salon', 'Meşe', rect, { beam: 'S' }]] }, [0, 1], [4, 1]).plan;
  assert.equal(s.rooms[0].length, 3); assert.deepEqual(s.rooms[1][3], { beam: 'S' }); // the beam goes with its side
});

test('clipRect: keeps an untouched rectangle as written, the input corner order, and drops tiny leftovers', async () => {
  const { clipRect } = await import('../src/structure-geo.js');
  const r = [3, 2, 0.5, 0.5];
  assert.equal(clipRect(r, [1, 0, 4, 0, 4, 3, 1, 3], [1, -1], [1, 4]).join(), [3, 2, 1, 0.5].join()); // reversed order kept
  const same = [2, 0.5, 3, 2]; assert.equal(clipRect(same, [1, 0, 4, 0, 4, 3, 1, 3], [1, 0], [1, 3]), same);
  assert.equal(clipRect([0, 0, 1.1, 3], [1, 0, 4, 0, 4, 3, 1, 3], [1, 0], [1, 3]), null); // 10 cm wide strip
  assert.equal(clipRect([5, 5, 6, 6], rect, [1, 0], [1, 3]), null); // no overlap
});

test('copyIndexed: the new room takes the original room floor choice when it has one', async () => {
  const { copyIndexed } = await import('../src/structure-geo.js');
  assert.deepEqual(copyIndexed({ 0: 'oak', 2: 'tile' }, [[0, 3], [1, 4]]), { 0: 'oak', 2: 'tile', 3: 'oak' });
  assert.deepEqual(copyIndexed(undefined, [[0, 1]]), {});
});

test('partOptions: reusable for any cut (no line: coffer/drop fitted by overlap)', async () => {
  const { partOptions } = await import('../src/structure-geo.js');
  const room = ['Salon', 'Meşe', rect, { trim: true, coffer: [0.5, 0.5, 3.5, 2.5], beam: 'W', note: 1 }];
  const [a, b] = partOptions(room, [[1, 0, 1, 3, 4, 3, 4, 0], [0, 0, 0, 3, 1, 3, 1, 0]]);
  assert.deepEqual(a, { trim: true, coffer: [1, 0.5, 3.5, 2.5], note: 1 }); // lost the west side: no beam
  assert.deepEqual(b, { trim: true, coffer: [0.5, 0.5, 1, 2.5], beam: 'W' });
  assert.deepEqual(partOptions(['A', 'x', rect], [rect]), [undefined]);
});
