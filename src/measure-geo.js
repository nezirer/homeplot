// Pure plan geometry for the Ölç tool, item distances and the clearance check (no three.js, tested in Node).
// Plan coords: metres, +y up on the plan; items are in three coords (x, z = -planY, rot in degrees).
const DEG = Math.PI / 180;

// Item axes in plan coords: ex = its local +x (width), ez = its local +z (front).
export function itemAxes(rot = 0) {
  const c = Math.cos(rot * DEG), s = Math.sin(rot * DEG);
  return { ex: [c, s], ez: [s, -c] };
}
// Four floor corners of an item footprint, in plan coords.
export function footprint({ x, z, w, d, rot }) {
  const { ex, ez } = itemAxes(rot);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + a * w / 2 * ex[0] + b * d / 2 * ez[0], -z + a * w / 2 * ex[1] + b * d / 2 * ez[1]]);
}

export function bounds(poly) {
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (const [x, y] of poly) {
    left = Math.min(left, x); right = Math.max(right, x);
    bottom = Math.min(bottom, y); top = Math.max(top, y);
  }
  return { left, right, bottom, top };
}

export function intersects(a, b) {
  return a.left < b.right && a.right > b.left && a.bottom < b.top && a.top > b.bottom;
}

// Separating-axis test for convex polygons: penetration depth (0 = apart or only touching).
export function overlapDepth(a, b) {
  let depth = Infinity;
  for (const poly of [a, b]) for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length], L = Math.hypot(x2 - x1, y2 - y1);
    if (L < 1e-9) continue;
    const nx = -(y2 - y1) / L, ny = (x2 - x1) / L;
    const pr = (p) => p.map(([x, y]) => x * nx + y * ny);
    const pa = pr(a), pb = pr(b), o = Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb));
    if (o <= 0) return 0;
    depth = Math.min(depth, o);
  }
  return depth;
}

// Swing (a quarter circle, or `a` radians) of a door leaf as a convex polygon: hinge, then the arc from the closed to the open leaf.
export function swingPoly({ hx, hy, ox, oy, cx, cy, r, a: sweep = Math.PI / 2 }, n = 12) {
  const pts = [[hx, hy]];
  for (let k = 0; k <= n; k++) { const t = (k / n) * sweep, a = Math.cos(t), b = Math.sin(t); pts.push([hx + r * (a * cx + b * ox), hy + r * (a * cy + b * oy)]); }
  return pts;
}

export function pointInPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// Distance from a point to the segment a-b.
export function segDist(x, y, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}
export const signedArea = (pts) => { let a = 0; for (let i = 0; i < pts.length; i += 2) { const j = (i + 2) % pts.length; a += pts[i] * pts[j + 1] - pts[j] * pts[i + 1]; } return a / 2; };
// Interior point farthest from the room's edges (grid search): a label that stays inside thin or L-shaped rooms.
// shortcut: 5 cm grid, not an exact pole of inaccessibility; refine if labels ever look off-centre.
export function labelPoint(pts, step = 0.05, holes = []) {
  const xs = pts.filter((_, i) => i % 2 === 0), ys = pts.filter((_, i) => i % 2), segs = edgesOf([pts, ...holes].map((p) => Array.from({ length: p.length / 2 }, (_, i) => [p[2 * i], p[2 * i + 1]])));
  let best = [xs[0], ys[0]], bd = -1;
  for (let x = Math.min(...xs); x <= Math.max(...xs); x += step) for (let y = Math.min(...ys); y <= Math.max(...ys); y += step) {
    if (!pointInPoly(x, y, pts) || holes.some((h) => pointInPoly(x, y, h))) continue;
    const d = Math.min(...segs.map(([a, b]) => segDist(x, y, a, b)));
    if (d > bd) { bd = d; best = [x, y]; }
  }
  return best;
}
// Index of the room under a plan point, the smallest where rooms overlap; -1 = none.
export function roomIndex(rooms, x, y) {
  let best = -1, area = Infinity;
  rooms.forEach(([, , pts], i) => { const a = pointInPoly(x, y, pts) ? Math.abs(signedArea(pts)) : Infinity; if (a < area) { area = a; best = i; } });
  return best;
}
export const roomAt = (rooms, x, y) => rooms[roomIndex(rooms, x, y)]?.[0];

