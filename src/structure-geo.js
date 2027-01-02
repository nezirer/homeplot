import { overlapDepth, pointInPoly, signedArea } from './measure-geo.js';

// Pure geometry for the Yapı tool: move a face wall with its joined walls, room corners and openings; move or drop
// an opening. Plans are { faceWalls, openings, rooms } as in plan.json; every function returns a new plan.
// Plan coords: metres, +y up. A face wall [x1,y1,x2,y2,t,h?] has its body on the LEFT of x1,y1 -> x2,y2.
const TOL = 0.02; // points within 2 cm of a line count as on it
const DEG = Math.PI / 180;
export const clone = (plan) => JSON.parse(JSON.stringify(plan));

export function frame([x1, y1, x2, y2, t]) {
  const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L;
  return { x1, y1, L, t, ux, uy, nx: -uy, ny: ux };
}
// along = distance from the face line's start, off = distance to the left of the face line (body = 0..t)
export function local(f, x, y) { return { along: (x - f.x1) * f.ux + (y - f.y1) * f.uy, off: (x - f.x1) * f.nx + (y - f.y1) * f.ny }; }

// The wall an opening sits in: nearest centre line among walls with the same orientation (same test as the 3D build).
export function hostWall(plan, op) {
  const [, ox, oy, , , , rot] = op, alongX = Math.abs(Math.cos(rot * DEG)) > 0.5;
  let best = -1, bd = Infinity;
  plan.faceWalls.forEach((w, i) => {
    const f = frame(w), { along, off } = local(f, ox, oy), d = Math.abs(off - f.t / 2);
    if ((Math.abs(f.ux) > 0.5) !== alongX || d > f.t / 2 + 0.12 || along < -0.05 || along > f.L + 0.05) return;
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

// Move face wall wi by d metres to its left (negative = right). Carried along: endpoints of other walls that touch its
// body (corners and T joints), room corners inside its body, openings hosted by it.
// coffer/drop ceiling rectangles [x1,y1,x2,y2] move the edge that lies in its body. Items: see itemsOnWall.
// Walls parallel to it stay put; the Yapı tool moves collinear continuations together via moveWalls + collinearChain.
export const moveWall = (plan, wi, d) => moveWalls(plan, [wi], d);

// Move the walls wis (wis[0] gives the direction: d metres to its left) by the same offset, with everything moveWall
// carries for any of them. A point in two bodies (the joint between two collinear walls) moves once.
export function moveWalls(plan, wis, d) {
  const p = clone(plan), f = frame(p.faceWalls[wis[0]]), fs = wis.map((i) => frame(p.faceWalls[i])), hosts = plan.openings.map((o) => hostWall(plan, o));
  const dx = f.nx * d, dy = f.ny * d;
  const inBody = (x, y) => fs.some((g) => { const { along, off } = local(g, x, y); return along > -TOL && along < g.L + TOL && off > -TOL && off < g.t + TOL; });
  const shift = (a, i) => { a[i] += dx; a[i + 1] += dy; };
  p.faceWalls.forEach((w, i) => {
    if (wis.includes(i)) { shift(w, 0); shift(w, 2); return; }
    const g = frame(w);
    if (Math.abs(g.ux * f.uy - g.uy * f.ux) < 0.05) return; // parallel
    // Drawn corners meet on the centre lines. Their offset face endpoints can lie outside the other wall.
    const joined = (x, y) => inBody(x, y) || inBody(x + g.nx * g.t / 2, y + g.ny * g.t / 2);
    const s0 = joined(w[0], w[1]), s1 = joined(w[2], w[3]);
    if (s0) shift(w, 0);
    if (s1) shift(w, 2);
  });
  for (const [, , pts] of p.rooms) for (let i = 0; i < pts.length; i += 2) if (inBody(pts[i], pts[i + 1])) shift(pts, i);
  p.openings.forEach((o, i) => { if (wis.includes(hosts[i])) { o[1] += dx; o[2] += dy; } });
  for (const r of p.rooms) for (const k of ['coffer', 'drop']) {
    const a = r[3]?.[k]; if (!a) continue;
    const [x1, y1, x2, y2] = a;
    if (inBody(x1, y1) || inBody(x1, y2)) a[0] += dx;
    if (inBody(x2, y1) || inBody(x2, y2)) a[2] += dx;
    if (inBody(x1, y1) || inBody(x2, y1)) a[1] += dy;
    if (inBody(x1, y2) || inBody(x2, y2)) a[3] += dy;
  }
  // a wall that got shorter (its end rides on a moved wall) keeps its doors/windows inside it and apart
  const resized = new Set(p.faceWalls.map((w, i) => i).filter((i) => !wis.includes(i) && p.faceWalls[i].some((v, k) => k < 4 && v !== plan.faceWalls[i][k])));
  p.openings.forEach((o, i) => {
    const wi = hosts[i];
    if (!resized.has(wi)) return;
    const g = frame(p.faceWalls[wi]), a = local(g, o[1], o[2]).along, to = freeAlong(p, wi, a, o[4], i);
    if (to == null || Math.abs(to - a) < 1e-9) return;
    o[1] += g.ux * (to - a); o[2] += g.uy * (to - a);
  });
  return p;
}

// Walls that continue wall wi on the same line (parallel, a face flush with one of its faces, bodies overlapping) and
// touch it end to end, also through each other: one long wall drawn as segments. Returns [wi, ...others].
export function collinearChain(plan, wi, tol = 0.03) {
  const W = plan.faceWalls, f = frame(W[wi]), span = (w) => { const a = local(f, w[0], w[1]).along, b = local(f, w[2], w[3]).along; return [Math.min(a, b), Math.max(a, b)]; };
  const cand = [];
  W.forEach((w, j) => {
    if (j === wi) return;
    const g = frame(w);
    if (Math.abs(g.ux * f.uy - g.uy * f.ux) > 0.01) return;
    const o0 = local(f, w[0], w[1]).off, o1 = local(f, w[2], w[3]).off;
    if (Math.abs(o0 - o1) > tol) return;
    const far = g.ux * f.ux + g.uy * f.uy > 0 ? o0 + g.t : o0 - g.t, lo = Math.min(o0, far), hi = Math.max(o0, far);
    const flush = [o0, far].some((o) => Math.abs(o) < tol || Math.abs(o - f.t) < tol);
    if (flush && Math.min(hi, f.t) - Math.max(lo, 0) > 0.01) cand.push([j, span(w)]);
  });
  const out = [wi], spans = [span(W[wi])];
  for (let grew = true; grew;) {
    grew = false;
    for (const c of cand) {
      if (out.includes(c[0])) continue;
      const [a, b] = c[1];
      if (spans.some(([s, e]) => a <= e + tol && b >= s - tol)) { out.push(c[0]); spans.push(c[1]); grew = true; }
    }
  }
  return out;
}

// Items standing against either face of wall wi (footprint within 5 cm of the face, centre beside the wall): they follow
// a moved wall. items: [{ uid, poly }] with poly = plan-coord footprint corners [[x,y],…] (measure-geo footprint).
export function itemsOnWall(plan, wi, items, tol = 0.05) {
  const f = frame(plan.faceWalls[wi]);
  return items.filter(({ poly }) => {
    const q = poly.map(([x, y]) => local(f, x, y)), offs = q.map((v) => v.off), mid = q.reduce((s, v) => s + v.along, 0) / q.length;
    if (mid < 0 || mid > f.L) return false;
    const lo = Math.min(...offs), hi = Math.max(...offs);
    return (hi <= tol && hi >= -tol) || (lo >= f.t - tol && lo <= f.t + tol);
  }).map((x) => x.uid);
}

// Copy of a defaultItems list with items idx moved by (dx, dz) in three coords (x, z = -planY); base positions stay untouched.
export function shiftDefaults(list, idx, dx, dz) {
  const r = (v) => Math.round(v * 1000) / 1000;
  return list.map((d, i) => (idx.includes(i) ? { ...d, x: r(d.x + dx), z: r(d.z + dz) } : d));
}

// Drop wall wi and the openings it hosts.
export function deleteWall(plan, wi) {
  const p = clone(plan), hosts = plan.openings.map((o) => hostWall(plan, o));
  p.openings = p.openings.filter((_, i) => hosts[i] !== wi);
  p.faceWalls.splice(wi, 1);
  return p;
}

// Wall paint is keyed "<wallIndex>:<face>": after wall `deleted` is spliced out, its keys go and later walls move down one.
// (addWall appends, so it needs no renumbering.)
export function renumberPaint(paint, deleted) {
  const out = {};
  for (const [k, v] of Object.entries(paint || {})) {
    const [i, face] = k.split(':'), n = +i;
    if (n === deleted) continue;
    out[`${n > deleted ? n - 1 : n}:${face}`] = v;
  }
  return out;
}

// An opening occupies the full thickness of its host. Other walls must leave that rectangle clear.
function wallStrip(f, start, end) {
  return [[start, 0], [end, 0], [end, f.t], [start, f.t]].map(([along, off]) =>
    [f.x1 + f.ux * along + f.nx * off, f.y1 + f.uy * along + f.ny * off]);
}
function crossesOpening(plan, o) {
  const host = hostWall(plan, o);
  if (host < 0) return false;
  const f = frame(plan.faceWalls[host]), { along } = local(f, o[1], o[2]);
  const gap = wallStrip(f, along - o[4] / 2, along + o[4] / 2);
  return plan.faceWalls.some((w, i) => {
    if (i === host) return false;
    const other = frame(w);
    return overlapDepth(gap, wallStrip(other, 0, other.L)) > 0.002;
  });
}
export function createsOpeningConflict(before, after) {
  return after.openings.some((o, i) => crossesOpening(after, o) &&
    (!before.openings[i] || !crossesOpening(before, before.openings[i])));
}

// New wall drawn as its centre line a -> b (plan points), thickness t: stored as a face line (body on its left).
export function addWall(plan, [ax, ay], [bx, by], t) {
  const L = Math.hypot(bx - ax, by - ay);
  if (L < 0.1) return null;
  const rx = (by - ay) / L * t / 2, ry = -(bx - ax) / L * t / 2; // right of travel = half a thickness
  const p = clone(plan);
  p.faceWalls.push([ax + rx, ay + ry, bx + rx, by + ry, t].map((v) => Math.round(v * 1000) / 1000));
  return p;
}

// Endpoint snap while drawing: onto the nearest existing wall's centre line (ends inside its body = a clean joint) when
// within reach, else the raw point. centres = WALLS.
export function snapToWall(centres, x, y, reach = 0.15) {
  let best = null;
  for (const w of centres) {
    const f = frame(w), { along, off } = local(f, x, y);
    if (along < -f.t / 2 || along > f.L + f.t / 2 || Math.abs(off) > f.t / 2 + reach) continue;
    const a = Math.min(Math.max(along, 0), f.L);
    if (!best || Math.abs(off) < best.n) best = { n: Math.abs(off), p: [f.x1 + f.ux * a, f.y1 + f.uy * a] };
  }
  return best ? best.p : [x, y];
}

// Change wall wi's thickness (the far face moves; the face line stays). Openings stay centred, far-face room corners follow.
export function setThickness(plan, wi, t) {
  const p = clone(plan), f = frame(p.faceWalls[wi]), dt = t - f.t, hosts = plan.openings.map((o) => hostWall(plan, o));
  p.faceWalls[wi][4] = t;
  for (const [, , pts] of p.rooms) for (let i = 0; i < pts.length; i += 2) {
    const { along, off } = local(f, pts[i], pts[i + 1]);
    if (along > -TOL && along < f.L + TOL && Math.abs(off - f.t) < TOL) { pts[i] += f.nx * dt; pts[i + 1] += f.ny * dt; }
  }
  p.openings.forEach((o, i) => { if (hosts[i] === wi) { o[1] += f.nx * dt / 2; o[2] += f.ny * dt / 2; } });
  return p;
}

// Slide opening oi along its wall so its centre is as near the plan point (x, y) as it fits: fully inside the wall and
// OPENING_GAP clear of the wall's other openings (freeAlong; it can hop past a neighbour into the next free stretch).
// Plan unchanged if it fits nowhere.
export function moveOpening(plan, oi, x, y) {
  const p = clone(plan), o = p.openings[oi], wi = hostWall(plan, plan.openings[oi]);
  if (wi < 0) return p;
  const f = frame(p.faceWalls[wi]), cur = local(f, o[1], o[2]).along, to = freeAlong(plan, wi, local(f, x, y).along, o[4], oi);
  if (to == null) return p;
  o[1] += f.ux * (to - cur); o[2] += f.uy * (to - cur);
  return p;
}

// What is under the plan point: an opening (preferred) or a wall body. centres = WALLS (centre lines).
export function pick(plan, centres, x, y) {
  for (let i = plan.openings.length - 1; i >= 0; i--) {
    const [, ox, oy, , w] = plan.openings[i];
    const wi = hostWall(plan, plan.openings[i]);
    if (wi < 0) continue;
    const f = frame(plan.faceWalls[wi]), a = local(f, ox, oy).along, q = local(f, x, y);
    if (Math.abs(q.along - a) < w / 2 && Math.abs(q.off - f.t / 2) < f.t / 2 + 0.1) return { opening: i };
  }
  let best = null;
  centres.forEach(([x1, y1, x2, y2, t], i) => {
    const f = frame([x1, y1, x2, y2, t]), { along, off } = local(f, x, y), n = Math.abs(off);
    if (along > -0.02 && along < f.L + 0.02 && n < t / 2 + 0.05 && (!best || n < best.n)) best = { wall: i, n };
  });
  return best && { wall: best.wall };
}

// Keys of an index-keyed design map ("<i>:<face>" wall paint, "<i>" room floors) split at n: keys of index >= n name
// walls/rooms that an undo just removed. Returns { keep, gone }.
export function cutIndexed(map, n) {
  const keep = {}, gone = {};
  for (const [k, v] of Object.entries(map || {})) (parseInt(k, 10) >= n ? gone : keep)[k] = v;
  return { keep, gone };
}

// ---------- rooms: split by a drawn wall, pick, names ----------
export const polyArea = (pts) => Math.abs(signedArea(pts));
export const inPoly = pointInPoly;
const segDist = (x, y, ax, ay, bx, by) => {
  const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy, k = L2 ? Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / L2)) : 0;
  return Math.hypot(x - ax - vx * k, y - ay - vy * k);
};

// Split room polygon pts (flat [x,y,…]) along the drawn centre line a -> b when that line crosses the room from one
// boundary to another: both ends within `reach` of the boundary (an end snapped onto a wall's centre line, the room
// edge on its face), the stretch between those two boundary points fully inside (works for non-convex rooms).
// Returns [larger, smaller] polygons in the original winding, or null.
export function splitRoom(pts, [ax, ay], [bx, by], reach = 0.2) {
  const L = Math.hypot(bx - ax, by - ay), n = pts.length / 2;
  if (L < 0.1 || n < 3) return null;
  const ux = (bx - ax) / L, uy = (by - ay) / L, V = (k) => [pts[2 * (k % n)], pts[2 * (k % n) + 1]];
  const hits = [];
  for (let k = 0; k < n; k++) {
    const [px, py] = V(k), [qx, qy] = V(k + 1), ex = qx - px, ey = qy - py, den = ux * ey - uy * ex;
    if (Math.abs(den) < 1e-9) continue; // edge parallel to the line
    const s = ((px - ax) * ey - (py - ay) * ex) / den, t = ((px - ax) * uy - (py - ay) * ux) / den;
    if (t < -1e-9 || t > 1 + 1e-9 || s < -reach || s > L + reach) continue;
    const [k2, t2] = t > 1 - 1e-9 ? [(k + 1) % n, 0] : [k, Math.max(0, t)]; // a vertex hit belongs to the edge it starts
    if (!hits.some((h) => Math.abs(h.s - s) < 1e-6)) hits.push({ s, k: k2, t: t2 });
  }
  hits.sort((p, q) => p.s - q.s);
  for (let h = 0; h + 1 < hits.length; h++) {
    const A = hits[h], B = hits[h + 1];
    if (Math.abs(A.s) > reach || Math.abs(B.s - L) > reach || A.k === B.k) continue;
    const ms = (A.s + B.s) / 2, mx = ax + ux * ms, my = ay + uy * ms;
    let onEdge = false;
    for (let k = 0; k < n && !onEdge; k++) onEdge = segDist(mx, my, ...V(k), ...V(k + 1)) < 1e-4;
    if (onEdge || !inPoly(mx, my, pts)) continue;
    const at = ({ k, t }) => { const [px, py] = V(k), [qx, qy] = V(k + 1); return [px + (qx - px) * t, py + (qy - py) * t]; };
    const walk = (from, to) => { // boundary point `from`, the vertices after it up to the start of `to`'s edge, point `to`
      const out = [at(from)];
      for (let k = (from.k + 1) % n; ; k = (k + 1) % n) { out.push(V(k)); if (k === to.k) break; }
      out.push(at(to));
      const r = [];
      for (const [x, y] of out.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000])) {
        if (!r.length || Math.hypot(r.at(-1)[0] - x, r.at(-1)[1] - y) > 1e-6) r.push([x, y]);
      }
      if (r.length > 1 && Math.hypot(r[0][0] - r.at(-1)[0], r[0][1] - r.at(-1)[1]) < 1e-6) r.pop();
      return r.flat();
    };
    const p1 = walk(A, B), p2 = walk(B, A);
    if (p1.length < 6 || p2.length < 6 || polyArea(p1) < 0.05 || polyArea(p2) < 0.05) return null;
    return polyArea(p1) >= polyArea(p2) ? [p1, p2] : [p2, p1];
  }
  return null;
}

