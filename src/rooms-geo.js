// Rooms from walls: the closed regions a set of walls encloses, as room polygons on the walls' inner faces.
// Pure (no DOM, no three.js), tested in Node (tests/rooms-geo.test.mjs). Plan coords: metres, +y up.
// walls = plan.faceWalls rows [x1, y1, x2, y2, t, h?] (body on the left of the face line).
//
// Method: wall centre lines -> planar graph (ends that stop short of / run past another wall's centre line are
// pulled onto it, segments split where they meet or cross) -> dangling walls and bridges pruned -> faces of the graph
// (half-edge walk) -> every bounded face offset inwards by half of each edge's wall thickness -> regions >= minArea.
// Dangling wall stubs inside a region are ignored (the region runs under them).
import { partOptions } from './structure-geo.js';
import { pointInPoly, signedArea } from './measure-geo.js';
const EPS = 0.005; // points closer than 5 mm are one vertex
const mm = (v) => Math.round(v * 1000) / 1000;

// Centre line of a face wall: the face line moved half a thickness to its left (into the body).
export function centreOf([x1, y1, x2, y2, t]) {
  const L = Math.hypot(x2 - x1, y2 - y1), nx = -(y2 - y1) / L * t / 2, ny = (x2 - x1) / L * t / 2;
  return [x1 + nx, y1 + ny, x2 + nx, y2 + ny, t];
}

export { signedArea };
export const inPoly = pointInPoly;

// Pull each end onto the centre line of a wall it runs into (gap or overshoot up to both half thicknesses + 5 cm),
// moving it along its own direction: face-joined walls (imported plans) meet at one point like drawn ones.
// An end that falls short of several lines is lengthened to the farthest; one that only runs past lines is cut back
// to the nearest; one already on a line stays.
function joinEnds(segs) {
  return segs.map((s, i) => {
    const out = [...s];
    const L = Math.hypot(s[2] - s[0], s[3] - s[1]), ux = (s[2] - s[0]) / L, uy = (s[3] - s[1]) / L;
    for (const end of [0, 1]) {
      const ex = end ? s[2] : s[0], ey = end ? s[3] : s[1], vx = end ? ux : -ux, vy = end ? uy : -uy;
      let best = null, on = false;
      segs.forEach((o, j) => {
        if (j === i) return;
        const oL = Math.hypot(o[2] - o[0], o[3] - o[1]), ox = (o[2] - o[0]) / oL, oy = (o[3] - o[1]) / oL, nx = -oy, ny = ox;
        const dot = vx * nx + vy * ny;
        if (Math.abs(dot) < 0.2) return; // (nearly) parallel
        const p = (ex - o[0]) * nx + (ey - o[1]) * ny, k = -p / dot; // move k along v to reach o's line
        const reach = s[4] / 2 + o[4] / 2 + 0.05;
        if (Math.abs(k) > reach) return;
        const hx = ex + vx * k, hy = ey + vy * k, a = (hx - o[0]) * ox + (hy - o[1]) * oy;
        if (a < -s[4] / 2 - 0.05 || a > oL + s[4] / 2 + 0.05) return;
        if (Math.abs(k) < 1e-9) on = true; // already on a line (drawn walls): left as is
        // lengthening: the farthest line (an end that passes a nearer line crosses it, and the stub beyond is pruned;
        // stopping at the nearer one leaves a gap, e.g. an outer wall's end at a parapet that meets the corner from
        // outside); trimming: the nearest line
        if (!best || (k > 0 ? best.k <= 0 || k > best.k : best.k <= 0 && k > best.k)) best = { k, x: hx, y: hy };
      });
      if (!best || on) continue;
      out[end ? 2 : 0] = best.x; out[end ? 3 : 1] = best.y;
    }
    return out;
  });
}

