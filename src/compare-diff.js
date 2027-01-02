// Karşılaştır: what differs between two designs of the same home. Pure (no three, no DOM), tested in Node.
// deps = { catalog, rooms, walls, wallColor, wallH }; rooms / walls are plan.js ROOMS / WALLS.
import { listRows, totals, roomAt, productInfo } from './shoplist.js';
import { renderLight } from './render-light.js';
import { skyOf, SKIES } from './skies.js';

const tr = (n, d = 0) => new Intl.NumberFormat('tr-TR', { maximumFractionDigits: d }).format(n);
export const money = (n) => tr(n, 2) + ' ₺';
export const signedMoney = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + money(Math.abs(n));

const LAMPS = { auto: 'otomatik', on: 'açık', off: 'kapalı' }, TEMPS = { warm: 'sıcak', neutral: 'nötr', cool: 'soğuk' };
const skyName = (s) => SKIES.find((k) => k.id === s.bg)?.name ?? (s.bg === 'photo' ? 'kendi fotoğrafın' : s.bg);
// A paint / floor value: a hex colour (shown as a swatch), a material name, or a sized stone { name, width, height }.
export function finish(v) {
  if (v && typeof v === 'object') return { text: `${v.name} ${tr(v.width * 100)}×${tr(v.height * 100)}` };
  return /^#[0-9a-f]{3,8}$/i.test(v) ? { color: v } : { text: String(v) };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function look(it, def) {
  const m = (k) => it[k] ?? def[k] ?? 0, info = productInfo(it, def);
  return {
    w: m('w'), d: m('d'), h: m('h'), y: it.y ?? def.y ?? 0, rot: ((it.rot || 0) % 360 + 360) % 360,
    color: it.color ?? def.color ?? '', price: Number.isFinite(info.price) ? info.price : null, brand: info.brand || '', link: info.link || '',
  };
}
const box = (it, p) => ({ x: it.x, z: it.z, y: p.y, w: p.w, d: p.d, h: p.h, rot: p.rot });

// Pairs the same piece of furniture across the two designs: same type, the shared uid first, else the nearest one in the
// same room (a variant made from the empty start plan has its own uids).
export function pairItems(a, b, rooms) {
  const pairs = [];
  a.forEach((x, i) => b.forEach((y, j) => {
    if (x.type !== y.type) return;
    const dist = Math.hypot(x.x - y.x, x.z - y.z), shared = x.uid === y.uid;
    if (shared || roomAt(rooms, x.x, x.z) === roomAt(rooms, y.x, y.z)) pairs.push({ i, j, cost: dist - (shared ? 1000 : 0) });
  }));
  pairs.sort((p, q) => p.cost - q.cost);
  const ua = new Set(), ub = new Set(), out = [];
  for (const { i, j } of pairs) if (!ua.has(i) && !ub.has(j)) { ua.add(i); ub.add(j); out.push([a[i], b[j]]); }
  a.forEach((x, i) => { if (!ua.has(i)) out.push([x, null]); });
  b.forEach((y, j) => { if (!ub.has(j)) out.push([null, y]); });
  return out;
}