// "<name> 2", or the next free number ("Yatak 2" split again gives "Yatak 3").
export function uniqueRoomName(names, name) {
  const base = name.replace(/ \d+$/, '');
  for (let i = 2; ; i++) if (!names.includes(`${base} ${i}`)) return `${base} ${i}`;
}

// Rectangle [x1, y1, x2, y2, …rest] (coffer / drop ceiling) cut down to the part `pts` of a room split along a -> b:
// the bounding box of the rectangle's overlap with the part; when an axis-aligned split line crosses the whole
// rectangle (a, b given), the rectangle is cut exactly at the line. null if what is left is under 0.1 m² or narrower than 0.2 m.
// shortcut: a diagonal split (Alt) or a line ending inside the rectangle keeps the overlap's bounding box, which can
// reach over the line into the other part; upgrade to polygon ceilings if such rooms show up.
export function clipRect(rect, pts, a = null, b = null) {
  const [ax, ay] = a || [NaN, NaN], [bx, by] = b || [NaN, NaN]; // no line: the overlap's bounding box only
  const [x1, y1, x2, y2] = rect, X0 = Math.min(x1, x2), X1 = Math.max(x1, x2), Y0 = Math.min(y1, y2), Y1 = Math.max(y1, y2);
  const I = clipToBox(pts, X0, Y0, X1, Y1);
  if (I.length < 6 || polyArea(I) < 1e-6) return null;
  const xs = I.filter((_, i) => i % 2 === 0), ys = I.filter((_, i) => i % 2 === 1);
  let r = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const [cx, cy] = centroid(I), E = 1e-6;
  if (Math.abs(ax - bx) < E && Math.min(ay, by) <= Y0 + TOL && Math.max(ay, by) >= Y1 - TOL) { if (cx < ax) r[2] = Math.min(r[2], ax); else r[0] = Math.max(r[0], ax); }
  if (Math.abs(ay - by) < E && Math.min(ax, bx) <= X0 + TOL && Math.max(ax, bx) >= X1 - TOL) { if (cy < ay) r[3] = Math.min(r[3], ay); else r[1] = Math.max(r[1], ay); }
  r = r.map(mm);
  const w = r[2] - r[0], h = r[3] - r[1];
  if (w < 0.2 - E || h < 0.2 - E || w * h < 0.1 - E) return null;
  if (r[0] === X0 && r[1] === Y0 && r[2] === X1 && r[3] === Y1) return rect; // untouched: keep it as written
  const ox = x1 <= x2 ? [r[0], r[2]] : [r[2], r[0]], oy = y1 <= y2 ? [r[1], r[3]] : [r[3], r[1]]; // the input's corner order
  return [ox[0], oy[0], ox[1], oy[1], ...rect.slice(4)];
}
// Sutherland–Hodgman: polygon pts (any shape) clipped to the box (convex), flat [x,y,…].
function clipToBox(pts, x0, y0, x1, y1) {
  let out = [];
  for (let i = 0; i < pts.length; i += 2) out.push([pts[i], pts[i + 1]]);
  for (const [inside, cut] of [
    [([x]) => x >= x0, (p, q) => [x0, p[1] + (q[1] - p[1]) * (x0 - p[0]) / (q[0] - p[0])]],
    [([x]) => x <= x1, (p, q) => [x1, p[1] + (q[1] - p[1]) * (x1 - p[0]) / (q[0] - p[0])]],
    [([, y]) => y >= y0, (p, q) => [p[0] + (q[0] - p[0]) * (y0 - p[1]) / (q[1] - p[1]), y0]],
    [([, y]) => y <= y1, (p, q) => [p[0] + (q[0] - p[0]) * (y1 - p[1]) / (q[1] - p[1]), y1]],
  ]) {
    const inp = out; out = [];
    inp.forEach((q, i) => {
      const p = inp[(i + inp.length - 1) % inp.length];
      if (inside(q)) { if (!inside(p)) out.push(cut(p, q)); out.push(q); } else if (inside(p)) out.push(cut(p, q));
    });
    if (!out.length) return [];
  }
  return out.flat();
}
function centroid(pts) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i += 2) {
    const j = (i + 2) % pts.length, c = pts[i] * pts[j + 1] - pts[j] * pts[i + 1];
    a += c; cx += (pts[i] + pts[j]) * c; cy += (pts[i + 1] + pts[j + 1]) * c;
  }
  return [cx / (3 * a), cy / (3 * a)];
}
// Does polygon pts still have the side `side` (N/S/E/W) of the room it was cut from, whose extreme on that side is v?
// (a ceiling beam runs along that side: the part keeps it only if it has a stretch of that edge)
function hasSide(pts, side, v) {
  const k = side === 'N' || side === 'S' ? 1 : 0, on = [];
  for (let i = 0; i < pts.length; i += 2) if (Math.abs(pts[i + k] - v) < 0.01) on.push(pts[i + 1 - k]);
  return on.length >= 2 && Math.max(...on) - Math.min(...on) > 0.05;
}
const sideValue = (pts, side) => { const v = pts.filter((_, i) => i % 2 === (side === 'N' || side === 'S' ? 1 : 0)); return side === 'N' || side === 'E' ? Math.max(...v) : Math.min(...v); };

