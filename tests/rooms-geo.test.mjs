import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitRooms } from '../src/structure-geo.js';
import { roomsFromWalls, addMissingRooms, addManualRoom, roomsAfterDraw, signedArea, coverage, centreOf } from '../src/rooms-geo.js';

test('manual rooms can be added repeatedly and reject invalid outlines', () => {
  const plan = { rooms: [], faceWalls: [], openings: [], defaultItems: [] };
  const first = addManualRoom(plan, [[0, 0], [3, 0], [3, 3], [0, 3]]);
  const second = addManualRoom(first, [[3, 0], [6, 0], [6, 3], [3, 3]]);
  assert.deepEqual(second.rooms.map((r) => r[0]), ['Oda', 'Oda 2']);
  assert.equal(plan.rooms.length, 0);
  assert.equal(addManualRoom(plan, [[0, 0], [2, 2], [0, 2], [2, 0]]), null);
  assert.equal(addManualRoom(plan, [[0, 0], [1, 0], [2, 0]]), null);
  assert.equal(addManualRoom(plan, [[0, 0], [2, 0], [2, 0], [0, 2]]), null);
  assert.equal(addManualRoom(first, [[1, 1], [2, 1], [2, 2], [1, 2]]), null); // nested
  assert.equal(addManualRoom(first, [[-1, -1], [4, -1], [4, 4], [-1, 4]]), null); // enclosing
  assert.equal(addManualRoom(first, [[2, 1], [4, 1], [4, 2], [2, 2]]), null); // partial overlap
});
import { addWall } from '../src/structure-geo.js';
import { buildWalls } from '../src/plan.js';
import { checkPlan } from '../tools/check-plan.mjs';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
// face walls from centre-line chains (as Duvar çiz stores them): [[x, y], …] per chain, thickness t
const draw = (chains, t = 0.2, plan = { faceWalls: [], openings: [], rooms: [] }) => {
  for (const [c, tt = t] of chains.map((c) => (typeof c[1] === 'number' && !Array.isArray(c[1]) ? c : [c]))) {
    for (let i = 0; i + 1 < c.length; i++) plan = addWall(plan, c[i], c[i + 1], tt);
  }
  return plan;
};
const box = (pts) => { const X = pts.filter((_, i) => !(i % 2)), Y = pts.filter((_, i) => i % 2); return [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)]; };
const rect = [[0, 0], [5, 0], [5, 4], [0, 4], [0, 0]];

test('centreOf undoes addWall: the drawn centre line comes back', () => {
  const p = addWall({ faceWalls: [], openings: [], rooms: [] }, [1, 2], [4, 2], 0.25);
  assert.deepEqual(centreOf(p.faceWalls[0]).map((v) => Math.round(v * 1000) / 1000), [1, 2, 4, 2, 0.25]);
});

test('rectangle: one room on the inner faces, counter-clockwise; either drawing direction', () => {
  for (const chain of [rect, [...rect].reverse()]) {
    const r = roomsFromWalls(draw([chain]).faceWalls);
    assert.equal(r.length, 1);
    assert.deepEqual(box(r[0]), [0.1, 0.1, 4.9, 3.9]);
    assert.equal(r[0].length, 8);
    assert.ok(signedArea(r[0]) > 0);
    near(signedArea(r[0]), 4.8 * 3.8);
  }
});

test('rectangle split in two by a 10 cm wall: two rooms, each on its own faces', () => {
  const r = roomsFromWalls(draw([rect, [[[2, 0], [2, 4]], 0.1]]).faceWalls).sort((a, b) => box(a)[0] - box(b)[0]);
  assert.equal(r.length, 2);
  assert.deepEqual(box(r[0]), [0.1, 0.1, 1.95, 3.9]);
  assert.deepEqual(box(r[1]), [2.05, 0.1, 4.9, 3.9]);
});