function itemRows(a, b, { catalog, rooms }) {
  const known = (s) => (s.items || []).filter((it) => catalog[it.type]), rows = [];
  for (const [x, y] of pairItems(known(a), known(b), rooms)) {
    const it = y || x, def = catalog[it.type], p = x && look(x, def), q = y && look(y, def);
    const base = { kind: 'item', title: def.name, room: roomAt(rooms, it.x, it.z), a: x ? [box(x, p)] : [], b: y ? [box(y, q)] : [] };
    if (!x || !y) {
      const price = (q || p).price;
      rows.push({ ...base, status: x ? 'removed' : 'added', detail: x ? 'Kaldırıldı' : 'Eklendi', price: price == null ? null : (x ? -price : price) });
      continue;
    }
    const what = [], dist = Math.hypot(x.x - y.x, x.z - y.z), from = roomAt(rooms, x.x, x.z);
    if (from !== base.room) what.push(`${from} → ${base.room} taşındı`);
    else if (dist > 0.05) what.push(`${dist < 1 ? tr(dist * 100) + ' cm' : tr(dist, 1) + ' m'} taşındı`);
    const turn = Math.abs(((q.rot - p.rot + 540) % 360) - 180);
    if (turn > 1) what.push(`${tr(turn)}° döndürüldü`);
    const size = (s) => [s.w, s.d, s.h].map((v) => Math.round(v * 100)).join('×');
    if (size(p) !== size(q)) what.push(`ölçü ${size(p)} → ${size(q)} cm`);
    if (Math.abs(p.y - q.y) > 0.01) what.push(`yükseklik ${tr(p.y * 100)} → ${tr(q.y * 100)} cm`);
    const color = p.color !== q.color && !def.glb ? [p.color, q.color] : null; // a GLB keeps its own materials
    if (color) what.push('rengi değişti');
    if (p.price !== q.price) what.push(`fiyat ${p.price == null ? 'yok' : money(p.price)} → ${q.price == null ? 'yok' : money(q.price)}`);
    if (p.brand !== q.brand || p.link !== q.link) what.push('ürün bilgisi değişti');
    if (!!x.lightOff !== !!y.lightOff) what.push(y.lightOff ? 'ışığı kapatıldı' : 'ışığı açıldı');
    if (!what.length) continue;
    const detail = what.join(' · ');
    const price = p.price === q.price ? null : (q.price ?? 0) - (p.price ?? 0);
    rows.push({ ...base, status: 'changed', detail: detail[0].toLocaleUpperCase('tr') + detail.slice(1), colors: color, price });
  }
  return rows;
}

// A wall face as a thin box just in front of it. face 4 = right of the centre line, 5 = left (as buildWalls paints).
function faceBox(key, walls, wallH) {
  const [wi, face] = key.split(':').map(Number), [x1, y1, x2, y2, t, h = wallH] = walls[wi];
  const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L, side = face === 4 ? 1 : -1, off = side * (t / 2 + 0.02);
  return { x: (x1 + x2) / 2 + uy * off, z: -((y1 + y2) / 2 - ux * off), y: 0, w: L, d: 0.02, h, rot: Math.atan2(uy, ux) * 180 / Math.PI };
}
const polyMark = (pts, y) => ({ poly: pts, y });

// The rooms a wall face looks into. One face of a long wall can serve several rooms (paint is per wall face).
export function faceRooms(key, walls, rooms) {
  const [wi, face] = key.split(':').map(Number), [x1, y1, x2, y2, t] = walls[wi];
  const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L, off = (face === 4 ? 1 : -1) * (t / 2 + 0.04);
  const out = new Set(), n = Math.max(2, Math.ceil(L / 0.25));
  for (let j = 0; j < n; j++) {
    const a = (j + 0.5) * L / n, name = roomAt(rooms, x1 + ux * a + uy * off, -(y1 + uy * a - ux * off));
    if (name !== 'Oda dışı') out.add(name);
  }
  return [...out];
}