// Room options for part `pts` of room options `opt` split along a -> b: tile, trim, tray as they are; coffer/drop
// clipped (clipRect, dropped when too small); beam only if the part still has that side. Other keys only when keepRest
// (the larger part keeps the room's own options). Returns the options object or undefined when empty.
export function splitOpts(opt, pts, orig, a, b, keepRest) {
  if (!opt) return undefined;
  const out = keepRest ? { ...opt } : {};
  for (const k of ['tile', 'trim', 'tray']) if (k in opt) out[k] = opt[k];
  for (const k of ['coffer', 'drop']) {
    if (!Array.isArray(opt[k])) continue;
    const r = clipRect(opt[k], pts, a, b);
    if (r) out[k] = r; else delete out[k];
  }
  if (opt.beam) { if (hasSide(pts, opt.beam, sideValue(orig, opt.beam))) out.beam = opt.beam; else delete out.beam; }
  return Object.keys(out).length ? out : undefined;
}

// Options for the polygons a room was cut into (any cut: a drawn wall, a partition): polys[0] is the part that keeps
// the room (all its options, coffer/drop/beam fitted to it), the others get tile/trim/tray and fitted coffer/drop/beam.
// line = [a, b] of an axis-aligned cut, for exact coffer/drop edges (optional). Returns one options object or undefined
// per polygon. Use it wherever a room is split, so every path treats room options alike.
export function partOptions(room, polys, line = []) {
  return polys.map((pts, i) => splitOpts(room[3], pts, room[2], line[0], line[1], i === 0));
}