// Wall bodies as rectangles (4 corners each) from centre lines [x1, y1, x2, y2, t].
export function wallRects(walls) {
  return walls.filter(([x1, y1, x2, y2]) => Math.hypot(x2 - x1, y2 - y1) > 0.01).map(([x1, y1, x2, y2, t]) => {
    const L = Math.hypot(x2 - x1, y2 - y1), nx = -(y2 - y1) / L * t / 2, ny = (x2 - x1) / L * t / 2;
    return [[x1 + nx, y1 + ny], [x2 + nx, y2 + ny], [x2 - nx, y2 - ny], [x1 - nx, y1 - ny]];
  });
}
export const edgesOf = (polys) => polys.flatMap((p) => p.map((a, i) => [a, p[(i + 1) % p.length]]));

// Distance along a ray (unit dir) to the first segment it crosses, or null beyond cap.
export function rayHit(px, py, dx, dy, segs, cap = 3) {
  let best = null;
  for (const [[ax, ay], [bx, by]] of segs) {
    const ex = bx - ax, ey = by - ay, den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((ax - px) * ey - (ay - py) * ex) / den, s = ((ax - px) * dy - (ay - py) * dx) / den;
    if (s < 0 || s > 1 || t < -0.005 || t > cap) continue;
    if (best == null || t < best) best = t;
  }
  return best == null ? null : Math.max(0, best);
}

// Nearest corner within r, else nearest point on a segment within r, else the point on a 1 cm grid.
export function snapPoint(x, y, corners, segs, r = 0.08) {
  let best = null, bd = r;
  for (const [cx, cy] of corners) { const d = Math.hypot(cx - x, cy - y); if (d <= bd) { bd = d; best = [cx, cy]; } }
  if (best) return best;
  bd = r;
  for (const [[ax, ay], [bx, by]] of segs) {
    const ex = bx - ax, ey = by - ay, L2 = ex * ex + ey * ey;
    if (L2 < 1e-12) continue;
    const k = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / L2)), qx = ax + ex * k, qy = ay + ey * k, d = Math.hypot(qx - x, qy - y);
    if (d <= bd) { bd = d; best = [qx, qy]; }
  }
  return best || [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
}

// Clear zone in front of each door/passage opening, on every side that lies in a room:
// as wide as the clear opening (between the 5 cm casings app.js draws), `depth` deep from the wall face.
const KINDS = 'DEPG';
export function passageZones(walls, openings, rooms, depth = 0.8) {
  const zones = [];
  for (const [kind, ox, oy, , ow, , rot] of openings) {
    if (!KINDS.includes(kind)) continue;
    const alongX = Math.abs(Math.cos(rot * DEG)) > 0.5;
    let host = null;
    for (const [x1, y1, x2, y2, t] of walls) {
      const L = Math.hypot(x2 - x1, y2 - y1); if (L < 0.01) continue;
      const ux = (x2 - x1) / L, uy = (y2 - y1) / L, s = (ox - x1) * ux + (oy - y1) * uy, n = Math.abs(-(ox - x1) * uy + (oy - y1) * ux);
      if ((Math.abs(ux) > 0.5) !== alongX || n > t / 2 + 0.12 || s < -0.05 || s > L + 0.05) continue;
      if (!host || n < host.n) host = { n, ux, uy, t, px: x1 + ux * s, py: y1 + uy * s };
    }
    if (!host) continue;
    const { ux, uy, t, px, py } = host, cw = ow - 0.1;
    for (const sg of [1, -1]) {
      const nx = -uy * sg, ny = ux * sg, a = t / 2, b = t / 2 + depth;
      const room = roomAt(rooms, px + nx * (a + depth / 2), py + ny * (a + depth / 2));
      if (!room) continue;
      const other = roomAt(rooms, px - nx * (a + 0.3), py - ny * (a + 0.3));
      const label = { E: 'Giriş kapısı', P: 'Geçiş', G: 'Balkon kapısı' }[kind] || `${[other, room].find((r) => r && !r.includes('Hol'))} kapısı`; // hall doors are named by the room
      const P = (s, k) => [px + ux * s + nx * k, py + uy * s + ny * k];
      zones.push({ poly: [P(-cw / 2, a), P(cw / 2, a), P(cw / 2, b), P(-cw / 2, b)], name: `${label} önü (${room} tarafı)` });
    }
  }
  return zones;
}