// Planar graph of centre-line segments: vertices merged within EPS, segments split at every point where another
// segment's end lies on them or where two cross. Returns { V: [[x,y]], E: [{ a, b, t }] }.
function graph(segs) {
  const V = [], E = [], key = new Map();
  const vid = (x, y) => {
    for (let i = 0; i < V.length; i++) if (Math.hypot(V[i][0] - x, V[i][1] - y) < EPS) return i;
    V.push([x, y]); return V.length - 1;
  };
  segs.forEach((s, i) => {
    const [x1, y1, x2, y2, t] = s, dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy);
    if (L < 0.01) return;
    const cuts = [0, 1];
    segs.forEach((o, j) => {
      if (j === i) return;
      const [x3, y3, x4, y4] = o, ex = x4 - x3, ey = y4 - y3, den = dx * ey - dy * ex;
      for (const [px, py] of [[x3, y3], [x4, y4]]) { // the other's ends on this segment
        const u = ((px - x1) * dx + (py - y1) * dy) / (L * L), d = Math.abs((px - x1) * dy - (py - y1) * dx) / L;
        if (d < EPS && u > 0 && u < 1) cuts.push(u);
      }
      if (Math.abs(den) < 1e-12) return;
      const u = ((x3 - x1) * ey - (y3 - y1) * ex) / den, w = ((x3 - x1) * dy - (y3 - y1) * dx) / den; // proper crossing
      if (u > 1e-6 && u < 1 - 1e-6 && w > -1e-6 && w < 1 + 1e-6) cuts.push(u);
    });
    cuts.sort((a, b) => a - b);
    for (let k = 0; k + 1 < cuts.length; k++) {
      if ((cuts[k + 1] - cuts[k]) * L < EPS) continue;
      const a = vid(x1 + dx * cuts[k], y1 + dy * cuts[k]), b = vid(x1 + dx * cuts[k + 1], y1 + dy * cuts[k + 1]);
      if (a === b) continue;
      const kk = a < b ? `${a},${b}` : `${b},${a}`;
      if (key.has(kk)) { const e = E[key.get(kk)]; e.t = Math.max(e.t, t); continue; } // two walls on one line: the thicker one
      key.set(kk, E.length); E.push({ a, b, t });
    }
  });
  return { V, E };
}

// Bounded faces of the graph as vertex cycles with the thickness of each edge: [{ vs: [v…], ts: [t…] }] (CCW).
function faces(V, E, sign = 1) {
  let alive = E.map(() => true);
  for (;;) {
    // drop dangling edges (an end of degree 1) until none is left
    for (let changed = true; changed;) {
      changed = false;
      const deg = V.map(() => 0);
      E.forEach((e, i) => { if (alive[i]) { deg[e.a]++; deg[e.b]++; } });
      E.forEach((e, i) => { if (alive[i] && (deg[e.a] < 2 || deg[e.b] < 2)) { alive[i] = false; changed = true; } });
    }
    const out = V.map(() => []); // outgoing half-edges per vertex, sorted by angle
    E.forEach((e, i) => { if (!alive[i]) return; out[e.a].push({ to: e.b, e: i }); out[e.b].push({ to: e.a, e: i }); });
    out.forEach((list, v) => { for (const h of list) h.ang = Math.atan2(V[h.to][1] - V[v][1], V[h.to][0] - V[v][0]); list.sort((p, q) => p.ang - q.ang); });
    const seen = new Set(), res = [], faceOf = new Map();
    for (let v = 0; v < V.length; v++) for (const h0 of out[v]) {
      const k0 = `${v}>${h0.to}`;
      if (seen.has(k0)) continue;
      const vs = [], ts = [], es = [];
      let from = v, h = h0;
      for (let guard = 0; guard < 4 * E.length + 4; guard++) {
        const k = `${from}>${h.to}`;
        if (seen.has(k)) break;
        seen.add(k); vs.push(from); ts.push(E[h.e].t); es.push(h.e);
        // next half-edge: around h.to, the one just clockwise of the way back (keeps the face on the left)
        const list = out[h.to], back = list.findIndex((x) => x.to === from && x.e === h.e);
        const nxt = list[(back - 1 + list.length) % list.length];
        from = h.to; h = nxt;
      }
      const id = res.length;
      for (const e of es) faceOf.set(e, faceOf.has(e) ? (faceOf.get(e) === id ? -2 : -1) : id);
      res.push({ vs, ts, es });
    }
    // a bridge (both sides in the same face) makes a face touch itself: drop bridges and walk again
    const bridges = [...faceOf].filter(([, f]) => f === -2).map(([e]) => e);
    if (!bridges.length) return res.filter((f) => sign * signedArea(f.vs.flatMap((i) => V[i])) > 1e-9);
    bridges.forEach((e) => { alive[e] = false; });
  }
}

