// Writes the DXF test fixtures in this folder (run: node tests/fixtures/dxf/make.mjs). Hand-built like an architect's
// drawing: walls as double lines with gaps at doors and windows, door/window blocks, texts, dimensions.
//   iki-oda-mm.dxf  2-room flat, mm, R2000, layers A-WALL / A-DOOR / A-GLAZ, LINE + LWPOLYLINE walls, nested and
//                   rotated / scaled door blocks, window blocks in wall gaps, MTEXT, DIMENSION
//   studyo-cm.dxf   studio + bathroom, cm, Turkish codepage (ANSI_1254 bytes), walls as one closed rectangle per wall
//                   on a layer with no telling name (KATMAN1), a door drawn as POLYLINE with a bulge (no block),
//                   window blocks over a continuous wall, a 60 cm kitchen counter on MOBILYA
//   detay-m.dxf     2 rooms, m, everything on one layer DUVAR: window glass and a sill drawn in the wall gaps, a niche
//                   in a wall face, the entrance door block and a room text with extrusion (0, 0, -1) (mirrored, OCS)
//   plan.dwg        DWG magic only (AC1032), binary.dxf  binary DXF sentinel only
import { writeFileSync } from 'node:fs';

const dir = new URL('./', import.meta.url);

function dxf({ units, codepage, layers, blocks, ents }) {
  const o = [];
  const p = (c, v) => o.push(String(c), String(v));
  p(999, 'Homeplot test fixture');
  p(0, 'SECTION'); p(2, 'HEADER');
  p(9, '$ACADVER'); p(1, 'AC1015');
  if (codepage) { p(9, '$DWGCODEPAGE'); p(3, codepage); }
  p(9, '$INSUNITS'); p(70, units);
  p(9, '$MEASUREMENT'); p(70, 1);
  p(0, 'ENDSEC');
  p(0, 'SECTION'); p(2, 'TABLES');
  p(0, 'TABLE'); p(2, 'LAYER'); p(70, layers.length);
  for (const [name, color] of layers) { p(0, 'LAYER'); p(2, name); p(70, 0); p(62, color); p(6, 'CONTINUOUS'); }
  p(0, 'ENDTAB');
  p(0, 'ENDSEC');
  p(0, 'SECTION'); p(2, 'BLOCKS');
  for (const [name, list] of Object.entries(blocks)) {
    p(0, 'BLOCK'); p(8, '0'); p(2, name); p(70, 0); p(10, 0); p(20, 0); p(30, 0); p(3, name);
    for (const e of list) e(p);
    p(0, 'ENDBLK'); p(8, '0');
  }
  p(0, 'ENDSEC');
  p(0, 'SECTION'); p(2, 'ENTITIES');
  for (const e of ents) e(p);
  p(0, 'ENDSEC');
  p(0, 'EOF');
  return o.join('\r\n') + '\r\n';
}

