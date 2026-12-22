import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDesigns, mayWriteBackup, applyBackup, FORMAT } from '../src/design-backup.js';
import { keys } from '../src/projects.js';

const mem = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };

test('mayWriteBackup: only the own tab, and an empty browser never wipes a backup', () => {
  const ok = { mirror: true, serverHas: true, hadDesign: true, hold: false };
  assert.equal(mayWriteBackup(ok), true);
  assert.equal(mayWriteBackup({ ...ok, mirror: false }), false); // 127.0.0.1 test tab
  assert.equal(mayWriteBackup({ ...ok, hadDesign: false }), false); // browser was empty
  assert.equal(mayWriteBackup({ ...ok, hold: true }), false); // undecided restore, even after edits
  assert.equal(mayWriteBackup({ ...ok, serverHas: false, hadDesign: false }), true); // first backup
});

test('readDesigns collects every variant; none = null', () => {
  const k = keys('abc-1');
  assert.equal(readDesigns(mem(), 'abc-1'), null);
  const ls = mem({ [k.store]: '{"items":[1]}', [k.index]: JSON.stringify({ active: 'main', list: [{ id: 'main' }, { id: 'v2' }] }), [k.store + ':v2']: '{"items":[]}' });
  const b = readDesigns(ls, 'abc-1');
  assert.equal(b.format, FORMAT);
  assert.deepEqual(Object.keys(b.designs), ['main', 'v2']);
});

test('applyBackup restores into the project keys and rejects bad files', () => {
  const src = mem({ [keys('ev').store]: '{"items":[{"type":"x"}]}' });
  const b = readDesigns(src, 'ev'), dst = mem();
  applyBackup(dst, 'ev', b);
  assert.equal(dst.getItem('ev-tasarim-v1'), '{"items":[{"type":"x"}]}');
  assert.throws(() => applyBackup(mem(), 'ev', { format: 'x', designs: {} }));
  assert.throws(() => applyBackup(mem(), 'ev', { format: FORMAT, designs: { '../x': { items: [] } } }));
  assert.throws(() => applyBackup(mem(), 'ev', { format: FORMAT, designs: { main: {} } }));
});
