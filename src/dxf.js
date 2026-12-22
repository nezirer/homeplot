// ASCII DXF reader for floor plans (pure, tested in Node: tests/dxf.test.mjs). Reads what architectural plans use:
// HEADER $INSUNITS / $MEASUREMENT / $DWGCODEPAGE, the LAYER table, LINE, LWPOLYLINE, POLYLINE (+VERTEX), ARC, CIRCLE,
// ELLIPSE, SPLINE (control polygon), HATCH boundary paths (lines, arcs, ellipses, bulged polylines), SOLID / TRACE, INSERT of BLOCKs (translation, rotation, scale, nested, MINSERT grids), TEXT,
// MTEXT and DIMENSION (measured value). Everything comes out as straight segments in metres (arcs as short chords),
// with the layer it is drawn on. Binary DXF and DWG are detected and refused with a code (the UI explains them).
//
// parseDXF(input, { units? }) → { units, layers, segments, arcs, texts, dims, inserts, bbox, warnings, notes }
//   input: string | ArrayBuffer | Uint8Array.  units: INSUNITS code to use instead of the file's (or its guess).
//   units    = { code, name, toM, source: 'header' | 'guess' | 'user' }
//   layers   = [{ name, color: '#rrggbb', off, frozen, n }]   n = segments + texts on it (model space)
//   segments = [{ x1, y1, x2, y2, layer, kind: 'line'|'poly'|'arc'|'circle'|'curve'|'hatch', ins, arc? }]   ins = index into inserts or -1;
//              arc = index into arcs for the chords of a true circular arc (ARC, bulge, HATCH arc edge)
//   arcs     = [{ cx, cy, r, a0, sweep, layer, ins }]   metres, radians, counter-clockwise from a0 by sweep > 0
//   notes    = [{ code, … }] what was skipped or guessed, for the UI: 'skipped' {type, n}, 'xref' {name},
//              'missing-block' {name}, 'paper' {n}
//   texts    = [{ x, y, h, rot, text, layer, ins }]
//   dims     = [{ x1, y1, x2, y2, value, text, layer }]   value in metres (group 42 × unit), x/y = the measured points
//   inserts  = [{ name, layer, x, y, rot, sx, sy }]  top-level (model space) INSERTs, in metres / degrees
// OCS: LWPOLYLINE, 2D POLYLINE, ARC, CIRCLE, INSERT and TEXT are in the entity's object coordinate system (extrusion
// 210/220/230, arbitrary axis algorithm); (0, 0, -1), common for mirrored blocks, flips x. ELLIPSE's minor axis follows
// its extrusion too. Non-finite coordinates are dropped. More than MAX_SEGS attempted segments and texts (including
// collapsed segments in MINSERT arrays) stop with DxfError 'toobig' instead of hanging the tab.
// Errors: thrown DxfError with .code 'dwg' | 'binary' | 'notdxf' | 'empty' | 'toobig'.

export class DxfError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// INSUNITS codes → [name, metres per unit].
export const UNITS = {
  1: ['inç', 0.0254], 2: ['ft', 0.3048], 4: ['mm', 0.001], 5: ['cm', 0.01], 6: ['m', 1], 10: ['yard', 0.9144], 14: ['dm', 0.1],
};

export const MAX_SEGS = 200000; // segments + texts out of one file
const MAX_VISITS = 2000000; // entities visited while exploding blocks (empty nested blocks make no segments)

const td = (enc, bytes) => { try { return new TextDecoder(enc, enc === 'utf-8' ? { fatal: true } : undefined).decode(bytes); } catch { return null; } };

// Bytes → text, refusing DWG and binary DXF. Codepage: UTF-8 when it decodes (R2007+ files are UTF-8), else the
// header's $DWGCODEPAGE (ANSI_1254 = Turkish), else Windows-1252.
export function sniff(input) {
  if (typeof input === 'string') {
    if (/^AC1\d{3}/.test(input)) throw new DxfError('dwg', 'DWG file');
    if (input.startsWith('AutoCAD Binary DXF')) throw new DxfError('binary', 'binary DXF');
    return input;
  }
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (!b.length) throw new DxfError('empty', 'empty file');
  const head = String.fromCharCode(...b.subarray(0, 22));
  if (/^(AC1\d{3}|AC[12]\.\d|MC0\.0)/.test(head)) throw new DxfError('dwg', 'DWG file');
  if (head.startsWith('AutoCAD Binary DXF')) throw new DxfError('binary', 'binary DXF');
  if (b[0] === 0xff && b[1] === 0xfe) return td('utf-16le', b.subarray(2)) ?? td('latin1', b);
  if (b[0] === 0xfe && b[1] === 0xff) return td('utf-16be', b.subarray(2)) ?? td('latin1', b);
  const utf = td('utf-8', b);
  if (utf != null) return utf.replace(/^﻿/, '');
  const cp = /\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*ANSI_(\d+)/i.exec(String.fromCharCode(...b.subarray(0, Math.min(b.length, 20000))));
  return td('windows-' + (cp ? cp[1] : '1252'), b) ?? td('latin1', b);
}