const line = (layer, x1, y1, x2, y2) => (p) => { p(0, 'LINE'); p(8, layer); p(10, x1); p(20, y1); p(30, 0); p(11, x2); p(21, y2); p(31, 0); };
const lw = (layer, pts, closed = false, bulges = {}) => (p) => {
  p(0, 'LWPOLYLINE'); p(8, layer); p(90, pts.length); p(70, closed ? 1 : 0);
  pts.forEach(([x, y], i) => { p(10, x); p(20, y); if (bulges[i]) p(42, bulges[i]); });
};
const poly = (layer, verts, closed = false) => (p) => { // old-style POLYLINE + VERTEX + SEQEND; verts [x, y, bulge?]
  p(0, 'POLYLINE'); p(8, layer); p(66, 1); p(10, 0); p(20, 0); p(30, 0); p(70, closed ? 1 : 0);
  for (const [x, y, b] of verts) { p(0, 'VERTEX'); p(8, layer); p(10, x); p(20, y); p(30, 0); if (b) p(42, b); }
  p(0, 'SEQEND'); p(8, layer);
};
const arc = (layer, cx, cy, r, a0, a1) => (p) => { p(0, 'ARC'); p(8, layer); p(10, cx); p(20, cy); p(30, 0); p(40, r); p(50, a0); p(51, a1); };
const circle = (layer, cx, cy, r) => (p) => { p(0, 'CIRCLE'); p(8, layer); p(10, cx); p(20, cy); p(30, 0); p(40, r); };
const insert = (layer, name, x, y, { rot = 0, sx = 1, sy = 1, down = false } = {}) => (p) => {
  p(0, 'INSERT'); p(8, layer); p(2, name); p(10, x); p(20, y); p(30, 0);
  if (sx !== 1) p(41, sx); if (sy !== 1) p(42, sy); if (rot) p(50, rot);
  if (down) { p(210, 0); p(220, 0); p(230, -1); } // extrusion (0, 0, -1): OCS x = -world x
};
const text = (layer, x, y, h, s, down = false) => (p) => { p(0, 'TEXT'); p(8, layer); p(10, x); p(20, y); p(30, 0); p(40, h); p(1, s); if (down) { p(210, 0); p(220, 0); p(230, -1); } };
const mtext = (layer, x, y, h, s) => (p) => { p(0, 'MTEXT'); p(8, layer); p(10, x); p(20, y); p(30, 0); p(40, h); p(71, 5); p(1, s); };
const dim = (layer, x1, y1, x2, y2, dx, dy, value, over = '') => (p) => {
  p(0, 'DIMENSION'); p(8, layer); p(2, '*D1'); p(10, dx); p(20, dy); p(30, 0); p(11, (x1 + x2) / 2); p(21, dy); p(31, 0);
  p(70, 32); if (over) p(1, over); p(13, x1); p(23, y1); p(33, 0); p(14, x2); p(24, y2); p(34, 0); p(42, value);
};
// a straight line from a to b with gaps [from, to] along it (wall faces broken at doors and windows); jamb lines across
function broken(layer, x1, y1, x2, y2, gaps, use = line) {
  const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L, out = [];
  let s = 0;
  for (const [a, b] of [...gaps, [L, L]]) {
    if (a > s) out.push(use === line ? line(layer, x1 + ux * s, y1 + uy * s, x1 + ux * a, y1 + uy * a) : lw(layer, [[x1 + ux * s, y1 + uy * s], [x1 + ux * a, y1 + uy * a]]));
    s = b;
  }
  return out;
}

