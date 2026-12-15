// DXF drawing → Homeplot plan (pure, deterministic, tested in Node: tests/dxf-plan.test.mjs).
// Input: parseDXF() output (dxf.js) and the layers the user marked as walls / doors / windows.
//   1. Wall-layer segments are merged into straight lines (same direction within 0.35°, wrapping at 180°, same offset
//      within 3 mm).
//   2. Parallel lines 5-60 cm apart that overlap pair up (pairLines: a DP per stretch between line ends, kept consistent
//      with the neighbouring stretches); each pair's run is a wall piece (centre line + thickness). A piece shorter than
//      it is thick, or inside a wall already found, is dropped (door jambs, wall ends). After joining (3), a wall inside a
//      thicker one is dropped (glass / sill lines paired in a window gap, a niche back).
//   3. Collinear pieces of the same thickness join across gaps: up to 45 cm (a wall abutting from one side) silently,
//      up to 3.5 m with an opening in the gap: a door (door-layer / door-block geometry or an arc in the gap), a window
//      (window geometry, or wall-layer lines inside the wall's body), else a passage (P, up to 2.5 m). Door / window blocks over a continuous wall become openings
//      too (insert geometry projected on the wall it sits on).
//   4. Wall ends snap to the centre line of the wall they run into (L corners and T joints close; plan.js fills them).
//   5. Rooms: the centre lines rasterised on a 2 cm grid, flood fill from outside, every closed region of 1 m² or more
//      traced and simplified; named after the drawing's text inside it. The widest door on an outside wall = entrance.
//   6. Origin = centre of the walls' box. faceWalls are emitted from centre line + thickness (body on the left).
// extractPlan(dxf, { walls, doors, windows, name, wallH }) → { plan, stats, lines, pieces }

import { cleanName } from './projects.js';

export const WALL_RE = /duvar|wall|^a-?wal|perde|beton|mur\b|wand/i;
export const DOOR_RE = /kap[ıi]|door|^a-?door|t[üu]r\b|porte/i;
export const WINDOW_RE = /pencere|window|glaz|fenster|^a-?win|^cam\b|doğrama|dograma/i;

const MIN_T = 0.05, MAX_T = 0.6, JOIN = 0.45, MAX_GAP = 3.5, MAX_PASS = 2.5;
const ANG = 0.006; // rad
const ABSORB_T = 0.4; // a pair may enclose other lines (insulation, glass, a sill) only up to this thickness

// ---------- straight lines from segments ----------
// Groups segments by direction (cluster), then by offset, and merges overlapping / touching ones.
// line = { k: cluster, ux, uy, c (offset along the left normal), s0, s1 (along u) }
export function mergeLines(segs) {
  const items = [];
  for (const s of segs) {
    const L = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    if (L < 0.01) continue;
    let a = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
    a = ((a % Math.PI) + Math.PI) % Math.PI; // [0, π)
    items.push({ a, s });
  }
  items.sort((p, q) => p.a - q.a);
  const clusters = [];
  for (const it of items) {
    const c = clusters[clusters.length - 1];
    if (c && it.a - c.last < ANG) { c.items.push(it); c.last = it.a; } else clusters.push({ items: [it], last: it.a });
  }
  // directions wrap at π: a cluster ending just below π continues the first one (lines at -0.2° and +0.1° are parallel)
  if (clusters.length > 1 && clusters[0].items[0].a + Math.PI - clusters[clusters.length - 1].last < ANG) {
    const tail = clusters.pop();
    clusters[0].items.unshift(...tail.items.map((it) => ({ a: it.a - Math.PI, s: it.s })));
  }
  const lines = [];
  clusters.forEach((cl, k) => {
    // cluster direction: length-weighted mean angle
    let sw = 0, sa = 0;
    for (const { a, s } of cl.items) { const L = Math.hypot(s.x2 - s.x1, s.y2 - s.y1); sw += L; sa += a * L; }
    const ang = sa / sw, ux = Math.cos(ang), uy = Math.sin(ang), nx = -uy, ny = ux;
    const rows = cl.items.map(({ s }) => {
      const p = s.x1 * ux + s.y1 * uy, q = s.x2 * ux + s.y2 * uy;
      return { c: ((s.x1 + s.x2) / 2) * nx + ((s.y1 + s.y2) / 2) * ny, s0: Math.min(p, q), s1: Math.max(p, q) };
    }).sort((p, q) => p.c - q.c || p.s0 - q.s0);
    const groups = [];
    for (const r of rows) {
      const g = groups[groups.length - 1];
      if (g && r.c - g.lastC < 0.003) { g.rows.push(r); g.lastC = r.c; } else groups.push({ rows: [r], lastC: r.c });
    }
    for (const g of groups) {
      const c = g.rows.reduce((t, r) => t + r.c * (r.s1 - r.s0), 0) / Math.max(1e-9, g.rows.reduce((t, r) => t + (r.s1 - r.s0), 0)) || g.rows[0].c;
      const rs = g.rows.slice().sort((p, q) => p.s0 - q.s0);
      let cur = null;
      for (const r of rs) {
        if (cur && r.s0 <= cur.s1 + 0.005) cur.s1 = Math.max(cur.s1, r.s1);
        else { if (cur) lines.push(cur); cur = { k, ux, uy, c, s0: r.s0, s1: r.s1 }; }
      }
      if (cur) lines.push(cur);
    }
  });
  return lines;
}

