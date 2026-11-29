// The flat being designed is data: projects/<id>/plan.json (project from ?p=<id>, default 'ev'; Node always 'ev', or the file in env EV_PLAN: npm test freezes it).
// { name, wallH, faceWalls, openings, rooms, defaultItems, center?, north?, notes? } — formats below.
// Plan coordinates in meters, +y = top of the 2D plan. Three.js uses (x, height, -y).
const ID = /^[a-z0-9-]{2,40}$/;
export const PROJECT = (() => { const p = globalThis.location && new URLSearchParams(location.search).get('p'); return p && ID.test(p) ? p : 'ev'; })();
export const PLAN = globalThis.location
  ? await fetch(`projects/${PROJECT}/plan.json`).then((r) => { if (!r.ok) throw new Error(`plan ${PROJECT}: HTTP ${r.status}`); return r.json(); })
  : JSON.parse((await import('node:fs')).readFileSync(process.env.EV_PLAN || new URL(`./projects/${PROJECT}/plan.json`, import.meta.url), 'utf8'));

export const WALL_H = PLAN.wallH;

// faceWalls: [x1, y1, x2, y2, thickness, height?]  height 1.0 = balcony parapet (glazed above)
// Homestyler gives each wall as one FACE line; the body lies on the left of x1,y1 -> x2,y2 (doors, windows and
// both rooms' floor edges confirm it). WALLS below is converted to centre lines with joints closed.
export function toCentreLines(faces) {
  const walls = faces.map(([x1, y1, x2, y2, t, h]) => {
    const L = Math.hypot(x2 - x1, y2 - y1), nx = -(y2 - y1) / L * t / 2, ny = (x2 - x1) / L * t / 2;
    return [x1 + nx, y1 + ny, x2 + nx, y2 + ny, t, h];
  });
  // Close joints. T joint (the other wall carries on past us): stop on its near face, so we never poke into the
  // next room. L corner (the other wall ends here too): run to its far face so the outside corner is filled.
  // Ends that already overshoot (Homestyler data) are pulled back the same way.
  const geo = walls.map(([x1, y1, x2, y2, t]) => { const L = Math.hypot(x2 - x1, y2 - y1); return { x1, y1, L, t, ux: (x2 - x1) / L, uy: (y2 - y1) / L }; });
  return walls.map((w, i) => {
    const out = [...w], g = geo[i];
    for (const end of [0, 1]) {
      const ex = end ? w[2] : w[0], ey = end ? w[3] : w[1], vx = end ? g.ux : -g.ux, vy = end ? g.uy : -g.uy;
      let best = null;
      geo.forEach((o, j) => {
        if (j === i) return;
        const nx = -o.uy, ny = o.ux, dot = vx * nx + vy * ny;
        if (Math.abs(dot) < 0.7) return; // only walls we run into, not parallel neighbours
        const p = (ex - o.x1) * nx + (ey - o.y1) * ny, sg = Math.sign(dot);
        const kNear = (-sg * o.t / 2 - p) / dot, kFar = (sg * o.t / 2 - p) / dot;
        if (kNear > 0.35 || kFar < -0.02 || kNear < -0.35) return;
        const s = (ex + vx * kNear - o.x1) * o.ux + (ey + vy * kNear - o.y1) * o.uy;
        if (s < -o.t / 2 - 0.01 || s > o.L + o.t / 2 + 0.01) return;
        const through = s > g.t / 2 + 0.03 && s < o.L - g.t / 2 - 0.03;
        if (!best || kNear < best.kNear) best = { kNear, k: through ? kNear + 0.005 : kFar };
      });
      if (best) { out[end ? 2 : 0] = ex + vx * best.k; out[end ? 3 : 1] = ey + vy * best.k; }
    }
    return out;
  });
}

// openings: [kind, x, y, sillHeight, width, height, rotationDeg]
// D door, W window, G glazed balcony door (half open slider), E entrance (closed leaf), P passage (cased, no leaf).
export const OPENINGS = PLAN.openings;

// rooms: [name, floorPreset, [x1,y1, x2,y2, ...], options]  options: trim = wall frames + coffered ceiling,
// tile = full-height wall tiles, coffer/drop = [x1,y1,x2,y2] ceiling areas, tray, beam: 'E'|'S'|...
export const ROOMS = PLAN.rooms;

