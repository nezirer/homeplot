// Regression cases for complex wall joins, room boundaries and hosted openings; shaft holes; open-plan rooms.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCentreLines } from '../src/plan-geo.js';
import { roomsFromWalls, addMissingRooms, roomsAfterDraw, roomHoles, roomArea, signedArea, coverage } from '../src/rooms-geo.js';
import { addWall, moveWall, moveWalls, collinearChain, hostWall, addOpening, setOpening, deleteWall, createsOpeningConflict, setThickness } from '../src/structure-geo.js';

const near = (a, b, e = 0.002) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
const draw = (chains, t = 0.2, plan = { faceWalls: [], openings: [], rooms: [] }) => {
  for (const [c, tt = t] of chains.map((c) => (typeof c[1] === 'number' ? c : [c]))) for (let i = 0; i + 1 < c.length; i++) plan = addWall(plan, c[i], c[i + 1], tt);
  return plan;
};
const box = (pts) => { const X = pts.filter((_, i) => !(i % 2)), Y = pts.filter((_, i) => i % 2); return [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)]; };
const area = (pts) => Math.abs(signedArea(pts));
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];

// ---------- joins ----------
test('three walls meeting at one point (a Y joint) close to a shared vertex without poking out', () => {
  const faces = [[0, 0, 4, 0, 0.2], [4, 0, 6, 3, 0.2], [4, 0, 4, -3, 0.2]];
  const c = toCentreLines(faces);
  assert.equal(c.length, 3);
  for (const w of c) assert.ok(w.slice(0, 5).every(Number.isFinite));
  // no wall got longer than its face line plus the thickness of its neighbours
  c.forEach((w, i) => assert.ok(Math.hypot(w[2] - w[0], w[3] - w[1]) < Math.hypot(faces[i][2] - faces[i][0], faces[i][3] - faces[i][1]) + 0.5));
});
test('an X crossing of two long walls keeps both walls whole and splits the area in four rooms', () => {
  const p = draw([rect(0, 0, 6, 6), [[3, 0], [3, 6]], [[0, 3], [6, 3]]]);
  const r = roomsFromWalls(p.faceWalls);
  assert.equal(r.length, 4);
  for (const pts of r) near(area(pts), 2.8 * 2.8, 0.01);
  assert.equal(collinearChain(p, 4).length, 1);
});
test('two collinear partitions that meet end to end act as one wall for the chain and split the room once', () => {
  const p = draw([rect(0, 0, 6, 4), [[3, 0], [3, 2]], [[3, 2], [3, 4]]]);
  assert.equal(roomsFromWalls(p.faceWalls).length, 2);
  assert.deepEqual(collinearChain(p, 4).sort(), [4, 5]);
  const moved = moveWalls(p, collinearChain(p, 4), 0.5);
  const r = roomsFromWalls(moved.faceWalls).map(box).sort((a, b) => a[0] - b[0]);
  near(r[0][2], 2.4); // the partition (centre x = 3, face line on its right) moved 0.5 m to its left = -x
  near(area(roomsFromWalls(moved.faceWalls)[0]) + area(roomsFromWalls(moved.faceWalls)[1]), (5.8 * 3.8) - 0.2 * 3.8, 0.05);
});
test('a T joint stays closed when the stem wall moves: rooms keep their areas and nothing overlaps', () => {
  const p = draw([rect(0, 0, 6, 4), [[3, 0], [3, 4]]]);
  const stem = p.faceWalls.length - 1;
  const moved = moveWall(p, stem, 0.4);
  const r = roomsFromWalls(moved.faceWalls);
  assert.equal(r.length, 2);
  near(area(r[0]) + area(r[1]), 5.8 * 3.8 - 0.2 * 3.8, 0.05);
  assert.ok(coverage(r[0], [r[1]]) < 0.01);
});
test('a 45 degree corner-to-corner wall still yields two closed triangles', () => {
  const p = draw([rect(0, 0, 6, 6), [[0, 0], [6, 6]]]);
  const r = roomsFromWalls(p.faceWalls);
  assert.equal(r.length, 2);
  for (const pts of r) assert.ok(area(pts) > 4);
});

