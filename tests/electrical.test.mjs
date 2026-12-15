import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snapElectrical, electricalThicknessMoves, affectedElectrical, eligibleElectrical, hostedElectrical } from '../src/electrical.js';
import { listRows } from '../src/shoplist.js';

const plan = { faceWalls: [[0, 0, 4, 0, 0.2]], openings: [['D', 2, 0.1, 0, 0.9, 2, 0]] };
test('electrical fittings snap to either wall face and avoid openings', () => {
  const a = snapElectrical(plan, { x: 1, z: 1 }, 0.08, 0.02);
  assert.ok(Math.abs(a.x - 1) < 0.001); assert.ok(Math.abs(a.z - 0.015) < 0.001); assert.equal(a.rot, 0);
  const b = snapElectrical(plan, { x: 1, z: -1 }, 0.08, 0.02);
  assert.ok(Math.abs(b.z + 0.215) < 0.001); assert.equal(b.rot, 180);
  const c = snapElectrical(plan, { x: 2, z: 1 }, 0.08, 0.02);
  assert.ok(Math.abs(c.x - 2) >= 0.54 - 1e-6);
  assert.equal(snapElectrical({ faceWalls: [[0, 0, 4, 0, 0.2, 1]], openings: [], wallH: 2.7 }, { x: 1, z: 1 }, 0.08, 0.02, 1, 0.08), null);
  assert.equal(snapElectrical({ faceWalls: [[0, 0, 4, 0, 0.2, 1], [0, 2, 4, 2, 0.2, 2.7]], openings: [], wallH: 2.7 }, { x: 1, z: 0.015 }, 0.08, 0.02, 1, 0.08), null);
  assert.equal(snapElectrical({ faceWalls: [], openings: [] }, { x: 0, z: 0 }, 0.08, 0.02), null);
});
test('fittings are counted by type and room in the shopping list', () => {
  const catalog = { socket1: { name: 'Tekli priz', w: 0.08, d: 0.015, h: 0.08 } };
  const rooms = [['Oda', '', [0, 0, 4, 0, 4, 4, 0, 4]]];
  const rows = listRows([{ uid: 1, type: 'socket1', x: 1, z: -1 }, { uid: 2, type: 'socket1', x: 2, z: -1 }], catalog, rooms);
  assert.equal(rows[0].room, 'Oda'); assert.equal(rows[0].qty, 2);
});

test('thickness moves only fittings on the far face, and the delta can be reversed', () => {
  const polys = [
    { uid: 1, rot: 0, poly: [[0.96, -0.02], [1.04, -0.02], [1.04, -0.005], [0.96, -0.005]] },
    { uid: 2, rot: 180, poly: [[0.96, 0.205], [1.04, 0.205], [1.04, 0.22], [0.96, 0.22]] },
  ];
  const moves = electricalThicknessMoves(plan, 0, polys, 0.3);
  assert.equal(moves.length, 1); assert.equal(moves[0][0], 2);
  assert.ok(Math.abs(moves[0][1]) < 1e-9); assert.ok(Math.abs(moves[0][2] + 0.1) < 1e-9);
  assert.ok(Math.abs(-moves[0][2] - 0.1) < 1e-9);
});