export const WALLS = trimOrphanEnds(toCentreLines(PLAN.faceWalls), ROOMS);

// Centre-line walls of any plan object (the Yapı tool builds from an edited copy).
export const buildWalls = (plan) => trimOrphanEnds(toCentreLines(plan.faceWalls), plan.rooms);
// Swap the live plan for an edited one. WALLS/OPENINGS/ROOMS are shared by reference (app, measure), so they are
// updated in place.
export function applyPlan(plan) {
  roundPlan(plan);
  Object.assign(PLAN, { faceWalls: plan.faceWalls, rooms: plan.rooms, openings: OPENINGS });
  OPENINGS.splice(0, OPENINGS.length, ...plan.openings);
  ROOMS.splice(0, ROOMS.length, ...plan.rooms);
  PLAN.rooms = ROOMS;
  WALLS.splice(0, WALLS.length, ...buildWalls(PLAN));
}

// Rounds every number of the edited parts of a plan (walls, openings, rooms with their options, starting items) to
// whole millimetres, so a Yapı edit saves no float noise like 5.2860000000000005. Returns the plan.
export function roundPlan(plan) {
  // in place: PLAN.defaultItems is DEFAULT_ITEMS, shared by reference
  const r = (v) => {
    if (typeof v === 'number') return Math.round(v * 1000) / 1000;
    if (v && typeof v === 'object') for (const k of Object.keys(v)) v[k] = r(v[k]);
    return v;
  };
  for (const k of ['faceWalls', 'openings', 'rooms', 'defaultItems']) if (Array.isArray(plan[k])) r(plan[k]);
  return plan;
}

// Cuts wall ends that stick out into nothing: a stretch with no room on either face and not inside another wall
// (overshoots in the Homestyler data and joint extensions that reached past a corner).
export function trimOrphanEnds(walls, rooms) {
  const inPoly = (x, y, p) => { let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) { const xi = p[i], yi = p[i + 1], xj = p[j], yj = p[j + 1]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  const inRoom = (x, y) => rooms.some(([, , pts]) => inPoly(x, y, pts));
  const inWall = (x, y, skip) => walls.some(([x1, y1, x2, y2, t], j) => {
    if (j === skip) return false;
    const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L, s = (x - x1) * ux + (y - y1) * uy;
    return s > -0.005 && s < L + 0.005 && Math.abs(-(x - x1) * uy + (y - y1) * ux) < t / 2 + 0.005;
  });
  return walls.map((w, i) => {
    const [x1, y1, x2, y2, t, h] = w, L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L, nx = -uy, ny = ux;
    const needed = (s) => { // this slice faces a room, or nothing else holds it up at the centre
      const cx = x1 + ux * s, cy = y1 + uy * s, o = t / 2 + 0.03;
      return inRoom(cx + nx * o, cy + ny * o) || inRoom(cx - nx * o, cy - ny * o) || inWall(cx, cy, i);
    };
    const step = 0.01;
    // a wall that faces no room anywhere (outer walls drawn before any room exists) is kept as drawn
    const faces = (s) => { const cx = x1 + ux * s, cy = y1 + uy * s, o = t / 2 + 0.03; return inRoom(cx + nx * o, cy + ny * o) || inRoom(cx - nx * o, cy - ny * o); };
    let any = false;
    for (let s = step / 2; s < L && !any; s += 0.1) any = faces(s);
    if (!any) return w;
    let a = 0, b = L;
    while (a < L && !needed(a + step / 2)) a += step;
    while (b > a && !needed(b - step / 2)) b -= step;
    if (b - a < 0.05) return w; // nothing sensible left: keep as drawn
    return [x1 + ux * a, y1 + uy * a, x1 + ux * b, y1 + uy * b, t, h];
  });
}

// defaultItems: starting furniture. three.js coords (x, z = -planY), rot in degrees, front of each item faces +z
// before rotation. Built-ins are placed against the wall's inner face (room polygons follow wall centre lines in places).
// fitted: true = built-in (also appended to older saves on upgrade, see state.js).
export const DEFAULT_ITEMS = PLAN.defaultItems;