// point in a piece's body (centre line along u at offset c, s0..s1, thickness t)
const inPiece = (p, x, y, tol = 0) => {
  const s = x * p.ux + y * p.uy, q = -x * p.uy + y * p.ux;
  return s > p.s0 - tol && s < p.s1 + tol && Math.abs(q - p.c) < p.t / 2 + tol;
};
const pt = (p, s, c = p.c) => [p.ux * s - p.uy * c, p.uy * s + p.ux * c];

// ---------- wall pieces from parallel line pairs ----------
// Per direction, lines that can interact (within MAX_T of each other and overlapping along) form a component. Its
// length is cut into elementary intervals (between any two line ends); in each one the lines present are paired by a
// small DP: as many pairs as possible, then as few lines left alone as possible (a pair up to 40 cm thick may enclose
// lines: insulation, glass, a sill), then the thinnest in total (= nearest first); pairs never overlap across.
// Then consistency: a pair that runs on next door and whose two lines carry on through this interval replaces the
// local pairing when its run is longer, so a short extra line near or inside a wall (niche back, sill line, window
// glass drawn on the wall layer) is a detail, not a reason to split or thin the wall. Lines between a pair's faces
// are absorbed. Runs of the same pair become pieces.
const sameIv = (a, b) => Math.abs(a - b) < 1e-4;
function pairDP(act, fixed) {
  // act: lines sorted by c; fixed: pairs [A, B] that must stay. Lines of a fixed pair or between its faces are taken.
  const m = act.length, taken = new Uint8Array(m), pos = new Map(act.map((l, i) => [l, i]));
  for (const [A, B] of fixed) for (let i = pos.get(A); i <= pos.get(B); i++) taken[i] = 1;
  const best = new Array(m + 1); best[m] = { n: 0, u: 0, d: 0, pick: null };
  for (let i = m - 1; i >= 0; i--) {
    let b = { n: best[i + 1].n, u: best[i + 1].u + (taken[i] ? 0 : 1), d: best[i + 1].d, pick: null };
    if (!taken[i]) for (let j = i + 1; j < m && !taken[j]; j++) {
      const d = act[j].c - act[i].c;
      if (d > MAX_T + 1e-9 || (j > i + 1 && d > ABSORB_T + 1e-9)) break;
      if (d < MIN_T - 1e-9) continue;
      const n = best[j + 1].n + 1, u = best[j + 1].u, dd = best[j + 1].d + d;
      if (n > b.n || (n === b.n && (u < b.u || (u === b.u && dd < b.d - 1e-9)))) b = { n, u, d: dd, pick: j };
    }
    best[i] = b;
  }
  const out = fixed.slice();
  for (let i = 0; i < m;) { const j = best[i].pick; if (j == null) i++; else { out.push([act[i], act[j]]); i = j + 1; } }
  return out.sort((p, q) => p[0].c - q[0].c);
}
function pairComponent(ls) {
  const xs = [];
  for (const l of ls) xs.push(l.s0, l.s1);
  xs.sort((a, b) => a - b);
  const cut = xs.filter((x, i) => i === 0 || !sameIv(x, xs[i - 1]));
  const iv = [];
  for (let j = 0; j + 1 < cut.length; j++) {
    const a = cut[j], b = cut[j + 1], mid = (a + b) / 2;
    iv.push({ a, b, len: b - a, act: ls.filter((l) => l.s0 <= mid && l.s1 >= mid) });
  }
  for (const v of iv) v.P = v.act.length > 1 ? pairDP(v.act, []) : [];
  const key = (p) => p[0].i + ',' + p[1].i, has = (v, k) => v.P.some((p) => key(p) === k);
  const run = (k, j, dir) => { let t = 0; for (let q = j; q >= 0 && q < iv.length && has(iv[q], k); q += dir) t += iv[q].len; return t; };
  for (let pass = 0, changed = true; changed && pass < 8; pass++) {
    changed = false;
    for (let j = 0; j < iv.length; j++) {
      const v = iv[j];
      for (const n of [j - 1, j + 1]) {
        if (n < 0 || n >= iv.length) continue;
        for (const q of iv[n].P) {
          const k = key(q);
          if (has(v, k) || !v.act.includes(q[0]) || !v.act.includes(q[1])) continue;
          const R = run(k, n, n - j);
          const conf = v.P.filter((p) => p[0] === q[0] || p[1] === q[1] || p[0] === q[1] || p[1] === q[0] || (p[0].c < q[1].c && p[1].c > q[0].c));
          const C = Math.max(0, ...conf.map((p) => run(key(p), j - 1, -1) + v.len + run(key(p), j + 1, 1)));
          if (R > C + 1e-9) { v.P = pairDP(v.act, [...v.P.filter((p) => !conf.includes(p)), q]); changed = true; }
        }
      }
    }
  }
  const out = [];
  for (let j = 0; j < iv.length; j++) for (const p of iv[j].P) {
    const k = key(p);
    if (j > 0 && has(iv[j - 1], k) && sameIv(iv[j - 1].b, iv[j].a)) continue; // not the start of its run
    let e = j; while (e + 1 < iv.length && has(iv[e + 1], k) && sameIv(iv[e].b, iv[e + 1].a)) e++;
    const [A, B] = p;
    out.push({ k: A.k, ux: A.ux, uy: A.uy, c: (A.c + B.c) / 2, t: B.c - A.c, s0: iv[j].a, s1: iv[e].b });
  }
  return out;
}
export function pairLines(lines) {
  const byK = new Map();
  lines.forEach((l, i) => { l.i = i; (byK.get(l.k) || byK.set(l.k, []).get(l.k)).push(l); });
  const raw = [];
  for (const ls of byK.values()) {
    ls.sort((p, q) => p.c - q.c || p.s0 - q.s0 || p.i - q.i);
    const up = ls.map((_, i) => i), find = (i) => (up[i] === i ? i : (up[i] = find(up[i])));
    for (let a = 0; a < ls.length; a++) for (let b = a + 1; b < ls.length && ls[b].c - ls[a].c <= MAX_T + 1e-9; b++) {
      if (Math.min(ls[a].s1, ls[b].s1) - Math.max(ls[a].s0, ls[b].s0) > 1e-6) up[find(b)] = find(a);
    }
    const comps = new Map();
    ls.forEach((l, i) => { const r = find(i); (comps.get(r) || comps.set(r, []).get(r)).push(l); });
    for (const comp of comps.values()) if (comp.length > 1) raw.push(...pairComponent(comp));
  }
  // shorter than thick: door jambs, the ends of rectangle walls; a piece whose middle is inside one already kept: dropped
  raw.sort((p, q) => p.t - q.t || (q.s1 - q.s0) - (p.s1 - p.s0) || p.k - q.k || p.c - q.c || p.s0 - q.s0);
  const pieces = [];
  for (const p of raw) {
    if (p.s1 - p.s0 < Math.max(0.05, p.t)) continue;
    const [mx, my] = pt(p, (p.s0 + p.s1) / 2);
    if (pieces.some((o) => inPiece(o, mx, my, -0.005))) continue;
    pieces.push(p);
  }
  return pieces;
}

