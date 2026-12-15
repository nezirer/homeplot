import test from 'node:test';
import assert from 'node:assert/strict';
import { matchRange, groupModels, batchRequest } from '../src/catalog-filter.js';

test('matchRange finds Turkish text without accents and keeps original offsets', () => {
  assert.deepEqual(matchRange('Çamaşır dolabı', 'camasir'), [0, 7]);
  assert.deepEqual(matchRange('Işık anahtarı', 'anahtari'), [5, 13]);
  assert.deepEqual(matchRange('İkili priz', 'priz'), [6, 10]);
  assert.equal(matchRange('Klozet', 'xyz'), null);
  assert.equal(matchRange('Klozet', '  '), null);
});

test('groupModels filters and groups by category, sorted', () => {
  const entries = Object.entries({
    a: { name: 'Üst dolap', cat: 'Mutfak' }, b: { name: 'Buzdolabı', cat: 'Mutfak' },
    c: { name: 'Klozet', cat: 'Banyo', ai: true }, d: { name: 'Priz', cat: 'Elektrik', brand: 'Viko' },
  });
  const sourceOf = (m) => (m.ai ? 'ai' : 'builtin');
  const all = groupModels(entries, { sourceOf });
  assert.deepEqual(all.map(([c, l]) => [c, l.map(([id]) => id)]), [['Banyo', ['c']], ['Elektrik', ['d']], ['Mutfak', ['b', 'a']]]);
  assert.deepEqual(groupModels(entries, { query: 'viko', sourceOf }).map(([c]) => c), ['Elektrik']);
  assert.deepEqual(groupModels(entries, { source: 'ai', sourceOf }).map(([c]) => c), ['Banyo']);
  assert.deepEqual(groupModels(entries, { cat: 'Mutfak', query: 'dola', sourceOf })[0][1].map(([id]) => id), ['b', 'a']);
});

test('batchRequest uses typed sizes first, then sizes in the text, and adds the category', () => {
  assert.deepEqual(batchRequest({ name: ' TV ünitesi ', cat: 'Salon', details: 'meşe', w: '180', d: '', h: '' }),
    { name: 'TV ünitesi', text: 'meşe', category: 'Salon', w: 180 });
  assert.deepEqual(batchRequest({ name: 'Kitaplık 80 × 30 × 190', details: '', w: '', d: '35', h: '' }),
    { name: 'Kitaplık 80 × 30 × 190', text: '', w: 80, d: 35, h: 190 });
});
