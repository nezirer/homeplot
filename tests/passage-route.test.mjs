import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankPlan } from '../src/projects.js';
import { addWall, addOpening } from '../src/structure-geo.js';
import { passageRoute } from '../src/passage-route.js';

test('plan passage crosses a wide threshold and detects a blocked or narrow one', () => {
  const p = addWall(blankPlan('Flat', 8, 6), [-1.5, 3.1], [-1.5, -3.1], 0.1);
  const entry = addOpening(p, 'D', -1.5, 0, { w: 1.2 }).plan;
  const start = [-3, 0], end = [1, 0];
  assert.equal(passageRoute(p, [], start, end).path, null);
  const path = passageRoute(entry, [], start, end).path;
  assert.deepEqual(path[0], start);
  assert.deepEqual(path.at(-1), end);
  const furniture = [[-2.2, -0.65], [-1.6, -0.65], [-1.6, 0.65], [-2.2, 0.65]];
  assert.equal(passageRoute(entry, [furniture], start, end).path, null);
  assert.equal(passageRoute(entry, [], [-1.45, 1.5], end).endpoint, true);
  const narrow = addOpening(p, 'D', -1.5, 0, { w: 0.75 }).plan;
  assert.equal(passageRoute(narrow, [], start, end).path, null);
});