// A wall drawn a -> b (centre line) splits every room it crosses boundary to boundary. The larger part keeps the room's
// name, floor and options (coffer/drop/beam cut to it: splitOpts); the smaller one is appended (room indices, and with
// them per-room floors in the designs, stay put) as "<name> 2" with the same floor and the options that apply to it.
// Returns { plan, split: [[name, newName]], rooms: [[index, newIndex]] } (rooms: to copy the design's floor choice).
export function splitRooms(plan, a, b) {
  const p = clone(plan), split = [], rooms = [];
  plan.rooms.forEach((r, ri) => {
    const parts = splitRoom(r[2], a, b);
    if (!parts) return;
    const name = uniqueRoomName(p.rooms.map((x) => x[0]), r[0]), [o1, o2] = partOptions(r, parts, [a, b]);
    p.rooms[ri][2] = parts[0];
    if (o1) p.rooms[ri][3] = o1; else p.rooms[ri].length = 3;
    p.rooms.push(o2 ? [name, r[1], parts[1], o2] : [name, r[1], parts[1]]);
    split.push([r[0], name]); rooms.push([ri, p.rooms.length - 1]);
  });
  return { plan: p, split, rooms };
}

// Index-keyed design map ("<i>" room floors) with key `to` set to key `from`'s value for each [from, to] pair that has one.
export function copyIndexed(map, pairs) {
  const out = { ...(map || {}) };
  for (const [from, to] of pairs) if (from in out) out[to] = out[from];
  return out;
}