function finishRows(a, b, { walls, rooms, wallColor, wallH }) {
  const rows = [], baseA = a.wallColor || wallColor, baseB = b.wallColor || wallColor;
  const explicit = (s, k) => s.paint?.[k];
  const eff = (s, k, base) => explicit(s, k) || base;
  const all = rooms.map(([, , pts]) => polyMark(pts, 0.02));
  if (!same(baseA, baseB)) rows.push({ kind: 'paint', status: 'changed', room: 'Tüm ev', title: 'Genel duvar rengi', detail: 'Boyanmamış duvarlar', finishes: [finish(baseA), finish(baseB)], a: all, b: all });
  // a face that only follows the general colour is covered by the row above
  const changed = (k) => !same(eff(a, k, baseA), eff(b, k, baseB)) && (same(baseA, baseB) || explicit(a, k) || explicit(b, k));
  const borders = new Map(); // face key -> room names it borders
  walls.forEach((w, wi) => { for (const f of [4, 5]) if (Math.hypot(w[2] - w[0], w[3] - w[1]) > 0.02) borders.set(`${wi}:${f}`, faceRooms(`${wi}:${f}`, walls, rooms)); });
  const paintRow = (room, faces) => {
    const keys = faces.filter(changed);
    if (!keys.length) return;
    const value = (s, base) => { const v = new Set(keys.map((k) => JSON.stringify(eff(s, k, base)))); return v.size === 1 ? finish(JSON.parse([...v][0])) : { text: 'karışık' }; };
    const marks = keys.map((k) => faceBox(k, walls, wallH));
    rows.push({ kind: 'paint', status: 'changed', room, title: 'Duvar boyası', detail: keys.length === faces.length ? 'Tüm duvarlar' : `${keys.length} duvar yüzü`,
      finishes: [value(a, baseA), value(b, baseB)], a: marks, b: marks });
  };
  for (const [name] of rooms) paintRow(name, [...borders].filter(([, r]) => r.includes(name)).map(([k]) => k));
  paintRow('Dış yüzler', [...borders].filter(([, r]) => !r.length).map(([k]) => k));
  rooms.forEach(([name, floor, pts], ri) => {
    const x = a.floors?.[ri] || floor, y = b.floors?.[ri] || floor;
    if (!same(x, y)) rows.push({ kind: 'floor', status: 'changed', room: name, title: 'Zemin', detail: '', finishes: [finish(x), finish(y)], a: [polyMark(pts, 0.02)], b: [polyMark(pts, 0.02)] });
  });
  return rows;
}

function lightRows(a, b) {
  const p = renderLight(a), q = renderLight(b), what = [];
  if (p.lamps !== q.lamps) what.push(`lambalar ${LAMPS[p.lamps]} → ${LAMPS[q.lamps]}`);
  if (p.elevation !== q.elevation) what.push(`güneş yüksekliği ${p.elevation}° → ${q.elevation}°`);
  if (p.direction !== q.direction) what.push(`güneş yönü ${p.direction}° → ${q.direction}°`);
  if (p.daylight !== q.daylight) what.push(`gün ışığı %${tr(p.daylight * 100)} → %${tr(q.daylight * 100)}`);
  if (p.power !== q.power) what.push(`lamba gücü %${p.power} → %${q.power}`);
  if (p.temperature !== q.temperature) what.push(`lamba rengi ${TEMPS[p.temperature]} → ${TEMPS[q.temperature]}`);
  if (skyOf(a).bg !== skyOf(b).bg) what.push(`manzara ${skyName(skyOf(a))} → ${skyName(skyOf(b))}`);
  if (!what.length) return [];
  const detail = what.join(' · ');
  return [{ kind: 'light', status: 'changed', room: 'Tüm ev', title: 'Işık', detail: detail[0].toLocaleUpperCase('tr') + detail.slice(1), a: [], b: [] }];
}

// Shopping-list totals of both designs; any = at least one priced item on either side.
export function costs(a, b, { catalog, rooms }) {
  const sum = (s) => { const rows = listRows(s.items || [], catalog, rooms); return { ...totals(rows), any: rows.some((r) => r.price != null) }; };
  const x = sum(a), y = sum(b);
  return { a: x.sum, b: y.sum, delta: Math.round((y.sum - x.sum) * 100) / 100, unpricedA: x.unpriced, unpricedB: y.unpriced, any: x.any || y.any };
}

// Rows sorted by room ("Tüm ev" first), then title.
export function diffDesigns(a, b, deps) {
  const rank = (r) => (r.room === 'Tüm ev' ? '' : r.room);
  const rows = [...itemRows(a, b, deps), ...finishRows(a, b, deps), ...lightRows(a, b)]
    .sort((x, y) => rank(x).localeCompare(rank(y), 'tr') || x.title.localeCompare(y.title, 'tr'));
  return { rows, cost: costs(a, b, deps) };
}