test('thickness guard ignores near-face fittings and checks far-face fittings on undo and redo', () => {
  const polys = [
    { uid: 1, rot: 0, poly: [[0.96, -0.02], [1.04, -0.02], [1.04, -0.005], [0.96, -0.005]] },
    { uid: 2, rot: 180, poly: [[0.96, 0.205], [1.04, 0.205], [1.04, 0.22], [0.96, 0.22]] },
  ];
  assert.deepEqual(affectedElectrical(plan, 0, polys, [0, 0, 4, 0, 0.3]), [2]);
  const newPlan = { ...plan, faceWalls: [[0, 0, 4, 0, 0.3]] };
  const moved = [polys[0], { ...polys[1], poly: polys[1].poly.map(([x, y]) => [x, y + 0.1]) }];
  assert.deepEqual(affectedElectrical(newPlan, 0, moved, plan.faceWalls[0]), [2]);
});
test('carry rejects reused types and moved fittings', () => {
  const meta = [{ uid: 2, type: 'socket1', x: 1, z: -0.215 }], moves = [[2, 0, -0.1]];
  assert.ok(eligibleElectrical(meta, moves, [{ uid: 2, type: 'socket1', x: 1, z: -0.315 }], -1).has(2));
  assert.equal(eligibleElectrical(meta, moves, [{ uid: 2, type: 'switch1', x: 1, z: -0.315 }], -1).size, 0);
  assert.equal(eligibleElectrical(meta, moves, [{ uid: 2, type: 'socket1', x: 2, z: -0.315 }], -1).size, 0);
});
test('a fitting near a corner has only the wall matching its facing direction as host', () => {
  const corner = { faceWalls: [[0, 0, 4, 0, 0.2], [0, 0, 0, 4, 0.2]], openings: [] };
  const polys = [{ uid: 3, rot: 0, poly: [[0, -0.02], [0.08, -0.02], [0.08, -0.005], [0, -0.005]] }];
  assert.deepEqual(hostedElectrical(corner, 0, polys), [3]);
  assert.deepEqual(hostedElectrical(corner, 1, polys), []);
});

import { fittingChanges } from '../src/electrical.js';
import { moveWall, setOpening, addOpening, moveOpening } from '../src/structure-geo.js';
const socket = (variant, x = 1, y = 0.3) => ({ variant, uid: 1, y, h: 0.08, rot: 0,
  poly: [[x - 0.04, -0.02], [x + 0.04, -0.02], [x + 0.04, -0.005], [x - 0.04, -0.005]] });
test('one wall move carries same-id fittings independently and can be reversed', () => {
  const source = { ...plan, rooms: [] }, next = moveWall(source, 0, 0.4);
  const items = [socket('main'), socket('second', 3), socket(null)];
  const deltas = fittingChanges(source, next, items);
  assert.deepEqual(deltas.map((d) => d.variant), ['main', 'second', null]);
  assert.ok(deltas.every(({ dx, dz }) => dx === 0 && dz === -0.4));
  const shifted = items.map((p) => ({ ...p, poly: p.poly.map(([x, y]) => [x, y + 0.4]) }));
  assert.ok(fittingChanges(next, source, shifted).every(({ dz }) => dz === 0.4));
});
test('opening placement, enlargement and dragging protect fittings, including the inactive design', () => {
  const source = { ...plan, rooms: [], wallH: 2.8 }, items = [socket('second')];
  for (const next of [setOpening(source, 0, { w: 2.2 }), moveOpening(source, 0, 1, 0.1),
    addOpening(source, 'D', 1, 0.1, {}).plan]) assert.equal(fittingChanges(source, next, items), null);
  const window = { ...source, openings: [['W', 1, 0.1, 0.9, 1, 1.4, 0]] };
  assert.deepEqual(fittingChanges(source, window, items), []);
  assert.equal(fittingChanges(source, window, [socket('main', 1, 1)]), null);
});
test('fittings on a wall are grouped by variant and named in the refusal', async () => {
  const { fittingsByVariant, blockedText } = await import('../src/electrical.js');
  const p = (variant, x) => ({ variant, uid: x, rot: 0, poly: [[x, -0.02], [x + 0.08, -0.02], [x + 0.08, -0.005], [x, -0.005]] });
  const all = { active: [p('main', 1), p('main', 2.5)], inactive: [p('b', 1)], defaults: [] };
  const g = fittingsByVariant(plan, 0, all, { main: 'Ana', b: 'B' });
  assert.deepEqual(g, [{ name: 'Ana', count: 2 }, { name: 'B', count: 1 }]);
  assert.equal(blockedText(g), 'Bu duvarda 3 elektrik elemanı var (Ana: 2, B: 1). Önce taşı ya da sil.');
  assert.deepEqual(fittingsByVariant(plan, 1, all, {}), []);
});
