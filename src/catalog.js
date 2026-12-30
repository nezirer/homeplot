import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { fitBox, modelMetadata, readModel } from './usermodels.js';

// three-gpu-pathtracer 0.0.23 merges every mesh's colour attribute into one buffer laid out for the first mesh's item size, so
// RGB colours (GLB COLOR_0, PUFF stripes) next to RGBA ones corrupt each other: panels render black or the merge throws.
// Run before path tracing: every colour attribute becomes RGBA (alpha 1), which the raster view draws the same.
export function rgbaColors(root) {
  root.traverse((o) => {
    const c = o.geometry?.attributes.color;
    if (!c || c.itemSize !== 3) return;
    const a = new Float32Array(c.count * 4);
    for (let i = 0; i < c.count; i++) a.set([c.getX(i), c.getY(i), c.getZ(i), 1], i * 4);
    o.geometry.setAttribute('color', new THREE.BufferAttribute(a, 4));
  });
}

// Furniture is built from simple primitives. Origin = floor center, front faces +z.
const matCache = new Map();
export function mat(color, o = {}) {
  const k = color + JSON.stringify(o);
  if (!matCache.has(k)) {
    matCache.set(k, new THREE.MeshStandardMaterial({
      color, roughness: o.r ?? 0.75, metalness: o.m ?? 0,
      transparent: o.op != null, opacity: o.op ?? 1, depthWrite: o.op == null,
      emissive: o.e ?? '#000000', emissiveIntensity: o.ei ?? 1,
    }));
  }
  return matCache.get(k);
}
function add(g, geo, c, o, x, y, z) {
  const m = new THREE.Mesh(geo, mat(c, o));
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = o?.op == null;
  g.add(m);
  return m;
}
// Realistic detail rounds box edges (soft highlights on furniture); simple detail keeps plain boxes.
export const DETAIL = { hq: true };
const boxGeo = (w, h, d) => {
  const r = Math.min(0.012, Math.min(w, h, d) / 2 - 0.001);
  return DETAIL.hq && r > 0.003 ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d);
};
const B = (g, w, h, d, x, y, z, c, o) => add(g, boxGeo(w, h, d), c, o, x, y, z);
const Cy = (g, rt, rb, h, x, y, z, c, o) => add(g, new THREE.CylinderGeometry(rt, rb, h, 24), c, o, x, y, z);
const shade = (c, l) => '#' + new THREE.Color(c).offsetHSL(0, 0, l).getHexString();
const DARK = '#2b2b2b', METAL = '#9a9a9a', WHITE = '#f4f3ef', GLASS = '#cfe3ea';

function legs(g, w, d, h, c, r = 0.025, inset = 0.06) {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) Cy(g, r, r, h, sx * (w / 2 - inset), h / 2, sz * (d / 2 - inset), c);
}
function seamsV(g, w, h, d, y0, n) { // vertical door seams on the front face
  for (let i = 1; i < n; i++) B(g, 0.006, h, 0.004, -w / 2 + (w / n) * i, y0 + h / 2, d / 2 + 0.002, '#9b958c');
}

