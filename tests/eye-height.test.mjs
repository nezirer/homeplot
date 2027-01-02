import test from 'node:test';
import assert from 'node:assert/strict';
import { clampEye, eyeText, EYE_MIN } from '../src/eye-height.js';

test('eye height stays above the floor and below the ceiling', () => {
  assert.equal(clampEye(1.6, 2.7), 1.6);
  assert.equal(clampEye(0, 2.7), EYE_MIN);
  assert.ok(Math.abs(clampEye(3.5, 2.7) - 2.6) < 1e-9);
  assert.ok(Math.abs(clampEye(2.4, 2.1) - 2.0) < 1e-9); // under a door lintel
});

test('eye height label is Turkish metres', () => assert.equal(eyeText(1.6), '1,60 m'));