// Room under the plan point (the smallest one when they overlap), or -1.
export function roomAt(plan, x, y) {
  let best = -1, ba = Infinity;
  plan.rooms.forEach(([, , pts], i) => { if (inPoly(x, y, pts)) { const a = polyArea(pts); if (a < ba) { ba = a; best = i; } } });
  return best;
}

// ---------- Adding and resizing doors / windows ----------
// New openings: [kind, x, y, sill, w, h, rot] centred on the host wall's centre line. rot only tells the 3D build the
// wall's orientation (|cos| > 0.5 = along x): the wall direction folded into [0, 180), so 0 on x walls and 90 on y walls
// like the existing plans. The door leaf side is chosen by the 3D build from the rooms, not from rot.
export const OPENING_DEFAULTS = { D: { sill: 0, w: 0.9, h: 2.1 }, W: { sill: 0.9, w: 1.2, h: 1.4 } };
export const OPENING_GAP = 0.05; // wall left between two openings on the same wall
const mm = (v) => Math.round(v * 1000) / 1000;

// Face wall whose body is under the plan point (nearest centre line; 10 cm slack either side), or -1.
export function wallUnder(plan, x, y, slack = 0.1) {
  let best = -1, bd = Infinity;
  plan.faceWalls.forEach((w, i) => {
    const f = frame(w), { along, off } = local(f, x, y), d = Math.abs(off - f.t / 2);
    if (along < 0 || along > f.L || d > f.t / 2 + slack) return;
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

// Centre position (distance along wall wi's face line) nearest to `along` where an opening of width w fits inside the
// wall without touching the other openings it hosts (skip = index of the opening being resized), or null if none.
export function freeAlong(plan, wi, along, w, skip = -1) {
  const f = frame(plan.faceWalls[wi]), lo = w / 2, hi = f.L - w / 2;
  if (hi < lo - 1e-9) return null;
  const blocks = plan.openings.map((o, i) => (i !== skip && hostWall(plan, o) === wi ? local(f, o[1], o[2]).along : null)).flatMap((a, i) => {
    if (a == null) return [];
    const half = plan.openings[i][4] / 2 + OPENING_GAP + w / 2;
    return [[a - half, a + half]];
  }).sort((a, b) => a[0] - b[0]);
  const free = []; let cur = lo; // feasible centre intervals within [lo, hi]
  for (const [a, b] of blocks) { if (a > cur) free.push([cur, Math.min(a, hi)]); cur = Math.max(cur, b); }
  if (cur <= hi) free.push([cur, hi]);
  let best = null;
  for (const [a, b] of free) {
    if (b < a) continue;
    const c = Math.min(Math.max(along, a), b);
    if (best == null || Math.abs(c - along) < Math.abs(best - along)) best = c;
  }
  return best;
}

const onCentre = (f, a) => [mm(f.x1 + f.ux * a + f.nx * f.t / 2), mm(f.y1 + f.uy * a + f.ny * f.t / 2)];
export const openingRot = (f) => (((Math.round(Math.atan2(f.uy, f.ux) * 180 / Math.PI) % 180) + 180) % 180);

// Add an opening of `kind` on the wall under (x, y), centred as near the point as it fits. dims = { sill, w, h }
// (default OPENING_DEFAULTS[kind], else the door's). Returns { plan, index, wall } or null (no wall there / no room).
export function addOpening(plan, kind, x, y, dims = {}) {
  const wi = wallUnder(plan, x, y);
  if (wi < 0) return null;
  const { sill, w, h } = { ...(OPENING_DEFAULTS[kind] || OPENING_DEFAULTS.D), ...dims }, f = frame(plan.faceWalls[wi]);
  const a = freeAlong(plan, wi, local(f, x, y).along, w);
  if (a == null) return null;
  const p = clone(plan), o = [kind, ...onCentre(f, a), sill, w, h, openingRot(f)];
  if (dims.style && kind !== 'P') o.push({ ...dims.style }); // optional appearance (opening-style.js), e.g. a sliding door card
  p.openings.push(o);
  if (hostWall(p, o) !== wi || crossesOpening(p, o)) return null; // another wall would claim it (overlapping walls): refuse rather than misplace
  return { plan: p, index: p.openings.length - 1, wall: wi };
}

// Change opening oi's kind / sill / w / h ({ kind?, sill?, w?, h? }). A wider opening shifts along its wall to the
// nearest spot where it fits; null if it fits nowhere on that wall.
export function setOpening(plan, oi, { kind, sill, w, h, style, start, wallH = plan.wallH ?? Infinity } = {}) {
  const p = clone(plan), o = p.openings[oi], wi = hostWall(plan, plan.openings[oi]);
  if (wi >= 0 && (start != null || (w != null && w !== o[4]))) {
    const f = frame(p.faceWalls[wi]), width = w ?? o[4];
    const desired = start == null ? local(f, o[1], o[2]).along : start + width / 2;
    const a = freeAlong(plan, wi, desired, width, oi);
    if (a == null || (start != null && Math.abs(a - desired) > 0.001)) return null;
    const cur = local(f, o[1], o[2]).along;
    o[1] = mm(o[1] + f.ux * (a - cur)); o[2] = mm(o[2] + f.uy * (a - cur));
  }
  if (kind != null && kind !== o[0]) {
    if ((kind === 'W') !== (o[0] === 'W')) { // window <-> door / passage: its own sill and height, as a new one gets
      const d = OPENING_DEFAULTS[kind === 'W' ? 'W' : 'D'];
      o[3] = d.sill; o[5] = Math.min(d.h, mm(wallH - d.sill));
    }
    o[0] = kind; o.length = 7;
  }
  if (style != null) { o[7] = { ...o[7], ...style }; if (o[7].open === undefined) delete o[7].open; }
  if (sill != null) o[3] = sill;
  if (w != null) o[4] = w;
  if (h != null) o[5] = h;
  if (createsOpeningConflict(plan, p)) return null;
  return p;
}

// Select faces next to this room. A face shared by multiple rooms is edited individually with the paint tool.
export function roomWallFaces(walls, rooms, ri) {
  return walls.flatMap((w, wi) => {
    const f = frame(w);
    if (!(f.L > 0.02)) return [];
    const n = Math.max(2, Math.ceil(f.L / 0.25));
    return [-1, 1].flatMap((side) => {
      const neighbours = new Set();
      for (let j = 0; j < n; j++) {
        const a = (j + 0.5) * f.L / n, start = side * (f.t / 2 + 0.04);
        const room = rooms.findIndex(([, , pts]) => pointInPoly(f.x1 + f.ux * a + f.nx * start, f.y1 + f.uy * a + f.ny * start, pts));
        if (room >= 0) neighbours.add(room);
      }
      return neighbours.size === 1 && neighbours.has(ri) ? [`${wi}:${side < 0 ? 4 : 5}`] : [];
    });
  });
}

// Duvar boya in the plan view: the wall face nearest to (x, y) among centre lines whose body is within reach of the point,
// on the side of the click. Face = the BoxGeometry material index the 3D build gives it: 4 (+z local) is the right of
// the centre line's direction, 5 the left. Returns { wall, face } or null.
export function pickFace(centres, x, y, reach = 0.3) {
  let best = null;
  centres.forEach(([x1, y1, x2, y2, t], i) => {
    const L = Math.hypot(x2 - x1, y2 - y1);
    if (L < 0.01) return;
    const f = frame([x1, y1, x2, y2, t]), { along, off } = local(f, x, y), gap = Math.abs(off) - t / 2;
    if (along < 0 || along > L || gap > reach || (best && gap >= best.gap)) return;
    best = { wall: i, face: off > 0 ? 5 : 4, gap };
  });
  return best && { wall: best.wall, face: best.face };
}