// Modular block sofa (note 27): plinth base, wide arms, one deep seat block and back cushion per module, two pillows.
const SOFT = (g, w, h, d, x, y, z, c, r = 0.035) => add(g, DETAIL.hq ? new RoundedBoxGeometry(w, h, d, 3, Math.min(r, Math.min(w, h, d) / 2 - 0.001)) : new THREE.BoxGeometry(w, h, d), c, { r: 0.95 }, x, y, z); // velvet: matte, soft edges
// Plump upholstery for GLB model sources (seat/back cushions, pillows, padded arms): a dense box with rounded edges whose
// broad faces bulge, i.e. it gets thinner towards its edges and pinches at the corners. Fills exactly w × h × d.
// o (all optional): puff 0..1 (edge thickness lost: 0 = slab, 0.35 default = cushion, 1 = pillow pinched to a seam),
// round = edge radius m (default 0.04), thin = 'x'|'y'|'z' the axis that thins (default the smallest size), cell = grid
// step m (default 0.03, ≥ 0.01), r = roughness (default 0.95, velvet), stripes = { color, n, along: 'x'|'y'|'z' }
// (n bands from −along/2, the first in `color` of the call, wrapping round the shape), pattern = (x, y, z) => hex
// (local metres, undeformed; overrides stripes). Patterns are vertex colours with crisp edges on the grid lines.
function puffGeo(w, h, d, o) {
  const S = { x: w, y: h, z: d }, ax = ['x', 'y', 'z'], num = (v, def) => (Number.isFinite(v) ? v : def);
  const thin = ax.includes(o.thin) ? o.thin : ax.reduce((a, k) => (S[k] < S[a] ? k : a));
  const cell = Math.max(0.01, num(o.cell, 0.03));
  const st = o.stripes && ax.includes(o.stripes.along) ? { ...o.stripes, n: Math.min(200, Math.max(1, Math.round(num(o.stripes.n, 1)))) } : null;
  const seg = {};
  for (const k of ax) seg[k] = Math.min(160, 2 * Math.max(2, Math.ceil(S[k] / cell / 2)));
  if (st && !o.pattern) seg[st.along] = st.n * Math.min(Math.max(1, Math.floor(320 / st.n)), 2 * Math.max(1, Math.ceil(S[st.along] / st.n / cell / 2))); // band edges on grid lines, ≤ ~320 segments
  const box = new THREE.BoxGeometry(w, h, d, seg.x, seg.y, seg.z);
  box.deleteAttribute('normal'); box.deleteAttribute('uv');
  const geo = mergeVertices(box);
  const pos = geo.attributes.position, orig = pos.array.slice();
  const H = [w / 2, h / 2, d / 2], ti = ax.indexOf(thin), [ai, bi] = [0, 1, 2].filter((i) => i !== ti);
  const rr = Math.max(0, Math.min(num(o.round, 0.04), ...H.map((v) => v * 0.95))), puff = Math.min(0.92, Math.max(0, num(o.puff, 0.35))); // edges keep 8 %: a zero-thickness seam has no normals
  const p = new THREE.Vector3(), q = new THREE.Vector3(), lo = new THREE.Vector3(...H.map((v) => rr - v)), hi = new THREE.Vector3(...H.map((v) => v - rr));
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    q.copy(p).clamp(lo, hi);
    if (rr > 0 && p.distanceToSquared(q) > 1e-12) p.sub(q).setLength(rr).add(q); // rounded edges and corners
    const ua = Math.abs(orig[i * 3 + ai] / H[ai]), ub = Math.abs(orig[i * 3 + bi] / H[bi]);
    const f = (1 - ua ** 4) * (1 - ub ** 4);
    p.setComponent(ti, p.getComponent(ti) * (1 - puff * (1 - Math.sqrt(Math.max(0, f))))); // thinner towards the edges
    p.setComponent(ai, p.getComponent(ai) * (1 - 0.08 * puff * (1 - ub * ub))); // edges sag between the corners: pointed "ears"
    p.setComponent(bi, p.getComponent(bi) * (1 - 0.08 * puff * (1 - ua * ua)));
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  geo.computeBoundingBox();
  const bb = geo.boundingBox; // the sag and rounding leave it a little smaller: stretch it back to exactly w × h × d
  geo.scale(w / (bb.max.x - bb.min.x), h / (bb.max.y - bb.min.y), d / (bb.max.z - bb.min.z));
  geo.computeVertexNormals();
  const paint = typeof o.pattern === 'function' ? o.pattern : st && ((...c) => {
    const i = ax.indexOf(st.along);
    return Math.min(st.n - 1, Math.floor((c[i] + H[i]) / (2 * H[i]) * st.n)) % 2 ? st.color : null;
  });
  if (!paint) return { geo };
  const idx = geo.index.array, flat = geo.toNonIndexed(), col = new Float32Array(idx.length * 3), c = new THREE.Color();
  for (let t = 0; t < idx.length; t += 3) {
    const m = [0, 1, 2].map((k) => (orig[idx[t] * 3 + k] + orig[idx[t + 1] * 3 + k] + orig[idx[t + 2] * 3 + k]) / 3);
    const v = paint(...m);
    c.set(typeof v === 'string' && HEX.test(v) ? v : o.base); // anything but #rrggbb = the part's own colour
    for (let v = 0; v < 3; v++) col.set([c.r, c.g, c.b], (t + v) * 3);
  }
  flat.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return { geo: mergeVertices(flat), painted: true }; // re-indexed: vertices stay split only along colour edges
}
const HEX = /^#[0-9a-f]{6}$/i, vcMats = new Map();
function PUFF(g, w, h, d, x, y, z, color, o = {}) {
  const { geo, painted } = puffGeo(w, h, d, { ...o, base: color });
  const r = o.r ?? 0.95;
  if (painted && !vcMats.has(r)) vcMats.set(r, new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: r }));
  const m = new THREE.Mesh(geo, painted ? vcMats.get(r) : mat(color, { r }));
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  g.add(m);
  return m;
}
function sofa(g, { w, d, h, color: c }) {
  const arm = Math.min(0.26, w * 0.14), iw = w - 2 * arm, soft = shade(c, 0.015);
  B(g, w - 0.08, 0.04, d - 0.08, 0, 0.02, 0, DARK); // recessed plinth, no legs
  for (const s of [-1, 1]) SOFT(g, arm, h - 0.08, d, s * (w / 2 - arm / 2), 0.04 + (h - 0.08) / 2, 0, c);
  SOFT(g, iw, 0.3, 0.2, 0, 0.19, -d / 2 + 0.1, c); // back frame behind the seats
  const n = Math.max(1, Math.round(iw / 1.1)), cw = iw / n, sd = d - 0.2;
  for (let i = 0; i < n; i++) {
    const x = -iw / 2 + cw * (i + 0.5);
    SOFT(g, cw - 0.012, 0.24, sd, x, 0.16, d / 2 - sd / 2, c); // seat base, front flush with the arms
    SOFT(g, cw - 0.012, 0.17, sd - 0.01, x, 0.365, d / 2 - sd / 2, soft, 0.05); // seat cushion on top, seam shows on the front
    SOFT(g, cw - 0.012, h - 0.38, 0.24, x, 0.34 + (h - 0.38) / 2, -d / 2 + 0.12, soft); // back cushion
  }
  if (w > 1.2) for (const s of [-1, 1]) SOFT(g, 0.5, 0.45, 0.15, s * (iw / 2 - 0.32), 0.66, -d / 2 + 0.34, soft, 0.07).rotation.x = -0.28;
}
function cabinet(g, { w, d, h, color: c }, doors) {
  B(g, w, h - 0.06, d, 0, 0.06 + (h - 0.06) / 2, 0, c);
  B(g, w - 0.04, 0.06, d - 0.04, 0, 0.03, 0, DARK);
  seamsV(g, w, h - 0.1, d, 0.08, doors ?? Math.max(1, Math.round(w / 0.5)));
}
function kitchenBase(g, { w, d, h, color: c, drawers = [] }) {
  B(g, w, 0.1, d - 0.08, 0, 0.05, -0.04, DARK);
  B(g, w, h - 0.14, d - 0.03, 0, 0.1 + (h - 0.14) / 2, -0.015, c);
  seamsV(g, w, h - 0.16, d - 0.03, 0.11, Math.max(1, Math.round(w / 0.6)));
  for (const x of drawers) { // 60 cm drawer stack (3 fronts) laid over the door seams
    const fh = (h - 0.16) / 3;
    for (let k = 0; k < 3; k++) B(g, 0.594, fh - 0.006, 0.012, x, 0.11 + fh * (k + 0.5), d / 2 - 0.009, c, { r: 0.4 });
  }
  B(g, w, 0.04, d, 0, h - 0.02, 0, '#1c1c1c', { r: 0.55 }); // black stone top (4.1), honed: gloss mirrored the room as white
}
// Gloss column split in two tones: bottom `split` m in `low`, rest in the item color (4.6, 5.1, 5.2).
function twoTone(g, { w, d, h, color: c }, split, low, doors) {
  B(g, w, h, d, 0, h / 2, 0, c, { r: 0.15 });
  B(g, w, split, 0.008, 0, split / 2, d / 2 + 0.004, low, { r: 0.15 });
  seamsV(g, w, h - 0.02, d + 0.01, 0.01, doors);
  B(g, w, 0.004, 0.006, 0, split, d / 2 + 0.006, '#777');
}
function oven(g, p) {
  kitchenBase(g, p);
  const { w, d, h } = p;
  B(g, w - 0.06, 0.58, 0.01, 0, 0.42, d / 2 + 0.005, '#111', { r: 0.1, m: 0.3 });
  B(g, w - 0.16, 0.02, 0.03, 0, 0.66, d / 2 + 0.02, '#b0b0b0', { m: 0.8, r: 0.3 });
  B(g, w - 0.04, 0.01, d - 0.1, 0, h + 0.005, 0, '#0d0d0d', { r: 0.1 });
}
// Tall column (user photo, note 13): drawer base, oven at eye level, open microwave niche, gloss white top cabinet.
function ovenColumn(g, { w, d, h, color: c }) { // note 20: one drawer under the oven, oven + microwave niche lower
  const o0 = 0.58, o1 = 1.18, m1 = 1.6;
  B(g, w, o0, d, 0, o0 / 2, 0, c, { r: 0.15 });
  B(g, w, 0.08, 0.004, 0, 0.04, d / 2 + 0.002, '#1a1a1a'); // plinth
  B(g, w - 0.16, 0.02, 0.03, 0, o0 - 0.05, d / 2 + 0.015, '#b0b0b0', { m: 0.8, r: 0.3 }); // drawer pull
  B(g, w, o1 - o0, d - 0.04, 0, (o0 + o1) / 2, -0.02, '#151515', { r: 0.4 });
  B(g, w - 0.04, o1 - o0 - 0.04, 0.01, 0, (o0 + o1) / 2, d / 2 - 0.015, '#0b0b0b', { r: 0.1, m: 0.3 });
  B(g, w - 0.14, 0.02, 0.03, 0, o1 - 0.06, d / 2 + 0.005, '#b0b0b0', { m: 0.8, r: 0.3 });
  B(g, w, 0.02, d, 0, o1 + 0.01, 0, c); B(g, w, m1 - o1, 0.02, 0, (o1 + m1) / 2, -d / 2 + 0.01, c); // niche shelf + back
  for (const s of [-1, 1]) B(g, 0.02, m1 - o1, d, s * (w / 2 - 0.01), (o1 + m1) / 2, 0, c);
  B(g, w, h - m1, d, 0, (m1 + h) / 2, 0, '#f3f3f1', { r: 0.15 });
}
function hob(g, { w, d }) {
  B(g, w, 0.012, d, 0, 0.006, 0, '#0d0d0d', { r: 0.08, m: 0.2 });
  for (const [x, z, r] of [[-0.15, 0.1, 0.09], [0.15, 0.1, 0.07], [-0.15, -0.12, 0.07], [0.15, -0.12, 0.09]]) Cy(g, r, r, 0.002, x, 0.013, z, '#3a3a3a', { r: 0.5 });
}
function sink(g, { w, d }) {
  B(g, w, 0.006, d, 0, 0.003, 0, '#141414', { r: 0.3 });
  for (const x of [-w * 0.22, w * 0.25]) B(g, w * 0.4, 0.004, d * 0.7, x, 0.007, 0.02, '#050505');
  Cy(g, 0.015, 0.015, 0.32, 0, 0.16, -d / 2 + 0.04, '#111', { r: 0.3 });
  B(g, 0.025, 0.025, 0.2, 0, 0.31, -d / 2 + 0.13, '#111', { r: 0.3 });
}
function toilet(g, { w, d, h, color: c }) { // wall-hung bowl + concealed cistern with a black flush plate
  const o = { r: 0.15 }, y = 0.27, bh = 0.26, rz = d / 2 - w / 2;
  B(g, w * 0.8, bh, rz + d / 2, 0, y, (rz - d / 2) / 2, c, o);
  Cy(g, w / 2, w * 0.36, bh, 0, y, rz, c, o);
  B(g, w, 0.025, rz + d / 2 - 0.04, 0, y + bh / 2 + 0.012, (rz - d / 2) / 2 + 0.02, c, o); // seat
  Cy(g, w / 2, w / 2, 0.025, 0, y + bh / 2 + 0.012, rz, c, o);
  B(g, 0.24, 0.16, 0.012, 0, h + 0.1, -d / 2 + 0.006, '#151515', { r: 0.3 });
  B(g, 0.1, 0.08, 0.004, 0, h + 0.1, -d / 2 + 0.014, METAL, { m: 0.8, r: 0.3 });
}
function vanity(g, { w, d, h, color: c }) { // wall-hung wood unit, open shelf on the left, vessel basin on top (user photos)
  const top = h - 0.04, body = 0.42, y0 = top - body, open = w > 1 ? 0.35 : 0;
  B(g, w, 0.04, d, 0, h - 0.02, 0, c, { r: 0.45 });
  B(g, w - open, body, d - 0.02, open / 2, y0 + body / 2, -0.01, c, { r: 0.55 });
  seamsV(g, w - open, body - 0.02, d - 0.02, y0, Math.max(1, Math.round((w - open) / 0.45)));
  if (open) { B(g, 0.02, body, d, -w / 2 + 0.01, y0 + body / 2, 0, c); B(g, open, 0.02, d, -w / 2 + open / 2, y0 + 0.01, 0, c); }
  B(g, 0.5, 0.13, 0.38, w * 0.08, h + 0.065, 0.01, WHITE, { r: 0.15 });
  Cy(g, 0.012, 0.012, 0.22, w * 0.08, h + 0.11, -d / 2 + 0.04, METAL, { m: 0.8, r: 0.3 });
}
function shower(g, { w, d, h }) {
  B(g, w, 0.05, d, 0, 0.025, 0, WHITE);
  for (const [x, z] of [[-w / 4, d / 2 - 0.015], [w / 4, d / 2 - 0.035]]) B(g, w / 2 + 0.02, h, 0.01, x, h / 2, z, GLASS, { op: 0.25, r: 0.05 }); // two sliding panels across the whole front; a half-glazed front looked lopsided (note 21)
  for (const [fw, fh, x, y] of [[w, 0.025, 0, h], [0.025, h, -w / 2 + 0.0125, h / 2], [0.025, h, w / 2 - 0.0125, h / 2], [0.025, h, 0, h / 2]]) B(g, fw, fh, 0.05, x, y, d / 2 - 0.025, '#151515', { r: 0.4 }); // black frame both sides + meeting stile (notes 12, 17, 21)
  Cy(g, 0.01, 0.01, h * 0.45, w / 2 - 0.1, h * 0.8, -d / 2 + 0.05, METAL, { m: 0.8, r: 0.3 });
}