// ---------- layer roles ----------
// Paired wall length per layer (m): how wall-like its geometry is.
export function wallScore(segs) {
  return pairLines(mergeLines(segs)).reduce((t, p) => t + (p.s1 - p.s0), 0);
}
// Which layers are walls / doors / windows: by name, else walls by geometry (the layer with the most paired length).
export function guessRoles(dxf) {
  const used = dxf.layers.filter((l) => l.n > 0);
  const walls = used.filter((l) => WALL_RE.test(l.name) && !DOOR_RE.test(l.name) && !WINDOW_RE.test(l.name)).map((l) => l.name);
  const doors = used.filter((l) => DOOR_RE.test(l.name)).map((l) => l.name);
  const windows = used.filter((l) => WINDOW_RE.test(l.name) && !DOOR_RE.test(l.name)).map((l) => l.name);
  // block names: a door block on layer 0 / a general layer marks its layer when nothing else does
  for (const ins of dxf.inserts) {
    if (!doors.length && DOOR_RE.test(ins.name) && !walls.includes(ins.layer) && !doors.includes(ins.layer)) doors.push(ins.layer);
  }
  for (const ins of dxf.inserts) {
    if (!windows.length && WINDOW_RE.test(ins.name) && !walls.includes(ins.layer) && !doors.includes(ins.layer) && !windows.includes(ins.layer)) windows.push(ins.layer);
  }
  let by = 'name';
  if (!walls.length) {
    by = 'geometry';
    const byLayer = new Map();
    for (const s of dxf.segments) if (s.ins < 0 && (s.kind === 'line' || s.kind === 'poly')) (byLayer.get(s.layer) || byLayer.set(s.layer, []).get(s.layer)).push(s);
    const scores = [...byLayer].map(([name, ss]) => [name, wallScore(ss)]).filter(([n]) => !doors.includes(n) && !windows.includes(n)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    if (scores.length && scores[0][1] > 2) for (const [n, sc] of scores) if (sc >= scores[0][1] * 0.3) walls.push(n);
  }
  return { walls, doors, windows, by };
}

// ---------- rooms (raster) ----------
function rasterRooms(walls, texts) {
  const xs = walls.flatMap((w) => [w.ax, w.bx]), ys = walls.flatMap((w) => [w.ay, w.by]);
  const X0 = Math.min(...xs) - 0.4, Y0 = Math.min(...ys) - 0.4, X1 = Math.max(...xs) + 0.4, Y1 = Math.max(...ys) + 0.4;
  let g = 0.02;
  while (((X1 - X0) / g) * ((Y1 - Y0) / g) > 3e6) g *= 1.5;
  const W = Math.ceil((X1 - X0) / g), H = Math.ceil((Y1 - Y0) / g), N = W * H;
  const wall = new Uint8Array(N), r = g * 0.75;
  for (const w of walls) { // cells within 0.75 cell of the centre line (4-connected tight), ends extended by a cell
    const L = Math.hypot(w.bx - w.ax, w.by - w.ay), ux = (w.bx - w.ax) / L, uy = (w.by - w.ay) / L;
    const i0 = Math.max(0, Math.floor((Math.min(w.ax, w.bx) - X0 - g * 2) / g)), i1 = Math.min(W - 1, Math.ceil((Math.max(w.ax, w.bx) - X0 + g * 2) / g));
    const j0 = Math.max(0, Math.floor((Math.min(w.ay, w.by) - Y0 - g * 2) / g)), j1 = Math.min(H - 1, Math.ceil((Math.max(w.ay, w.by) - Y0 + g * 2) / g));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = X0 + (i + 0.5) * g - w.ax, y = Y0 + (j + 0.5) * g - w.ay, s = x * ux + y * uy;
      if (s < -g || s > L + g) continue;
      if (Math.abs(-x * uy + y * ux) <= r) wall[j * W + i] = 1;
    }
  }
  // flood fill: 0 free, 1 wall, 2 outside, 3+ rooms
  const lab = wall.slice(), stack = [];
  const fill = (start, v) => {
    let n = 0; stack.length = 0; stack.push(start); lab[start] = v;
    while (stack.length) {
      const p = stack.pop(); n++;
      const i = p % W, j = (p - i) / W;
      if (i > 0 && !lab[p - 1]) { lab[p - 1] = v; stack.push(p - 1); }
      if (i < W - 1 && !lab[p + 1]) { lab[p + 1] = v; stack.push(p + 1); }
      if (j > 0 && !lab[p - W]) { lab[p - W] = v; stack.push(p - W); }
      if (j < H - 1 && !lab[p + W]) { lab[p + W] = v; stack.push(p + W); }
    }
    return n;
  };
  for (let i = 0; i < W; i++) { if (!lab[i]) fill(i, 2); if (!lab[N - W + i]) fill(N - W + i, 2); }
  for (let j = 0; j < H; j++) { if (!lab[j * W]) fill(j * W, 2); if (!lab[j * W + W - 1]) fill(j * W + W - 1, 2); }
  const regions = [];
  let v = 3;
  for (let p = 0; p < N; p++) if (!lab[p]) { const n = fill(p, v); regions.push({ v, n }); v++; if (v > 250) break; }
  const outside = (x, y) => { const i = Math.floor((x - X0) / g), j = Math.floor((y - Y0) / g); return i < 0 || j < 0 || i >= W || j >= H || lab[j * W + i] === 2; };

  const rooms = [];
  for (const { v: rv, n } of regions) {
    if (n * g * g < 1) continue;
    const m = new Uint8Array(N);
    for (let p = 0; p < N; p++) if (lab[p] === rv) m[p] = 1;
    // diagonal pinches (two cells touching only at a corner) would make the outline touch itself: fill them
    for (let changed = true, guard = 0; changed && guard < 20; guard++) {
      changed = false;
      for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) {
        const a = m[j * W + i], b = m[j * W + i + 1], c = m[j * W + W + i], d = m[j * W + W + i + 1];
        if (a && d && !b && !c) { m[j * W + i + 1] = 1; m[j * W + W + i] = 1; changed = true; }
        else if (b && c && !a && !d) { m[j * W + i] = 1; m[j * W + W + i + 1] = 1; changed = true; }
      }
    }
    const poly = trace(m, W, H);
    if (!poly) continue;
    let pts = poly.map(([i, j]) => [X0 + i * g, Y0 + j * g]);
    pts = dropCollinear(pts);
    const simple = dropCollinear(dp(pts, g * 2));
    if (simple.length >= 3 && isSimple(simple)) pts = simple;
    if (pts.length < 3 || !isSimple(pts)) continue;
    // label point: the region cell nearest the centroid
    let sx = 0, sy = 0, cnt = 0;
    for (let p = 0; p < N; p++) if (lab[p] === rv) { sx += p % W; sy += Math.floor(p / W); cnt++; }
    let best = -1, bd = Infinity;
    const ci = sx / cnt, cj = sy / cnt;
    for (let p = 0; p < N; p++) if (lab[p] === rv) { const d = (p % W - ci) ** 2 + (Math.floor(p / W) - cj) ** 2; if (d < bd) { bd = d; best = p; } }
    const label = [X0 + (best % W + 0.5) * g, Y0 + (Math.floor(best / W) + 0.5) * g];
    rooms.push({ pts, area: n * g * g, label, name: roomName(pts, texts) });
  }
  return { rooms, outside };
}

