// Pure plan geometry of door leaves (metres, +y up on the plan). No three.js, no DOM.
//
// A door is { type: 'swing', leaves, def, openTo, max } (amounts in degrees) or
// { type: 'slide', a, b, th, move, pop, def, openTo: 100, max: 100, pocket? } (amounts in percent of the travel).
// A swing leaf { hx, hy, cx, cy, ox, oy, r, th }: hinge line point, closed direction, direction at 90°, width, thickness.
// def = the amount shown until somebody changes it; null = today's balcony door (open, leaf not drawn).
const DEG = Math.PI / 180;
export const SWING_LIMIT = 170; // the handle stops a leaf before it lies flat on the wall

// Centre line of a swing leaf at `deg`: [hinge end, free end]. The thickness stays behind the leaf, so a closed
// leaf is flush with the hinge line and a leaf at 90° stands just inside the opening.
export function leafSeg({ hx, hy, cx, cy, ox, oy, r, th }, deg) {
  const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG);
  const dx = cx * c + ox * s, dy = cy * c + oy * s, x = hx + (cx * s - ox * c) * th / 2, y = hy + (cy * s - oy * c) * th / 2;
  return [[x, y], [x + dx * r, y + dy * r]];
}
// Where a leaf-local group (x along the leaf, z across it) stands; rot is the plan angle = three's rotation.y.
export function leafPose(leaf, deg) {
  const [a, b] = leafSeg(leaf, deg);
  return { x: a[0], y: a[1], rot: Math.atan2(b[1] - a[1], b[0] - a[0]) };
}
export function slideOffset({ move, pop }, pct) {
  const p = pct / 100, q = Math.min(1, p * 5); // a surface-mounted panel first leaves the reveal, then travels
  return [move[0] * p + pop[0] * q, move[1] * p + pop[1] * q];
}
// Leaf centre lines at an amount, for drawing and collision. null amount = no leaf there.
export function segments(door, amount) {
  if (amount == null) return [];
  if (door.type === 'swing') return door.leaves.map((l) => [...leafSeg(l, amount), l.th]);
  const [dx, dy] = slideOffset(door, amount);
  return [[[door.a[0] + dx, door.a[1] + dy], [door.b[0] + dx, door.b[1] + dy], door.th]];
}
function segDist(x, y, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
}
// Does a walker of radius r at (x, y) overlap a leaf? With `from` (where the walker is now) only a step that goes
// deeper counts, so a door that closed or opened onto the walker never traps them.
export function blocks(door, amount, x, y, r, from) {
  return segments(door, amount).some(([a, b, th]) => {
    const d = segDist(x, y, a, b);
    return d < r + th / 2 && (!from || d < segDist(from[0], from[1], a, b) - 1e-9);
  });
}
// Largest angle before the leaf runs into a wall. walls = WALLS (centre lines); the part of the host wall between
// `gap` = [wallIndex, from, to] (the opening, distances along the wall) is a hole.
export function maxSwing(leaf, walls, gap) {
  for (let deg = 1; deg <= SWING_LIMIT; deg++) {
    const [a, b] = leafSeg(leaf, deg);
    for (let k = 2; k <= 12; k++) { // the first sixth sits in the casing at the hinge
      const x = a[0] + (b[0] - a[0]) * k / 12, y = a[1] + (b[1] - a[1]) * k / 12;
      const hit = walls.some(([x1, y1, x2, y2, t], wi) => {
        const L = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / L, uy = (y2 - y1) / L;
        const along = (x - x1) * ux + (y - y1) * uy, off = Math.abs((y - y1) * ux - (x - x1) * uy);
        return along > 0 && along < L && off < t / 2 - 0.005 && !(gap && gap[0] === wi && along > gap[1] - 0.01 && along < gap[2] + 0.01);
      });
      if (hit) return deg - 1;
    }
  }
  return SWING_LIMIT;
}
// How far a sliding panel can travel beside opening cuts[i] ({ s, e } along a wall of `length`), and to which side.
export function slideTravel(cuts, i, length) {
  const c = cuts[i], width = c.e - c.s - 0.1;
  const left = c.s - (cuts[i - 1]?.e ?? 0), right = (cuts[i + 1]?.s ?? length) - c.e;
  const side = left >= width || left >= right ? -1 : 1;
  return { side, travel: Math.max(0, Math.min(width, (side < 0 ? left : right) - 0.02)) };
}
// Points of a leaf's free end from angle 0 to `to` (the swing arc).
export const arcPoints = (leaf, to, n = 24) => Array.from({ length: n + 1 }, (_, i) => leafSeg(leaf, to * i / n)[1]);
export const arcEnd = (door, amount) => Math.max(amount, Math.min(90, door.max));
const outline = ([a, b], th) => {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / L * th / 2, ny = (b[0] - a[0]) / L * th / 2;
  return [[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny], [a[0] + nx, a[1] + ny]];
};
// The architectural plan symbol as polylines [{ pts, dash? }]: leaf at its amount, plus the swing arc, or for a
// sliding panel an arrow along the travel (and the dashed pocket it disappears into).
export function symbol(door, amount) {
  const value = amount ?? door.openTo;
  const out = segments(door, value).map(([a, b, th]) => ({ pts: outline([a, b], th) }));
  if (door.type === 'swing') {
    for (const leaf of door.leaves) out.push({ pts: arcPoints(leaf, arcEnd(door, value)) });
    return out;
  }
  const { a, b, move, th } = door, len = Math.hypot(b[0] - a[0], b[1] - a[1]), travel = Math.hypot(...move);
  if (travel < 0.05) return out;
  const ux = move[0] / travel, uy = move[1] / travel;
  // the arrow runs beside the opening, on the panel's side of the wall
  const pl = Math.hypot(...door.pop), nx = pl ? door.pop[0] / pl : -uy, ny = pl ? door.pop[1] / pl : ux;
  const off = (door.pocket ? door.wall / 2 : pl + th / 2) + 0.07;
  const mx = (a[0] + b[0]) / 2 + nx * off, my = (a[1] + b[1]) / 2 + ny * off, h = Math.min(0.25, len * 0.3);
  const tip = [mx + ux * h, my + uy * h];
  out.push({ pts: [[mx - ux * h, my - uy * h], tip] });
  out.push({ pts: [[tip[0] - ux * 0.09 + nx * 0.05, tip[1] - uy * 0.09 + ny * 0.05], tip, [tip[0] - ux * 0.09 - nx * 0.05, tip[1] - uy * 0.09 - ny * 0.05]] });
  if (door.pocket) out.push({ pts: outline(segments(door, 100)[0], th + 0.02), dash: true });
  return out;
}