// Wall plates are modeled as shallow fittings, with their front facing +z like other catalog objects.
function electrical(kind, count = 1) {
  return (g, { w, d, h, color }) => {
    B(g, w, h, d, 0, h / 2, 0, color, { r: 0.35 });
    for (let i = 0; i < count; i++) {
      const x = (i + 0.5) * w / count - w / 2, z = d / 2 + 0.001;
      if (kind === 'socket') {
        B(g, 0.046, 0.046, 0.003, x, h / 2, z, '#deded9');
        for (const dx of [-0.01, 0.01]) B(g, 0.004, 0.008, 0.004, x + dx, h / 2, z + 0.003, '#555555');
      } else if (kind === 'switch' || kind === 'two-way') {
        B(g, 0.045, 0.05, 0.004, x, h / 2, z, '#e0e0dc');
        if (kind === 'two-way') B(g, 0.002, 0.05, 0.005, x, h / 2, z + 0.003, '#888888');
      } else {
        B(g, 0.04, 0.023, 0.004, x, h / 2, z, kind === 'thermostat' ? '#4c6065' : '#555555');
      }
    }
  };
}
const electricalEntry = (name, kind, count = 1, y = 0.3) => ({ electrical: true, wall: true, noCollide: true,
  name, cat: 'Elektrik', w: 0.08 * count, d: 0.015, h: 0.08, y, color: '#f2f2ee', build: electrical(kind, count) });

