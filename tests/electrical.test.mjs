import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snapElectrical, electricalThicknessMoves } from '../src/electrical.js';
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
    { uid: 1, poly: [[0.96, -0.02], [1.04, -0.02], [1.04, -0.005], [0.96, -0.005]] },
    { uid: 2, poly: [[0.96, 0.205], [1.04, 0.205], [1.04, 0.22], [0.96, 0.22]] },
  ];
  const moves = electricalThicknessMoves(plan, 0, polys, 0.3);
  assert.equal(moves.length, 1); assert.equal(moves[0][0], 2);
  assert.ok(Math.abs(moves[0][1]) < 1e-9); assert.ok(Math.abs(moves[0][2] + 0.1) < 1e-9);
  assert.ok(Math.abs(-moves[0][2] - 0.1) < 1e-9);
});