// ---------- iki-oda-mm.dxf (mm) ----------
{
  const W = 'A-WALL';
  // gaps along each face, in mm from the face's start
  const ents = [
    // outer faces (0..9000 × 0..6000), 200 mm exterior walls
    ...broken(W, 0, 0, 9000, 0, [[1000, 1900]]),
    ...broken(W, 0, 6000, 9000, 6000, [[1800, 3000], [6200, 7400]], lw),
    ...broken(W, 0, 0, 0, 6000, []),
    ...broken(W, 9000, 0, 9000, 6000, [[2500, 3500]]),
    // inner faces, left room 200..4950, right room 5050..8800
    ...broken(W, 200, 200, 4950, 200, [[800, 1700]]),
    line(W, 5050, 200, 8800, 200),
    ...broken(W, 200, 5800, 4950, 5800, [[1600, 2800]], lw),
    ...broken(W, 5050, 5800, 8800, 5800, [[1150, 2350]]),
    line(W, 200, 200, 200, 5800),
    ...broken(W, 8800, 200, 8800, 5800, [[2300, 3300]]),
    // 100 mm partition at x 4950..5050 with an 800 mm door at y 2000..2800
    ...broken(W, 4950, 200, 4950, 5800, [[1800, 2600]]),
    ...broken(W, 5050, 200, 5050, 5800, [[1800, 2600]]),
    // jambs
    line(W, 1000, 0, 1000, 200), line(W, 1900, 0, 1900, 200),
    line(W, 1800, 5800, 1800, 6000), line(W, 3000, 5800, 3000, 6000), line(W, 6200, 5800, 6200, 6000), line(W, 7400, 5800, 7400, 6000),
    line(W, 8800, 2500, 9000, 2500), line(W, 8800, 3500, 9000, 3500),
    line(W, 4950, 2000, 5050, 2000), line(W, 4950, 2800, 5050, 2800),
    // doors: entrance 900 (KAPI scaled 0.9, hinge on the inner face), partition door 800 (rotated 90°)
    insert('A-DOOR', 'KAPI', 1000, 200, { sx: 0.9, sy: 0.9 }),
    insert('A-DOOR', 'KAPI', 4950, 2000, { rot: 90, sx: 0.8, sy: 0.8 }),
    // windows: PENCERE is 1000 × 200 (wall depth), stretched along x
    insert('A-GLAZ', 'PENCERE', 1800, 5800, { sx: 1.2 }),
    insert('A-GLAZ', 'PENCERE', 6200, 5800, { sx: 1.2 }),
    insert('A-GLAZ', 'PENCERE', 9000, 2500, { rot: 90 }),
    // furniture, texts, dimensions
    circle('A-FURN', 2500, 3000, 450),
    lw('A-FURN', [[5600, 3200], [7600, 3200], [7600, 5300], [5600, 5300]], true),
    lw('A-FURN', [[600, 1200], [2600, 1200], [2600, 2100], [600, 2100]], true, { 1: 0.4142 }),
    text('A-ANNO-TEXT', 2200, 3800, 250, 'SALON'),
    mtext('A-ANNO-TEXT', 6200, 2600, 200, '{\\fArial|b1|i0;YATAK ODASI}\\P12,4 m²'),
    dim('A-ANNO-DIMS', 0, 6000, 9000, 6000, 0, 6600, 9000),
    dim('A-ANNO-DIMS', 0, 0, 0, 6000, -600, 0, 6000),
    dim('A-ANNO-DIMS', 1000, 0, 1900, 0, 1000, -400, 900),
  ];
  const blocks = {
    KANAT: [line('0', 0, 0, 0, 1000), line('0', 40, 0, 40, 1000)], // the leaf, swung open (perpendicular to the wall)
    KAPI: [insert('0', 'KANAT', 0, 0), arc('0', 0, 0, 1000, 0, 90)],
    PENCERE: [line('0', 0, 0, 1000, 0), line('0', 0, 90, 1000, 90), line('0', 0, 110, 1000, 110), line('0', 0, 200, 1000, 200)],
    '*D1': [line('A-ANNO-DIMS', 0, 6600, 9000, 6600)],
  };
  const layers = [['0', 7], [W, 7], ['A-DOOR', 3], ['A-GLAZ', 5], ['A-FURN', 8], ['A-ANNO-TEXT', 2], ['A-ANNO-DIMS', 1]];
  writeFileSync(new URL('iki-oda-mm.dxf', dir), dxf({ units: 4, layers, blocks, ents }));
}

