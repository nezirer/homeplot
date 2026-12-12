import { edgesOf, pointInPoly } from './measure-geo.js';
import { frame, hostWall, local } from './structure-geo.js';

// A pedestrian envelope on a 10 cm grid. Walls are solid except at floor-level openings.
export function passageRoute(plan, items, start, end, width = 0.8) {
  const radius = width / 2, step = 0.1, cells = 20000;
  const rooms = plan.rooms.map(([, , pts]) => pts);
  const openings = plan.openings.map((o) => hostWall(plan, o));
  const portals = [], solids = [...items];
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
      from = Math.max(from, b);
    }
    if (from < f.L) solids.push(rect(from, f.L));
  }
  const floors = [...rooms, ...portals];
  if (!floors.length) return { path: null };
  const points = floors.flatMap((p) => p.filter((_, i) => i % 2 === 0));
  const ys = floors.flatMap((p) => p.filter((_, i) => i % 2));
  const x0 = Math.min(...points, start[0], end[0]), y0 = Math.min(...ys, start[1], end[1]);
  const cols = Math.ceil((Math.max(...points, start[0], end[0]) - x0) / step) + 1;
  const rows = Math.ceil((Math.max(...ys, start[1], end[1]) - y0) / step) + 1;
  if (cols * rows > cells) return { path: null, tooLarge: true };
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
  const cell = ([x, y]) => Math.round((y - y0) / step) * cols + Math.round((x - x0) / step);
  const coord = (i) => [x0 + (i % cols) * step, y0 + Math.floor(i / cols) * step];
  const a = cell(start), b = cell(end);
  if (!open(...start) || !open(...end) || !open(...coord(a)) || !open(...coord(b))) return { path: null, endpoint: true };
  const prev = new Int32Array(cols * rows).fill(-1), q = [a]; prev[a] = a;
  for (let i = 0; i < q.length && prev[b] === -1; i++) {
    const p = q[i], col = p % cols, [x, y] = coord(p);
    for (const n of [col > 0 ? p - 1 : -1, col + 1 < cols ? p + 1 : -1, p - cols, p + cols]) {
      if (n < 0 || n >= prev.length || prev[n] !== -1) continue;
      const [nx, ny] = coord(n);
      if (!open(nx, ny)) { prev[n] = -2; continue; }
      if (!open((x + nx) / 2, (y + ny) / 2)) continue;
      prev[n] = p; q.push(n);
    }
  }
  if (prev[b] < 0) return { path: null };
  const path = [end];
  for (let p = b; p !== a; p = prev[p]) path.push(coord(p));
  path.push(coord(a), start);
  return { path: path.reverse() };
}
