import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROOMS } from '../src/plan.js';
import { isHttpUrl, roomAt, productInfo, listRows, totals, toCsv, groupByRoom, usedColumns, linkLabel, parsePrice, rowKey } from '../src/shoplist.js';

const CAT = {
  sofa: { name: 'Kanepe', w: 2.6, d: 1, h: 0.72, link: 'https://ornek.com/kanepe', price: 20000 },
  chair: { name: 'Sandalye', w: 0.45, d: 0.5, h: 0.9 },
};

test('only http/https links are accepted', () => {
  for (const ok of ['https://a.com/x?y=1', 'http://a.com']) assert.ok(isHttpUrl(ok), ok);
  for (const bad of ['', 'a.com', 'javascript:alert(1)', 'ftp://a.com', 'data:text/html,x']) assert.ok(!isHttpUrl(bad), bad);
});

test('the edited row is found again after a re-render, also when it joined another row', () => {
  const rows = [{ uids: [3, 12] }, { uids: [7] }];
  assert.equal(rowKey(rows, '12'), '3'); // dataset values are strings, item uids are numbers
  assert.equal(rowKey(rows, '7'), '7');
  assert.equal(rowKey(rows, '99'), undefined);
});

test('room lookup uses plan y = -z', () => {
  assert.equal(roomAt(ROOMS, -2, 2), 'Salon');
  assert.notEqual(roomAt(ROOMS, -2, -2), 'Salon');
  assert.equal(roomAt(ROOMS, 50, 50), 'Oda dışı');
});

test('item values win over catalog defaults; old items fall back', () => {
  assert.deepEqual(productInfo({ type: 'sofa' }, CAT.sofa), { link: CAT.sofa.link, price: 20000, brand: undefined });
  assert.equal(productInfo({ price: 5 }, CAT.sofa).price, 5);
});

test('identical items group into one row with a count, sorted by room', () => {
  const items = [
    { uid: 1, type: 'chair', x: -2, z: 2 }, { uid: 2, type: 'chair', x: -1.5, z: 2 },
    { uid: 3, type: 'chair', x: -2, z: 2, w: 0.5 }, // other size
    { uid: 4, type: 'sofa', x: -2, z: 2 }, { uid: 5, type: 'sofa', x: 50, z: 50, price: 100 },
    { uid: 6, type: 'gone', x: 0, z: 0 }, // removed catalog type
  ];
  const rows = listRows(items, CAT, ROOMS);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => r.room), ['Oda dışı', 'Salon', 'Salon', 'Salon']);
  const pair = rows.find((r) => r.qty === 2);
  assert.deepEqual([pair.name, pair.w, pair.d, pair.h, pair.uids], ['Sandalye', 45, 50, 90, [1, 2]]);
  assert.deepEqual(totals(rows), { sum: 20100, unpriced: 3 });
});

test('CSV: BOM, ; separator, escaping, decimal-comma prices', () => {
  const csv = toCsv([
    { room: 'Salon', name: 'A;B', w: 1, d: 2, h: 3, qty: 2, brand: 'say "hi"\nline', price: 1250.5, color: '#ff0000', link: 'https://x.com/?a=1;b' },
    { room: 'Hol', name: 'C', w: 1, d: 1, h: 1, qty: 1, brand: '', price: null, link: '' },
  ]);
  assert.ok(csv.startsWith('﻿Oda;Ürün;'));
  const [, a, b] = csv.split('\r\n');
  assert.equal(a, 'Salon;"A;B";1 × 2 × 3;#ff0000;2;"say ""hi""\nline";1250,5;2501;"https://x.com/?a=1;b"');
  assert.equal(b, 'Hol;C;1 × 1 × 1;;1;;;;');
});

test('rooms group with subtotals; empty optional columns are detected; link label is the host', () => {
  const items = [{ uid: 1, type: 'chair', x: -2, z: 2 }, { uid: 2, type: 'chair', x: -2, z: 2 }, { uid: 3, type: 'sofa', x: -2, z: 2 }, { uid: 4, type: 'chair', x: 50, z: 50 }];
  const rows = listRows(items, CAT, ROOMS), gs = groupByRoom(rows);
  assert.deepEqual(gs.map((g) => [g.room, g.qty, g.sum, g.unpriced, g.anyPrice]), [['Oda dışı', 1, 0, 1, false], ['Salon', 3, 20000, 2, true]]);
  assert.deepEqual(usedColumns(rows), { brand: false, price: true, link: true });
  assert.deepEqual(usedColumns(listRows([items[0]], CAT, ROOMS)), { brand: false, price: false, link: false });
  assert.equal(linkLabel('https://www.ikea.com.tr/urun/x?y=1'), 'ikea.com.tr');
});

test('same model in different colours stays on separate rows, with the colour', () => {
  const cat = { sofa: { ...CAT.sofa, color: '#aa0000' } };
  const items = [{ uid: 1, type: 'sofa', x: -2, z: 2 }, { uid: 2, type: 'sofa', x: -2, z: 2, color: '#0000aa' }, { uid: 3, type: 'sofa', x: -2, z: 2, color: '#aa0000' }];
  const rows = listRows(items, cat, ROOMS);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => [r.color, r.qty]).sort(), [['#0000aa', 1], ['#aa0000', 2]]);
  assert.ok(toCsv(rows).includes('#0000aa'));
});

test('CSV writes 12.5 as 12,5 so Turkish Excel reads a number', () => {
  const [, l] = toCsv([{ room: 'A', name: 'B', w: 1, d: 1, h: 1, qty: 2, brand: '', color: '', price: 12.5, link: '' }]).split('\r\n');
  assert.equal(l, 'A;B;1 × 1 × 1;;2;;12,5;25;');
});

test('typed prices: Turkish thousands dot and decimal comma', () => {
  for (const [s, want] of [['12500', 12500], ['12.500', 12500], ['1.250.000', 1250000], ['12.500,50', 12500.5], ['1250,5', 1250.5], ['₺ 3 400', 3400], ['3400 TL', 3400], ['12.5', 12.5], ['0', 0]]) assert.equal(parsePrice(s), want, s);
  assert.equal(parsePrice('  '), undefined);
  for (const s of ['-5', 'abc', '1,2,3', '12..5']) assert.equal(parsePrice(s), null, s);
});
