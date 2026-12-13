// Characterization: every module's point-in-polygon and area helper gives the same answers, boundary points included.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointInPoly } from '../src/measure-geo.js';
import { inPoly as structInPoly, polyArea } from '../src/structure-geo.js';
import { inPoly as roomsInPoly, signedArea } from '../src/rooms-geo.js';
import { roomAt } from '../src/shoplist.js';

const L = [0, 0, 4, 0, 4, 2, 2, 2, 2, 4, 0, 4], TRI = [0, 0, 3, 0, 0, 3];
const PTS = [[1, 1], [3, 1], [3, 3], [1, 3], [0, 0], [4, 0], [2, 2], [2, 3], [0, 2], [4, 1], [2, 0], [-1, 1], [1.5, 1.5], [2.0000001, 3], [1.9999999, 3]];
const IN = {
  L: [1, 1, 0, 1, 1, 0, 0, 0, 1, 0, 1, 0, 1, 0, 1],
  TRI: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0],
};

test('point in polygon: same result in every module', () => {
  for (const [name, poly] of [['L', L], ['TRI', TRI]]) {
    PTS.forEach(([x, y], i) => {
      const want = !!IN[name][i];
      assert.equal(pointInPoly(x, y, poly), want, `${name} measure-geo ${x},${y}`);
      assert.equal(structInPoly(x, y, poly), want, `${name} structure-geo ${x},${y}`);
      assert.equal(roomsInPoly(x, y, poly), want, `${name} rooms-geo ${x},${y}`);
      assert.equal(roomAt([['R', 'f', poly]], x, -y), want ? 'R' : 'Oda dışı', `${name} shoplist ${x},${y}`);
    });
  }
});

test('polygon area: signed by winding, absolute in polyArea', () => {
  const rev = (p) => p.flatMap((_, i) => (i % 2 ? [] : [p[p.length - 2 - i], p[p.length - 1 - i]]));
  assert.equal(polyArea(L), 12);
  assert.equal(signedArea(L), 12);
  assert.equal(signedArea(rev(L)), -12);
  assert.equal(polyArea(rev(L)), 12);
  assert.equal(polyArea(TRI), 4.5);
});
