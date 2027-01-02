import test from 'node:test';
import assert from 'node:assert/strict';
import { meter, nextEV, solveEV, dayWeight, targetLum, totalEV } from '../src/exposure.js';

const px = (...greys) => greys.flatMap((g) => [g, g, g, 255]);

test('meter ignores the brightest tenth (windows)', () => {
  assert.equal(meter(px(...Array(9).fill(0), 255)), 0);
  assert.ok(Math.abs(meter(px(...Array(10).fill(255))) - 1) < 1e-9);
});
test('metering converges and stays within its limits', () => {
  let ev = 0;
  for (let i = 0; i < 20; i++) ev = nextEV(ev, Math.min(1, 0.01 * 2 ** ev), 0.16);
  assert.ok(Math.abs(ev - 4) < 0.05, ev);
  for (let i = 0; i < 20; i++) ev = nextEV(ev, 0, 0.16);
  assert.equal(ev, 7);
});
test('night is not metered, day is, the slider applies to both', () => {
  assert.equal(totalEV(dayWeight(0, 1), 5, 0.5, 0), 0.5);
  assert.equal(totalEV(dayWeight(1, 1), 5, 0.5, -1), 4);
  assert.equal(dayWeight(1, 0), 0);
  assert.ok(targetLum(1, 9) < targetLum(1, 45));
});
test('a linear buffer gives the same exposure whether it is noisy or clean', () => {
  const buf = (f) => Float32Array.from({ length: 640 * 480 * 4 }, (_, i) => f(Math.floor(i / 4)));
  const clean = solveEV(buf(() => 0.01), 640, 480, 0.17);
  const noisy = solveEV(buf((p) => ((p % 10) === 0 ? 0.1 : 0)), 640, 480, 0.17);
  assert.ok(clean > 3 && clean < 5, clean);
  assert.ok(Math.abs(clean - noisy) < 0.3, `${clean} ${noisy}`);
});
