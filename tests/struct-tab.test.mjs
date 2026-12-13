import test from 'node:test';
import assert from 'node:assert/strict';
import { STRUCT_CARDS, sizeText } from '../src/struct-tab.js';
import { KINDS } from '../tools/check-plan.mjs';
import { validOpeningStyle } from '../src/opening-style.js';

test('struct cards use plan kinds only', () => {
  for (const c of STRUCT_CARDS) if (c.dims) {
    assert.ok(KINDS.includes(c.id), c.id);
    if (c.dims.style) assert.ok(validOpeningStyle(c.dims.style), c.name);
  }
  assert.equal(new Set(STRUCT_CARDS.map((c) => c.key || c.id)).size, STRUCT_CARDS.length, 'unique drag ids');
  assert.equal(sizeText(STRUCT_CARDS.find((c) => c.name === 'Pencere')), '120 × 140 cm · parapet 90');
  assert.equal(sizeText(STRUCT_CARDS.find((c) => c.wall === 0.135)), 'kalınlık 13,5 cm');
});