// Outline of a cell mask as grid-corner points, counter-clockwise (largest loop = outer boundary).
function trace(m, W, H) {
  const next = new Map(), key = (i, j) => j * (W + 1) + i;
  const at = (i, j) => i >= 0 && j >= 0 && i < W && j < H && m[j * W + i];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    if (!m[j * W + i]) continue;
    if (!at(i, j - 1)) next.set(key(i, j), [i + 1, j]);
    if (!at(i + 1, j)) next.set(key(i + 1, j), [i + 1, j + 1]);
    if (!at(i, j + 1)) next.set(key(i + 1, j + 1), [i, j + 1]);
    if (!at(i - 1, j)) next.set(key(i, j + 1), [i, j]);
  }
  let best = null, bestA = 0;
  const seen = new Set();
  for (const [k0] of next) {
    if (seen.has(k0)) continue;
    const loop = [];
    let k = k0, guard = 0;
    while (!seen.has(k) && guard++ < 1e7) {
      seen.add(k);
      const i = k % (W + 1), j = (k - i) / (W + 1);
      loop.push([i, j]);
      const n = next.get(k); if (!n) break;
      k = key(n[0], n[1]);
    }
    if (k !== k0) continue;
    let a = 0;
    for (let q = 0; q < loop.length; q++) { const [x1, y1] = loop[q], [x2, y2] = loop[(q + 1) % loop.length]; a += x1 * y2 - x2 * y1; }
    if (a > bestA) { bestA = a; best = loop; }
  }
  return best;
}