// Face polygon offset inwards: each edge's line moved by its half thickness to the left; corners where the lines meet.
// Consecutive collinear edges of one thickness merge; of two thicknesses they get a step at the shared vertex.
function inset(V, { vs, ts }) {
  const n = vs.length, lines = [];
  for (let i = 0; i < n; i++) {
    const [ax, ay] = V[vs[i]], [bx, by] = V[vs[(i + 1) % n]], L = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / L, uy = (by - ay) / L;
    const o = ts[i] / 2;
    lines.push({ px: ax - uy * o, py: ay + ux * o, ux, uy, o, vx: bx, vy: by });
  }
  const pts = [];
  for (let i = 0; i < n; i++) {
    const p = lines[i], q = lines[(i + 1) % n], cr = p.ux * q.uy - p.uy * q.ux;
    if (Math.abs(cr) < 1e-9) {
      if (p.ux * q.ux + p.uy * q.uy < 0) return null; // U-turn: should not happen after pruning
      if (Math.abs(p.o - q.o) < 1e-9) continue; // straight on
      pts.push([p.vx - p.uy * p.o, p.vy + p.ux * p.o], [p.vx - q.uy * q.o, p.vy + q.ux * q.o]);
      continue;
    }
    const k = ((q.px - p.px) * q.uy - (q.py - p.py) * q.ux) / cr;
    pts.push([p.px + p.ux * k, p.py + p.uy * k]);
  }
  const flat = simplify(pts.map(([x, y]) => [mm(x), mm(y)]));
  return flat.length >= 6 ? flat : null;
}

// Drops repeated and collinear points; returns a flat [x, y, …] array.
function simplify(pts) {
  let p = pts.filter((v, i) => i === 0 || Math.hypot(v[0] - pts[i - 1][0], v[1] - pts[i - 1][1]) > 1e-6);
  if (p.length > 1 && Math.hypot(p[0][0] - p.at(-1)[0], p[0][1] - p.at(-1)[1]) < 1e-6) p.pop();
  for (let changed = true; changed && p.length > 3;) {
    changed = false;
    for (let i = 0; i < p.length; i++) {
      const a = p[(i - 1 + p.length) % p.length], b = p[i], c = p[(i + 1) % p.length];
      if (Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) < 1e-6) { p.splice(i, 1); changed = true; break; }
    }
  }
  return p.flat();
}

// Self-intersecting polygon (an inset that folded over: a room narrower than its walls).
function selfCross(pts) {
  const n = pts.length / 2, P = (k) => [pts[2 * (k % n)], pts[2 * (k % n) + 1]];
  const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  for (let a = 0; a < n; a++) for (let b = a + 2; b < n; b++) {
    if (a === 0 && b === n - 1) continue;
    const [p, q, r, s] = [P(a), P(a + 1), P(b), P(b + 1)];
    if (side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0) return true;
  }
  return false;
}

