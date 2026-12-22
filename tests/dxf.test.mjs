import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDXF, sniff, cleanText, bulgePts, aciColor, guessUnits, ocsMatrix, MAX_SEGS, DxfError } from '../src/dxf.js';

const fx = (f) => readFileSync(new URL(`./fixtures/dxf/${f}`, import.meta.url));
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
// minimal DXF from entity pair lists
const doc = ({ header = [], blocks = [], ents = [] }) => [
  '0', 'SECTION', '2', 'HEADER', ...header.flat(), '0', 'ENDSEC',
  '0', 'SECTION', '2', 'BLOCKS', ...blocks.flat(), '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES', ...ents.flat(), '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
const L = (layer, x1, y1, x2, y2) => ['0', 'LINE', '8', layer, '10', x1, '20', y1, '11', x2, '21', y2];

test('HATCH reads closed straight polyline and edge paths, and skips unsupported paths', () => {
  const poly = ['0', 'HATCH', '8', 'W', '91', 1, '92', 2, '72', 0, '73', 1, '93', 4,
    '10', 0, '20', 0, '10', 4, '20', 0, '10', 4, '20', 0.2, '10', 0, '20', 0.2, '97', 0];
  const edge = ['0', 'HATCH', '8', 'W', '91', 1, '92', 1, '93', 4,
    '72', 1, '10', 0, '20', 0, '11', 4, '21', 0,
    '72', 1, '10', 4, '20', 0, '11', 4, '21', 0.2,
    '72', 1, '10', 4, '20', 0.2, '11', 0, '21', 0.2,
    '72', 1, '10', 0, '20', 0.2, '11', 0, '21', 0, '97', 0];
  for (const ent of [poly, edge]) {
    const d = parseDXF(doc({ header: [['9', '$INSUNITS', '70', 6]], ents: [ent] }));
    assert.equal(d.segments.length, 4);
    assert.ok(d.segments.every((s) => s.kind === 'hatch' && s.layer === 'W'));
  }
  const bulge = [...poly]; bulge.splice(bulge.indexOf('20') + 2, 0, '42', '1');
  const curved = [...edge]; curved[curved.indexOf('72') + 1] = 2;
  const d = parseDXF(doc({ ents: [bulge, curved] }));
  assert.equal(d.segments.length, 27); // semicircle + three straight edges
  assert.equal(d.segments.filter((s) => s.arc === 0).length, 24);
  assert.deepEqual(d.warnings, ['1 × HATCH boundary skipped']);
  const mirrored = parseDXF(doc({ header: [['9', '$INSUNITS', '70', 6]], ents: [[...poly, '210', 0, '220', 0, '230', -1]] }));
  assert.equal(Math.min(...mirrored.segments.flatMap((s) => [s.x1, s.x2])), -4);
  const repeated = parseDXF(doc({ header: [['9', '$INSUNITS', '70', 6]],
    blocks: [['0', 'BLOCK', '2', 'B', '10', 0, '20', 0, ...poly, '210', 0, '220', 0, '230', -1, '0', 'ENDBLK']],
    ents: [['0', 'INSERT', '8', 'W', '2', 'B', '10', 10, '20', 0, '70', 2, '71', 1, '44', 5]] }));
  assert.equal(repeated.segments.length, 8);
  assert.deepEqual([Math.min(...repeated.segments.map((s) => s.x1)), Math.max(...repeated.segments.map((s) => s.x1))], [6, 15]);
  assert.equal(parseDXF(doc({ ents: [[...poly, '67', 1]] })).segments.length, 0);
  const multiple = [...poly.slice(0, poly.indexOf('91') + 1), 2, ...poly.slice(poly.indexOf('92')), ...poly.slice(poly.indexOf('92'))];
  assert.equal(parseDXF(doc({ ents: [multiple] })).segments.length, 8);
  const open = [...poly]; open[open.indexOf('73') + 1] = 0;
  assert.deepEqual(parseDXF(doc({ ents: [open] })).warnings, ['1 × HATCH boundary skipped']);
  const blank = [...poly]; blank[blank.indexOf('10') + 1] = '';
  const blankEdge = [...edge]; blankEdge[blankEdge.indexOf('11') + 1] = ' ';
  const flat = ['0', 'HATCH', '8', 'W', '91', 1, '92', 2, '72', 0, '73', 1, '93', 3,
    '10', 0, '20', 0, '10', 1, '20', 0, '10', 2, '20', 0, '97', 0];
  const bad = parseDXF(doc({ ents: [blank, blankEdge, flat] }));
  assert.equal(bad.segments.length, 0);
  assert.deepEqual(bad.warnings, ['3 × HATCH boundary skipped']);
});

test('MINSERT hatch work is bounded even if every transformed edge collapses', () => {
  const vertices = Array.from({ length: 32 }, (_, i) => ['10', Math.cos(i * Math.PI / 16), '20', Math.sin(i * Math.PI / 16)]).flat();
  const hatch = ['0', 'HATCH', '8', '0', '91', 1, '92', 2, '72', 0, '73', 1, '93', 32, ...vertices, '97', 0];
  const make = (cols, rows, scale) => doc({ blocks: [['0', 'BLOCK', '2', 'B', '10', 0, '20', 0, ...hatch, '0', 'ENDBLK']],
    ents: [['0', 'INSERT', '8', 'W', '2', 'B', '10', 10, '20', 10, '41', scale, '42', scale, '70', cols, '71', rows, '44', 1, '45', 1]] });
  assert.equal(parseDXF(make(2, 3, 1)).segments.length, 192);
  assert.throws(() => parseDXF(make(100, 100, 1e-320)), (e) => e instanceof DxfError && e.code === 'toobig');
});

test('repeated empty HATCH paths do not rescan entity metadata for each insert', () => {
  const hatch = ['0', 'HATCH', '91', 0, ...Array.from({ length: 20000 }, () => ['999', 'padding']).flat()];
  const input = doc({ blocks: [['0', 'BLOCK', '2', 'B', '10', 0, '20', 0, ...hatch, '0', 'ENDBLK']],
    ents: [['0', 'INSERT', '8', 'W', '2', 'B', '10', 0, '20', 0, '70', 100, '71', 100]] });
  const t0 = Date.now(), d = parseDXF(input);
  assert.equal(d.segments.length, 0);
  assert.equal(d.inserts.length, 10000);
  assert.ok(Date.now() - t0 < 5000, 'repeated empty hatches finish quickly');
});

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

// ---- OCS (extrusion), bad numbers, imperial guess, block explosions ----
const NEG = ['210', '0', '220', '0', '230', '-1'];
const bbox = (segs) => [Math.min(...segs.flatMap((s) => [s.x1, s.x2])), Math.min(...segs.flatMap((s) => [s.y1, s.y2])), Math.max(...segs.flatMap((s) => [s.x1, s.x2])), Math.max(...segs.flatMap((s) => [s.y1, s.y2]))];
const H_M = [['9', '$INSUNITS', '70', '6']];

test('extrusion (0, 0, -1) mirrors x for LWPOLYLINE, ARC, CIRCLE, INSERT and TEXT (arbitrary axis algorithm)', () => {
  const lw = ['0', 'LWPOLYLINE', '8', 'W', '90', '2', '70', '0', '10', '1', '20', '2', '10', '3', '20', '2', ...NEG];
  const arc = ['0', 'ARC', '8', 'A', '10', '5', '20', '0', '40', '1', '50', '0', '51', '90', ...NEG];
  const circle = ['0', 'CIRCLE', '8', 'C', '10', '2', '20', '7', '40', '0.5', ...NEG];
  const text = ['0', 'TEXT', '8', 'T', '10', '4', '20', '1', '40', '0.2', '50', '0', '1', 'SALON', ...NEG];
  const blk = ['0', 'BLOCK', '8', '0', '2', 'B', '70', '0', '10', '0', '20', '0', ...L('0', 0, 0, 1, 0), '0', 'ENDBLK'];
  const ins = ['0', 'INSERT', '8', 'I', '2', 'B', '10', '10', '20', '3', '50', '0', ...NEG];
  const d = parseDXF(doc({ header: H_M, blocks: [blk], ents: [lw, arc, circle, text, ins] }));
  const on = (l) => d.segments.filter((s) => s.layer === l);
  assert.deepEqual(bbox(on('W')).map((v) => +v.toFixed(9)), [-3, 2, -1, 2]);
  // OCS arc 0° → 90° around (5, 0) is the world arc 180° → 90° around (-5, 0): the upper-left quarter
  const a = bbox(on('A'));
  close(a[0], -6); close(a[1], 0); close(a[2], -5); close(a[3], 1);
  for (const s of on('A')) close(Math.hypot(s.x1 + 5, s.y1), 1, 1e-9);
  const c = bbox(on('C'));
  close((c[0] + c[2]) / 2, -2, 1e-9); close((c[1] + c[3]) / 2, 7, 1e-9);
  assert.deepEqual([+d.texts[0].x.toFixed(9), d.texts[0].y, +d.texts[0].rot.toFixed(9)], [-4, 1, 180]);
  // the block's line 0 → 1 along x at the insert (10, 3) runs from x -10 to -11 in the world
  assert.deepEqual(bbox(on('I')).map((v) => +v.toFixed(9)), [-11, 3, -10, 3]);
  close(d.inserts[0].x, -10); assert.equal(d.inserts[0].sx, -1);
  // the default extrusion and an explicit (0, 0, 1) change nothing
  const plain = parseDXF(doc({ header: H_M, ents: [lw.slice(0, -6)] })), up = parseDXF(doc({ header: H_M, ents: [[...lw.slice(0, -6), '210', '0', '220', '0', '230', '1']] }));
  assert.deepEqual(bbox(plain.segments), [1, 2, 3, 2]); assert.deepEqual(bbox(up.segments), [1, 2, 3, 2]);
});

test('general extrusion follows the DXF arbitrary axis algorithm', () => {
  // N = (1, 0, 0): |Nx| ≥ 1/64, so Ax = Wz × N = (0, 1, 0) and Ay = N × Ax = (0, 0, 1) (seen from above: x → y, y → nothing)
  assert.deepEqual(ocsMatrix(1, 0, 0).map((v) => +v.toFixed(12) + 0), [0, 1, 0, 0, 0, 0]);
  // N = (0, 0, -1): Ax = (0, 1, 0) × N = (-1, 0, 0), Ay = (0, 1, 0)
  assert.deepEqual(ocsMatrix(0, 0, -1).map((v) => v + 0), [-1, 0, 0, 1, 0, 0]);
  // a tilted extrusion keeps lengths along the world axis it shares
  const m = ocsMatrix(0, 0.6, 0.8);
  close(Math.hypot(m[0], m[1]), 1, 1e-12); close(Math.hypot(m[2], m[3]), 0.8, 1e-12);
});

test('non-finite coordinates are dropped, not allowed to null the box or the unit guess', () => {
  const d = parseDXF(doc({ ents: [L('W', 0, 0, 12000, 0), L('W', 0, 0, 0, 8000), L('W', 'nan', 0, 5, 5), L('W', 0, 0, 'inf', 1), ['0', 'TEXT', '8', 'T', '10', 'x', '20', '1', '1', 'A']] }));
  assert.equal(d.segments.length, 2);
  assert.equal(d.texts.length, 0);
  assert.deepEqual([d.units.name, d.units.source], ['mm', 'guess']);
  close(d.bbox[2], 12);
});

test('unitless imperial drawings ($MEASUREMENT 0): inches or feet by size', () => {
  const imp = [['9', '$MEASUREMENT', '70', '0']];
  const inch = parseDXF(doc({ header: imp, ents: [L('W', 0, 0, 480, 0), L('W', 0, 0, 0, 360)] })); // a 40 × 30 ft flat in inches
  assert.equal(inch.units.name, 'inç'); close(inch.bbox[2], 12.192, 1e-9);
  const ft = parseDXF(doc({ header: imp, ents: [L('W', 0, 0, 40, 0), L('W', 0, 0, 0, 30)] }));
  assert.equal(ft.units.name, 'ft'); close(ft.bbox[2], 12.192, 1e-9);
  assert.equal(parseDXF(doc({ header: imp, ents: [] })).units.name, 'inç');
  assert.equal(guessUnits(480, true), 1); assert.equal(guessUnits(40, true), 2); assert.equal(guessUnits(480), 5);
});

test('MINSERT arrays nested in each other stop with a clear error instead of hanging', () => {
  const mins = (name, b) => ['0', 'INSERT', '8', '0', '2', b, '10', '0', '20', '0', '70', '40', '71', '40', '44', '1', '45', '1'];
  const bomb = (leaf) => doc({
    blocks: [['0', 'BLOCK', '2', 'L0', '10', '0', '20', '0', ...leaf, '0', 'ENDBLK'],
      ['0', 'BLOCK', '2', 'L1', '10', '0', '20', '0', ...mins('a', 'L0'), '0', 'ENDBLK'],
      ['0', 'BLOCK', '2', 'L2', '10', '0', '20', '0', ...mins('b', 'L1'), '0', 'ENDBLK']],
    ents: [mins('c', 'L2')] });
  for (const leaf of [L('0', 0, 0, 0.5, 0), ['0', 'POINT', '8', '0', '10', '0', '20', '0']]) {
    const t0 = Date.now();
    assert.throws(() => parseDXF(bomb(leaf)), (e) => e instanceof DxfError && e.code === 'toobig' && /200000 segments/.test(e.message));
    assert.ok(Date.now() - t0 < 5000, 'stops quickly');
  }
  assert.equal(MAX_SEGS, 200000);
});

test('SOLID and TRACE follow perimeter order and incomplete corners never create walls to the origin', () => {
  const quad = ['0', 'SOLID', '8', 'W', 10, 1, 20, 2, 11, 5, 21, 2, 12, 1, 22, 3, 13, 5, 23, 3];
  const triangle = quad.slice(0, -4);
  triangle[1] = 'TRACE';
  const d = parseDXF(doc({ header: [9, '$INSUNITS', 70, 6], ents: [quad, triangle, quad.slice(0, -2)] }));
  assert.deepEqual(d.segments.map(({ x2, y2 }) => [x2, y2]), [[5, 2], [5, 3], [1, 3], [1, 2], [5, 2], [1, 3], [1, 2]]);
  assert.deepEqual(d.warnings, ['1 × SOLID skipped']);
});

// ---- other CAD tools (fixtures: r12-bare.dxf, sketchup-3dface.dxf) ----
import { importNotes } from '../src/dxf-plan.js';

test('R12-style file: no HEADER/TABLES, padded codes, BOM, CRLF, no units → guessed mm', () => {
  const d = parseDXF(fx('r12-bare.dxf'));
  assert.equal(d.segments.length, 8);
  assert.equal(d.units.source, 'guess');
  assert.equal(d.units.name, 'mm');
  assert.deepEqual(d.layers.map((l) => l.name), ['0']);
  const n = importNotes(d);
  assert.ok(n.some((t) => /birim yok/.test(t)) && n.some((t) => /tek katmanda/.test(t)));
});

test('SketchUp 3DFACE and 3DSOLID are counted, never silently dropped', () => {
  const d = parseDXF(fx('sketchup-3dface.dxf'));
  assert.equal(d.segments.length, 0);
  assert.deepEqual(d.notes.filter((n) => n.code === 'skipped').map((n) => [n.type, n.n]), [['3DFACE', 2], ['3DSOLID', 1]]);
  const n = importNotes(d);
  assert.match(n[0], /3DFACE/);
  assert.ok(n.some((t) => /Okunabilen çizgi yok/.test(t)));
});

test('an entities-only file (no SECTION) is read; plain text is still refused', () => {
  const d = parseDXF(['0', 'LINE', '8', 'A', '10', 0, '20', 0, '11', 1, '21', 0, '0', 'EOF'].join('\n'));
  assert.equal(d.segments.length, 1);
  assert.throws(() => parseDXF('0\nEOF\n'), (e) => e.code === 'notdxf');
});

test('3D POLYLINE (flag 8) is read from its x/y; REGION is counted', () => {
  const d = parseDXF(doc({ ents: [['0', 'POLYLINE', '8', 'A', '66', 1, '70', 8, '0', 'VERTEX', '10', 0, '20', 0, '30', 1, '70', 32, '0', 'VERTEX', '10', 2, '20', 0, '30', 5, '70', 32, '0', 'SEQEND'], ['0', 'REGION', '8', 'A']] }));
  assert.equal(d.segments.length, 1);
  assert.deepEqual(d.notes.map((n) => n.type), ['REGION']);
});
