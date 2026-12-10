// ASCII DXF reader for floor plans (pure, tested in Node: tests/dxf.test.mjs). Reads what architectural plans use:
// HEADER $INSUNITS / $MEASUREMENT / $DWGCODEPAGE, the LAYER table, LINE, LWPOLYLINE, POLYLINE (+VERTEX), ARC, CIRCLE,
// ELLIPSE, SPLINE (control polygon), straight HATCH boundary paths, INSERT of BLOCKs (translation, rotation, scale, nested, MINSERT grids), TEXT,
// MTEXT and DIMENSION (measured value). Everything comes out as straight segments in metres (arcs as short chords),
// with the layer it is drawn on. Binary DXF and DWG are detected and refused with a code (the UI explains them).
//
// parseDXF(input, { units? }) → { units, layers, segments, texts, dims, inserts, bbox, warnings }
//   input: string | ArrayBuffer | Uint8Array.  units: INSUNITS code to use instead of the file's (or its guess).
//   units    = { code, name, toM, source: 'header' | 'guess' | 'user' }
//   layers   = [{ name, color: '#rrggbb', off, frozen, n }]   n = segments + texts on it (model space)
//   segments = [{ x1, y1, x2, y2, layer, kind: 'line'|'poly'|'arc'|'circle'|'curve'|'hatch', ins }]   ins = index into inserts or -1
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
    out.push([code, lines[i + 1].replace(/\s+$/, '')]);
  }
  return out;
}

// Entity = { type, g: [[code, value], …] } with helpers.
const num = (e, c, d = 0) => { const p = e.g.find((x) => x[0] === c); return p ? +p[1] : d; };
const str = (e, c, d = '') => { const p = e.g.find((x) => x[0] === c); return p ? p[1] : d; };

