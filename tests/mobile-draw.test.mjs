import test from 'node:test';
import assert from 'node:assert/strict';
import { newDrawing, panelHTML, typedPoint, validLengthInput, afterClose } from '../src/structure-draw.js';

test('length entry accepts Turkish decimals and does not admit pasted markup', () => {
  for (const value of ['', '125', '52,5', '150.', '0.25']) assert.equal(validLengthInput(value), true);
  for (const value of ['-10', '2,5.0', '12 cm', '99.999', '1e6', '<b>45</b>']) assert.equal(validLengthInput(value), false);
});

test('a tapped start and an angle define a precise wall without mouse movement', () => {
  const d = { ...newDrawing(false), a: [1, 2], b: [1, 2], typed: '52,5' };
  assert.equal(typedPoint(d), null);
  for (const [angle, end] of [[0, [1.525, 2]], [90, [1, 2.525]], [180, [.475, 2]], [-90, [1, 1.475]]]) {
    assert.deepEqual(typedPoint({ ...d, angle }), end);
  }
});

test('the length field waits for a start and Apply waits for a positive length', () => {
  const d = newDrawing(false);
  const disabled = (action) => new RegExp('data-a="' + action + '"[^>]*disabled').test(panelHTML(d));
  assert.ok(disabled('lengthInput') && disabled('apply'));
  d.a = d.b = [0, 0];
  assert.ok(!disabled('lengthInput') && disabled('apply'));
  d.typed = '0'; assert.ok(disabled('apply'));
  d.typed = '250'; assert.equal(disabled('apply'), false);
  assert.match(panelHTML(d), /data-a="apply"[^>]*>Uygula/);
  Object.assign(d, afterClose(d));
  assert.ok(disabled('lengthInput') && disabled('apply'));
});