test('L-shape: one six-cornered room', () => {
  const r = roomsFromWalls(draw([[[0, 0], [6, 0], [6, 3], [3, 3], [3, 6], [0, 6], [0, 0]]]).faceWalls);
  assert.equal(r.length, 1);
  assert.equal(r[0].length, 12);
  near(signedArea(r[0]), 5.8 * 2.8 + 2.8 * 3, 1e-6); // 0.1..5.9 x 0.1..2.9 plus 0.1..2.9 x 2.9..5.9
});

test('T-junctions: a partition, then a wall from it to the outer wall: three rooms; a dangling stub is ignored', () => {
  const p = draw([rect, [[[2, 0], [2, 4]], 0.1], [[[2, 2], [5, 2]], 0.1], [[[0.5, 4], [0.5, 3]], 0.1]]);
  const r = roomsFromWalls(p.faceWalls).map(box).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  assert.deepEqual(r, [[0.1, 0.1, 1.95, 3.9], [2.05, 0.1, 4.9, 1.95], [2.05, 2.05, 4.9, 3.9]]);
});

test('open chain and loose walls: no room; regions under 1 m² are skipped', () => {
  assert.deepEqual(roomsFromWalls(draw([rect.slice(0, 4)]).faceWalls), []);
  assert.deepEqual(roomsFromWalls([]), []);
  assert.deepEqual(roomsFromWalls(draw([[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]]).faceWalls), []); // 0.8 x 0.8 inside
});

test('walls of different thickness: outer 25 cm, inner 10 cm, step where they change on one line', () => {
  const p = draw([[rect, 0.25], [[[0, 4], [0, 6], [2, 6], [2, 4]], 0.1]]);
  const r = roomsFromWalls(p.faceWalls).sort((a, b) => box(a)[1] - box(b)[1]);
  assert.equal(r.length, 2);
  assert.deepEqual(box(r[0]), [0.125, 0.125, 4.875, 3.875]);
  assert.deepEqual(box(r[1]), [0.05, 4.125, 1.95, 5.95]); // the bottom edge sits on the 25 cm wall's face
});

test('face-joined walls (imported plans, corners on faces not centre lines) still close', () => {
  // the blank rectangle of projects.js: inner face lines clockwise, 20 cm bodies outside
  const a = 2, b = 1.5, t = 0.2;
  const fw = [[-a, -b, -a, b, t], [-a, b, a, b, t], [a, b, a, -b, t], [a, -b, -a, -b, t]];
  const r = roomsFromWalls(fw);
  assert.equal(r.length, 1);
  assert.deepEqual(box(r[0]), [-2, -1.5, 2, 1.5]);
});

test('addMissingRooms: adds Oda / Oda 2 for uncovered regions only, never touches existing rooms', () => {
  const p = draw([rect, [[[2, 0], [2, 4]], 0.1]]);
  const mine = ['Salon', 'Ceviz', [0, 0, 2, 0, 2, 4, 0, 4], { tile: 'Gri seramik' }];
  const { plan, added } = addMissingRooms({ ...p, rooms: [mine] });
  assert.deepEqual(added, ['Oda']);
  assert.deepEqual(plan.rooms[0], mine);
  assert.equal(plan.rooms[1][1], 'Laminat meşe');
  const again = addMissingRooms(plan);
  assert.deepEqual(again.added, []);
  assert.equal(addMissingRooms({ ...p, rooms: [] }).added.join(), 'Oda,Oda 2');
});

test('roomsAfterDraw: an L-shaped partition (no straight cut) splits the old room; old regions stay', () => {
  const before = draw([rect]);
  const withRoom = addMissingRooms(before).plan;
  withRoom.rooms[0][0] = 'Salon'; withRoom.rooms[0][1] = 'Ceviz';
  const after = draw([[[[2, 0], [2, 2], [5, 2]], 0.1]], 0.1, JSON.parse(JSON.stringify(withRoom)));
  const { plan, split, added } = roomsAfterDraw(withRoom, after);
  assert.deepEqual(split, [['Salon', 'Salon 2']]);
  assert.deepEqual(added, []);
  assert.equal(plan.rooms.length, 2);
  assert.equal(plan.rooms[0][1], 'Ceviz'); assert.equal(plan.rooms[1][1], 'Ceviz');
  assert.ok(signedArea(plan.rooms[0][2]) > signedArea(plan.rooms[1][2]));
  // nothing new: no change
  const same = roomsAfterDraw(plan, plan);
  assert.deepEqual(same.plan.rooms, plan.rooms);
  assert.deepEqual([same.added, same.split], [[], []]);
});

