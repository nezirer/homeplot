// Vector plan for printing or sending with a project. Coordinates in the drawing are metres.
import { footprint, labelPoint } from './measure-geo.js';
import { frame, hostWall, local } from './structure-geo.js';
import { roomArea, roomHoles } from './rooms-geo.js';
import { buildWalls } from './plan-geo.js';

const escapeXml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const pt = ([x, y]) => `${x},${-y}`;
const polygon = (points, attrs) => `<polygon points="${points.map(pt).join(' ')}" ${attrs}/>`;
const line = ([x, y], [u, v], attrs = '') => `<line x1="${x}" y1="${-y}" x2="${u}" y2="${-v}" ${attrs}/>`;
const label = (text, x, y, extra = '') => `<text x="${x}" y="${-y}" ${extra}>${escapeXml(text)}</text>`;

export function planSheet(plan, items, dimensions = [], swings = []) {
  const walls = plan.faceWalls.map(frame), solid = plan.faceWalls.filter((_, i) => walls[i].L > 0);
  // each wall's ends with its joints closed (as in 3D), as distances along its face line
  const ends = new Map(buildWalls({ ...plan, faceWalls: solid }).map((w, i) => {
    const wi = plan.faceWalls.indexOf(solid[i]), along = (x, y) => local(walls[wi], x, y).along;
    return [wi, [along(w[0], w[1]), along(w[2], w[3])]];
  }));
  const holes = roomHoles(solid, plan.rooms);
  const bounds = walls.flatMap((f) => f.L > 0 ? [[f.x1, f.y1], [f.x1 + f.ux * f.L + f.nx * f.t, f.y1 + f.uy * f.L + f.ny * f.t]] : []);
  bounds.push(...dimensions.flat(), ...items.flatMap(footprint));
  if (!bounds.length) bounds.push([-2, -2], [2, 2]);
  const xs = bounds.map(([x]) => x), ys = bounds.map(([, y]) => y);
  const left = Math.min(...xs) - 0.65, top = -Math.max(...ys) - 0.9;
  const width = Math.max(4, Math.max(...xs) - left + 0.65), height = -Math.min(...ys) - top + 0.7;
  const doors = plan.openings.map((o) => hostWall(plan, o));
  const layers = [];
  for (const [ri, [name, , pts]] of plan.rooms.entries()) {
    const poly = Array.from({ length: pts.length / 2 }, (_, i) => pts.slice(i * 2, i * 2 + 2));
    if (poly.length < 3) continue;
    layers.push(polygon(poly, 'fill="#f1f0eb"'));
    const [x, y] = labelPoint(pts);
    layers.push(label(`${name} · ${roomArea(pts, holes[ri]).toFixed(1)} m²`, x, y, 'text-anchor="middle"'));
  }
  walls.forEach((f, wi) => {
    if (!(f.L > 0)) return;
    const at = (a, off) => [f.x1 + f.ux * a + f.nx * off, f.y1 + f.uy * a + f.ny * off];
    const block = (a, b) => { if (b > a) layers.push(polygon([at(a, 0), at(b, 0), at(b, f.t), at(a, f.t)], 'fill="#23282c"')); };
    const gaps = plan.openings.flatMap((o, i) => doors[i] === wi ? [{ o, a: local(f, o[1], o[2]).along }] : []).sort((x, y) => x.a - y.a);
    const [from, to] = ends.get(wi);
    let start = from;
    for (const { o, a } of gaps) {
      const lo = Math.max(0, a - o[4] / 2), hi = Math.min(f.L, a + o[4] / 2);
      block(start, lo); start = Math.max(start, hi);
      if (['W', 'G'].includes(o[0])) for (const side of [0.3, 0.7]) layers.push(line(at(lo, f.t * side), at(hi, f.t * side), 'stroke="#36647d"'));
      const [x, y] = at(a, -0.12);
      layers.push(label(`${o[0] === 'W' ? 'Pencere' : o[0] === 'P' ? 'Geçiş' : 'Kapı'} ${Math.round(o[4] * 100)}`, x, y, 'text-anchor="middle" font-size=".10"'));
    }
    block(start, to);
    const [x, y] = at(f.L / 2, f.t + 0.14);
    layers.push(label(`${Math.round(f.L * 100)} cm`, x, y, 'text-anchor="middle" font-size=".11" fill="#36536a"'));
  });
  for (const { hx, hy, cx, cy, ox, oy, r } of swings) {
    const closed = [hx + cx * r, hy + cy * r], open = [hx + ox * r, hy + oy * r];
    layers.push(line([hx, hy], open, 'stroke="#34444d"'));
    // SVG y is down, so its sweep sign is the opposite of the plan's.
    const sweep = cx * oy - cy * ox < 0 ? 1 : 0;
    layers.push(`<path d="M ${pt(closed)} A ${r} ${r} 0 0 ${sweep} ${pt(open)}" fill="none" stroke="#34444d"/>`);
  }
  for (const item of items) {
    layers.push(polygon(footprint(item), 'fill="#95adbc" fill-opacity=".36" stroke="#557180"'));
    layers.push(label(item.name, item.x, -item.z, 'text-anchor="middle" font-size=".10"'));
  }
  for (const [a, b] of dimensions) {
    layers.push(line(a, b, 'stroke="#9a410c"'));
    layers.push(label(`${Math.round(Math.hypot(a[0] - b[0], a[1] - b[1]) * 100)} cm`, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.06, 'text-anchor="middle" fill="#9a410c"'));
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${width} ${height}" font-family="system-ui,sans-serif" font-size=".14" stroke-width=".016">
  <rect x="${left}" y="${top}" width="${width}" height="${height}" fill="white"/>
  ${label(plan.name, left + 0.25, -top - 0.35, 'font-size=".22" font-weight="700"')}
  ${layers.join('\n')}
  ${line([left + 0.25, -top - height + 0.25], [left + 1.25, -top - height + 0.25], 'stroke="#23282c"')}
  ${label('1 m', left + 0.75, -top - height + 0.33, 'text-anchor="middle" font-size=".10"')}
</svg>`;
}
