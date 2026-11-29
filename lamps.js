// Evening lights: which placed items are lamps, where their bulbs are, and one ceiling light for each room that has
// no lamp. Pure (no DOM, no three.js), tested in Node; render.js turns the points into lights.
import { pointInPoly, labelPoint } from './measure-geo.js';

// A catalog entry is a lamp when it says so (`light: true` or `light: { kind, y }` in models.json / CATALOG; `light: false`
// opts out) or its name or category reads like one. kind: 'hang' = bulb near the bottom (pendant, chandelier, ceiling
// light), 'stand' = bulb near the top (floor / table lamp, sconce). y = bulb height above the item's origin, metres.
export const LAMP_RE = /lamba|lambader|avize|aplik|abajur|sarkıt|sarkit|spot|aydınlatma|plafonyer|lamp|pendant|chandelier|sconce|ceiling light/i;
export function lampOf(def) {
  if (!def || def.light === false) return null;
  if (!def.light && !LAMP_RE.test(`${def.name || ''} ${def.cat || ''}`)) return null;
  const o = typeof def.light === 'object' ? def.light : {};
  return { kind: o.kind || ((def.y || 0) + def.h >= 1.6 && (def.y || 0) > 0.5 ? 'hang' : 'stand'), y: o.y };
}

// Bulb positions in three coords [{ x, y, z, uid }] for the items that are lamps (item `lightOff: true` = switched off)
// plus { x, y, z, room } for each room without a lamp in it: a ceiling light 25 cm under the ceiling at the room's
// label point. rooms = plan ROOMS ([name, floor, pts, opts]), wallH = ceiling height.
const spot = new Map();
export function lampPoints(items, catalog, rooms, wallH) {
  const out = [];
  for (const it of items) {
    const def = catalog[it.type], l = lampOf(def);
    if (!l || it.lightOff) continue;
    const h = it.h ?? def.h, y0 = it.y ?? def.y ?? 0;
    const by = l.y != null ? l.y * (h / def.h) : l.kind === 'hang' ? h * 0.15 : h * 0.85;
    out.push({ x: it.x, y: y0 + by, z: it.z, uid: it.uid });
  }
  rooms.forEach(([, , pts], ri) => {
    if (out.some((p) => p.uid != null && pointInPoly(p.x, -p.z, pts))) return;
    const key = pts.join(','); // labelPoint is a grid search (~10 ms a room): cached per room outline
    if (!spot.has(key)) spot.set(key, labelPoint(pts, 0.1));
    const [x, y] = spot.get(key);
    out.push({ x, y: wallH - 0.25, z: -y, room: ri });
  });
  return out;
}