// ---------- studyo-cm.dxf (cm, codepage 1254) ----------
{
  const K = 'KATMAN1', rect = (x0, y0, x1, y1) => lw(K, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true);
  const ents = [
    // exterior 25 cm: bottom wall in two parts (entrance gap x 100..190), others whole
    rect(0, 0, 100, 25), rect(190, 0, 700, 25),
    rect(0, 475, 700, 500),
    rect(0, 0, 25, 500), rect(675, 0, 700, 500),
    // bathroom walls 10 cm: vertical x 480..490 (y 25..260), horizontal y 250..260 with a 70 cm door gap at x 540..610
    rect(480, 25, 490, 260), rect(490, 250, 540, 260), rect(610, 250, 675, 260),
    // entrance door block (mirrored), bathroom door drawn by hand: leaf + quarter arc as an old POLYLINE with a bulge
    insert('KAPILAR', 'KAPI-90', 190, 25, { sx: -1 }), // mirrored
    line('KAPILAR', 610, 250, 610, 180),
    poly('KAPILAR', [[540, 250, 0.414214], [610, 180]]),
    // windows over continuous walls (block named PENCERE100 on a general detail layer)
    insert('MIMARI-DETAY', 'PENCERE100', 200, 475, { sx: 1.5 }),
    insert('MIMARI-DETAY', 'PENCERE100', 25, 150, { rot: 90 }),
    // kitchen counter (60 cm deep, must not be taken for a wall) and a bed
    line('MOBILYA', 200, 25, 420, 25), line('MOBILYA', 200, 85, 420, 85),
    lw('MOBILYA', [[60, 300], [220, 300], [220, 460], [60, 460]], true),
    text('YAZI', 250, 300, 18, 'YAŞAM ALANI'),
    text('YAZI', 540, 150, 15, 'BANYO'),
    text('YAZI', 540, 120, 10, '3,9 m²'),
    text('YAZI', 760, 520, 12, 'KUZEY \\U+2191'),
    dim('OLCU', 0, 500, 700, 500, 0, 540, 700, '700'),
    dim('OLCU', 700, 0, 700, 500, 740, 0, 500),
  ];
  const blocks = {
    'KAPI-90': [line('0', 0, 0, 0, 90), arc('0', 0, 0, 90, 0, 90)],
    PENCERE100: [line('0', 0, 0, 100, 0), line('0', 0, 12.5, 100, 12.5), line('0', 0, 25, 100, 25), line('0', 0, 0, 0, 25), line('0', 100, 0, 100, 25)],
    '*D1': [],
  };
  const layers = [['0', 7], [K, 250], ['KAPILAR', 30], ['MIMARI-DETAY', 140], ['MOBILYA', 8], ['YAZI', 7], ['OLCU', 1]];
  const s = dxf({ units: 5, codepage: 'ANSI_1254', layers, blocks, ents });
  const cp = { 'Ş': 0xde, 'ş': 0xfe, 'İ': 0xdd, 'ı': 0xfd, 'Ğ': 0xd0, 'ğ': 0xf0, 'Ü': 0xdc, 'ü': 0xfc, 'Ö': 0xd6, 'ö': 0xf6, 'Ç': 0xc7, 'ç': 0xe7, '²': 0xb2 };
  writeFileSync(new URL('studyo-cm.dxf', dir), Buffer.from([...s].map((ch) => cp[ch] ?? ch.charCodeAt(0))));
}

