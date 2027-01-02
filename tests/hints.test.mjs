import test from 'node:test';
import assert from 'node:assert/strict';
import { hintItems, shortcuts } from '../src/hints.js';

const keys = (c) => hintItems({ mod: '⌘', tool: 'move', mode: 1, sel: null, ...c }).flatMap(([k]) => k);
const sel = { locked: false, electrical: false };

test('rotate and delete only with a selected item', () => {
  for (const mode of [1, 2]) {
    assert.ok(!keys({ mode }).includes('R') && !keys({ mode }).includes('Del'));
    assert.ok(keys({ mode, sel }).includes('R') && keys({ mode, sel }).includes('Del'));
  }
  assert.ok(!keys({ sel: { ...sel, electrical: true } }).includes('R'));
  assert.deepEqual(keys({ sel: { ...sel, locked: true } }), ['L', 'Esc']);
});

test('short, and no keyboard keys on touch', () => {
  const cases = [{ mode: 1 }, { mode: 2, sel }, { mode: 3 }, { mode: 3, locked: true },
    ...['paint', 'floor', 'note', 'measure'].map((tool) => ({ tool })),
    ...[null, 'draw', 'room', 'place', 'wall', 'opening'].map((struct) => ({ tool: 'struct', struct }))];
  for (const c of cases) {
    const all = hintItems({ mod: '⌘', tool: 'move', mode: 1, sel: null, ...c });
    assert.ok(all.length >= 1 && all.length <= 4, JSON.stringify(c));
    const touch = keys({ ...c, touch: true });
    assert.ok(touch.length && !touch.some((k) => /^(Del|Esc|Shift|Alt|R|L|W|⌘.*)$/.test(k)), JSON.stringify(c) + touch);
  }
});

test('the full list keeps every shortcut the bar can show', () => {
  const listed = new Set(shortcuts('⌘').flatMap(([, items]) => items.flatMap(([k]) => k)));
  for (const k of ['R', 'L', 'Del', 'Alt', 'Shift', 'H', 'Q', 'E', 'W', 'Esc', 'D', 'Z', 'Sayı']) assert.ok(listed.has(k), k);
});
