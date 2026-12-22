import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateMeta, checkSize, makeId, fitBox, MAX_BYTES, readPack, PACK } from '../src/usermodels.js';

const cats = ['Salon', 'Hol'];
test('validateMeta converts cm to m and rejects bad input', () => {
  const ok = validateMeta({ name: ' Koltuk ', cat: 'Salon', w: 200, d: 90, h: 80 }, cats);
  assert.deepEqual(ok.meta, { name: 'Koltuk', cat: 'Salon', w: 2, d: 0.9, h: 0.8 });
  for (const bad of [{ name: '' }, { cat: 'X' }, { w: 0 }, { h: 2000 }, { d: 'abc' }])
    assert.ok(validateMeta({ name: 'a', cat: 'Salon', w: 1, d: 1, h: 1, ...bad }, cats).error);
});
test('checkSize', () => {
  assert.equal(checkSize(1000), null);
  assert.match(checkSize(MAX_BYTES + 1), /30 MB/);
  assert.ok(checkSize(0));
});
test('makeId is prefixed and avoids collisions', () => {
  const seq = [0, 0, 0.5]; let i = 0;
  const first = makeId([], () => seq[i++]);
  assert.match(first, /^u-[0-9a-z]{6}$/);
  i = 0; assert.notEqual(makeId([first], () => seq[i++]), first);
});
test('fitBox centres on the floor and scales to the target', () => {
  const f = fitBox([1, 2, 3], [3, 6, 7], { w: 1, d: 2, h: 2 });
  assert.deepEqual(f.offset, [-2, -2, -5]);
  assert.deepEqual(f.scale, [0.5, 0.5, 0.5]);
  assert.deepEqual(fitBox([0, 0, 0], [0, 1, 1], { w: 1, d: 1, h: 1 }).scale, [1, 1, 1]); // flat axis: leave as is
});

test('readPack keeps valid models with their ids and counts bad ones', () => {
  const good = { meta: { id: 'u-abc123', name: 'Lamba', cat: 'Salon', w: 0.3, d: 0.3, h: 1.5 }, glb: 'Z2xURg==' };
  const r = readPack({ format: PACK, models: [good, { meta: { ...good.meta, id: '../x' }, glb: 'a' }, { meta: good.meta }, null] }, cats);
  assert.deepEqual(r.ok, [good]);
  assert.equal(r.bad, 3);
  assert.ok(readPack({ format: 'x', models: [] }, cats).error);
  assert.ok(readPack(null, cats).error);
});

test('readPack keeps wall snapping, lamp, colour and product info, and drops bad values', () => {
  const meta = { id: 'u-abc123', name: 'Aplik', cat: 'Salon', w: 1, d: 1, h: 1, wall: true, light: { kind: 'hang', y: 1 }, color: '#ffffff', link: 'https://example.com/a', price: 12.5, brand: 'X' };
  const pack = (m) => readPack({ format: PACK, models: [{ meta: m, glb: 'AAAA' }] }, ['Salon']).ok[0].meta;
  assert.deepEqual(pack(meta), meta);
  const bad = pack({ ...meta, wall: 'yes', light: { kind: 'x' }, color: 'red', link: 'javascript:alert(1)', price: 'a', brand: 3 });
  assert.deepEqual(bad, { id: meta.id, name: 'Aplik', cat: 'Salon', w: 1, d: 1, h: 1 });
});