test('a drawn flat with generated rooms passes tools/check-plan.mjs (walls closed at joints, rooms on faces)', () => {
  const p = draw([[[[0, 0], [6, 0], [6, 4], [0, 4], [0, 0]], 0.25], [[[3, 0], [3, 4]], 0.1]]);
  const { plan } = addMissingRooms(p);
  const full = { name: 'Çizim', wallH: 2.8, ...plan, defaultItems: [] };
  const res = checkPlan(full);
  assert.ok(res.ok, res.errors.join('; '));
  assert.ok(!res.warnings.some((w) => /not along a wall|overlap/.test(w)), res.warnings.join('; '));
  assert.equal(buildWalls(full).length, 5);
  assert.ok(coverage(plan.rooms[0][2], [plan.rooms[1][2]]) === 0);
});

test('roomsAfterDraw: rooms split along a centre line (splitRooms) move onto the new wall faces', () => {
  const before = addMissingRooms(draw([rect])).plan;
  const after = draw([[[[2, 0], [2, 4]], 0.1]], 0.1, JSON.parse(JSON.stringify(before)));
  after.rooms = [['Oda', 'Ceviz', [2, 0.1, 4.9, 0.1, 4.9, 3.9, 2, 3.9]], ['Oda 2', 'Ceviz', [0.1, 0.1, 2, 0.1, 2, 3.9, 0.1, 3.9]]];
  const { plan } = roomsAfterDraw(before, after);
  assert.deepEqual(plan.rooms.map((r) => [r[0], r[1], box(r[2])]), [['Oda', 'Ceviz', [2.05, 0.1, 4.9, 3.9]], ['Oda 2', 'Ceviz', [0.1, 0.1, 1.95, 3.9]]]);
});

test('structure-draw: closing the chain, typed lengths, thickness after the outline', async () => {
  const D = await import('../src/structure-draw.js');
  const d = D.newDrawing(true);
  assert.equal(d.t, D.OUTER_T);
  Object.assign(d, { a: [0, 0], start: [0, 0], b: [3, 0.0001], n: 0 });
  assert.equal(D.nearStart(d, [0.1, 0.1]), false); // not before two walls
  for (const k of ['3', '5', '0']) assert.equal(D.typeKey(d, k), 'edit');
  assert.equal(D.typeKey(d, 'x'), null);
  assert.deepEqual(D.typedPoint(d), [3.5, 0]);
  d.angle = 90; assert.deepEqual(D.typedPoint(d), [0, 3.5]);
  d.typed = ''; d.b = [2, 0]; assert.ok(Math.abs(D.target(d)[1] - 2) < 1e-9);
  d.angle = 45; d.b = [2, 2]; assert.ok(Math.abs(D.target(d)[0] - 2) < 1e-9);
  d.n = 2; d.b = [0.1, 0.1]; assert.deepEqual(D.target(d), d.start);
  d.typed = '300'; assert.deepEqual(D.target(d), D.typedPoint(d));
  d.typed = '';
  d.n = 0; d.b = [3, 0.0001];
  d.angle = null; d.typed = '350';
  assert.deepEqual(D.target(d), [3.5, 0]);
  assert.equal(D.typeKey(d, 'Backspace'), 'edit'); assert.equal(d.typed, '35');
  assert.equal(D.typeKey(d, ','), 'edit'); assert.equal(D.typeKey(d, '5'), 'edit'); assert.equal(D.typedLength(d), 0.355);
  assert.equal(D.typeKey(d, 'Enter'), 'go');
  assert.equal(D.typeKey(d, 'Escape'), 'edit'); assert.equal(d.typed, ''); assert.equal(D.typeKey(d, 'Enter'), null);
  d.b = d.a; d.typed = '100'; assert.equal(D.typedPoint(d), null); // no direction yet
  Object.assign(d, { a: [0, 4], n: 3 });
  assert.equal(D.nearStart(d, [0.2, 0.1]), true);
  assert.equal(D.nearStart(d, [0.4, 0]), false);
  assert.equal(D.closes(d, [0, 0]), true);
  const next = D.afterClose(d);
  assert.deepEqual([next.a, next.start, next.n, next.t, next.outline], [null, null, 0, D.INNER_T, false]);
  assert.equal(D.newDrawing(false).t, D.INNER_T);
  assert.match(D.panelHTML(D.newDrawing(true)), /— cm/);
  assert.match(D.panelHTML({ ...D.newDrawing(true), a: [0, 0], b: [2, 0] }), /200 cm/);
});