// ---------- detay-m.dxf (m, one wall layer with details) ----------
{
  const D = 'DUVAR';
  const ents = [
    // outer 6 × 4 m, 20 cm walls; entrance gap x 1..1.9 at the bottom, window gap x 1.5..3 at the top, x 5.8..6 window y 1.5..2.5
    ...broken(D, 0, 0, 6, 0, [[1, 1.9]]), ...broken(D, 0.2, 0.2, 5.8, 0.2, [[0.8, 1.7]]),
    ...broken(D, 0, 4, 6, 4, [[1.5, 3]]), ...broken(D, 0.2, 3.8, 5.8, 3.8, [[1.3, 2.8], [4.3, 5.3]]),
    line(D, 0, 0, 0, 4), line(D, 0.2, 0.2, 0.2, 3.8),
    ...broken(D, 6, 0, 6, 4, [[1.5, 2.5]]), ...broken(D, 5.8, 0.2, 5.8, 3.8, [[1.3, 2.3]]),
    // 10 cm partition x 3.5..3.6 with a door gap y 1..1.8
    ...broken(D, 3.5, 0.2, 3.5, 3.8, [[0.8, 1.6]]), ...broken(D, 3.6, 0.2, 3.6, 3.8, [[0.8, 1.6]]),
    // jambs
    line(D, 1, 0, 1, 0.2), line(D, 1.9, 0, 1.9, 0.2), line(D, 1.5, 3.8, 1.5, 4), line(D, 3, 3.8, 3, 4),
    line(D, 5.8, 1.5, 6, 1.5), line(D, 5.8, 2.5, 6, 2.5), line(D, 3.5, 1, 3.6, 1), line(D, 3.5, 1.8, 3.6, 1.8),
    // top window: two glass lines inside the wall, a sill 5 cm proud of the outer face
    line(D, 1.5, 3.87, 3, 3.87), line(D, 1.5, 3.93, 3, 3.93), line(D, 1.4, 4.05, 3.1, 4.05), line(D, 1.4, 4, 1.4, 4.05), line(D, 3.1, 4, 3.1, 4.05),
    // right window: one glass line on the centre
    line(D, 5.9, 1.5, 5.9, 2.5),
    // niche: the right room's top inner face steps back 10 cm over x 4.5..5.5
    line(D, 4.5, 3.8, 4.5, 3.9), line(D, 4.5, 3.9, 5.5, 3.9), line(D, 5.5, 3.9, 5.5, 3.8),
    // entrance door hinged at (1.9, 0.2), swinging towards x 1.0: the KAPI block mirrored by its extrusion (OCS x = -1.9)
    insert('KAPI', 'KAPI', -1.9, 0.2, { down: true }),
    insert('KAPI', 'KAPI', 3.5, 1, { rot: 90, sx: 0.8 / 0.9, sy: 0.8 / 0.9 }),
    text('YAZI', 1.5, 2.2, 0.25, 'SALON'),
    text('YAZI', -4.4, 2.2, 0.25, 'YATAK ODASI', true), // world (4.4, 2.2): the right room
  ];
  const blocks = { KAPI: [line('0', 0, 0, 0, 0.9), arc('0', 0, 0, 0.9, 0, 90)] };
  const layers = [['0', 7], [D, 7], ['KAPI', 3], ['YAZI', 2]];
  writeFileSync(new URL('detay-m.dxf', dir), dxf({ units: 6, layers, blocks, ents }));
}

// ---------- tool-variant fixtures (small, raw text: what other CAD tools write) ----------
// r12-bare.dxf     R12 style: no HEADER / TABLES / handles, codes right-aligned with spaces, BOM, CRLF, one layer, no units (mm size)
// sketchup-3dface.dxf  only 3DFACE surfaces (SketchUp 3D export) + a 3DSOLID: nothing a plan can use
const raw = (rows) => rows.flat().join('\r\n') + '\r\n';
const R = (c) => String(c).padStart(3);
{
  const room = (x0, y0, x1, y1) => [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]];
  const rows = [[R(0), 'SECTION', R(2), 'ENTITIES']];
  for (const [a, b, c, d] of [...room(0, 0, 4000, 3000), ...room(200, 200, 3800, 2800)]) rows.push([R(0), 'LINE', R(8), '0', R(10), a, R(20), b, R(11), c, R(21), d]);
  rows.push([R(0), 'ENDSEC', R(0), 'EOF']);
  writeFileSync(new URL('r12-bare.dxf', dir), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(raw(rows))]));
  const face = (z) => ['0', '3DFACE', '8', 'Group_1', '10', 0, '20', 0, '30', z, '11', 3, '21', 0, '31', z, '12', 3, '22', 2, '32', z, '13', 0, '23', 2, '33', z];
  writeFileSync(new URL('sketchup-3dface.dxf', dir), raw([['0', 'SECTION', '2', 'ENTITIES'], face(0), face(2.7), ['0', '3DSOLID', '8', 'Group_1'], ['0', 'ENDSEC', '0', 'EOF']]));
}

writeFileSync(new URL('plan.dwg', dir), Buffer.concat([Buffer.from('AC1032'), Buffer.alloc(122, 0)]));
writeFileSync(new URL('binary.dxf', dir), Buffer.concat([Buffer.from('AutoCAD Binary DXF\r\n\x1a\x00', 'latin1'), Buffer.alloc(40, 0)]));
