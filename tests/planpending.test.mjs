import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planHash, resolvePending, readPending, pendingKey, removeData } from '../src/projects.js';

const rec = (base, plan, t) => ({ base: planHash(base), hash: planHash(plan), t, plan });

test('planHash is stable and tells texts apart', () => {
  assert.equal(planHash('{"a":1}'), planHash('{"a":1}'));
  assert.notEqual(planHash('{"a":1}'), planHash('{"a":2}'));
  assert.match(planHash(''), /^[0-9a-f]+$/);
});

test('a record based on the current server plan is replayed; one already saved is dropped', () => {
  const s = { tabs: { a: rec('S0', 'S1', 1) }, rejected: [] };
  const r = resolvePending(s, 'S0');
  assert.equal(r.put.plan, 'S1'); assert.equal(r.tab, 'a');
  assert.deepEqual(Object.keys(r.store.tabs), ['a']); // kept until the PUT succeeds
  const done = resolvePending(s, 'S1');
  assert.equal(done.put, null); assert.deepEqual(done.store, { tabs: {}, rejected: [] });
});

test('newer server data is never overwritten: such records are moved to rejected', () => {
  const s = { tabs: { a: rec('S0', 'S1', 1) }, rejected: [] };
  const r = resolvePending(s, 'S2'); // another tab saved S2 meanwhile
  assert.equal(r.put, null); assert.deepEqual(r.store.tabs, {}); assert.equal(r.store.rejected[0].plan, 'S1'); assert.equal(r.conflicts, 1);
});

test('two tabs closed on the same server plan: the newest one wins, the other is rejected', () => {
  const s = { tabs: { a: rec('S0', 'A', 5), b: rec('S0', 'B', 9) }, rejected: [rec('x', 'y', 0), rec('x', 'y', 0), rec('x', 'y', 0)] };
  const r = resolvePending(s, 'S0');
  assert.equal(r.put.plan, 'B');
  assert.equal(r.store.rejected.length, 3); assert.equal(r.store.rejected[2].plan, 'A');
});

test('readPending tolerates junk; removeData drops the record', () => {
  const m = new Map([[pendingKey('x'), '{bad'], ['ev-projects', '{"opened":{}}']]);
  const ls = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k),
    key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
  assert.deepEqual(readPending(ls, 'x'), { tabs: {}, rejected: [] });
  m.set(pendingKey('x'), JSON.stringify({ tabs: { a: rec('1', '2', 1) } }));
  assert.equal(readPending(ls, 'x').tabs.a.plan, '2');
  removeData(ls, 'x');
  assert.equal(m.has(pendingKey('x')), false);
});