// Dangling wall chains (a free end, the other end on the closed wall structure) that stop short of the wall they point at:
// a divider that does not close its room. Returns virtual zero-thickness segments [x, y, x2, y2, 0] from each free end
// to the nearest wall straight ahead (or to a facing stub's free end), when the chain is at least minStub long and the
// gap at most maxGap metres.
function stubClosures(V, E, minStub, maxGap) {
  const inc = V.map(() => []);
  E.forEach((e, i) => { inc[e.a].push(i); inc[e.b].push(i); });
  const alive = E.map(() => true);
  for (let changed = true; changed;) { // same pruning as faces()
    changed = false;
    const d = V.map(() => 0);
    E.forEach((e, i) => { if (alive[i]) { d[e.a]++; d[e.b]++; } });
    E.forEach((e, i) => { if (alive[i] && (d[e.a] < 2 || d[e.b] < 2)) { alive[i] = false; changed = true; } });
  }
  const tips = [];
  for (let v = 0; v < V.length; v++) {
    if (inc[v].length !== 1 || alive[inc[v][0]]) continue;
    const own = [];
    let at = v, ei = inc[v][0], attached = false, len = 0;
    for (let guard = 0; guard < E.length + 2; guard++) {
      const e = E[ei], to = e.a === at ? e.b : e.a;
      own.push(ei); len += Math.hypot(V[to][0] - V[at][0], V[to][1] - V[at][1]);
      if (inc[to].some((k) => alive[k])) { attached = true; break; }
      const nxt = inc[to].filter((k) => k !== ei);
      if (nxt.length !== 1) break; // a branching stub: not a plain divider
      at = to; ei = nxt[0];
    }
    if (!attached || len < minStub) continue;
    const e0 = E[own[0]], from = e0.a === v ? e0.b : e0.a, dx = V[v][0] - V[from][0], dy = V[v][1] - V[from][1], L = Math.hypot(dx, dy);
    if (L > 1e-6) tips.push({ v, own, ux: dx / L, uy: dy / L });
  }
  const out = [];
  for (const tip of tips) {
    const [px, py] = V[tip.v];
    let best = null;
    E.forEach((e, i) => {
      if (tip.own.includes(i)) return;
      const [ax, ay] = V[e.a], [bx, by] = V[e.b], ex = bx - ax, ey = by - ay, den = tip.ux * ey - tip.uy * ex;
      if (Math.abs(den) < 1e-9) return;
      const k = ((ax - px) * ey - (ay - py) * ex) / den, u = ((ax - px) * tip.uy - (ay - py) * tip.ux) / den;
      if (k > EPS && k <= maxGap && u >= -1e-6 && u <= 1 + 1e-6 && (!best || k < best.k)) best = { k, x: px + tip.ux * k, y: py + tip.uy * k };
    });
    for (const o of tips) { // a facing stub's free end, a little off the line: join the two ends
      if (o === tip) continue;
      const qx = V[o.v][0] - px, qy = V[o.v][1] - py, k = qx * tip.ux + qy * tip.uy, side = Math.abs(-qx * tip.uy + qy * tip.ux);
      if (k > EPS && k <= maxGap && side < 0.3 && o.ux * tip.ux + o.uy * tip.uy < -0.9 && (!best || k <= best.k)) best = { k, x: V[o.v][0], y: V[o.v][1] };
    }
    if (best) out.push([px, py, best.x, best.y, 0]);
  }
  return out;
}

const centreSegs = (walls) => joinEnds(walls.filter((w) => Math.hypot(w[2] - w[0], w[3] - w[1]) > 0.01).map(centreOf));

// Room polygons (flat [x, y, …], counter-clockwise, mm-rounded) of the regions the walls close, each at least minArea m².
// open: a divider wall that stops short of the wall it points at (an open plan) closes with an imaginary line, so
// the region splits in two there (stub of at least minStub, gap at most maxGap metres; no wall is drawn or changed).
export function roomsFromWalls(walls, minArea = 1, { open = false, minStub = 0.8, maxGap = 3 } = {}) {
  const segs = centreSegs(walls);
  let { V, E } = graph(segs);
  if (open) {
    const virt = stubClosures(V, E, minStub, maxGap);
    if (virt.length) ({ V, E } = graph([...segs, ...virt]));
  }
  const out = [];
  for (const f of faces(V, E)) {
    const pts = inset(V, f);
    if (!pts || signedArea(pts) < minArea || selfCross(pts)) continue;
    out.push(pts);
  }
  return out;
}

