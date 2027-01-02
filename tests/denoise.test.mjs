import test from 'node:test';
import assert from 'node:assert/strict';
import { tolerance } from '../src/denoise.js';

test('the denoiser smooths less as the render gets cleaner', () => {
  assert.equal(tolerance(0), tolerance(1));
  assert.ok(tolerance(16) > tolerance(400));
  assert.equal(tolerance(1e9), 0.5);
});
