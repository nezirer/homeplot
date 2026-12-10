// Snap a wall fitting to the closest face, keeping its width inside the wall and away from openings.
import { frame, local, freeAlong, itemsOnWall } from './structure-geo.js';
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

// Only the far face moves when thickness changes; return reversible three-coordinate deltas.
export function electricalThicknessMoves(plan, wi, polys, thickness) {
  const f = frame(plan.faceWalls[wi]), ids = new Set(itemsOnWall(plan, wi, polys)), dt = thickness - f.t;
  return polys.filter(({ uid, poly }) => ids.has(uid) && poly.reduce((sum, p) => sum + local(f, p[0], p[1]).off, 0) / poly.length > f.t / 2)
    .map(({ uid }) => [uid, f.nx * dt, -f.ny * dt]);
}
