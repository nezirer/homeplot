// Snap a wall fitting to the closest face, keeping its width inside the wall and away from openings.
import { frame, local, freeAlong } from './structure-geo.js';
export function snapElectrical(plan, item, width, depth) {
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
    if (!best || dist < best.dist) best = { x, z: -y, rot: ((Math.round(Math.atan2(f.nx * side, -f.ny * side) * 180 / Math.PI) % 360) + 360) % 360, dist };
  });
  return best;
}