// y = default elevation (wall/ceiling items)
export const CATALOG = {
  socket1: electricalEntry('Tekli priz', 'socket'), socket2: electricalEntry('İkili priz', 'socket', 2),
  socket3: electricalEntry('Üçlü priz', 'socket', 3), socketUsb: electricalEntry('USB prizi', 'usb'),
  socketData: electricalEntry('TV / data prizi', 'data'), switch1: electricalEntry('Işık anahtarı', 'switch', 1, 1.1),
  switch2: electricalEntry('Vavien anahtar', 'two-way', 1, 1.1), thermostat: electricalEntry('Termostat', 'thermostat', 1, 1.4),
  sofa: { wall: true, name: 'Kanepe (3 kişilik)', cat: 'Salon', w: 2.6, d: 1.0, h: 0.72, color: '#2e2019', build: sofa },

  vestiyer: { wall: true, name: 'Vestiyer (boy)', cat: 'Hol', w: 1.3, d: 0.55, h: 2.6, color: '#f3f3f1', build: (g, p) => twoTone(g, p, 0.65, '#151515', 3) },
  laundry: { wall: true, name: 'Çamaşır dolabı', cat: 'Hol', w: 0.7, d: 0.6, h: 2.4, color: '#f3f3f1', build: (g, p) => twoTone(g, p, 0.95, '#3d3f42', 2) },
  wardrobe: { wall: true, name: 'Gardırop', cat: 'Yatak odası', w: 1.8, d: 0.6, h: 2.2, color: '#e8e2d8', build: cabinet },

  kcounter: { wall: true, name: 'Mutfak tezgahı', cat: 'Mutfak', w: 2.4, d: 0.62, h: 0.9, color: '#3d3f42', build: kitchenBase },
  ovencol: { wall: true, name: 'Fırın kolonu', cat: 'Mutfak', w: 0.6, d: 0.6, h: 2.6, color: '#3d3f42', build: ovenColumn },
  hob: { name: 'Ankastre ocak', cat: 'Mutfak', w: 0.6, d: 0.52, h: 0.012, y: 0.9, color: '#0d0d0d', noCollide: true, build: hob },
  hood: { wall: true, name: 'Aspiratör (gömme)', cat: 'Mutfak', w: 0.6, d: 0.3, h: 0.08, y: 1.37, color: '#a7a9ab', noCollide: true, build: (g, { w, d, h, color: c }) => { B(g, w, h, d, 0, h / 2, 0, c, { m: 0.7, r: 0.3 }); B(g, w - 0.04, 0.004, d - 0.06, 0, 0.002, 0.01, '#3a3a3a', { r: 0.6 }); } },
  sink: { wall: true, name: 'Eviye (siyah)', cat: 'Mutfak', w: 0.8, d: 0.48, h: 0.35, y: 0.9, color: '#141414', noCollide: true, build: sink },
  pantry: { wall: true, name: 'Boy dolabı', cat: 'Mutfak', w: 0.9, d: 0.6, h: 2.6, color: '#f3f3f1', build: (g, p) => twoTone(g, p, 0.7, '#3d3f42', 2) },
  wallpanel: { wall: true, name: 'Fayans / duvar paneli', cat: 'Mutfak', w: 2.0, d: 0.01, h: 0.55, y: 0.9, color: '#ecebe8', noCollide: true, build: (g, p) => B(g, p.w, p.h, p.d, 0, p.h / 2, 0, p.color, { r: 0.3 }) },
  kupper: { wall: true, name: 'Üst dolap', cat: 'Mutfak', w: 1.2, d: 0.35, h: 0.7, y: 1.45, color: '#f3f3f1', build: (g, p) => { B(g, p.w, p.h, p.d, 0, p.h / 2, 0, p.color, { r: 0.15 }); seamsV(g, p.w, p.h - 0.02, p.d, 0.01, Math.max(1, Math.round(p.w / 0.6))); } },
  fridge: { wall: true, name: 'Buzdolabı', cat: 'Mutfak', w: 0.75, d: 0.68, h: 1.9, color: '#3a3c3f',
    build: (g, { w, d, h, color: c }) => { B(g, w, h, d, 0, h / 2, 0, c, { m: 0.3, r: 0.4 }); B(g, w, 0.006, 0.004, 0, 0.82, d / 2 + 0.002, '#888'); B(g, 0.02, 0.45, 0.03, w / 2 - 0.06, 1.3, d / 2 + 0.015, METAL); B(g, 0.02, 0.25, 0.03, w / 2 - 0.06, 0.6, d / 2 + 0.015, METAL); } }, // bottom freezer (note 20)

  toilet: { wall: true, name: 'Klozet', cat: 'Banyo', w: 0.38, d: 0.56, h: 0.9, color: '#ffffff', build: toilet },
  vanity: { wall: true, name: 'Lavabo dolabı', cat: 'Banyo', w: 0.8, d: 0.46, h: 0.85, color: '#8a6545', build: vanity },
  shower: { name: 'Duş kabini', cat: 'Banyo', w: 0.9, d: 0.9, h: 2.0, color: '#ffffff', noCollide: true, build: shower },

  mirrorcab: { wall: true, name: 'Aynalı dolap', cat: 'Banyo', w: 0.8, d: 0.14, h: 0.7, y: 1.15, color: '#7a5638', build: (g, { w, d, h, color: c }) => {
    B(g, w, h - 0.04, d, 0, (h - 0.04) / 2 + 0.04, 0, WHITE, { r: 0.3 });
    B(g, w - 0.01, h - 0.05, 0.005, 0, (h - 0.04) / 2 + 0.04, d / 2 + 0.003, '#dfe9ee', { m: 0.4, r: 0.08 });
    B(g, w, 0.04, d + 0.02, 0, 0.02, 0.01, c); // wood shelf under the cabinet
  } },
};

