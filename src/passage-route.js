import { edgesOf, pointInPoly } from './measure-geo.js';
import { frame, hostWall, local } from './structure-geo.js';

// A pedestrian envelope on a 10 cm grid. Walls are solid except at floor-level openings.
export function passageRoute(plan, items, start, end, width = 0.8) {
  const radius = width / 2, step = 0.1, cells = 20000;
  const rooms = plan.rooms.map(([, , pts]) => pts);
  const openings = plan.openings.map((o) => hostWall(plan, o));
  const portals = [], solids = [...items], hubs = [];
  for (const [wi, wall] of plan.faceWalls.entries()) {
    const f = frame(wall);
    if (!(f.L > 0.01)) continue;
    const at = (a, b) => [f.x1 + f.ux * a + f.nx * b, f.y1 + f.uy * a + f.ny * b];
    const rect = (a, b, extra = 0) => [at(a, -extra), at(b, -extra), at(b, f.t + extra), at(a, f.t + extra)];
    const gaps = plan.openings.flatMap((o, i) => {
      if (openings[i] !== wi || o[0] === 'W' || o[3] > 0.025 || o[5] < 1.8) return [];
      const a = local(f, o[1], o[2]).along;
      return [[Math.max(0, a - o[4] / 2 + 0.05), Math.min(f.L, a + o[4] / 2 - 0.05)]];
    }).sort((a, b) => a[0] - b[0]);
    let from = 0;
    for (const [a, b] of gaps) {
      if (b <= a) continue;
      if (a > from) solids.push(rect(from, a));
      portals.push(rect(a, b, 0.07).flat());
      for (const d of [-0.1, f.t / 2, f.t + 0.1]) hubs.push(at((a + b) / 2, d)); // off-grid centres: a narrow gap is passable only there
      from = Math.max(from, b);
    }
    if (from < f.L) solids.push(rect(from, f.L));
  }
  const floors = [...rooms, ...portals];
  if (!floors.length) return { path: null };
  const points = floors.flatMap((p) => p.filter((_, i) => i % 2 === 0));
  const ys = floors.flatMap((p) => p.filter((_, i) => i % 2));
  const fx0 = Math.min(...points, start[0], end[0]), fy0 = Math.min(...ys, start[1], end[1]);
  const fx1 = Math.max(...points, start[0], end[0]), fy1 = Math.max(...ys, start[1], end[1]);
  const obstacles = solids.map((p) => ({
    poly: p.flat(), edges: edgesOf([p]),
    x0: Math.min(...p.map(([x]) => x)) - radius, x1: Math.max(...p.map(([x]) => x)) + radius,
    y0: Math.min(...p.map(([, y]) => y)) - radius, y1: Math.max(...p.map(([, y]) => y)) + radius
  }));
  const open = (x, y) => floors.some((p) => pointInPoly(x, y, p)) && !obstacles.some((o) => {
    if (x < o.x0 || x > o.x1 || y < o.y0 || y > o.y1) return false;
    return pointInPoly(x, y, o.poly) || o.edges.some(([[a, b], [c, d]]) => {
      const dx = c - a, dy = d - b, sq = dx * dx + dy * dy;
      const t = sq ? Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / sq)) : 0;
      return Math.hypot(x - a - t * dx, y - b - t * dy) < radius - 1e-6;
    });
  });
  if (!open(...start) || !open(...end)) return { path: null, endpoint: true };
  // Search a box around start/end first and grow it only when no route is found (a far door zone must not make a short route "too large").
  for (let pad = 2; ; pad *= 2) {
    const x0 = Math.max(fx0, Math.min(start[0], end[0]) - pad), y0 = Math.max(fy0, Math.min(start[1], end[1]) - pad);
    const x1 = Math.min(fx1, Math.max(start[0], end[0]) + pad), y1 = Math.min(fy1, Math.max(start[1], end[1]) + pad);
    const cols = Math.ceil((x1 - x0) / step) + 1, rows = Math.ceil((y1 - y0) / step) + 1;
    if (cols * rows > cells) return { path: null, tooLarge: true };
    const path = search(x0, y0, cols, rows);
    if (path) return { path };
    if (x0 <= fx0 && y0 <= fy0 && x1 >= fx1 && y1 >= fy1) return { path: null };
  }
  function search(x0, y0, cols, rows) {
    const n0 = cols * rows, pts = [...hubs.filter(([x, y]) => open(x, y))];
    const coord = (i) => (i < n0 ? [x0 + (i % cols) * step, y0 + Math.floor(i / cols) * step] : pts[i - n0]);
    const cell = ([x, y]) => Math.round((y - y0) / step) * cols + Math.round((x - x0) / step);
    const clear = ([x, y], [u, v]) => { const n = Math.ceil(Math.hypot(u - x, v - y) / 0.025); for (let k = 1; k < n; k++) if (!open(x + (u - x) * k / n, y + (v - y) * k / n)) return false; return true; };
    const links = pts.map((h, k) => {
      const near = [], c = cell(h);
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const i = c + dy * cols + dx;
        if (i >= 0 && i < n0 && Math.abs(((i % cols) - (c % cols))) <= 4) near.push(i);
      }
      const ok = near.filter((i) => open(...coord(i)) && Math.hypot(...coord(i).map((v, j) => v - h[j])) < 0.4 && clear(h, coord(i)));
      pts.forEach((o, m) => { if (m !== k && Math.hypot(o[0] - h[0], o[1] - h[1]) < 0.6 && clear(h, o)) ok.push(n0 + m); });
      return ok;
    });
    const extra = new Map(); // grid node -> hubs linked to it
    links.forEach((l, k) => l.forEach((i) => { if (i < n0) (extra.get(i) ?? extra.set(i, []).get(i)).push(n0 + k); }));
    const nodes = n0 + pts.length;
    const s0 = cell(start), t0 = cell(end);
    if (s0 < 0 || t0 < 0 || s0 >= n0 || t0 >= n0 || !open(...coord(s0)) || !open(...coord(t0))) return null;
    const prev = new Int32Array(nodes).fill(-1), q = [s0]; prev[s0] = s0;
    for (let i = 0; i < q.length && prev[t0] === -1; i++) {
      const p = q[i];
      let nb;
      if (p >= n0) nb = links[p - n0];
      else {
        const col = p % cols, [x, y] = coord(p);
        nb = [col > 0 ? p - 1 : -1, col + 1 < cols ? p + 1 : -1, p - cols, p + cols].filter((n) => {
          if (n < 0 || n >= n0 || prev[n] !== -1) return false;
          const [nx, ny] = coord(n);
          if (!open(nx, ny)) { prev[n] = -2; return false; }
          return open((x + nx) / 2, (y + ny) / 2);
        }).concat(extra.get(p) ?? []);
      }
      for (const n of nb) if (prev[n] === -1) { prev[n] = p; q.push(n); }
    }
    if (prev[t0] < 0) return null;
    const path = [end];
    for (let p = t0; p !== s0; p = prev[p]) path.push(coord(p));
    path.push(coord(s0), start);
    return path.reverse();
  }
}
