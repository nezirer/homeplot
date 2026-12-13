import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMirror, pickNotes } from '../src/notes-mirror.js';

const gate = () => { let r; const p = new Promise((x) => (r = x)); return { p, r }; };

test('mirror: one PUT in flight, the newest text goes last even if the first PUT is slow', async () => {
  const sent = [], gates = [];
  const m = createMirror({ put: (n, t) => { sent.push(t); const g = gate(); gates.push(g); return g.p; } });
  m.write('a', 'one', true); m.write('a', 'two', true); m.write('a', 'three', true);
  assert.deepEqual(sent, ['one']);
  gates[0].r(true); await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent, ['one', 'three']); // the middle text is skipped, never overtakes
  gates[1].r(true); await new Promise((r) => setImmediate(r));
  m.write('a', 'three', true);
  assert.equal(sent.length, 2); // unchanged: not written again
});

test('mirror: a failed write is retried by the next identical change; empty list needs a known non-empty one or a stored intent', async () => {
  let ok = false; const sent = [];
  const store = new Set();
  const m = createMirror({ put: async (n, t) => { sent.push(t); return ok; }, intent: { get: (n) => store.has(n), set: (n) => store.add(n), clear: (n) => store.delete(n) } });
  await m.write('n', '', false);
  assert.deepEqual(sent, []); // another browser's empty list never wipes the file
  await m.write('n', 'x', true); assert.deepEqual(sent, ['x']);
  ok = true; await m.write('n', 'x', true); assert.deepEqual(sent, ['x', 'x']);
  m.intend('n'); assert.ok(store.has('n'));
  // a fresh tab that finds the stored intent may write the empty list, then the intent is gone
  const m2 = createMirror({ put: async (n, t) => { sent.push(t); return true; }, intent: { get: (n) => store.has(n), set: () => {}, clear: (n) => store.delete(n) } });
  await m2.write('n', '', false);
  assert.deepEqual(sent, ['x', 'x', '']);
  assert.ok(!store.has('n'));
});

test('pickNotes: counts what is left out', () => {
  const list = [{ id: 1, photos: ['a', 'b'] }, { id: 2, photos: ['c'] }, { id: 3, photos: ['d'] }];
  const r = pickNotes(list, (n) => 'x'.repeat(10), { maxChars: 30, maxPhotos: 2, head: 'H' });
  assert.equal(r.omittedNotes, 1);
  assert.deepEqual(r.photos, ['a', 'b']);
  assert.equal(r.omittedPhotos, 2);
  assert.equal(r.text.split('\n').length, 3);
});
