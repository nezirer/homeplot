// The flat being designed is data: projects/<id>/plan.json (project from ?p=<id>, default 'ev'; Node always 'ev', or the file in env EV_PLAN: npm test freezes it).
// { name, wallH, faceWalls, openings, rooms, defaultItems, center?, north?, notes? } — formats below.
// Plan coordinates in meters, +y = top of the 2D plan. Three.js uses (x, height, -y).
import { toCentreLines, trimOrphanEnds, buildWalls, roundPlan } from './plan-geo.js';
// The pure geometry lives in plan-geo.js (importable without loading a plan); re-exported for app.js / structure*.js.
export { toCentreLines, trimOrphanEnds, buildWalls, roundPlan };

const ID = /^[a-z0-9-]{2,40}$/;
export const PROJECT = (() => { const p = globalThis.location && new URLSearchParams(location.search).get('p'); return p && ID.test(p) ? p : 'ev'; })();
const response = globalThis.location ? await fetch(`projects/${PROJECT}/plan.json`) : null;
if (response && !response.ok) throw new Error(`plan ${PROJECT}: HTTP ${response.status}`);
export const PLAN_ETAG = response?.headers.get('ETag');
export const PLAN = response
  ? await response.json()
  : JSON.parse((await import('node:fs')).readFileSync(process.env.EV_PLAN || new URL(`../projects/${PROJECT}/plan.json`, import.meta.url), 'utf8').replace(/^\uFEFF/, '')); // a BOM (some editors write one) is not JSON

export const WALL_H = PLAN.wallH;
// faceWalls: [x1, y1, x2, y2, thickness, height?] face lines (body on the left), converted to centre lines in plan-geo.js.

// openings: [kind, x, y, sillHeight, width, height, rotationDeg]
// D door, W window, G glazed balcony door (half open slider), E entrance (closed leaf), P passage (cased, no leaf).
export const OPENINGS = PLAN.openings;

// rooms: [name, floorPreset, [x1,y1, x2,y2, ...], options]  options: trim = wall frames + coffered ceiling,
// tile = full-height wall tiles, coffer/drop = [x1,y1,x2,y2] ceiling areas, tray, beam: 'E'|'S'|...
export const ROOMS = PLAN.rooms;

export const WALLS = trimOrphanEnds(toCentreLines(PLAN.faceWalls), ROOMS);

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

// defaultItems: starting furniture. three.js coords (x, z = -planY), rot in degrees, front of each item faces +z
// before rotation. Built-ins are placed against the wall's inner face (room polygons follow wall centre lines in places).
// fitted: true = built-in (also appended to older saves on upgrade, see state.js).
export const DEFAULT_ITEMS = PLAN.defaultItems;