// GLB models (models/models.json, written by models/export.mjs) join the catalog with a build that clones the loaded scene.
const glbLoads = new Map(), glbScenes = new Map();
async function readScene(url) {
  if (!url.startsWith('user:')) return (await new GLTFLoader().loadAsync(url)).scene;
  const row = await readModel(url.slice(5));
  if (!row) throw new Error('Model bulunamadı');
  return fitUserScene(row.meta, (await parseGlb(row.buf)).scene);
}

export function loadGlb(url) {
  if (glbLoads.has(url)) return glbLoads.get(url);
  const pending = readScene(url).then((scene) => {
    if (glbLoads.get(url) === pending) glbScenes.set(url, scene);
    return scene;
  }, (err) => {
    if (glbLoads.get(url) === pending) glbLoads.delete(url);
    throw err;
  });
  glbLoads.set(url, pending);
  return pending;
}
const glbBuild = (meta) => (g, p) => { // shortcut: item colour is ignored (the GLB carries its own materials); bake colour variants as separate models if needed
  const put = (sc) => {
    const m = sc.clone(true);
    m.scale.set(p.w / meta.w, p.h / meta.h, p.d / meta.d); // resized items stretch the model
    m.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = !o.material.transparent; });
    g.add(m);
  };
  const sc = glbScenes.get(meta.glb);
  if (sc) return put(sc);
  const pending = loadGlb(meta.glb).then(put);
  pending.catch((err) => console.error('model load failed', meta.glb, err));
  return pending;
};
export async function loadModels() { // a missing or broken manifest leaves the built-in catalog as is
  try {
    const r = await fetch('models/models.json', { cache: 'no-store' });
    if (r.ok) for (const [id, m] of Object.entries(await r.json())) CATALOG[id] = { ...m, build: glbBuild(m) };
  } catch (err) { console.error('models.json', err); }
  try {
    for (const meta of await modelMetadata()) registerUserModel(meta);
  } catch (err) { console.error('user models', err); }
}
export const parseGlb = (buf) => new GLTFLoader().parseAsync(buf, ''); // throws on an invalid file
// meta: { id, name, cat, w, d, h } in metres. Centres the scene on its floor centre and stretches it to w/d/h, then adds it to CATALOG like a models.json entry.
function fitUserScene(meta, scene) {
  const box = new THREE.Box3().setFromObject(scene), f = fitBox(box.min.toArray(), box.max.toArray(), meta);
  const fit = new THREE.Group(), wrap = new THREE.Group(); scene.position.fromArray(f.offset); fit.scale.fromArray(f.scale); fit.add(scene); wrap.add(fit); // glbBuild overwrites wrap.scale, so the fit lives one level down
  return wrap;
}
export function registerUserModel(meta, scene) {
  const key = 'user:' + meta.id;
  if (scene) {
    const wrap = fitUserScene(meta, scene);
    glbScenes.set(key, wrap);
    glbLoads.set(key, Promise.resolve(wrap));
  }
  CATALOG[meta.id] = { name: meta.name, cat: meta.cat, w: meta.w, d: meta.d, h: meta.h,
    color: /^#[\da-f]{6}$/i.test(meta.color || '') ? meta.color : '#cccccc',
    wall: meta.wall === true, light: meta.light, link: meta.link, price: meta.price, brand: meta.brand,
    user: true, glb: key, build: glbBuild({ glb: key, w: meta.w, d: meta.d, h: meta.h }) };
}
export function unregisterUserModel(id) { delete CATALOG[id]; glbScenes.delete('user:' + id); glbLoads.delete('user:' + id); }

// Primitive kit shared with the GLB model sources in models/src (see models/README.md).
export { add, B, Cy, SOFT, PUFF, shade, legs, seamsV, DARK, METAL, WHITE, GLASS };
