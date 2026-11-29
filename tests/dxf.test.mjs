import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDXF, sniff, cleanText, bulgePts, aciColor, guessUnits, DxfError } from '../dxf.js';

const fx = (f) => readFileSync(new URL(`./fixtures/dxf/${f}`, import.meta.url));
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
// minimal DXF from entity pair lists
const doc = ({ header = [], blocks = [], ents = [] }) => [
  '0', 'SECTION', '2', 'HEADER', ...header.flat(), '0', 'ENDSEC',
  '0', 'SECTION', '2', 'BLOCKS', ...blocks.flat(), '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES', ...ents.flat(), '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
const L = (layer, x1, y1, x2, y2) => ['0', 'LINE', '8', layer, '10', x1, '20', y1, '11', x2, '21', y2];

test('DWG and binary DXF are detected, not parsed', () => {
  assert.throws(() => parseDXF(fx('plan.dwg')), (e) => e instanceof DxfError && e.code === 'dwg');
  assert.throws(() => parseDXF(fx('binary.dxf')), (e) => e.code === 'binary');
  assert.throws(() => parseDXF(new Uint8Array()), (e) => e.code === 'empty');
  assert.throws(() => parseDXF('hello\nworld\n'), (e) => e.code === 'notdxf');
  for (const magic of ['AC1015', 'AC1018', 'AC1024', 'AC1027']) assert.throws(() => sniff(new TextEncoder().encode(magic + '\0\0\0')), (e) => e.code === 'dwg');
});

test('units from $INSUNITS, a user override, and a guess for unitless files', () => {
  const mm = parseDXF(fx('iki-oda-mm.dxf'));
  assert.deepEqual(mm.units, { code: 4, name: 'mm', toM: 0.001, source: 'header' });
  close(mm.bbox[2] - mm.bbox[0], 9);
  const cm = parseDXF(fx('studyo-cm.dxf'));
  assert.equal(cm.units.name, 'cm'); close(cm.bbox[3] - cm.bbox[1], 5);
  const user = parseDXF(fx('studyo-cm.dxf'), { units: 4 });
  assert.equal(user.units.source, 'user'); close(user.bbox[3] - user.bbox[1], 0.5);
  const bare = parseDXF(doc({ ents: [L('W', 0, 0, 12000, 0), L('W', 0, 0, 0, 8000)] }));
  assert.deepEqual([bare.units.name, bare.units.source], ['mm', 'guess']); close(bare.bbox[2], 12);
  assert.equal(guessUnits(850), 5); assert.equal(guessUnits(9.5), 6);
});

test('layers: table colours, counts, layers used without a table entry', () => {
  const d = parseDXF(fx('iki-oda-mm.dxf'));
  const by = Object.fromEntries(d.layers.map((l) => [l.name, l]));
  assert.equal(by['A-DOOR'].color, '#00ff00'); assert.equal(by['A-GLAZ'].color, '#0000ff');
  assert.equal(by['A-WALL'].n, 32);
  const x = parseDXF(doc({ ents: [L('NEW', 0, 0, 1, 0)] }));
  assert.deepEqual(x.layers, [{ name: 'NEW', color: '#000000', off: false, frozen: false, n: 1 }]);
  assert.equal(aciColor(250), '#333333'); assert.equal(aciColor(30), '#ff8000');
});

test('nested, rotated, scaled and mirrored INSERTs; block layer 0 takes the insert layer', () => {
  const d = parseDXF(fx('iki-oda-mm.dxf'));
  // partition door: KAPI (arc r 1000 + nested KANAT leaf) at (4950, 2000), 90°, scale 0.8
  const k = d.inserts.findIndex((n) => n.name === 'KAPI' && n.rot === 90);
  const segs = d.segments.filter((s) => s.ins === k);
  assert.ok(segs.every((s) => s.layer === 'A-DOOR'));
  const xs = segs.flatMap((s) => [s.x1, s.x2]), ys = segs.flatMap((s) => [s.y1, s.y2]);
  close(Math.min(...xs), 4.15, 1e-6); close(Math.max(...xs), 4.95, 1e-6); close(Math.min(...ys), 2, 1e-6); close(Math.max(...ys), 2.8, 1e-6);
  const arc = segs.filter((s) => s.kind === 'arc');
  for (const s of arc) close(Math.hypot(s.x1 - 4.95, s.y1 - 2), 0.8, 1e-9);
  // mirrored entrance in the studio: KAPI-90 with x scale -1 at (190, 25) cm swings over x 100..190
  const c = parseDXF(fx('studyo-cm.dxf'));
  const m = c.segments.filter((s) => s.ins === c.inserts.findIndex((n) => n.name === 'KAPI-90'));
  close(Math.min(...m.flatMap((s) => [s.x1, s.x2])), 1.0); close(Math.max(...m.flatMap((s) => [s.x1, s.x2])), 1.9);
});

test('bulges become arcs, POLYLINE vertices are read, closed polylines close', () => {
  const pts = bulgePts(0, 0, 2, 0, 1); // half circle counter-clockwise: passes below the chord
  close(pts[pts.length - 1][0], 2); assert.ok(pts.every(([x, y]) => Math.abs(Math.hypot(x - 1, y) - 1) < 1e-9 && y <= 1e-9));
  assert.ok(bulgePts(0, 0, 2, 0, -1).every(([, y]) => y >= -1e-9));
  const c = parseDXF(fx('studyo-cm.dxf'));
  const door = c.segments.filter((s) => s.layer === 'KAPILAR' && s.kind === 'poly');
  assert.ok(door.length >= 2);
  for (const s of door) close(Math.hypot(s.x2 - 6.1, s.y2 - 2.5), 0.7, 1e-5);
  const rects = c.segments.filter((s) => s.layer === 'KATMAN1');
  assert.equal(rects.length, 32); // 8 closed rectangles
});

test('texts: codepage 1254, MTEXT formatting, \\U+ escapes; dimensions carry their measured value', () => {
  const c = parseDXF(fx('studyo-cm.dxf'));
  assert.deepEqual(c.texts.map((t) => t.text), ['YAŞAM ALANI', 'BANYO', '3,9 m²', 'KUZEY ↑']);
  close(c.texts[0].h, 0.18);
  assert.deepEqual(c.dims.map((x) => [+x.value.toFixed(6), x.text]), [[7, '700'], [5, '']]);
  const d = parseDXF(fx('iki-oda-mm.dxf'));
  assert.equal(d.texts[1].text, 'YATAK ODASI\n12,4 m²');
  assert.deepEqual(d.dims.map((x) => +x.value.toFixed(6)), [9, 6, 0.9]);
  assert.equal(cleanText('{\\H1.2x;\\C1;Mutfak}\\P\\S1^2;'), 'Mutfak\n1/2');
  assert.equal(cleanText('%%c50 %%d %%p1'), 'Ø50 ° ±1');
  assert.equal(cleanText('a\\{b\\}'), 'a{b}');
});

test('paper space entities are skipped; unknown entities are counted', () => {
  const d = parseDXF(doc({ ents: [L('A', 0, 0, 1, 0), [...L('A', 0, 0, 5, 0), '67', '1'], ['0', 'MESH', '8', 'A']] }));
  assert.equal(d.segments.length, 1);
  assert.deepEqual(d.warnings, ['1 × MESH skipped']);
});
