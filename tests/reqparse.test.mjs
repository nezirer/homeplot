import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSize, parseRequest } from '../src/reqparse.js';

test('sizes in several spellings', () => {
  assert.deepEqual(parseSize('TV ünitesi 180 × 40 × 50'), { w: 180, d: 40, h: 50 });
  assert.deepEqual(parseSize('180x40x50 cm'), { w: 180, d: 40, h: 50 });
  assert.deepEqual(parseSize('en 180 derinlik 40 yükseklik 50'), { w: 180, d: 40, h: 50 });
  assert.deepEqual(parseSize('1,8 x 0,4 x 0,5 m'), { w: 180, d: 40, h: 50 });
  assert.deepEqual(parseSize('masa, boy 75 cm'), { w: null, d: null, h: 75 });
  assert.deepEqual(parseSize('beyaz 3 kapaklı dolap'), { w: null, d: null, h: null });
});

test('first line is the name, rest the details', () => {
  const r = parseRequest('TV ünitesi\nbeyaz, 3 kapak\n180x40x50');
  assert.equal(r.name, 'TV ünitesi'); assert.equal(r.text, 'beyaz, 3 kapak\n180x40x50'); assert.equal(r.w, 180);
  assert.deepEqual([parseRequest('Sehpa').name, parseRequest('Sehpa').text], ['Sehpa', '']);
  const long = parseRequest('x'.repeat(100));
  assert.equal(long.name.length, 61); assert.equal(long.text.length, 100);
});