// items: [{ name, poly }]; zones: [{ name, poly }] -> [{ item, zone }] overlapping by more than 1 cm.
export function conflicts(items, zones, eps = 0.01) {
  const out = [];
  for (const item of items) for (const zone of zones) if (overlapDepth(item.poly, zone.poly) > eps) out.push({ item, zone });
  return out;
}

// A free spot for a new item near (x, z) (three coords; plan y = -z): inside the room under that point (else the room
// nearest to it), the whole footprint inside the room, clear of every wall body and of the other items' footprints
// (`walls`: centre lines [x1, y1, x2, y2, t]; `items`: footprints, see footprint()). Candidates on a `step` grid, nearest
// first; null when the room has no such spot. Used when a catalog card is tapped/clicked (no drag to aim with).
export function freeSpot({ x, z, w, d, rot = 0 }, { rooms, walls = [], items = [] }, step = 0.1) {
  const px = x, py = -z, eps = 0.005;
  if (!rooms?.length) return null;
  const dist = (pts) => { // 0 inside, else the distance to the nearest edge
    if (pointInPoly(px, py, pts)) return 0;
    let best = Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      const ax = pts[i], ay = pts[i + 1], bx = pts[(i + 2) % pts.length], by = pts[(i + 3) % pts.length];
      const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
      best = Math.min(best, Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay)));
    }
    return best;
  };
  const pts = rooms.map(([, , p]) => p).reduce((a, b) => (dist(b) < dist(a) ? b : a));
  const obstacles = [...wallRects(walls), ...items].map((poly) => ({ poly, box: bounds(poly) }));
  const fits = (cx, cy) => {
    if (!pointInPoly(cx, cy, pts)) return false;
    const f = footprint({ x: cx, z: -cy, w, d, rot }), box = bounds(f);
    return f.every(([a, b]) => pointInPoly(a, b, pts)) &&
      !obstacles.some((o) => intersects(box, o.box) && overlapDepth(f, o.poly) > eps);
  };
  if (fits(px, py)) return { x, z };
  // Search the closest columns and rows first. A better hit bounds both remaining axes.
  function axis(offset, target) {
    const coords = pts.filter((_, i) => i % 2 === offset), grid = [];
    const end = Math.max(...coords);
    for (let c = Math.min(...coords) + step / 2; c <= end; c += step) grid.push(c);
    return grid.sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
  }
  const rows = axis(1, py);
  let best = Infinity, hit = null;
  for (const cx of axis(0, px)) {
    if (Math.abs(cx - px) > best) break;
    for (const cy of rows) {
      const distance = Math.hypot(cx - px, cy - py);
      if (distance > best) break;
      // Preserve the old grid traversal order when distances round to a tie.
      if (distance === best && (cx > hit.x || (cx === hit.x && cy >= -hit.z))) continue;
      if (fits(cx, cy)) {
        hit = { x: cx, z: -cy };
        best = distance;
      }
    }
  }
  return hit;
}
