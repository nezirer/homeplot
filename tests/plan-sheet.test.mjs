import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planSheet } from '../src/plan-sheet.js';
import { pointInPoly } from '../src/measure-geo.js';

const shell = [[4, 0, 0, 0, 0.2], [4, 3, 4, 0, 0.2], [0, 3, 4, 3, 0.2], [0, 0, 0, 3, 0.2]]; // bodies outside the 4 × 3 m room
const room = ['Salon', 'Meşe', [0, 0, 4, 0, 4, 3, 0, 3]];
const blocks = (svg) => [...svg.matchAll(/<polygon points="([^"]+)" fill="#23282c"/g)].map((m) => m[1].split(' ').flatMap((p) => { const [x, y] = p.split(',').map(Number); return [x, -y]; }));

test('planSheet: outer wall corners are filled like in 3D', () => {
  const walls = blocks(planSheet({ wallH: 2.7, faceWalls: shell, openings: [], rooms: [room] }, []));
  for (const [x, y] of [[-0.1, -0.1], [4.1, -0.1], [4.1, 3.1], [-0.1, 3.1]]) assert.ok(walls.some((p) => pointInPoly(x, y, p)), `corner ${x}, ${y} is empty`);
});
test('planSheet: a shaft is left out of the room area, as on screen', () => {
  const shaft = [[1, 1, 2, 1, 0.1], [2, 1, 2, 2, 0.1], [2, 2, 1, 2, 0.1], [1, 2, 1, 1, 0.1]];
  const svg = planSheet({ wallH: 2.7, faceWalls: [...shell, ...shaft], openings: [], rooms: [room] }, []);
  assert.doesNotMatch(svg, /12\.0 m²/);
});
test('planSheet: no walls and a zero-length wall still draw', () => {
  for (const faceWalls of [[], [[1, 1, 1, 1, 0.2], ...shell]]) assert.doesNotMatch(planSheet({ wallH: 2.7, faceWalls, openings: [], rooms: [] }, []), /NaN/);
});