function dropCollinear(pts) {
  let out = pts.slice();
  for (let changed = true; changed && out.length > 3;) {
    changed = false;
    for (let q = 0; q < out.length && out.length > 3; q++) {
      const a = out[(q + out.length - 1) % out.length], b = out[q], c = out[(q + 1) % out.length];
      const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(cr) < 1e-9 || Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-9) { out.splice(q, 1); changed = true; q--; }
    }
  }
  return out;
}
// Douglas-Peucker on a closed ring (split at point 0 and the point farthest from it).
function dp(pts, eps) {
  if (pts.length < 5) return pts;
  let far = 0, fd = -1;
  pts.forEach(([x, y], k) => { const d = (x - pts[0][0]) ** 2 + (y - pts[0][1]) ** 2; if (d > fd) { fd = d; far = k; } });
  const run = (a) => {
    if (a.length < 3) return a;
    const [x1, y1] = a[0], [x2, y2] = a[a.length - 1], L = Math.hypot(x2 - x1, y2 - y1) || 1e-12;
    let im = 0, dm = 0;
    for (let k = 1; k < a.length - 1; k++) { const d = Math.abs((x2 - x1) * (y1 - a[k][1]) - (x1 - a[k][0]) * (y2 - y1)) / L; if (d > dm) { dm = d; im = k; } }
    if (dm <= eps) return [a[0], a[a.length - 1]];
    const l = run(a.slice(0, im + 1)), r = run(a.slice(im));
    return [...l.slice(0, -1), ...r];
  };
  const A = run(pts.slice(0, far + 1)), B = run([...pts.slice(far), pts[0]]);
  return [...A.slice(0, -1), ...B.slice(0, -1)];
}
function isSimple(pts) {
  const n = pts.length;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const hit = (p, q, r, s) => {
    const d1 = cross(r, s, p), d2 = cross(r, s, q), d3 = cross(p, q, r), d4 = cross(p, q, s);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
    const on = (a, b, c) => Math.min(a[0], b[0]) - 1e-9 <= c[0] && c[0] <= Math.max(a[0], b[0]) + 1e-9 && Math.min(a[1], b[1]) - 1e-9 <= c[1] && c[1] <= Math.max(a[1], b[1]) + 1e-9;
    return (Math.abs(d1) < 1e-12 && on(r, s, p)) || (Math.abs(d2) < 1e-12 && on(r, s, q)) || (Math.abs(d3) < 1e-12 && on(p, q, r)) || (Math.abs(d4) < 1e-12 && on(p, q, s));
  };
  for (let a = 0; a < n; a++) for (let b = a + 2; b < n; b++) {
    if (a === 0 && b === n - 1) continue;
    if (hit(pts[a], pts[(a + 1) % n], pts[b], pts[(b + 1) % n])) return false;
  }
  return true;
}
const inPoly = (x, y, p) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const [xi, yi] = p[i], [xj, yj] = p[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };

// Room name from the drawing's texts inside it: the tallest text with letters, area figures dropped, ALL CAPS → Title.
export function roomName(pts, texts) {
  const cand = texts.filter((t) => /\p{L}{2}/u.test(t.text) && inPoly(t.x, t.y, pts) && !/^\s*(m²|m2)\s*$/i.test(t.text));
  cand.sort((a, b) => b.h - a.h || a.text.localeCompare(b.text));
  for (const t of cand) {
    const line = t.text.split('\n').map((s) => s.replace(/\d+([.,]\d+)?\s*(m²|m2)?/gi, '').replace(/[:=]+\s*$/, '').trim()).find((s) => /\p{L}{2}/u.test(s));
    if (!line) continue;
    const s = line === line.toLocaleUpperCase('tr') ? line.toLocaleLowerCase('tr').replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase('tr')) : line;
    return cleanName(s, 40);
  }
  return '';
}
export function floorFor(name) {
  const n = name.toLocaleLowerCase('tr');
  if (/banyo|wc|tuvalet|duş|ıslak|bath|toilet/.test(n)) return 'Gri seramik';
  if (/mutfak|kitchen/.test(n)) return 'Bej seramik';
  if (/balkon|teras|balcony|terrace/.test(n)) return 'Antrasit seramik';
  if (/antre|hol|giriş|koridor|hall|entry/.test(n)) return 'Gri mermer';
  return 'Laminat meşe';
}

// Pair concentric wall faces before line clustering. Chords of an inner and outer
// arc have different lengths, so straight-wall overlap tests lose the joins.
function curvedWalls(segments, arcs) {
  const groups = new Map(), used = new Set(), pieces = [];
  for (const id of new Set(segments.map((s) => s.arc))) {
    const a = arcs?.[id];
    if (!a) continue;
    const key = [a.cx, a.cy, Math.cos(a.a0), Math.sin(a.a0), a.sweep].map((x) => Math.round(x * 1000)).join(',');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ ...a, id });
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.r - b.r);
    for (let i = 1; i < group.length; i++) {
      const a = group[i - 1], b = group[i], t = b.r - a.r;
      if (t < MIN_T - 1e-9 || t > MAX_T + 1e-9) continue;
      const r = (a.r + b.r) / 2;
      const n = Math.max(1, Math.min(Math.ceil(a.sweep / (Math.PI / 24)), Math.floor(r * a.sweep / 0.105)));
      const step = a.sweep / n;
      for (let j = 0; j < n; j++) {
        const mid = a.a0 + (j + 0.5) * step, ux = -Math.sin(mid), uy = Math.cos(mid);
        const s = ux * a.cx + uy * a.cy, half = r * Math.sin(step / 2);
        pieces.push({ k: -1 - pieces.length, ux, uy, c: -uy * a.cx + ux * a.cy - r * Math.cos(step / 2), s0: s - half, s1: s + half, t });
      }
      used.add(a.id); used.add(b.id); i++;
    }
  }
  return { used, pieces };
}