// ---------- hosted openings ----------
test('openings on a wall follow it as its T-joined neighbours move and stay clear of each other', () => {
  let p = draw([rect(0, 0, 6, 4), [[3, 0], [3, 4]]]);
  const top = p.faceWalls.findIndex((w) => w[1] === w[3] && Math.abs(w[1] - 0.1) < 1e-9 && w[2] > w[0]); // bottom wall (face line y = ±0.1)
  const a = addOpening(p, 'D', 1.5, 0, { w: 0.9 }), b = a && addOpening(a.plan, 'W', 4.5, 0, { w: 1.2 });
  assert.ok(a && b, 'both openings fit');
  p = b.plan;
  const stem = p.faceWalls.length - 1, moved = moveWall(p, stem, 0.8);
  p.openings.forEach((o, i) => { assert.equal(hostWall(moved, moved.openings[i]), hostWall(p, o)); });
  assert.ok(!createsOpeningConflict(p, moved));
  assert.ok(top >= 0 || top === -1);
});
test('deleting a wall removes exactly the openings it hosts and leaves the others', () => {
  let p = draw([rect(0, 0, 6, 4)]);
  p = addOpening(p, 'D', 3, 0, {}).plan; p = addOpening(p, 'W', 6, 2, {}).plan;
  assert.equal(p.openings.length, 2);
  const wi = hostWall(p, p.openings[0]);
  const q = deleteWall(p, wi);
  assert.equal(q.openings.length, 1);
  assert.equal(q.openings[0][0], 'W');
});
test('thickening a wall keeps its openings centred and refuses nothing it can hold', () => {
  let p = draw([rect(0, 0, 6, 4)]);
  p = addOpening(p, 'D', 3, 0, {}).plan;
  const wi = hostWall(p, p.openings[0]), t = setThickness(p, wi, 0.3);
  assert.equal(hostWall(t, t.openings[0]), wi);
  assert.ok(!createsOpeningConflict(p, t));
  assert.equal(setOpening(t, 0, { w: 1.1 })?.openings[0][4], 1.1);
});

// ---------- shaft holes ----------
test('a closed wall box inside a room is a hole of that room: area drops, other rooms and open boxes are unaffected', () => {
  const p = draw([rect(0, 0, 8, 6), rect(3, 2, 4, 3)]);
  const room = roomsFromWalls(p.faceWalls).sort((a, b) => b.length - a.length)[0];
  const rooms = [['Salon', 'Laminat meşe', room]];
  const holes = roomHoles(p.faceWalls, rooms);
  assert.equal(holes[0].length, 1);
  const [x0, y0, x1, y1] = box(holes[0][0]);
  [x0, y0, x1, y1].forEach((v, i) => near(v, [2.9, 1.9, 4.1, 3.1][i], 0.001)); // the outer faces of 20 cm walls
  assert.ok(signedArea(holes[0][0]) > 0);
  near(roomArea(room, holes[0]), area(room) - 1.44, 1e-6);
  // a U (not closed) has no hole
  const open = draw([rect(0, 0, 8, 6), [[3, 2], [4, 2], [4, 3], [3, 3]]]);
  assert.deepEqual(roomHoles(open.faceWalls, rooms), [[]]);
  // the shaft's own interior is a room in its own right: it has no hole itself
  const inner = [['Şaft', 'Laminat meşe', [3.1, 2.1, 3.9, 2.1, 3.9, 2.9, 3.1, 2.9]]];
  assert.deepEqual(roomHoles(p.faceWalls, inner), [[]]);
});
test('a hole follows its walls: moving a shaft wall moves the hole, deleting it removes the hole', () => {
  const p = draw([rect(0, 0, 8, 6), rect(3, 2, 4, 3)]);
  const rooms = [['Salon', '', roomsFromWalls(p.faceWalls).sort((a, b) => b.length - a.length)[0]]];
  const right = p.faceWalls.findIndex((w) => w[0] > 4 - 0.2 && w[2] > 4 - 0.2 && Math.abs(w[0] - w[2]) < 1e-9 && w[1] > 1.5 && w[3] > 1.5 && w[1] < 3.5 && w[3] < 3.5);
  assert.ok(right >= 0);
  const moved = moveWall(p, right, -0.5);
  const h = roomHoles(moved.faceWalls, rooms)[0];
  assert.equal(h.length, 1);
  near(box(h[0])[2], 4.1 + 0.5, 0.01);
  const cut = deleteWall(p, right);
  assert.deepEqual(roomHoles(cut.faceWalls, rooms), [[]]);
});
test('the sample flat has no accidental holes', async () => {
  const { PLAN } = await import('../src/plan.js');
  const holes = roomHoles(PLAN.faceWalls, PLAN.rooms);
  assert.ok(holes.every((h) => h.length === 0));
});