// Closed wall groups that stand alone inside a room (a shaft, a column box): the outer outline of each group is a hole
// in the room that holds it. Returns one list of hole polygons (flat, counter-clockwise) per room. Derived from the
// walls every time, so a moved or deleted shaft wall never leaves a stale hole; a room that only touches a group
// (its edge is the group's face) gets none.
export function roomHoles(walls, rooms) {
  const { V, E } = graph(centreSegs(walls)), outlines = [];
  for (const f of faces(V, E, -1)) {
    const pts = inset(V, f);
    if (!pts) continue;
    const ccw = [];
    for (let i = pts.length - 2; i >= 0; i -= 2) ccw.push(pts[i], pts[i + 1]);
    if (!selfCross(ccw) && signedArea(ccw) > 0.01) outlines.push(ccw);
  }
  return rooms.map(([, , pts]) => { // a group nested in another hole (a column inside a shaft) is no hole of its own
    const inside = outlines.filter((h) => pointsIn(h, pts));
    return inside.filter((h) => !inside.some((o) => o !== h && signedArea(o) > signedArea(h) && pointsIn(h, o)));
  });
}
const pointsIn = (h, pts) => { for (let i = 0; i < h.length; i += 2) if (!inPoly(h[i], h[i + 1], pts)) return false; return true; };

// Floor area of a room in m²: its polygon minus its holes.
export const roomArea = (pts, holes = []) => Math.abs(signedArea(pts)) - holes.reduce((s, h) => s + Math.abs(signedArea(h)), 0);

// Share of polygon pts covered by any of the polygons in `by` (grid samples, about 400 per polygon).
export function coverage(pts, by) {
  const xs = pts.filter((_, i) => !(i % 2)), ys = pts.filter((_, i) => i % 2);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const g = Math.max(Math.sqrt((x1 - x0) * (y1 - y0) / 400), 0.02);
  let n = 0, hit = 0;
  for (let x = x0 + g / 2; x < x1; x += g) for (let y = y0 + g / 2; y < y1; y += g) {
    if (!inPoly(x, y, pts)) continue;
    n++; if (by.some((q) => inPoly(x, y, q))) hit++;
  }
  return n ? hit / n : 0;
}

const nextName = (names, base = 'Oda') => { if (!names.includes(base)) return base; for (let i = 2; ; i++) if (!names.includes(`${base} ${i}`)) return `${base} ${i}`; };

// Add a hand-drawn room. Reject degenerate and crossing outlines before they can enter the saved plan.
export function addManualRoom(plan, points) {
  if (points.length < 3 || points.length > 200 || points.some((p) => p.length !== 2 || p.some((v) => !Number.isFinite(v)))) return null;
  const pts = points.flat(), n = points.length;
  const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const on = (a, b, p) => Math.abs(orient(a, b, p)) < 1e-8 && p[0] >= Math.min(a[0], b[0]) - 1e-8 && p[0] <= Math.max(a[0], b[0]) + 1e-8 && p[1] >= Math.min(a[1], b[1]) - 1e-8 && p[1] <= Math.max(a[1], b[1]) + 1e-8;
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i + 1) % n];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01) return null;
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      const c = points[j], d = points[(j + 1) % n];
      if ((orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0) || on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b)) return null;
    }
  }
  if (Math.abs(signedArea(pts)) < 0.1) return null;
  const existing = plan.rooms.map((r) => r[2]);
  if (coverage(pts, existing) > 0.01 || existing.some((p) => coverage(p, [pts]) > 0.01)) return null;
  const names = plan.rooms.map((r) => r[0]), name = nextName(names);
  return { ...plan, rooms: [...plan.rooms, [name, 'Laminat meşe', pts]] };
}

// Rooms for the regions the walls close that no room holds yet (less than half of the region covered by existing
// rooms): appended as "Oda", "Oda 2", … with `floor`. Existing rooms are never changed, renamed or removed.
// Returns { plan (new object, rooms copied), added: [names] }.
// open: also the parts an open-plan divider splits a region into (roomsFromWalls); a part an existing (manual) room
// already holds is skipped like any other region.
export function addMissingRooms(plan, floor = 'Laminat meşe', { open = false, regions = roomsFromWalls(plan.faceWalls, 1, { open }) } = {}) {
  const rooms = plan.rooms.map((r) => r.slice()), added = [];
  for (const pts of regions) {
    if (coverage(pts, rooms.map((r) => r[2])) >= 0.5) continue;
    const name = nextName(rooms.map((r) => r[0]));
    rooms.push([name, floor, pts]); added.push(name);
  }
  return { plan: { ...plan, rooms }, added };
}

