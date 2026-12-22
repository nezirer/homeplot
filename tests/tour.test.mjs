import test from 'node:test';
import assert from 'node:assert/strict';
import { STEPS, visibleSteps } from '../src/tour.js';

test('tour: steps are complete and hidden targets are skipped', () => {
  assert.ok(STEPS.length >= 6 && STEPS.length <= 8);
  for (const s of STEPS) assert.ok(s.sel && s.title && s.text);
  assert.equal(new Set(STEPS.map((s) => s.sel)).size, STEPS.length);
  const v = visibleSteps(STEPS, (sel) => sel !== '#selPanel');
  assert.equal(v.length, STEPS.length - 1);
  assert.ok(!v.some((s) => s.sel === '#selPanel'));
});