test('roomsAfterDraw: an L partition split gives each region the options that apply (partOptions) and the index pairs', () => {
  const before = draw([rect]);
  const withRoom = addMissingRooms(before).plan;
  withRoom.rooms[0] = ['Salon', 'Ceviz', withRoom.rooms[0][2], { trim: true, tile: 'x', beam: 'S', coffer: [0.5, 0.5, 4.5, 3.5], drop: [3, 2.5, 4.8, 3.8] }];
  const after = draw([[[[2, 0], [2, 2], [5, 2]], 0.1]], 0.1, JSON.parse(JSON.stringify(withRoom)));
  const { plan, rooms } = roomsAfterDraw(withRoom, after);
  assert.deepEqual(rooms, [[0, 1]]);
  const [big, small] = plan.rooms;
  assert.deepEqual([big[3].trim, big[3].tile, small[3].trim, small[3].tile], [true, 'x', true, 'x']);
  assert.equal(big[3].beam, 'S'); assert.equal(small[3].beam, 'S'); // both still reach the south wall
  assert.ok(big[3].drop && !small[3].drop); // the drop lies in the big (L) region only
  const [sx0, sy0, sx1, sy1] = box(small[2]), c = small[3].coffer;
  assert.ok(c[0] >= sx0 - 1e-9 && c[1] >= sy0 - 1e-9 && c[2] <= sx1 + 1e-9 && c[3] <= sy1 + 1e-9, `${c} inside ${[sx0, sy0, sx1, sy1]}`);
});

test('roomsAfterDraw: a part moved onto the new wall face has its coffer end on that face', () => {
  const before = addMissingRooms(draw([rect])).plan;
  const after = draw([[[[2, 0], [2, 4]], 0.1]], 0.1, JSON.parse(JSON.stringify(before)));
  after.rooms = [['Oda', 'Ceviz', [2, 0.1, 4.9, 0.1, 4.9, 3.9, 2, 3.9], { coffer: [2, 0.5, 4.5, 3.5], trim: true }], ['Oda 2', 'Ceviz', [0.1, 0.1, 2, 0.1, 2, 3.9, 0.1, 3.9]]];
  const { plan } = roomsAfterDraw(before, after);
  assert.deepEqual(plan.rooms[0][3], { coffer: [2.05, 0.5, 4.5, 3.5], trim: true });
  assert.equal(plan.rooms[1].length, 3);
});

// The sample flat (frozen copy): face-joined 25 cm outer walls, 10 cm inner walls, a balcony parapet (h 1) outside
// the south wall whose west side meets the south-west corner from outside.
const ev = JSON.parse(readFileSync(new URL('./fixtures/ev-plan.json', import.meta.url)));
const same = (p, q) => coverage(p, [q]) > 0.99 && coverage(q, [p]) > 0.99;