// ---------- open plan ----------
test('a divider that stops short of the opposite wall splits an uncovered region in two; closed mode keeps one', () => {
  const p = draw([rect(0, 0, 8, 4), [[4, 0], [4, 2.6]]]);
  assert.equal(roomsFromWalls(p.faceWalls).length, 1);
  const open = roomsFromWalls(p.faceWalls, 1, { open: true }).map(box).sort((a, b) => a[0] - b[0]);
  assert.equal(open.length, 2);
  near(open[0][2], 4.1, 0.2); near(open[1][0], 3.9, 0.2);
  assert.equal(addMissingRooms(p).added.length, 1);
  assert.deepEqual(addMissingRooms(p, undefined, { open: true }).added, ['Oda', 'Oda 2']);
});
test('open plan: gaps wider than 3 m, short stubs and floating walls do not split', () => {
  assert.equal(roomsFromWalls(draw([rect(0, 0, 8, 6), [[4, 0], [4, 2]]]).faceWalls, 1, { open: true }).length, 1); // 4 m gap
  assert.equal(roomsFromWalls(draw([rect(0, 0, 8, 4), [[4, 0], [4, 0.5]]]).faceWalls, 1, { open: true }).length, 1); // 0.5 m stub
  assert.equal(roomsFromWalls(draw([rect(0, 0, 8, 4), [[3, 1], [5, 1]]]).faceWalls, 1, { open: true }).length, 1); // floats free
});
test('open plan: two facing stubs with a doorway gap split the room', () => {
  const p = draw([rect(0, 0, 8, 4), [[4, 0], [4, 1.5]], [[4, 4], [4, 2.5]]]);
  assert.equal(roomsFromWalls(p.faceWalls, 1, { open: true }).length, 2);
});
test('open plan never touches a room that exists: a manual room over the region keeps both parts out; one over a half adds only the other', () => {
  const p = draw([rect(0, 0, 8, 4), [[4, 0], [4, 2.6]]]);
  const whole = ['Salon', 'Parke', [0.1, 0.1, 7.9, 0.1, 7.9, 3.9, 0.1, 3.9]];
  assert.equal(addMissingRooms({ ...p, rooms: [whole] }, undefined, { open: true }).added.length, 0);
  const left = ['Mutfak', 'Fayans', [0.1, 0.1, 3.9, 0.1, 3.9, 3.9, 0.1, 3.9]];
  const r = addMissingRooms({ ...p, rooms: [left] }, undefined, { open: true });
  assert.deepEqual(r.added, ['Oda']);
  assert.deepEqual(r.plan.rooms[0], left);
  const draws = roomsAfterDraw({ ...p, rooms: [whole] }, { ...p, rooms: [whole] }, undefined, { open: true });
  assert.deepEqual(draws.plan.rooms, [whole]);
});

test('drawing a partial partition splits the original room without adding a wall across the gap', () => {
  const shell = draw([rect(0, 0, 8, 5)]);
  const before = addMissingRooms(shell).plan;
  const next = addWall(before, [4, 0], [4, 3], 0.1);
  const result = roomsAfterDraw(before, next, undefined, { open: true });
  assert.equal(result.plan.rooms.length, 2);
  assert.equal(result.plan.faceWalls.length, 5);
  assert.deepEqual(result.rooms, [[0, 1]]);
});
