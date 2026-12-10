import test from 'node:test';
import assert from 'node:assert/strict';
import { STRUCT_CARDS, sizeText } from '../src/struct-tab.js';
import { KINDS } from '../tools/check-plan.mjs';

test('struct cards use plan kinds only', () => {
  for (const c of STRUCT_CARDS) if (!c.wall) assert.ok(KINDS.includes(c.id), c.id);
  assert.equal(sizeText(STRUCT_CARDS[2]), '120 × 140 cm · parapet 90');
});
