import test from 'node:test';
import assert from 'node:assert/strict';
import { describeSave, retryDelay, planProblem } from '../src/save-status.js';
import { saveQueue, changedDesigns } from '../src/design-storage.js';

const tick = () => new Promise(setImmediate);
const design = (n) => ({ designs: { main: { n } } });
function setup(t, answers) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [], states = [];
  t.mock.method(globalThis, 'fetch', async (_, o) => { calls.push(o?.method || 'GET'); return answers.shift()(); });
  const q = saveQueue('/d', '"0"', () => true, (s) => states.push(s));
  const run = async (ms) => { t.mock.timers.tick(ms); await tick(); await tick(); };
  return { q, calls, states, run };
}
const down = () => { throw new TypeError('refused'); };
const reply = (status, etag) => () => new Response(null, { status, headers: etag ? { etag } : {} });

test('a failed save retries by itself with backoff until it lands, then stops', async (t) => {
  assert.deepEqual([1, 2, 3, 4, 9].map(retryDelay), [1000, 2000, 4000, 5000, 5000]);
  const { q, calls, states, run } = setup(t, [down, reply(507), reply(204, '"1"')]);
  await run(60000); assert.equal(calls.length, 0, 'nothing pending: no request');
  q.change({ designs: { main: {} } });
  await run(400); assert.equal(states.at(-1), 'offline');
  await run(999); assert.equal(calls.length, 1);
  await run(1); assert.equal(states.at(-1), 'full');
  await run(2000); assert.equal(states.at(-1), 'saved'); assert.equal(q.current(), null);
  await run(60000); assert.equal(calls.length, 3);
});

test('a conflict never retries, also not on a later edit', async (t) => {
  const { q, calls, states, run } = setup(t, [reply(412), () => Response.json(design('theirs'))]);
  q.change(design('mine')); await run(400);
  assert.equal(states.at(-1), 'conflict');
  q.change(design('mine2')); await q.flush(); await run(60000);
  assert.deepEqual(calls, ['PUT', 'GET']);
});

test('412 for a write that already arrived is a save, not a conflict', async (t) => {
  const { q, states, run } = setup(t, [down, reply(412), () => Response.json(design('mine'), { headers: { etag: '"1"' } })]);
  q.change(design('mine')); await run(400); await run(1000);
  assert.equal(states.at(-1), 'saved'); assert.equal(q.current(), null);
});

test('every failure has its own title; the copy is only promised when it exists', () => {
  const states = ['offline', 'conflict', 'full', 'auth', 'server', 'nocopy'];
  assert.equal(new Set(states.map((s) => describeSave(s, true, 500).title)).size, states.length);
  assert.match(describeSave('offline', true).lines.join(' '), /yedekli/);
  assert.doesNotMatch(describeSave('offline', false).lines.join(' '), /yedekli/);
  assert.match(describeSave('offline', false).lines.join(' '), /DİKKAT/);
  assert.match(planProblem(new TypeError()), /Homeplot\.command/);
});

test('a recovery file adds only the other variants that differ', () => {
  const raw = { index: { active: 'main', list: [{ id: 'main', name: 'A' }, { id: 'v1', name: 'B' }, { id: 'v2', name: 'C' }] },
    designs: { main: { items: [] }, v1: { items: [1] }, v2: { items: [2] } } };
  const stored = { v1: { items: [1], notes: [] }, v2: { items: [] } };
  assert.deepEqual(changedDesigns(raw, (id) => stored[id]), [{ name: 'C', state: { items: [2] } }]);
  assert.deepEqual(changedDesigns({ items: [] }, () => null), []);
});
