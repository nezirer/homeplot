import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeModels } from '../src/project-backup.js';

const glb = (n) => new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, n]).buffer;
const meta = { name: 'Kitaplık', cat: 'Salon', w: 1, d: 0.3, h: 2 };

test('placeModels: a model that is already here is reused, not duplicated', () => {
  const local = [{ meta: { ...meta, id: 'u-aaaaaa' }, buf: glb(1) }];
  const { install, replaced } = placeModels([{ type: 'u-aaaaaa', meta, buf: glb(1) }, { type: 'kitaplik', meta, buf: glb(2) }], local, { kitaplik: meta });
  assert.deepEqual(install, []);
  assert.equal(replaced.size, 0);
});
test('placeModels: a missing user model keeps its id, an id used by another model gets a new one', () => {
  const free = placeModels([{ type: 'u-bbbbbb', meta, buf: glb(1) }], [], {});
  assert.equal(free.install[0].meta.id, 'u-bbbbbb');
  const clash = placeModels([{ type: 'u-bbbbbb', meta, buf: glb(1) }], [{ meta: { ...meta, id: 'u-bbbbbb' }, buf: glb(9) }], {});
  assert.notEqual(clash.install[0].meta.id, 'u-bbbbbb');
  assert.equal(clash.replaced.get('u-bbbbbb'), clash.install[0].meta.id);
});
test('placeModels: a repo model this copy lacks is installed as a user model with its product info', () => {
  const full = { ...meta, wall: true, link: 'https://example.com', price: 10, brand: 'X' };
  const { install, replaced } = placeModels([{ type: 'kitaplik', meta: full, buf: glb(1) }], [], { kitaplik: { ...meta, w: 2 } });
  assert.match(replaced.get('kitaplik'), /^u-/);
  assert.deepEqual(install[0].meta, { id: replaced.get('kitaplik'), ...full });
});
