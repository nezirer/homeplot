// Persisted design state: version migrations and wall re-seating. No three.js import so it runs in Node.
// deps = { defaults, catalog, walls, wallColor, newItem, backup? }
//   defaults: DEFAULT_ITEMS, catalog: CATALOG, walls: WALLS, wallColor: current default,
//   newItem(o) -> item with a fresh uid, backup(s) called with the pre-v6 save before re-seating.
const DEG = Math.PI / 180;
export const VERSION = 9;
export const OLD_WALL_COLOR = '#f4f1ec'; // pre-v3 default

export const freshState = (deps) => ({ v: VERSION, items: deps.defaults.map(deps.newItem).map((i) => resnap(i, deps)), paint: {}, floors: {}, wallColor: deps.wallColor });

// Brings a save up to VERSION in place and returns it; saves/imports without v are treated as v1.
// Format 9 is where Homeplot starts. Older saves only came from the private prototype it grew out of, whose steps
// added that flat's own fittings; here they keep their items as they are and only get the generic fixes below.
// New format changes add their own step after these: idempotent, touching only what the user has not changed.
export function migrate(s, deps) {
  const { wallColor } = deps;
  if (!s.v) s.v = 1;
  if (s.v < 3 && s.wallColor === OLD_WALL_COLOR) s.wallColor = wallColor; // v3: new default wall colour
  if (s.v < 6) { deps.backup?.(s); s.items.forEach((i) => resnap(i, deps)); } // v6: walls on their true centre lines; re-seat wall items
  if (s.v < VERSION) s.v = VERSION;
  return s;
}
// Moves a wall-type item back onto the wall it was facing away from (keeps its rotation).
export function resnap(it, { catalog, walls }) {
  const def = catalog[it.type];
  if (!def?.wall) return it;
  const d = it.d ?? def.d, fx = Math.sin((it.rot || 0) * DEG), fz = Math.cos((it.rot || 0) * DEG);
  let best = null;
  for (const [x1, y1, x2, y2, t] of walls) {
    const dx = x2 - x1, dz = -(y2 - y1), L = Math.hypot(dx, dz);
    if (L < 0.3) continue;
    const ux = dx / L, uz = dz / L, s = (it.x - x1) * ux + (it.z + y1) * uz;
    if (s < 0 || s > L) continue;
    let nx = -uz, nz = ux;
    if (nx * fx + nz * fz < 0) { nx = -nx; nz = -nz; }
    if (nx * fx + nz * fz < 0.95) continue; // item must face away from this wall
    const dist = (it.x - x1) * nx + (it.z + y1) * nz, gap = dist - t / 2 - d / 2;
    if (dist > 0 && gap > -0.2 && gap < 0.15 && (!best || Math.abs(gap) < Math.abs(best.gap))) best = { gap, nx, nz };
  }
  if (best) { it.x = Math.round((it.x - best.nx * (best.gap - 0.005)) * 1000) / 1000; it.z = Math.round((it.z - best.nz * (best.gap - 0.005)) * 1000) / 1000; }
  return it;
}

// Round to whole millimetres, so saves carry no float noise like 5.2860000000000005.
export const mm = (v) => Math.round(v * 1000) / 1000;

// Items a Yapı wall move carried are saved without a design-undo step, so every design-history snapshot (JSON) gets the
// same delta: a later design undo/redo keeps them at the wall, and the Yapı undo (minus the delta) lands them exactly
// where they were. deltas: Map uid -> { type, dx, dz } (three coords). The type must match too: an imported design can
// reuse a uid of an older snapshot's item. Returns the input string itself when nothing in it moved.
export function shiftSnapshot(json, deltas) {
  const s = JSON.parse(json);
  let hit = false;
  for (const it of s.items || []) {
    const d = deltas.get(it.uid);
    if (!d || d.type !== it.type) continue;
    it.x = mm(it.x + d.dx); it.z = mm(it.z + d.dz); hit = true;
  }
  return hit ? JSON.stringify(s) : json;
}
// Adds [[uid, dx, dz]] for the items of design s to a pending deltas map (see shiftSnapshot).
export function addShift(deltas, list, items) {
  for (const [uid, dx, dz] of list) {
    const it = items.find((i) => i.uid === uid); if (!it) continue;
    const d = deltas.get(uid);
    if (d && d.type === it.type) { d.dx += dx; d.dz += dz; } else deltas.set(uid, { type: it.type, dx, dz });
  }
  return deltas;
}

// Dışa aktar JSON → the new design. Notes and requests belong to the house: a file without them keeps the current ones.
export function importDesign(file, current, defaults) {
  const s = { ...defaults, ...file };
  if (!Array.isArray(file.notes)) s.notes = current.notes || [];
  if (!Array.isArray(file.requests)) s.requests = current.requests || [];
  return s;
}
