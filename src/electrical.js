// Snap a wall fitting to the closest face, keeping its width inside the wall and away from openings.
import { frame, local, hostWall, freeAlong, itemsOnWall } from './structure-geo.js';
export function snapElectrical(plan, item, width, depth, bottom = 0, height = 0) {
  let best = null;
  plan.faceWalls.forEach((wall, wi) => {
    const f = frame(wall);
    if (f.L < width) return;
    const q = local(f, item.x, -item.z), a = freeAlong(plan, wi, q.along, width);
    if (a == null) return;
    const side = q.off >= f.t / 2 ? 1 : -1;
    const off = f.t / 2 + side * (f.t / 2 + depth / 2 + 0.005);
    const x = f.x1 + f.ux * a + f.nx * off, y = f.y1 + f.uy * a + f.ny * off;
    const dist = Math.hypot(item.x - x, -item.z - y);
    if (!best || dist < best.dist) best = { x, z: -y, rot: ((Math.round(Math.atan2(f.nx * side, -f.ny * side) * 180 / Math.PI) % 360) + 360) % 360, dist, wallHeight: wall[5] ?? plan.wallH ?? Infinity };
  });
  return best && bottom + height <= best.wallHeight + 1e-9 ? best : null;
}

// Choose one actual host by matching the fitting's facing normal as well as proximity.
export function hostedElectrical(plan, wi, polys) {
  return polys.filter((item) => fittingHost(plan, item) === wi).map(({ uid }) => uid);
}
export function fittingHost(plan, item) {
  let best = null;
  for (let i = 0; i < plan.faceWalls.length; i++) {
    const f = frame(plan.faceWalls[i]);
    if (!itemsOnWall(plan, i, [item]).length) continue;
    const r = (item.rot || 0) * Math.PI / 180, fx = Math.sin(r), fy = -Math.cos(r);
    const off = item.poly.reduce((sum, [x, y]) => sum + local(f, x, y).off, 0) / item.poly.length;
    const side = off > f.t / 2 ? 1 : -1;
    if ((fx * f.nx + fy * f.ny) * side < 0.95) continue;
    const gap = Math.abs(off - (side > 0 ? f.t : 0));
    if (!best || gap < best.gap) best = { i, gap };
  }
  return best?.i ?? -1;
}

// Fittings hosted by wall wi in every design: [{ name, count }] in variant order; `names` maps variant id -> name.
// Sinks without a variant (PLAN.defaultItems) count under "Varsayılan yerleşim".
export function fittingsByVariant(plan, wi, all, names) {
  const out = new Map();
  for (const p of [...all.active, ...all.inactive, ...all.defaults]) {
    if (fittingHost(plan, p) !== wi) continue;
    const name = p.variant === null ? 'Varsayılan yerleşim' : names[p.variant] || p.variant;
    out.set(name, (out.get(name) || 0) + 1);
  }
  return [...out].map(([name, count]) => ({ name, count }));
}
export function blockedText(groups) {
  const n = groups.reduce((a, g) => a + g.count, 0);
  return `Bu duvarda ${n} elektrik elemanı var (${groups.map((g) => `${g.name}: ${g.count}`).join(', ')}). Önce taşı ya da sil.`;
}

// Only the far face moves when thickness changes; return reversible three-coordinate deltas.
export function electricalThicknessMoves(plan, wi, polys, thickness) {
  const f = frame(plan.faceWalls[wi]), ids = new Set(hostedElectrical(plan, wi, polys)), dt = thickness - f.t;
  return polys.filter(({ uid, poly }) => ids.has(uid) && poly.reduce((sum, p) => sum + local(f, p[0], p[1]).off, 0) / poly.length > f.t / 2)
    .map(({ uid }) => [uid, f.nx * dt, -f.ny * dt]);
}

// For thickness-only edits the near face does not move. Other wall edits affect both faces.
export function affectedElectrical(plan, wi, polys, nextWall) {
  const wall = plan.faceWalls[wi];
  if (nextWall && wall.slice(0, 4).every((v, i) => v === nextWall[i]) && wall[4] !== nextWall[4])
    return electricalThicknessMoves(plan, wi, polys, nextWall[4]).map(([uid]) => uid);
  return hostedElectrical(plan, wi, polys);
}
// Refuse reused ids and leave fittings that have been moved since the original edit untouched.
export function eligibleElectrical(meta, moves, items, sign) {
  const byId = new Map(items.map((item) => [item.uid, item])), out = new Set();
  for (const [uid, dx, dz] of moves) {
    const old = meta.find((v) => v.uid === uid); if (!old) continue;
    const item = byId.get(uid), x = old.x + (sign < 0 ? dx : 0), z = old.z + (sign < 0 ? dz : 0);
    if (item?.type === old.type && Math.abs(item.x - x) < 0.002 && Math.abs(item.z - z) < 0.002) out.add(uid);
  }
  return out;
}

// Match the physical face across a translation or thickness edit. Changes in
// length alone must never slide a socket along its wall. z = -planY.
export function fittingChanges(before, after, fittings) {
  const moves = [];
  if (!fittings.length) return moves;
  const openings = after.openings.map((o) => ({ o, wall: hostWall(after, o) }));
  for (const item of fittings) {
    const wi = fittingHost(before, item);
    if (wi < 0) continue;
    const a = frame(before.faceWalls[wi]), b = after.faceWalls[wi] && frame(after.faceWalls[wi]);
    if (!b || !(b.L > 0)) return null;
    const far = local(a, ...item.poly[0]).off > a.t / 2;
    const shift = local(a, b.x1, b.y1).off + (far ? b.t - a.t : 0);
    const dx = a.nx * shift, dz = -a.ny * shift;
    const poly = item.poly.map(([x, y]) => [x + dx, y - dz]);
    const along = poly.map(([x, y]) => local(b, x, y).along);
    const lo = Math.min(...along), hi = Math.max(...along);
    if (lo < -0.002 || hi > b.L + 0.002 || fittingHost(after, { ...item, poly }) !== wi) return null;
    for (const { o, wall } of openings) {
      if (wall !== wi || item.y + item.h <= o[3] || item.y >= o[3] + o[5]) continue;
      const mid = local(b, o[1], o[2]).along;
      if (hi > mid - o[4] / 2 - 0.049 && lo < mid + o[4] / 2 + 0.049) return null;
    }
    if (Math.abs(shift) >= 0.0005) moves.push({ variant: item.variant, uid: item.uid, dx, dz });
  }
  return moves;
}