test('sample flat: one region per room (balcony included), each on the room\'s faces', () => {
  const r = roomsFromWalls(ev.faceWalls);
  assert.equal(r.length, ev.rooms.length);
  for (const [name, , pts] of ev.rooms) assert.equal(r.filter((q) => same(q, pts)).length, 1, name);
  near(signedArea(r.find((q) => same(q, ev.rooms[0][2]))), 6.45 * 4.95, 1e-6); // Salon
});

test('an outer wall end is lengthened to the corner wall, not stopped at a nearer parapet meeting the corner from outside', () => {
  const t = 0.25, fw = [[0, 0, 0, 4, t], [0, 4, 5, 4, t], [5, 4, 5, 0, t], [5, 0, 0, 0, t], [0, -1.5, 0, -0.25, 0.1, 1], [3, -1.5, 0, -1.5, 0.1, 1], [3, -0.25, 3, -1.5, 0.1, 1]];
  const r = roomsFromWalls(fw).map(box).sort((a, b) => a[1] - b[1]);
  assert.deepEqual(r, [[0, -1.5, 3, -0.25], [0, 0, 5, 4]]);
});

test('sample flat: a wall across Salon gives both halves; an L partition there splits Salon', () => {
  const across = roomsFromWalls([...ev.faceWalls, [-2, -4, -2, 0.95, 0.1]]).map(box);
  assert.ok(across.some((b) => b.join() === [-5, -4, -2.1, 0.95].join()), JSON.stringify(across));
  assert.ok(across.some((b) => b.join() === [-2, -4, 1.45, 0.95].join()), JSON.stringify(across));
  const before = JSON.parse(JSON.stringify(ev));
  const after = draw([[[[-2, -4.125], [-2, -1], [1.5, -1]], 0.1]], 0.1, JSON.parse(JSON.stringify(ev)));
  const { plan, split, added } = roomsAfterDraw(before, after);
  assert.deepEqual([split, added], [[['Salon', 'Salon 2']], []]);
  near(signedArea(plan.rooms[0][2]) + signedArea(plan.rooms.at(-1)[2]), 6.45 * 4.95 - (3.05 + 3.4) * 0.1, 1e-6); // minus the partition (centre line, 10 cm)
});

const walledBox = (x, y, w, h, t = 0.25) => [[x + w, y, x, y, t], [x + w, y + h, x + w, y, t], [x, y + h, x + w, y + h, t], [x, y, x, y + h, t]];
test('roomsAfterDraw: a wall elsewhere never adds a room to an old room-less area', () => {
  const before = { faceWalls: [...walledBox(0, 0, 4, 3), ...walledBox(10, 0, 4, 3)], openings: [], rooms: [['A', 'Meşe', [0, 0, 4, 0, 4, 3, 0, 3]]] };
  const { plan, added } = roomsAfterDraw(before, { ...before, faceWalls: [...before.faceWalls, [20, 0, 22, 0, 0.1]] });
  assert.deepEqual(added, []);
  assert.equal(plan.rooms.length, 1);
});
test('roomsAfterDraw: both parts of a split room end on the wall faces at every divider position', () => {
  const shell = { faceWalls: walledBox(0, 0, 6, 4), openings: [], rooms: [['A', 'Meşe', [0, 0, 6, 0, 6, 4, 0, 4]]] };
  for (const t of [0.1, 0.25]) for (let x = 0.5; x < 5.55; x += 0.1) {
    const next = { ...shell, faceWalls: [...shell.faceWalls, [x + t / 2, -0.125, x + t / 2, 4.125, t]] };
    const { plan: cut, rooms } = splitRooms(next, [x, 0], [x, 4]);
    const { plan } = roomsAfterDraw(shell, cut, undefined, { cut: rooms });
    const areas = plan.rooms.map((r) => Math.abs(signedArea(r[2]))).sort((a, b) => a - b);
    const want = [(x - t / 2) * 4, (6 - x - t / 2) * 4].sort((a, b) => a - b);
    assert.equal(areas.length, 2);
    areas.forEach((a, i) => assert.ok(Math.abs(a - want[i]) < 0.02, `x ${x.toFixed(1)} t ${t}: ${a} instead of ${want[i]}`));
  }
});