// After one or more walls were drawn (before = the plan without them): regions that are new since `before` and
// share one old room (a partition that did not run straight across, so splitRooms could not cut it) split that room:
// the largest new region keeps it (name, floor, options; its polygon becomes the region), the others are appended
// as "<name> 2", … with the same floor; options per region by partOptions (structure-geo.js), as for splitRooms.
// A room that is nearly one new region (at least 90 % of it) takes that region's
// polygon (on the wall faces). Then addMissingRooms. Regions that existed before are not touched.
// Returns { plan, added: [names], split: [[name, newName]], rooms: [[index, newIndex]] } (rooms: the new parts, to
// copy the design's floor choice like splitRooms).
// cut = splitRooms' `rooms` pairs: both parts of each go onto the faces, whatever share of the part the region is.
export function roomsAfterDraw(before, plan, floor = 'Laminat meşe', { open = false, cut = [] } = {}) {
  const same = (p, q) => Math.abs(signedArea(p) - signedArea(q)) < 0.01 && Math.abs(cen(p)[0] - cen(q)[0]) < 0.02 && Math.abs(cen(p)[1] - cen(q)[1]) < 0.02;
  const old = roomsFromWalls(before.faceWalls, MIN_CUT, { open }), regions = roomsFromWalls(plan.faceWalls, MIN_CUT, { open }).filter((p) => !old.some((q) => same(p, q)));
  const fresh = regions.filter((p) => signedArea(p) >= 1), isCut = new Set(cut.flat());
  const rooms = plan.rooms.map((r) => r.slice()), split = [], pairs = [];
  const owner = fresh.map((p) => { // the old room covering most of this region (at least half), or -1
    let best = -1, bc = 0.5;
    rooms.forEach((r, i) => { const c = coverage(p, [r[2]]); if (c >= bc) { bc = c; best = i; } });
    return best;
  });
  const n0 = rooms.length;
  for (let ri = 0; ri < n0; ri++) {
    const mine = fresh.filter((_, k) => owner[k] === ri).sort((p, q) => signedArea(q) - signedArea(p));
    if (mine.length < 2) continue;
    const r = rooms[ri], base = r[0].replace(/ \d+$/, ''), opts = partOptions(r, mine); // options cut to each region
    r[2] = mine[0];
    if (opts[0]) r[3] = opts[0]; else r.length = 3;
    mine.slice(1).forEach((pts, k) => {
      const name = nextName([...rooms.map((x) => x[0]), base], base);
      rooms.push(opts[k + 1] ? [name, r[1], pts, opts[k + 1]] : [name, r[1], pts]);
      split.push([r[0], name]); pairs.push([ri, rooms.length - 1]);
    });
  }
  // a room that is (nearly) one new region, e.g. a part splitRooms cut along the wall's centre line: onto its faces
  const ontoFaces = (ri, p) => {
    // coffer/drop that reached into the wall body (a part cut along the centre line) end on the face too
    if (rooms[ri][3]) { const o = partOptions(rooms[ri], [p])[0]; if (o) rooms[ri][3] = o; else rooms[ri].length = 3; }
    rooms[ri][2] = p;
  };
  fresh.forEach((p, k) => {
    const ri = owner[k];
    if (ri < 0 || isCut.has(ri) || owner.filter((o) => o === ri).length > 1) return;
    if (coverage(rooms[ri][2], [p]) >= 0.9) ontoFaces(ri, p);
  });
  for (const ri of isCut) {
    if (owner.filter((o) => o === ri).length > 1) continue; // split further above
    const p = regions.find((q) => coverage(q, [rooms[ri][2]]) >= 0.9);
    if (p) ontoFaces(ri, p);
  }
  const res = addMissingRooms({ ...plan, rooms }, floor, { regions: fresh });
  return { plan: res.plan, added: res.added, split, rooms: pairs };
}
const MIN_CUT = 0.1; // m²: smallest region a part cut by a wall is fitted to
const cen = (p) => { let x = 0, y = 0; const n = p.length / 2; for (let i = 0; i < p.length; i += 2) { x += p[i]; y += p[i + 1]; } return [x / n, y / n]; };