// AutoCAD Color Index → hex. 1-9 fixed, 10-249 hue wheel (24 hues × 5 shades × full/half saturation), 250-255 greys.
export function aciColor(i) {
  i = Math.abs(i | 0);
  const fixed = { 1: '#ff0000', 2: '#ffff00', 3: '#00ff00', 4: '#00ffff', 5: '#0000ff', 6: '#ff00ff', 7: '#000000', 8: '#808080', 9: '#c0c0c0' };
  if (fixed[i]) return fixed[i];
  if (i >= 250 && i <= 255) { const g = Math.round(51 + (i - 250) * 40.8).toString(16).padStart(2, '0'); return '#' + g + g + g; }
  if (i < 10 || i > 249) return '#000000';
  const hue = Math.floor((i - 10) / 10) * 15, k = (i - 10) % 10, v = [1, 0.8, 0.6, 0.5, 0.3][k >> 1], s = k % 2 ? 0.5 : 1;
  const f = (n) => { const kk = (n + hue / 60) % 6; return v - v * s * Math.max(0, Math.min(kk, 4 - kk, 1)); };
  return '#' + [5, 3, 1].map((n) => Math.round(f(n) * 255).toString(16).padStart(2, '0')).join('');
}

// MTEXT/TEXT formatting → plain text: \P new line, \U+XXXX, %%c/%%d/%%p, {\fArial|b0;…}, \H2.5x; \A1; \S1^2; stacks…
export function cleanText(s) {
  return String(s)
    .replace(/\\U\+([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[uUoO]/g, '').replace(/%%%/g, '%')
    .replace(/\\[Pp]/g, '\n').replace(/\\~/g, ' ')
    .replace(/\\S([^;]*?)[#^\/]([^;]*);/g, '$1/$2')
    .replace(/\\[fFcCHhTtQqWwAap][^;\\]*;/g, '')
    .replace(/\\[LlOoKkNX]/g, '')
    .replace(/\\([\\{}])/g, (_, c) => String.fromCharCode(0xe000 + '\\{}'.indexOf(c))).replace(/[{}]/g, '')
    .replace(/[\ue000-\ue002]/g, (c) => '\\{}'[c.charCodeAt(0) - 0xe000])
    .replace(/[ \t]+/g, ' ').trim();
}

// Group code/value pairs.
function pairs(text) {
  const lines = text.split(/\r\n|\r|\n/), out = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const c = lines[i].trim();
    if (c === '' && i === lines.length - 1) break;
    const code = +c;
    if (!Number.isInteger(code)) throw new DxfError('notdxf', `not a DXF file (line ${i + 1})`);
    out.push([code, code === 0 ? lines[i + 1].trim() : lines[i + 1].replace(/\s+$/, '')]); // entity / section names: R12 writers pad them
  }
  return out;
}

// Entity = { type, g: [[code, value], …] } with helpers.
const num = (e, c, d = 0) => { const p = e.g.find((x) => x[0] === c); return p ? +p[1] : d; };
const str = (e, c, d = '') => { const p = e.g.find((x) => x[0] === c); return p ? p[1] : d; };

// HATCH boundaries as closed paths of edges { pts, arc? }: polyline paths (bulges become arcs) and edge paths of
// lines, circular arcs and elliptic arcs. A whole unsupported (spline edge), open or malformed path is skipped, never
// a partial boundary. Edge paths: 72 = edge type; polyline paths: 92 bit 2, vertices 10/20(/42).
function hatchPaths(e) {
  const g = e.g, start = g.findIndex(([c]) => c === 91), paths = [], count = start < 0 ? 0 : +g[start][1];
  const number = (v) => String(v).trim() === '' ? NaN : +v;
  let skipped = 0, pos = start + 1;
  if (start < 0 || !Number.isInteger(count) || count < 0 || count > MAX_SEGS) return { paths, skipped: 1 };
  const D = Math.PI / 180, fin = Number.isFinite;
  const sweepOf = (a0, a1, ccw) => { const w = ccw ? (((a1 - a0) % 360) + 360) % 360 : -((((a0 - a1) % 360) + 360) % 360); return w || (ccw ? 360 : -360); };
  const edgeOf = (ed) => {
    const q = ed.g, ccw = q[73] === undefined ? 1 : q[73];
    if (ed.type === 1) return [q[10], q[20], q[11], q[21]].every(fin) ? { pts: [[q[10], q[20]], [q[11], q[21]]] } : null;
    if (ed.type === 2) {
      const [cx, cy, r, a0, a1] = [q[10], q[20], q[40], q[50], q[51]];
      if (![cx, cy, r, a0, a1].every(fin) || !(r > 0)) return null;
      const sw = sweepOf(a0, a1, ccw), n = Math.max(2, Math.ceil(Math.abs(sw) / 7.5)), pts = [];
      for (let k = 0; k <= n; k++) { const a = (a0 + sw * k / n) * D; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
      return { pts, arc: { cx, cy, r, a: a0 * D, sw: sw * D } };
    }
    if (ed.type === 3) { // ellipse: centre, major axis end (relative), minor / major ratio, start / end parameter (degrees)
      const [cx, cy, mx, my, ratio, a0, a1] = [q[10], q[20], q[11], q[21], q[40], q[50], q[51]];
      if (![cx, cy, mx, my, ratio, a0, a1].every(fin) || !(ratio > 0)) return null;
      const sw = sweepOf(a0, a1, ccw), n = Math.max(8, Math.ceil(Math.abs(sw) / 7.5)), pts = [];
      for (let k = 0; k <= n; k++) { const a = (a0 + sw * k / n) * D, c = Math.cos(a), s = Math.sin(a) * ratio; pts.push([cx + mx * c - my * s, cy + my * c + mx * s]); }
      return { pts };
    }
    return null; // spline edges
  };
  let total = 0;
  const bounded = (edge) => {
    total += edge ? edge.pts.length - 1 : 0;
    if (total > MAX_SEGS) throw new DxfError('toobig', 'HATCH exceeds segment budget');
    return edge;
  };
  for (let p = 0; p < count; p++) {
    while (pos < g.length && g[pos][0] !== 92 && g[pos][0] !== 75) pos++;
    if (pos >= g.length || g[pos][0] !== 92) { skipped += count - p; break; }
    const flags = number(g[pos++][1]), begin = pos;
    while (pos < g.length && g[pos][0] !== 92 && g[pos][0] !== 75) pos++;
    const part = g.slice(begin, pos), value = (code) => { const v = part.find(([c]) => c === code); return v ? number(v[1]) : NaN; };
    const n = value(93); let edges = null;
    if (Number.isInteger(n) && n >= 2 && n <= MAX_SEGS && Number.isInteger(flags)) {
      if (flags & 2) {
        const verts = [];
        for (const [c, v] of part) {
          if (c === 10) verts.push([number(v), NaN, 0]);
          else if (c === 20 && verts.length) verts.at(-1)[1] = number(v);
          else if (c === 42 && verts.length) verts.at(-1)[2] = number(v);
        }
        if (value(73) === 1 && verts.length === n && verts.every((v) => v.every(fin))) {
          edges = verts.map((a, k) => {
            const b = verts[(k + 1) % n];
            return bounded({ pts: [[a[0], a[1]], ...bulgePts(a[0], a[1], b[0], b[1], a[2])], arc: bulgeArc(a[0], a[1], b[0], b[1], a[2]) });
          });
        }
      } else {
        const list = []; let ed = null;
        for (const [c, v] of part) {
          if (c === 72) { ed = { type: number(v), g: {} }; list.push(ed); } else if (ed) ed.g[c] = number(v);
        }
        const made = list.length === n ? list.map((edge) => bounded(edgeOf(edge))) : null;
        if (made && made.every(Boolean)) edges = made;
      }
    }
    if (edges) {
      const all = edges.flatMap((ed) => ed.pts), [x0, y0] = all[0]; let area = 0, extent = 0;
      for (let i = 0; i < all.length; i++) {
        const [x, y] = all[i], [u, v] = all[(i + 1) % all.length];
        area += (x - x0) * (v - y0) - (u - x0) * (y - y0);
        extent = Math.max(extent, Math.abs(x - x0), Math.abs(y - y0));
      }
      const tol = Math.max(1e-9, extent * 1e-5); // arc ends come from printed angles: a few digits off the next edge's start
      const closed = edges.every((ed, i) => { const a = ed.pts.at(-1), b = edges[(i + 1) % edges.length].pts[0]; return Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol; });
      if (!closed || !fin(area) || Math.abs(area) <= 1e-12 * extent * extent) edges = null;
    }
    if (edges) paths.push(edges); else skipped++;
  }
  return { paths, skipped };
}

// Splits the pairs into sections and entities. POLYLINE swallows its VERTEX…SEQEND; INSERT its ATTRIBs.
function structure(P) {
  const header = {}, layers = [], blocks = new Map(), entities = [];
  let i = 0;
  const entityList = (stop) => { // reads entities until a 0-pair whose value is in stop
    const list = [];
    while (i < P.length && !(P[i][0] === 0 && stop.includes(P[i][1]))) {
      if (P[i][0] !== 0) { i++; continue; }
      const e = { type: P[i][1], g: [] }; i++;
      while (i < P.length && P[i][0] !== 0) e.g.push(P[i++]);
      if (e.type === 'POLYLINE' || (e.type === 'INSERT' && num(e, 66) === 1)) {
        e.vertices = [];
        while (i < P.length && P[i][0] === 0 && P[i][1] !== 'SEQEND' && ['VERTEX', 'ATTRIB'].includes(P[i][1])) {
          const v = { type: P[i][1], g: [] }; i++;
          while (i < P.length && P[i][0] !== 0) v.g.push(P[i++]);
          if (v.type === 'VERTEX') e.vertices.push(v);
        }
        if (i < P.length && P[i][1] === 'SEQEND') { i++; while (i < P.length && P[i][0] !== 0) i++; }
      }
      list.push(e);
    }
    return list;
  };
  while (i < P.length) {
    if (!(P[i][0] === 0 && P[i][1] === 'SECTION')) { i++; continue; }
    const name = P[i + 1]?.[1]; i += 2;
    if (name === 'HEADER') {
      let v = null;
      while (i < P.length && !(P[i][0] === 0 && P[i][1] === 'ENDSEC')) {
        if (P[i][0] === 9) { v = P[i][1]; header[v] = []; } else if (v) header[v].push(P[i]);
        i++;
      }
    } else if (name === 'TABLES') {
      while (i < P.length && !(P[i][0] === 0 && P[i][1] === 'ENDSEC')) {
        if (P[i][0] === 0 && P[i][1] === 'LAYER') {
          const e = { g: [] }; i++;
          while (i < P.length && P[i][0] !== 0) e.g.push(P[i++]);
          if (str(e, 2)) layers.push({ name: str(e, 2), aci: num(e, 62, 7), flags: num(e, 70) });
        } else i++;
      }
    } else if (name === 'BLOCKS') {
      while (i < P.length && !(P[i][0] === 0 && P[i][1] === 'ENDSEC')) {
        if (P[i][0] === 0 && P[i][1] === 'BLOCK') {
          const b = { g: [] }; i++;
          while (i < P.length && P[i][0] !== 0) b.g.push(P[i++]);
          const ents = entityList(['ENDBLK', 'ENDSEC']);
          if (P[i]?.[1] === 'ENDBLK') { i++; while (i < P.length && P[i][0] !== 0) i++; }
          blocks.set(str(b, 2), { name: str(b, 2), bx: num(b, 10), by: num(b, 20), flags: num(b, 70), ents });
        } else i++;
      }
    } else if (name === 'ENTITIES') {
      entities.push(...entityList(['ENDSEC']));
    } else {
      while (i < P.length && !(P[i][0] === 0 && P[i][1] === 'ENDSEC')) i++;
    }
  }
  // Entities-only file (no SECTION, e.g. a hand-trimmed export): read the pairs as the ENTITIES section.
  if (!P.some((q) => q[0] === 0 && q[1] === 'SECTION')) { i = 0; entities.push(...entityList(['EOF'])); }
  return { header, layers, blocks, entities };
}

// 2D affine transform [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f.
const I = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
// Object coordinate system → world, as a 2D affine on the (x, y) plane at elevation z (DXF arbitrary axis algorithm;
// the world z of the result is dropped: a plan is read from above). Identity for the default extrusion (0, 0, 1).
export function ocsMatrix(nx = 0, ny = 0, nz = 1, z = 0) {
  const L = Math.hypot(nx, ny, nz);
  if (!(L > 1e-12) || !Number.isFinite(L)) return I;
  nx /= L; ny /= L; nz /= L;
  if (Math.abs(nx) < 1e-12 && Math.abs(ny) < 1e-12 && nz > 0) return I;
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const N = [nx, ny, nz];
  let ax = Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64 ? cross([0, 1, 0], N) : cross([0, 0, 1], N);
  const al = Math.hypot(...ax); ax = ax.map((v) => v / al);
  const ay = cross(N, ax);
  return [ax[0], ax[1], ay[0], ay[1], z * nx, z * ny];
}
const insertMatrix = (x, y, rot, sx, sy, bx, by) => {
  const r = rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  // translate(x, y) · rotate(rot) · scale(sx, sy) · translate(-bx, -by)
  return mul([c, s, -s, c, x, y], [sx, 0, 0, sy, -sx * bx, -sy * by]);
};

// Points of an arc (degrees, counter-clockwise from a0 to a1), chords of at most 7.5°.
function arcPts(cx, cy, r, a0, a1) {
  let sweep = ((a1 - a0) % 360 + 360) % 360; if (sweep < 1e-9) sweep = 360;
  const n = Math.max(2, Math.ceil(sweep / 7.5)), out = [];
  for (let k = 0; k <= n; k++) { const a = (a0 + sweep * k / n) * Math.PI / 180; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return out;
}
// Polyline vertex p1 → p2 with bulge b (tan of a quarter of the included angle, + = counter-clockwise): the points after p1.
// The arc as { cx, cy, r, a (angle at p1, rad), sw (signed sweep, rad) }; null for a straight segment.
export function bulgeArc(x1, y1, x2, y2, b) {
  if (!b || Math.abs(b) < 1e-9) return null;
  const th = 4 * Math.atan(b), c = Math.hypot(x2 - x1, y2 - y1);
  if (c < 1e-12) return null;
  const r = c / (2 * Math.sin(Math.abs(th) / 2)), mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  const h = r * Math.cos(Math.abs(th) / 2), ux = (x2 - x1) / c, uy = (y2 - y1) / c, side = b > 0 ? 1 : -1;
  // centre is to the left of p1→p2 for a counter-clockwise arc of less than 180°, to the right beyond
  const sgn = Math.abs(th) < Math.PI ? side : -side;
  const cx = mx - uy * h * sgn, cy = my + ux * h * sgn;
  return { cx, cy, r, a: Math.atan2(y1 - cy, x1 - cx), sw: th };
}
export function bulgePts(x1, y1, x2, y2, b) {
  const A = bulgeArc(x1, y1, x2, y2, b);
  if (!A) return [[x2, y2]];
  const n = Math.max(2, Math.ceil(Math.abs(A.sw) / (7.5 * Math.PI / 180))), out = [];
  for (let k = 1; k <= n; k++) { const a = A.a + A.sw * k / n; out.push([A.cx + A.r * Math.cos(a), A.cy + A.r * Math.sin(a)]); }
  out[out.length - 1] = [x2, y2];
  return out;
}

// Guess INSUNITS for a unitless drawing from its size (a flat is 4-40 m across). imperial ($MEASUREMENT 0): inches
// from 150 drawing units up (a 4 m room is 157 in), else feet.
export function guessUnits(span, imperial = false) {
  if (imperial) return span >= 150 || !(span > 0) ? 1 : 2;
  if (!(span > 0)) return 6;
  if (span >= 3000) return 4;
  if (span >= 300) return 5;
  return 6;
}

export function parseDXF(input, opts = {}) {
  const text = sniff(input);
  if (!text.trim()) throw new DxfError('empty', 'empty file');
  const { header, layers: lt, blocks, entities } = structure(pairs(text));
  if (!entities.length && !blocks.size && !/^\s*0\s*\r?\n\s*SECTION/.test(text.slice(0, 2000)) && !/\n\s*0\s*\r?\n\s*SECTION/.test(text.slice(0, 20000))) {
    throw new DxfError('notdxf', 'not a DXF file (no SECTION)');
  }
  const warnings = [], notes = [], arcs = [], xrefSeen = new Set();
  let paperN = 0;
  for (const b of blocks.values()) if (b.flags & 12) b.xref = true; // 4 = external reference, 8 = xref overlay
  const hv = (k, c) => { const p = header[k]?.find((x) => x[0] === c); return p ? +p[1] : null; };

  // raw (drawing-unit) geometry first; the unit scale is applied at the end, after a unitless file's size is known
  const segs = [], texts = [], dims = [], inserts = [], skipped = new Map();
  const lay = (e, parent) => { const l = str(e, 8, '0'); return l === '0' && parent ? parent : l; };
  const fin = Number.isFinite;
  let visits = 0, attemptedSegments = 0;
  const hatchCache = new WeakMap();
  const budget = () => {
    if (attemptedSegments + texts.length > MAX_SEGS || visits > MAX_VISITS) throw new DxfError('toobig', `the drawing explodes into more than ${MAX_SEGS} segments (blocks / MINSERT arrays nested in each other)`);
  };
  const seg = (m, p, q, layer, kind, ins, arc = -1) => {
    if (++attemptedSegments + texts.length > MAX_SEGS) budget();
    const [x1, y1] = apply(m, p[0], p[1]), [x2, y2] = apply(m, q[0], q[1]);
    if (!(fin(x1) && fin(y1) && fin(x2) && fin(y2))) return; // a NaN / Infinity coordinate: drop the segment
    if (x1 !== x2 || y1 !== y2) {
      const s = { x1, y1, x2, y2, layer, kind, ins };
      if (arc >= 0) s.arc = arc;
      segs.push(s); if (!(segs.length & 1023)) budget();
    }
  };
  const chain = (m, pts, closed, layer, kind, ins, arc = -1) => {
    for (let k = 1; k < pts.length; k++) seg(m, pts[k - 1], pts[k], layer, kind, ins, arc);
    if (closed && pts.length > 2) seg(m, pts[pts.length - 1], pts[0], layer, kind, ins, arc);
  };
  const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  // direction (degrees) of the angle a (degrees, in the source space) after the linear part of m: mirrors flip it
  const dirOf = (m, a) => { const r = a * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); return Math.atan2(m[1] * c + m[3] * s, m[0] * c + m[2] * s) * 180 / Math.PI; };
  // A circular arc (centre, radius, start angle a and signed sweep sw in radians, source space) seen through m: an id
  // into `arcs` as long as m keeps circles round (rotation, mirror, uniform scale), else -1 (it is an ellipse then).
  const arcRec = (m, a) => {
    if (!a || !(a.r > 0)) return -1;
    const sc = Math.hypot(m[0], m[1]), det = m[0] * m[3] - m[1] * m[2];
    if (!(sc > 0) || Math.abs(Math.hypot(m[2], m[3]) - sc) > 1e-6 * sc || Math.abs(m[0] * m[2] + m[1] * m[3]) > 1e-6 * sc * sc) return -1;
    const [cx, cy] = apply(m, a.cx, a.cy), a0 = dirOf(m, a.a * 180 / Math.PI) * Math.PI / 180, w = Math.abs(a.sw);
    if (![cx, cy, a0, w].every(fin) || !(w > 1e-9)) return -1;
    // after a mirror the sweep runs the other way: the counter-clockwise interval starts w earlier
    arcs.push({ cx, cy, r: a.r * sc, a0: (a.sw > 0) === (det > 0) ? a0 : a0 - w, sweep: Math.min(w, 2 * Math.PI), layer: curLayer, ins: curIns });
    return arcs.length - 1;
  };
  let curLayer = '0', curIns = -1; // the entity being emitted (arcRec reads them)
  // the entity's OCS (extrusion 210/220/230) at its elevation (38 for LWPOLYLINE, else the z of point 10)
  const ocsOf = (e, zc = 30) => {
    if (!e.g.some(([c]) => c === 210 || c === 220 || c === 230)) return I;
    return ocsMatrix(num(e, 210, 0), num(e, 220, 0), num(e, 230, 1), num(e, zc, 0) || 0);
  };

  function emit(e, m0, parent, ins, depth) {
    const t = e.type;
    let hatch = t === 'HATCH' ? hatchCache.get(e) : null;
    if (t === 'HATCH' && !hatch) {
      hatch = { paper: num(e, 67) === 1, layer: str(e, 8, '0'), ocs: ocsOf(e), data: null };
      hatchCache.set(e, hatch);
    }
    if (hatch ? hatch.paper : num(e, 67) === 1) { paperN++; return; } // paper space
    if (++visits > MAX_VISITS) budget();
    const layer = hatch ? (hatch.layer === '0' && parent ? parent : hatch.layer) : lay(e, parent);
    curLayer = layer; curIns = ins;
    // OCS entities: their points are mapped through the extrusion first (MTEXT, LINE, ELLIPSE, SPLINE, DIMENSION are WCS)
    const m = hatch ? mul(m0, hatch.ocs) : ['LWPOLYLINE', 'ARC', 'CIRCLE', 'INSERT', 'TEXT', 'SOLID', 'TRACE'].includes(t) ? mul(m0, ocsOf(e, t === 'LWPOLYLINE' ? 38 : 30))
      : t === 'POLYLINE' && !(num(e, 70) & 8) ? mul(m0, ocsOf(e)) : m0;
    // polyline vertices [[x, y, bulge]]: one chain per vertex pair so a bulge's chords carry their arc
    const poly = (vs, closed) => {
      const n = vs.length, last = closed ? n : n - 1;
      for (let k = 0; k < last; k++) {
        const a = vs[k], b = vs[(k + 1) % n];
        chain(m, [[a[0], a[1]], ...bulgePts(a[0], a[1], b[0], b[1], a[2])], false, layer, 'poly', ins, arcRec(m, bulgeArc(a[0], a[1], b[0], b[1], a[2])));
      }
    };
    if (t === 'LINE') seg(m, [num(e, 10), num(e, 20)], [num(e, 11), num(e, 21)], layer, 'line', ins);
    else if (t === 'HATCH') {
      const h = hatch.data || (hatch.data = hatchPaths(e));
      for (const edges of h.paths) for (const ed of edges) chain(m, ed.pts, false, layer, 'hatch', ins, arcRec(m, ed.arc));
      if (h.skipped) skipped.set('HATCH boundary', (skipped.get('HATCH boundary') || 0) + h.skipped);
    } else if (t === 'SOLID' || t === 'TRACE') { // filled quad (corners 3 and 4 are swapped in the file); a triangle repeats corner 3
      const P = [10, 11, 12, 13].map((c) => [num(e, c, NaN), num(e, c + 10, NaN)]);
      if (!e.g.some(([c]) => c === 13 || c === 23)) P[3] = P[2];
      if (!P.every((point) => point.every(Number.isFinite))) {
        skipped.set(t, (skipped.get(t) || 0) + 1);
        return;
      }
      chain(m, [P[0], P[1], P[3], P[2]], true, layer, 'hatch', ins);
    } else if (t === 'LWPOLYLINE') {
      const vs = [];
      for (const [c, v] of e.g) { if (c === 10) vs.push([+v, 0, 0]); else if (c === 20 && vs.length) vs[vs.length - 1][1] = +v; else if (c === 42 && vs.length) vs[vs.length - 1][2] = +v; }
      poly(vs, (num(e, 70) & 1) === 1);
    } else if (t === 'POLYLINE') {
      const f = num(e, 70);
      if (f & (16 | 64)) { skipped.set('3D mesh', (skipped.get('3D mesh') || 0) + 1); return; }
      poly((e.vertices || []).filter((v) => !(num(v, 70) & 16)).map((v) => [num(v, 10), num(v, 20), num(v, 42)]), (f & 1) === 1);
    } else if (t === 'ARC') {
      const cx = num(e, 10), cy = num(e, 20), r = num(e, 40), a0 = num(e, 50), a1 = num(e, 51);
      let sw = ((a1 - a0) % 360 + 360) % 360; if (sw < 1e-9) sw = 360;
      chain(m, arcPts(cx, cy, r, a0, a1), false, layer, 'arc', ins, arcRec(m, { cx, cy, r, a: a0 * Math.PI / 180, sw: sw * Math.PI / 180 }));
    }
    else if (t === 'CIRCLE') chain(m, arcPts(num(e, 10), num(e, 20), num(e, 40), 0, 360), false, layer, 'circle', ins);
    else if (t === 'ELLIPSE') {
      const cx = num(e, 10), cy = num(e, 20), mx = num(e, 11), my = num(e, 21), mz = num(e, 31), ratio = num(e, 40, 1);
      // minor axis = extrusion × major axis (× ratio); (0, 0, 1) gives (-my, mx)
      let N = [num(e, 210, 0), num(e, 220, 0), num(e, 230, 1)]; const nl = Math.hypot(...N); N = nl > 1e-12 ? N.map((v) => v / nl) : [0, 0, 1];
      const vx = N[1] * mz - N[2] * my, vy = N[2] * mx - N[0] * mz;
      let a0 = num(e, 41, 0), a1 = num(e, 42, Math.PI * 2); if (a1 <= a0) a1 += Math.PI * 2;
      if (!(a1 - a0 <= Math.PI * 2 + 1e-9)) a1 = a0 + Math.PI * 2; // also NaN: one full turn at most
      const n = Math.max(4, Math.ceil((a1 - a0) / (7.5 * Math.PI / 180))), pts = [];
      for (let k = 0; k <= n; k++) { const a = a0 + (a1 - a0) * k / n, c = Math.cos(a), s = Math.sin(a) * ratio; pts.push([cx + mx * c + vx * s, cy + my * c + vy * s]); }
      chain(m, pts, false, layer, 'curve', ins);
    } else if (t === 'SPLINE') {
      // shortcut: the fit points (else the control polygon) as straight segments; fine for plan symbols, crude for curved walls
      const fit = [], ctl = [];
      for (const [c, v] of e.g) {
        if (c === 11) fit.push([+v, 0]); else if (c === 21 && fit.length) fit[fit.length - 1][1] = +v;
        else if (c === 10) ctl.push([+v, 0]); else if (c === 20 && ctl.length) ctl[ctl.length - 1][1] = +v;
      }
      chain(m, fit.length > 1 ? fit : ctl, (num(e, 70) & 1) === 1, layer, 'curve', ins);
    } else if (t === 'TEXT' || t === 'MTEXT') {
      const raw = t === 'MTEXT' ? e.g.filter(([c]) => c === 3).map(([, v]) => v).join('') + str(e, 1) : str(e, 1);
      const s = cleanText(raw);
      if (!s) return;
      // TEXT with an alignment uses the second point (11/21)
      const aligned = t === 'TEXT' && (num(e, 72) || num(e, 73)) && e.g.some(([c]) => c === 11);
      const [x, y] = apply(m, aligned ? num(e, 11) : num(e, 10), aligned ? num(e, 21) : num(e, 20));
      if (!fin(x) || !fin(y)) return;
      // MTEXT: 11/21 is a world direction; else 50 is the angle in the OCS (TEXT) / the extrusion's plane (MTEXT)
      const rot = t === 'MTEXT' && e.g.some(([c]) => c === 11) ? dirOf(m, Math.atan2(num(e, 21), num(e, 11)) * 180 / Math.PI)
        : dirOf(t === 'MTEXT' ? mul(m, ocsOf(e)) : m, num(e, 50)); // dirOf reads only the linear part
      const h = num(e, 40, 1) * scaleOf(m);
      texts.push({ x, y, h: fin(h) ? h : 0, rot: fin(rot) ? rot : 0, text: s, layer, ins, ...(m[0] * m[3] < m[1] * m[2] ? { mirrored: true } : {}) });
      if (!(texts.length & 1023)) budget();
    } else if (t === 'DIMENSION') {
      const [x1, y1] = apply(m, num(e, 13), num(e, 23)), [x2, y2] = apply(m, num(e, 14), num(e, 24));
      if (![x1, y1, x2, y2].every(fin)) return;
      const value = num(e, 42, NaN), over = cleanText(str(e, 1));
      dims.push({ x1, y1, x2, y2, value: Number.isFinite(value) ? value * scaleOf(m) : Math.hypot(x2 - x1, y2 - y1), text: over && over !== '<>' ? over.replace('<>', '').trim() || over : '', layer });
    } else if (t === 'INSERT') {
      const b = blocks.get(str(e, 2));
      if (b?.xref && !xrefSeen.has(b.name)) { xrefSeen.add(b.name); notes.push({ code: 'xref', name: b.name }); }
      if (!b) { notes.push({ code: 'missing-block', name: str(e, 2) }); warnings.push(`block "${str(e, 2)}" is missing`); return; }
      if (depth > 12) { warnings.push(`blocks nested more than 12 deep ("${b.name}")`); return; }
      const cols = Math.max(1, num(e, 70, 1)), rows = Math.max(1, num(e, 71, 1)), dc = num(e, 44), dr = num(e, 45);
      const sx = num(e, 41, 1) || 1, sy = num(e, 42, 1) || 1, rot = num(e, 50);
      for (let r = 0; r < Math.min(rows, 100); r++) for (let c = 0; c < Math.min(cols, 100); c++) {
        // MINSERT grid steps run along the rotated block axes
        const a = rot * Math.PI / 180, ox = c * dc * Math.cos(a) - r * dr * Math.sin(a), oy = c * dc * Math.sin(a) + r * dr * Math.cos(a);
        const mm = mul(m, insertMatrix(num(e, 10) + ox, num(e, 20) + oy, rot, sx, sy, b.bx, b.by));
        let k = ins;
        if (depth === 0) {
          const [x, y] = apply(m, num(e, 10) + ox, num(e, 20) + oy);
          if (!fin(x) || !fin(y)) continue;
          const flip = m[0] * m[3] - m[1] * m[2] < 0; // mirrored by its extrusion
          k = inserts.push({ name: b.name, layer, x, y, rot: fin(rot) ? dirOf(m, rot) : 0, sx: flip ? -sx : sx, sy }) - 1;
        }
        for (const be of b.ents) emit(be, mm, layer, k, depth + 1);
      }
    } else if (!['POINT', 'HATCH', 'SOLID', 'VIEWPORT', 'ATTRIB', 'ATTDEF', 'SEQEND', 'IMAGE', 'WIPEOUT', 'LEADER', 'MLEADER'].includes(t)) {
      skipped.set(t, (skipped.get(t) || 0) + 1);
    }
  }
  for (const e of entities) emit(e, I, null, -1, 0);
  budget();
  for (const [type, n] of skipped) {
    warnings.push(`${n} × ${type} skipped`);
    notes.push({ code: 'skipped', type, n });
  }
  if (paperN) notes.push({ code: 'paper', n: paperN });

  // ---- units ----
  const bb = (list) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of list) { x0 = Math.min(x0, s.x1, s.x2); y0 = Math.min(y0, s.y1, s.y2); x1 = Math.max(x1, s.x1, s.x2); y1 = Math.max(y1, s.y1, s.y2); }
    return x0 <= x1 ? [x0, y0, x1, y1] : null;
  };
  const rb = bb(segs);
  let code = hv('$INSUNITS', 70), source = 'header';
  if (opts.units && UNITS[opts.units]) { code = opts.units; source = 'user'; }
  else if (!UNITS[code]) {
    code = guessUnits(rb ? Math.max(rb[2] - rb[0], rb[3] - rb[1]) : 0, hv('$MEASUREMENT', 70) === 0);
    source = 'guess';
  }
  const [uname, k] = UNITS[code];
  for (const s of segs) { s.x1 *= k; s.y1 *= k; s.x2 *= k; s.y2 *= k; }
  for (const arc of arcs) { arc.cx *= k; arc.cy *= k; arc.r *= k; }
  for (const t of texts) { t.x *= k; t.y *= k; t.h *= k; }
  for (const d of dims) { d.x1 *= k; d.y1 *= k; d.x2 *= k; d.y2 *= k; d.value *= k; }
  for (const n of inserts) { n.x *= k; n.y *= k; }

  // ---- layers: table entries plus any layer only used by entities; colour, off (negative colour) / frozen (flag 1) ----
  const count = new Map();
  for (const s of segs) count.set(s.layer, (count.get(s.layer) || 0) + 1);
  for (const t of texts) count.set(t.layer, (count.get(t.layer) || 0) + 1);
  const layers = lt.map((l) => ({ name: l.name, color: aciColor(l.aci), off: l.aci < 0, frozen: (l.flags & 1) === 1, n: count.get(l.name) || 0 }));
  for (const name of count.keys()) if (!layers.some((l) => l.name === name)) layers.push({ name, color: '#000000', off: false, frozen: false, n: count.get(name) });

  return { units: { code, name: uname, toM: k, source }, layers, segments: segs, texts, dims, inserts, bbox: bb(segs), warnings, notes, arcs };
}