// ---------- the plan ----------
export function extractPlan(dxf, opts = {}) {
  const wallSet = new Set(opts.walls || []), doorSet = new Set(opts.doors || []), winSet = new Set(opts.windows || []);
  const wallH = opts.wallH || 2.8, name = cleanName(opts.name) || 'DXF planı';
  const ins = dxf.inserts || [];
  const isDoor = (s) => doorSet.has(s.layer) || (s.ins >= 0 && DOOR_RE.test(ins[s.ins].name));
  const isWin = (s) => !isDoor(s) && (winSet.has(s.layer) || (s.ins >= 0 && WINDOW_RE.test(ins[s.ins].name)));
  const singleWidth = Number(opts.singleWidth);
  const single = Number.isFinite(singleWidth) && singleWidth >= 0.05 && singleWidth <= 0.6;
  const centers = new Set(opts.centers || []);
  if (single) for (const layer of wallSet) centers.add(layer);
  for (const layer of centers) wallSet.add(layer);
  const wallSegs = dxf.segments.filter((s) => wallSet.has(s.layer) && !isDoor(s) && !isWin(s));
  const double = wallSegs.filter((s) => !centers.has(s.layer));
  const curves = curvedWalls(double, dxf.arcs);
  const lines = mergeLines(double.filter((s) => !curves.used.has(s.arc)));
  const pieces = pairLines(lines).concat(curves.pieces);
  if (centers.size) {
    const width = single ? singleWidth : Number(opts.centerWidth ?? 0.1);
    if (width >= MIN_T && width <= MAX_T) {
      const offset = lines.length;
      for (const l of mergeLines(wallSegs.filter((s) => centers.has(s.layer) && ['line', 'poly', 'arc'].includes(s.kind)))) {
        l.k += offset;
        lines.push(l); pieces.push({ ...l, t: width });
      }
    }
  }
  const doorSegs = dxf.segments.filter(isDoor), winSegs = dxf.segments.filter(isWin);
  const arcSegs = dxf.segments.filter((s) => s.kind === 'arc' && !wallSet.has(s.layer));

  // ---- join collinear pieces; openings in the gaps ----
  const runs = [];
  const sorted = pieces.slice().sort((p, q) => p.k - q.k || p.c - q.c || p.s0 - q.s0);
  for (const p of sorted) {
    const r = runs.find((r) => r.k === p.k && Math.abs(r.c - p.c) < 0.01 && Math.abs(r.t - p.t) < 0.015);
    if (r) r.ps.push(p); else runs.push({ k: p.k, c: p.c, t: p.t, ux: p.ux, uy: p.uy, ps: [p] });
  }
  const walls = [], gapOps = [];
  const local = (w, x, y) => ({ s: x * w.ux + y * w.uy, q: -x * w.uy + y * w.ux });
  const inside = (w, segs, s0, s1, reach) => segs.filter((sg) => [[sg.x1, sg.y1], [sg.x2, sg.y2], [(sg.x1 + sg.x2) / 2, (sg.y1 + sg.y2) / 2]]
    .some(([x, y]) => { const { s, q } = local(w, x, y); return s > s0 && s < s1 && Math.abs(q - w.c) <= reach; }));
  const crossed = (w, s0, s1) => pieces.some((o) => o.k !== w.k && Math.abs(o.ux * w.uy - o.uy * w.ux) > 0.3 && (() => {
    for (let s = o.s0; s <= o.s1; s += 0.02) {
      const [x, y] = pt(o, s), l = local(w, x, y);
      if (l.s > s0 && l.s < s1 && Math.abs(l.q - w.c) < w.t / 2 - 0.01) return true;
    }
    return false;
  })());
  // wall-layer lines inside the body (not on a face) along most of a gap: a window drawn on the wall layer
  const innerLines = (w, s0, s1) => lines.some((l) => l.k === w.k && Math.abs(l.c - w.c) < w.t / 2 - 0.005 && Math.min(l.s1, s1) - Math.max(l.s0, s0) > 0.5 * (s1 - s0));
  const faceSpans = (w, s0, s1) => lines.some((l) => l.k === w.k && (Math.abs(l.c - (w.c - w.t / 2)) < 0.01 || Math.abs(l.c - (w.c + w.t / 2)) < 0.01) && l.s0 <= s0 + 0.02 && l.s1 >= s1 - 0.02);
  for (const r of runs) {
    r.ps.sort((p, q) => p.s0 - q.s0);
    const t = r.ps.reduce((a, p) => a + p.t * (p.s1 - p.s0), 0) / r.ps.reduce((a, p) => a + (p.s1 - p.s0), 0);
    const c = r.ps.reduce((a, p) => a + p.c * (p.s1 - p.s0), 0) / r.ps.reduce((a, p) => a + (p.s1 - p.s0), 0);
    let cur = { k: r.k, ux: r.ux, uy: r.uy, c, t, s0: r.ps[0].s0, s1: r.ps[0].s1, ops: [] };
    for (const p of r.ps.slice(1)) {
      const g0 = cur.s1, g1 = p.s0, gap = g1 - g0;
      if (gap <= 0.01) { cur.s1 = Math.max(cur.s1, p.s1); continue; }
      let kind = null;
      if (gap <= MAX_GAP && !crossed(cur, g0 + 0.02, g1 - 0.02)) {
        if (gap <= JOIN || faceSpans(cur, g0, g1)) kind = '';
        else {
          const d = inside(cur, doorSegs, g0 + 0.03, g1 - 0.03, t / 2 + gap), wn = inside(cur, winSegs, g0 + 0.03, g1 - 0.03, t / 2 + 0.1);
          const len = (ss) => ss.reduce((a, s) => a + Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0);
          if (d.length && (!wn.length || len(d) >= len(wn))) kind = 'D';
          else if (wn.length) kind = 'W';
          else if (inside(cur, arcSegs, g0 + 0.03, g1 - 0.03, t / 2 + gap).length) kind = 'D';
          else if (innerLines(cur, g0, g1)) kind = 'W'; // glass / sill lines drawn on the wall layer
          else if (gap <= MAX_PASS) kind = 'P';
        }
      }
      if (kind == null) { walls.push(cur); cur = { ...cur, s0: p.s0, s1: p.s1, ops: [] }; continue; }
      if (kind) cur.ops.push({ kind, s: (g0 + g1) / 2, w: gap });
      cur.s1 = Math.max(cur.s1, p.s1);
    }
    walls.push(cur);
  }
  // a piece inside a thicker wall (glass / sill lines paired in a window gap, a niche back) is part of that wall; in one
  // of its openings it may stick out up to 10 cm (a sill)
  const inThicker = (w) => walls.some((o) => {
    if (o === w || o.k !== w.k || !(o.t > w.t + 0.005) || w.s0 < o.s0 - 0.01 || w.s1 > o.s1 + 0.01) return false;
    const out = Math.abs(w.c - o.c) + w.t / 2 - o.t / 2;
    return out <= 0.01 || (out <= 0.1 && o.ops.some((op) => w.s0 >= op.s - op.w / 2 - 0.02 && w.s1 <= op.s + op.w / 2 + 0.02));
  });
  walls.splice(0, walls.length, ...walls.filter((w) => !inThicker(w)));
  // centre-line end points
  for (const w of walls) { [w.ax, w.ay] = pt(w, w.s0); [w.bx, w.by] = pt(w, w.s1); }

  // ---- snap wall ends onto the centre line of the wall they run into ----
  const snaps = walls.map((w) => [0, 1].map((end) => {
    const ex = end ? w.bx : w.ax, ey = end ? w.by : w.ay, vx = end ? w.ux : -w.ux, vy = end ? w.uy : -w.uy;
    let best = null;
    walls.forEach((o) => {
      if (o === w) return;
      const den = vx * -o.uy + vy * o.ux; // v · n_o
      if (Math.abs(den) < 0.5) return;
      const k = (o.c - (ex * -o.uy + ey * o.ux)) / den;
      if (k < -(o.t / 2 + 0.03) || k > o.t / 2 + 0.15) return;
      const x = ex + vx * k, y = ey + vy * k, s = x * o.ux + y * o.uy;
      if (s < o.s0 - w.t / 2 - 0.15 || s > o.s1 + w.t / 2 + 0.15) return;
      if (!best || Math.abs(k) < Math.abs(best.k)) best = { k, x, y };
    });
    return best;
  }));
  walls.forEach((w, i) => {
    const [a, b] = snaps[i];
    if (a) { w.ax = a.x; w.ay = a.y; }
    if (b) { w.bx = b.x; w.by = b.y; }
    const sa = w.ax * w.ux + w.ay * w.uy;
    for (const o of w.ops) o.s -= sa; // along the wall from its start
    w.L = Math.hypot(w.bx - w.ax, w.by - w.ay);
  });
  const good = walls.filter((w) => w.L >= 0.1);

  // ---- door / window blocks over continuous walls ----
  ins.forEach((n, k) => {
    const segs = dxf.segments.filter((s) => s.ins === k);
    if (!segs.length) return;
    const door = segs.some(isDoor), win = !door && segs.some(isWin);
    if (!door && !win) return;
    let host = null, hd = Infinity;
    for (const w of good) {
      const { s, q } = local(w, n.x, n.y), sa = w.ax * w.ux + w.ay * w.uy;
      const d = Math.max(0, Math.abs(q - w.c) - w.t / 2) + Math.max(0, sa - s, s - (sa + w.L));
      if (d < hd) { hd = d; host = w; }
    }
    if (!host || hd > 0.3) return;
    const sa = host.ax * host.ux + host.ay * host.uy;
    let a = Infinity, b = -Infinity;
    for (const s of segs) for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]]) { const v = local(host, x, y).s - sa; a = Math.min(a, v); b = Math.max(b, v); }
    a = Math.max(a, 0.02); b = Math.min(b, host.L - 0.02);
    if (b - a < 0.3) return;
    if (host.ops.some((o) => Math.min(b, o.s + o.w / 2) - Math.max(a, o.s - o.w / 2) > 0.01)) return; // already found as a gap
    host.ops.push({ kind: door ? 'D' : 'W', s: (a + b) / 2, w: b - a });
  });

  if (!good.length) return { plan: null, stats: { walls: 0, doors: 0, windows: 0, passages: 0, rooms: 0, paired: 0, wallLen: lineLen(lines) }, lines, pieces };

  // ---- rooms, outside walls, entrance ----
  const { rooms, outside } = rasterRooms(good, dxf.texts || []);
  const ext = (w) => {
    const mx = (w.ax + w.bx) / 2, my = (w.ay + w.by) / 2, o = w.t / 2 + 0.08;
    return outside(mx - w.uy * o, my + w.ux * o) || outside(mx + w.uy * o, my - w.ux * o);
  };
  let entrance = null;
  for (const w of good) for (const o of w.ops) if (o.kind === 'D' && ext(w) && (!entrance || o.w > entrance.w + 1e-9)) entrance = o;
  if (entrance) entrance.kind = 'E';

  // ---- centre the origin, emit ----
  const xs = good.flatMap((w) => [w.ax, w.bx]), ys = good.flatMap((w) => [w.ay, w.by]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const r3 = (v) => Math.round(v * 1000) / 1000 + 0;
  const faceWalls = good.map((w) => {
    const nx = -w.uy * w.t / 2, ny = w.ux * w.t / 2; // face = centre moved right by t/2: body on the face line's left
    return [r3(w.ax - nx - cx), r3(w.ay - ny - cy), r3(w.bx - nx - cx), r3(w.by - ny - cy), r3(w.t)];
  });
  const openings = [];
  const H = (kind) => (kind === 'W' ? [Math.min(0.9, wallH - 1.5), 1.4] : [0, Math.min(2.1, wallH - 0.1)]);
  for (const w of good) {
    const rot = r3(((Math.atan2(w.uy, w.ux) * 180 / Math.PI) % 180 + 180) % 180 % 180);
    for (const o of w.ops.sort((a, b) => a.s - b.s)) {
      const wd = Math.round(Math.min(o.w, 6) * 100) / 100;
      if (wd < 0.3) continue;
      const [sill, h] = H(o.kind);
      openings.push([o.kind, r3(w.ax + w.ux * o.s - cx), r3(w.ay + w.uy * o.s - cy), sill, wd, h, rot]);
    }
  }
  const taken = new Map();
  const roomRows = rooms.sort((a, b) => b.area - a.area).map((r, i) => {
    let nm = r.name || `Oda ${i + 1}`;
    const n = (taken.get(nm) || 0) + 1; taken.set(nm, n); if (n > 1) nm = `${nm} ${n}`;
    return [nm, floorFor(nm), r.pts.flatMap(([x, y]) => [r3(x - cx), r3(y - cy)])];
  });
  const plan = { name, wallH, faceWalls, openings, rooms: roomRows, defaultItems: [] };
  if (rooms.length) plan.walk = [r3(rooms[0].label[0] - cx), r3(rooms[0].label[1] - cy)];
  const count = (k) => openings.filter((o) => o[0] === k).length;
  const paired = good.reduce((a, w) => a + w.L, 0);
  return {
    plan,
    stats: { walls: good.length, doors: count('D') + count('E'), windows: count('W'), passages: count('P'), rooms: roomRows.length, paired, wallLen: lineLen(lines), offset: [cx, cy] },
    lines, pieces,
  };
}
const lineLen = (lines) => lines.reduce((a, l) => a + l.s1 - l.s0, 0);