// Only closed straight paths are usable as wall faces. Skip an entire unsupported or malformed path, never a
// partial boundary; HATCH edge paths use 72=1 for lines, while polyline paths use 92 bit 2 and vertices 10/20.
function hatchPaths(e) {
  const g = e.g, start = g.findIndex(([c]) => c === 91), paths = [], count = start < 0 ? 0 : +g[start][1];
  const number = (v) => String(v).trim() === '' ? NaN : +v;
  let skipped = 0, pos = start + 1;
  if (start < 0 || !Number.isInteger(count) || count < 0 || count > MAX_SEGS) return { paths, skipped: 1 };
  for (let p = 0; p < count; p++) {
    while (pos < g.length && g[pos][0] !== 92 && g[pos][0] !== 75) pos++;
    if (pos >= g.length || g[pos][0] !== 92) { skipped += count - p; break; }
    const flags = number(g[pos++][1]), begin = pos;
    while (pos < g.length && g[pos][0] !== 92 && g[pos][0] !== 75) pos++;
    const part = g.slice(begin, pos), value = (code) => { const v = part.find(([c]) => c === code); return v ? number(v[1]) : NaN; };
    const n = value(93); let pts = null;
    if (Number.isInteger(n) && n >= 3 && n <= MAX_SEGS && Number.isInteger(flags)) {
      if (flags & 2) {
        const verts = [];
        for (const [c, v] of part) {
          if (c === 10) verts.push([number(v), NaN, 0]);
          else if (c === 20 && verts.length) verts.at(-1)[1] = number(v);
          else if (c === 42 && verts.length) verts.at(-1)[2] = number(v);
        }
        if (value(73) === 1 && verts.length === n && verts.every((v) => v.every(Number.isFinite) && Math.abs(v[2]) < 1e-12)) pts = verts.map(([x, y]) => [x, y]);
      } else {
        const edges = []; let edge = null;
        for (const [c, v] of part) {
          if (c === 72) { edge = { type: number(v), p: [NaN, NaN], q: [NaN, NaN] }; edges.push(edge); }
          else if (edge && c === 10) edge.p[0] = number(v);
          else if (edge && c === 20) edge.p[1] = number(v);
          else if (edge && c === 11) edge.q[0] = number(v);
          else if (edge && c === 21) edge.q[1] = number(v);
        }
        const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;
        if (edges.length === n && edges.every((v, i) => v.type === 1 && [...v.p, ...v.q].every(Number.isFinite) && near(v.q, edges[(i + 1) % n].p))) pts = edges.map((v) => v.p);
      }
    }
    if (pts) {
      const [x0, y0] = pts[0]; let area = 0, extent = 0;
      for (let i = 0; i < pts.length; i++) {
        const [x, y] = pts[i], [u, v] = pts[(i + 1) % pts.length];
        area += (x - x0) * (v - y0) - (u - x0) * (y - y0);
        extent = Math.max(extent, Math.abs(x - x0), Math.abs(y - y0));
      }
      if (!Number.isFinite(area) || Math.abs(area) <= 1e-12 * extent * extent) pts = null;
    }
    if (pts) paths.push(pts); else skipped++;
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
export function bulgePts(x1, y1, x2, y2, b) {
  if (!b || Math.abs(b) < 1e-9) return [[x2, y2]];
  const th = 4 * Math.atan(b), c = Math.hypot(x2 - x1, y2 - y1);
  if (c < 1e-12) return [[x2, y2]];
  const r = c / (2 * Math.sin(Math.abs(th) / 2)), mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  const h = r * Math.cos(Math.abs(th) / 2), ux = (x2 - x1) / c, uy = (y2 - y1) / c, side = b > 0 ? 1 : -1;
  // centre is to the left of p1→p2 for a counter-clockwise arc of less than 180°, to the right beyond
  const sgn = Math.abs(th) < Math.PI ? side : -side;
  const cx = mx - uy * h * sgn, cy = my + ux * h * sgn;
  const a1 = Math.atan2(y1 - cy, x1 - cx), n = Math.max(2, Math.ceil(Math.abs(th) / (7.5 * Math.PI / 180))), out = [];
  for (let k = 1; k <= n; k++) { const a = a1 + th * k / n; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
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
  if (!/^\s*0\s*\r?\n\s*SECTION/.test(text.slice(0, 2000)) && !/\n\s*0\s*\r?\n\s*SECTION/.test(text.slice(0, 20000))) {
    if (!text.trim()) throw new DxfError('empty', 'empty file');
    throw new DxfError('notdxf', 'not a DXF file (no SECTION)');
  }
  const { header, layers: lt, blocks, entities } = structure(pairs(text));
  const warnings = [];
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
  const seg = (m, p, q, layer, kind, ins) => {
    if (++attemptedSegments + texts.length > MAX_SEGS) budget();
    const [x1, y1] = apply(m, p[0], p[1]), [x2, y2] = apply(m, q[0], q[1]);
    if (!(fin(x1) && fin(y1) && fin(x2) && fin(y2))) return; // a NaN / Infinity coordinate: drop the segment
    if (x1 !== x2 || y1 !== y2) { segs.push({ x1, y1, x2, y2, layer, kind, ins }); if (!(segs.length & 1023)) budget(); }
  };
  const chain = (m, pts, closed, layer, kind, ins) => {
    for (let k = 1; k < pts.length; k++) seg(m, pts[k - 1], pts[k], layer, kind, ins);
    if (closed && pts.length > 2) seg(m, pts[pts.length - 1], pts[0], layer, kind, ins);
  };
  const polyPts = (vs, closed) => { // vs = [[x, y, bulge]]
    const out = vs.length ? [[vs[0][0], vs[0][1]]] : [];
    const n = vs.length, last = closed ? n : n - 1;
    for (let k = 0; k < last; k++) { const a = vs[k], b = vs[(k + 1) % n]; out.push(...bulgePts(a[0], a[1], b[0], b[1], a[2])); }
    return out;
  };
  const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  // direction (degrees) of the angle a (degrees, in the source space) after the linear part of m: mirrors flip it
  const dirOf = (m, a) => { const r = a * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); return Math.atan2(m[1] * c + m[3] * s, m[0] * c + m[2] * s) * 180 / Math.PI; };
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
    if (hatch ? hatch.paper : num(e, 67) === 1) return; // paper space
    if (++visits > MAX_VISITS) budget();
    const layer = hatch ? (hatch.layer === '0' && parent ? parent : hatch.layer) : lay(e, parent);
    // OCS entities: their points are mapped through the extrusion first (MTEXT, LINE, ELLIPSE, SPLINE, DIMENSION are WCS)
    const m = hatch ? mul(m0, hatch.ocs) : ['LWPOLYLINE', 'ARC', 'CIRCLE', 'INSERT', 'TEXT'].includes(t) ? mul(m0, ocsOf(e, t === 'LWPOLYLINE' ? 38 : 30))
      : t === 'POLYLINE' && !(num(e, 70) & 8) ? mul(m0, ocsOf(e)) : m0;
    if (t === 'LINE') seg(m, [num(e, 10), num(e, 20)], [num(e, 11), num(e, 21)], layer, 'line', ins);
    else if (t === 'HATCH') {
      const h = hatch.data || (hatch.data = hatchPaths(e));
      for (const pts of h.paths) chain(m, pts, true, layer, 'hatch', ins);
      if (h.skipped) skipped.set('HATCH boundary', (skipped.get('HATCH boundary') || 0) + h.skipped);
    } else if (t === 'LWPOLYLINE') {
      const vs = [];
      for (const [c, v] of e.g) { if (c === 10) vs.push([+v, 0, 0]); else if (c === 20 && vs.length) vs[vs.length - 1][1] = +v; else if (c === 42 && vs.length) vs[vs.length - 1][2] = +v; }
      const closed = (num(e, 70) & 1) === 1;
      chain(m, polyPts(vs, closed), false, layer, 'poly', ins);
    } else if (t === 'POLYLINE') {
      const f = num(e, 70);
      if (f & (16 | 64)) { skipped.set('3D mesh', (skipped.get('3D mesh') || 0) + 1); return; }
      const vs = (e.vertices || []).filter((v) => !(num(v, 70) & 16)).map((v) => [num(v, 10), num(v, 20), num(v, 42)]);
      chain(m, polyPts(vs, (f & 1) === 1), false, layer, 'poly', ins);
    } else if (t === 'ARC') chain(m, arcPts(num(e, 10), num(e, 20), num(e, 40), num(e, 50), num(e, 51)), false, layer, 'arc', ins);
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
      texts.push({ x, y, h: fin(h) ? h : 0, rot: fin(rot) ? rot : 0, text: s, layer, ins });
      if (!(texts.length & 1023)) budget();
    } else if (t === 'DIMENSION') {
      const [x1, y1] = apply(m, num(e, 13), num(e, 23)), [x2, y2] = apply(m, num(e, 14), num(e, 24));
      if (![x1, y1, x2, y2].every(fin)) return;
      const value = num(e, 42, NaN), over = cleanText(str(e, 1));
      dims.push({ x1, y1, x2, y2, value: Number.isFinite(value) ? value * scaleOf(m) : Math.hypot(x2 - x1, y2 - y1), text: over && over !== '<>' ? over.replace('<>', '').trim() || over : '', layer });
    } else if (t === 'INSERT') {
      const b = blocks.get(str(e, 2));
      if (!b) { warnings.push(`block "${str(e, 2)}" is missing`); return; }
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
    } else if (!['POINT', 'HATCH', 'SOLID', 'VIEWPORT', 'ATTRIB', 'ATTDEF', 'SEQEND', 'IMAGE', 'WIPEOUT', 'LEADER', 'MLEADER', '3DFACE', 'REGION'].includes(t)) {
      skipped.set(t, (skipped.get(t) || 0) + 1);
    }
  }
  for (const e of entities) emit(e, I, null, -1, 0);
  budget();
  for (const [t, n] of skipped) warnings.push(`${n} × ${t} skipped`);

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
  for (const t of texts) { t.x *= k; t.y *= k; t.h *= k; }
  for (const d of dims) { d.x1 *= k; d.y1 *= k; d.x2 *= k; d.y2 *= k; d.value *= k; }
  for (const n of inserts) { n.x *= k; n.y *= k; }

  // ---- layers: table entries plus any layer only used by entities; colour, off (negative colour) / frozen (flag 1) ----
  const count = new Map();
  for (const s of segs) count.set(s.layer, (count.get(s.layer) || 0) + 1);
  for (const t of texts) count.set(t.layer, (count.get(t.layer) || 0) + 1);
  const layers = lt.map((l) => ({ name: l.name, color: aciColor(l.aci), off: l.aci < 0, frozen: (l.flags & 1) === 1, n: count.get(l.name) || 0 }));
  for (const name of count.keys()) if (!layers.some((l) => l.name === name)) layers.push({ name, color: '#000000', off: false, frozen: false, n: count.get(name) });

  return { units: { code, name: uname, toM: k, source }, layers, segments: segs, texts, dims, inserts, bbox: bb(segs), warnings };
}
