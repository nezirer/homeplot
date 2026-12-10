// Duvar boya in the plan view (pickFace): the wall face on the clicked side, with the material index the 3D build uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { pickFace } from '../src/structure-geo.js';

// centre lines: a 4 x 3 box of 10 cm walls (clockwise) and an inner wall at x = 2
const C = [[0, 0, 0, 3, 0.1], [0, 3, 4, 3, 0.1], [4, 3, 4, 0, 0.1], [4, 0, 0, 0, 0.1], [2, 0, 2, 3, 0.1]];

// the world plan side of BoxGeometry face 4 (+z local) for a wall mesh placed like app.js boxAlongWall
function sideOfFace4([x1, y1, x2, y2]) {
  const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L;
  const m = new THREE.Object3D(); m.rotation.y = Math.atan2(uy, ux); m.updateMatrixWorld();
  const n = new THREE.Vector3(0, 0, 1).transformDirection(m.matrixWorld); // three (x, h, -y) → plan (x, -z)
  return Math.sign(n.x * -uy + -n.z * ux); // > 0: face 4 is on the left of the centre line, < 0: on the right
}

test('pickFace: face 4 is the right side of the centre line, as the 3D wall mesh builds it', () => {
  for (const w of C) assert.equal(sideOfFace4(w), -1);
  // west wall runs north (0,0)->(0,3): its right is +x (inside the box)
  assert.deepEqual(pickFace(C, 0.2, 1.5), { wall: 0, face: 4 });
  assert.deepEqual(pickFace(C, -0.2, 1.5), { wall: 0, face: 5 });
  // inner wall at x = 2, also running north: the left room sees face 5, the right room face 4
  assert.deepEqual(pickFace(C, 1.9, 1), { wall: 4, face: 5 });
  assert.deepEqual(pickFace(C, 2.1, 1), { wall: 4, face: 4 });
  // a click inside the wall body still picks by the side of the centre line
  assert.deepEqual(pickFace(C, 2.02, 1), { wall: 4, face: 4 });
});

test('pickFace: nearest wall within reach, nothing in the middle of a room or past a wall end', () => {
  assert.deepEqual(pickFace(C, 1, 2.8), { wall: 1, face: 4 }); // north wall, from inside
  assert.deepEqual(pickFace(C, 0.15, 2.9), { wall: 1, face: 4 }); // corner: the closer wall wins
  assert.equal(pickFace(C, 1, 1.5), null);
  assert.equal(pickFace(C, 1, 1.5, 0.9), null); // the west and inner walls' bodies are 0.95 m away
  assert.equal(pickFace(C, 1, 1.5, 1)?.wall, 0); // tie: the first wall
  assert.equal(pickFace(C, 5, 1.5), null);
  assert.equal(pickFace([[0, 0, 0, 0, 0.1]], 0, 0), null); // degenerate wall
});