// Is the result worth keeping, or should the user try the AI? (few walls, no closed room, little of the wall layer used)
export function poorResult(stats) {
  if (!stats || stats.walls < 3) return 'Çok az duvar bulundu.';
  if (!stats.rooms) return 'Kapalı oda bulunamadı (duvarlar birleşmiyor olabilir).';
  if (stats.wallLen > 0 && stats.paired * 2 < stats.wallLen * 0.5) return 'Duvar katmanının çoğu çift çizgi olarak eşleşmedi.';
  return '';
}

// What the reader skipped or had to guess, in plain Turkish for the layer list (pure, tested): top `max` lines.
const SOLID3D = { '3DSOLID': '3B katı', BODY: '3B katı', REGION: 'bölge', SURFACE: '3B yüzey', MESH: '3B ağ' };
export function importNotes(dxf, max = 5) {
  const out = [], read = dxf.segments.length > 0;
  for (const n of dxf.notes) {
    if (n.code === 'paper') out.push(`${n.n} pafta öğesi atlandı. Yalnızca model alanı okunur.`);
    else if (n.code === 'xref') out.push(`Dış referans dosyası yüklenmedi (${n.name}).`);
    else if (n.code === 'missing-block') out.push(`Blok bulunamadı (${n.name}).`);
    else if (n.type === 'HATCH boundary') out.push(`${n.n} açık, bozuk veya desteklenmeyen HATCH sınırı atlandı.`);
    else if (n.type === '3DFACE') out.push(`${n.n} adet yüzey (3DFACE, SketchUp tarzı) okunmadı.${read ? '' : ' SketchUp\'ta 2B plan görünümünü (kesit/üstten, 2B grafik) DXF olarak dışa aktar.'}`);
    else if (n.type === '3D mesh') out.push(`${n.n} adet 3B ağ (polyface) okunmadı.`);
    else if (SOLID3D[n.type]) out.push(`${n.n} adet ${SOLID3D[n.type]} (${n.type}) okunmadı; CAD'de 2B plana çevirip dışa aktar.`);
    else out.push(`${n.n} adet ${n.type} öğesi atlandı.`);
  }
  if (dxf.units.source === 'guess') out.push(`Dosyada birim yok, çizim boyutundan ${dxf.units.name} sayıldı. Yanlışsa Birim'den seç.`);
  const used = dxf.layers.filter((l) => l.n > 0);
  if (read && used.length === 1) out.push(`Tüm çizim tek katmanda (${used[0].name}): duvar katmanını elle seç; kapı ve pencereler ayrılamaz.`);
  if (!read && !dxf.texts.length) out.push('Okunabilen çizgi yok. Dosya yalnızca 3B yüzey/katı içeriyor olabilir.');
  return out.slice(0, max);
}
