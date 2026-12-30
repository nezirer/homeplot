import { validOpeningStyle } from '../src/opening-style.js';
// Validator for projects/<id>/plan.json, the gate every AI-generated (or hand-written) plan passes before it lands
// in projects/. Strict (errors) on what breaks the app, lenient (warnings) on style.
// Run: node tools/check-plan.mjs <plan.json>  → one JSON line { ok, errors, warnings }; exit 0 ok, 1 not ok, 2 unreadable.
// Import: checkPlan(plan, { types? }) → { ok, errors, warnings }. Indices in messages are 0-based array indices.
// Pure apart from the optional Node-only catalog read below: the browser imports it too (dxf-ui.js checks a plan
// before writing it), so no static node: imports and nothing that loads a project (plan-geo.js, not plan.js).
import { buildWalls } from '../src/plan-geo.js';
import { frame, local, inPoly, polyArea } from '../src/structure-geo.js';

// Floor presets: the keys of FLOORS in app.js (tests/check-plan.test.mjs fails when the two lists drift apart).
export const FLOORS = ['Meşe', 'Ceviz', 'Açık ahşap', 'Gri ahşap', 'Beyaz mermer', 'Gri mermer', 'Gri seramik', 'Bej seramik',
  'Antrasit seramik', 'Beton', 'Laminat meşe', 'Koyu ahşap seramik', 'Ahşap seramik', 'Foto laminat', 'Foto balıksırtı',
  'Foto mermer', 'Foto seramik', 'Carrara', 'Calacatta', 'Emperador', 'Nero Marquina', 'Traverten'];
export const KINDS = ['D', 'W', 'G', 'E', 'P'];
const KEYS = ['name', 'wallH', 'faceWalls', 'openings', 'rooms', 'defaultItems', 'center', 'walk', 'north', 'notes'];
const ROOM_OPTS = ['trim', 'tile', 'coffer', 'drop', 'tray', 'beam'];
const TOL = 0.02; // 2 cm
const MAX_SPAN = 60; // m, overall bounding box

// Node only (null in a browser): fs for the catalog read and the CLI.
const fs = globalThis.process?.versions?.node ? await import('node:fs').catch(() => null) : null;

// Item types the app knows: CATALOG keys in catalog.js (read as text: importing it needs three) + models/models.json.
// User-added models (ids u-…) live in a browser only and are always accepted. null = unknown (no type check):
// the browser, or nothing readable.
export function knownTypes(extraModels = []) {
  if (!fs) return null;
  const { readFileSync } = fs, out = new Set();
  try {
    const src = readFileSync(new URL('../src/catalog.js', import.meta.url), 'utf8');
    const block = src.slice(src.indexOf('export const CATALOG = {'), src.indexOf('\n};', src.indexOf('export const CATALOG = {')));
    for (const m of block.matchAll(/^ {2}(\w+): \{/gm)) out.add(m[1]);
  } catch {}
  for (const p of [new URL('../models/models.json', import.meta.url), ...extraModels]) {
    try { for (const k of Object.keys(JSON.parse(readFileSync(p, 'utf8')))) out.add(k); } catch {}
  }
  return out.size ? out : null;
}

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
// Names end up in the page (labels, titles): no markup characters or control characters (serve.py valid_plan agrees).
export const BAD_NAME = /[<>\u0000-\u001f\u007f-\u009f]/;
const n3 = (v) => +(+v).toFixed(3);
const pt = (x, y) => `${n3(x)}, ${n3(y)}`;

// Segment intersection (touching counts) of p1p2 and p3p4.
function segHit(ax, ay, bx, by, cx, cy, dx, dy) {
  const o = (px, py, qx, qy, rx, ry) => { const v = (qx - px) * (ry - py) - (qy - py) * (rx - px); return Math.abs(v) < 1e-9 ? 0 : Math.sign(v); };
  const on = (px, py, qx, qy, rx, ry) => Math.min(px, qx) - 1e-9 <= rx && rx <= Math.max(px, qx) + 1e-9 && Math.min(py, qy) - 1e-9 <= ry && ry <= Math.max(py, qy) + 1e-9;
  const o1 = o(ax, ay, bx, by, cx, cy), o2 = o(ax, ay, bx, by, dx, dy), o3 = o(cx, cy, dx, dy, ax, ay), o4 = o(cx, cy, dx, dy, bx, by);
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && on(ax, ay, bx, by, cx, cy)) || (o2 === 0 && on(ax, ay, bx, by, dx, dy))
    || (o3 === 0 && on(cx, cy, dx, dy, ax, ay)) || (o4 === 0 && on(cx, cy, dx, dy, bx, by));
}

// opts.types: Set of item types to accept (overrides the catalog read), null = skip the type check.
export function checkPlan(plan, opts = {}) {
  const errors = [], warnings = [], E = (m) => errors.push(m), W = (m) => warnings.push(m);
  const done = () => ({ ok: errors.length === 0, errors, warnings });
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) { E('plan is not a JSON object'); return done(); }

  // ---- top-level keys ----
  if (typeof plan.name !== 'string' || !plan.name.trim()) E('name must be a non-empty string');
  else if (plan.name.length > 80) E('name is longer than 80 characters');
  else if (BAD_NAME.test(plan.name)) E('name must not contain < > or control characters');
  const wallHok = fin(plan.wallH) && plan.wallH >= 2 && plan.wallH <= 5;
  if (!wallHok) E(`wallH must be a number from 2 to 5 (got ${JSON.stringify(plan.wallH)})`);
  const H = wallHok ? plan.wallH : 5;
  for (const k of ['faceWalls', 'openings', 'rooms', 'defaultItems']) if (!Array.isArray(plan[k])) E(`${k} must be an array`);
  for (const k of ['center', 'walk']) if (k in plan && !(Array.isArray(plan[k]) && plan[k].length === 2 && plan[k].every(fin))) E(`${k} must be [x, y] (finite numbers)`);
  if ('north' in plan && !fin(plan.north)) E('north must be a finite number (degrees)');
  if ('notes' in plan && !(Array.isArray(plan.notes) && plan.notes.every((s) => typeof s === 'string'))) E('notes must be an array of strings');
  for (const k of Object.keys(plan)) if (!KEYS.includes(k)) W(`unknown top-level key "${k}"`);
  if (!['faceWalls', 'openings', 'rooms', 'defaultItems'].every((k) => Array.isArray(plan[k]))) return done();

  // ---- faceWalls ----
  let wallsOk = true;
  if (!plan.faceWalls.length) { E('faceWalls is empty'); wallsOk = false; }
  plan.faceWalls.forEach((w, i) => {
    const bad = (m) => { E(`wall ${i} ${m}`); wallsOk = false; };
    if (!Array.isArray(w) || (w.length !== 5 && w.length !== 6)) return bad('must be [x1, y1, x2, y2, t] or [x1, y1, x2, y2, t, h]');
    if (!w.every(fin)) return bad('has a non-number or non-finite value');
    const [x1, y1, x2, y2, t, h] = w, L = Math.hypot(x2 - x1, y2 - y1);
    if (L < 0.1) return bad(`(${pt(x1, y1)} → ${pt(x2, y2)}) is shorter than 0.1 m`);
    if (t < 0.05 || t > 0.6) bad(`thickness ${t} is outside 0.05-0.6 m`);
    if (h != null && (h < 0.3 || h > H)) bad(`height ${h} is outside 0.3-${H} m (wallH)`);
  });

  // ---- rooms ----
  let roomsOk = true;
  const floorSet = new Set(FLOORS);
  if (!plan.rooms.length) W('no rooms');
  plan.rooms.forEach((r, i) => {
    const label = Array.isArray(r) && typeof r[0] === 'string' ? `room ${i} (${r[0]})` : `room ${i}`;
    const bad = (m) => { E(`${label} ${m}`); roomsOk = false; };
    if (!Array.isArray(r) || r.length < 3 || r.length > 4) return bad('must be [name, floor, [x, y, ...], opts?]');
    const [name, floor, pts, opts] = r;
    if (typeof name !== 'string' || !name.trim()) bad('name must be a non-empty string');
    else if (name.length > 80) bad('name is longer than 80 characters');
    else if (BAD_NAME.test(name)) bad('name must not contain < > or control characters');
    if (!floorSet.has(floor)) bad(`floor "${floor}" is not one of: ${FLOORS.join(', ')}`);
    if (!Array.isArray(pts) || pts.length % 2 || !pts.every(fin)) return bad('points must be a flat array [x1, y1, x2, y2, ...] of finite numbers');
    const n = pts.length / 2;
    if (n < 3) return bad('needs at least 3 points');
    if (polyArea(pts) < 0.01) return bad('has zero area');
    const P = (k) => [pts[2 * (k % n)], pts[2 * (k % n) + 1]];
    if (Math.hypot(pts[0] - pts[pts.length - 2], pts[1] - pts[pts.length - 1]) < 1e-6) W(`${label}: last point repeats the first (polygons close themselves)`);
    else for (let k = 0; k < n - 1; k++) if (Math.hypot(...P(k).map((v, j) => v - P(k + 1)[j])) < 1e-6) { W(`${label}: point ${k + 1} repeats point ${k}`); break; }
    outer: for (let a = 0; a < n; a++) for (let b = a + 2; b < n; b++) {
      if (a === 0 && b === n - 1) continue; // adjacent through the closing edge
      const [p, q, s, u] = [P(a), P(a + 1), P(b), P(b + 1)];
      if ([p, q, s, u].some(([x, y], j, all) => all.some(([x2, y2], m) => m > j && Math.hypot(x - x2, y - y2) < 1e-6))) continue; // repeated point: reported above
      if (segHit(...p, ...q, ...s, ...u)) { bad(`is self-intersecting (edges ${a} and ${b})`); break outer; }
    }
    if (opts == null) return;
    if (typeof opts !== 'object' || Array.isArray(opts)) return bad('opts must be an object');
    for (const k of Object.keys(opts)) if (!ROOM_OPTS.includes(k)) W(`${label}: unknown option "${k}"`);
    if (opts.tile && !floorSet.has(opts.tile)) // falsy = no tiles, as in the app
      bad(`tile "${opts.tile}" is not a floor name`);
    for (const k of ['coffer', 'drop']) if (k in opts && !(Array.isArray(opts[k]) && opts[k].length === 4 && opts[k].every(fin))) bad(`${k} must be [x1, y1, x2, y2]`);
    if ('beam' in opts && !['N', 'S', 'E', 'W'].includes(opts.beam)) bad('beam must be "N", "S", "E" or "W"');
  });
  const names = plan.rooms.map((r) => Array.isArray(r) && r[0]).filter((s) => typeof s === 'string');
  for (const s of new Set(names.filter((s, i) => names.indexOf(s) !== i))) W(`room name "${s}" is used more than once`);

  // ---- openings (shape) ----
  let opsOk = true;
  plan.openings.forEach((o, i) => {
    const bad = (m) => { E(`opening ${i} ${m}`); opsOk = false; };
    if (!Array.isArray(o) || (o.length !== 7 && o.length !== 8)) return bad('must be [kind, x, y, sill, w, h, rot, style?]');
    if (o.length === 8 && !validOpeningStyle(o[7])) bad('has invalid appearance');
    const [kind, ...nums] = o.slice(0, 7);
    if (!KINDS.includes(kind)) bad(`kind ${JSON.stringify(kind)} is not one of ${KINDS.join(' ')}`);
    if (!nums.every(fin)) return bad('has a non-number or non-finite value');
    const [, , sill, w, h, rot] = nums;
    if (w < 0.3 || w > 6) bad(`width ${w} is outside 0.3-6 m`);
    if (sill < 0) bad(`sill ${sill} is below the floor`);
    if (h < 0.3) bad(`height ${h} is below 0.3 m`);
    if (sill + h > H + 1e-6) bad(`sill + height ${n3(sill + h)} is above wallH ${H}`);
    if (rot < 0 || rot >= 180) W(`opening ${i}: rot ${rot} is not folded into [0, 180)`);
    if ((kind === 'D' || kind === 'E') && sill > 0.05) W(`opening ${i} (${kind}): door with sill ${sill}`);
    if ((kind === 'D' || kind === 'E') && (w < 0.6 || w > 1.4)) W(`opening ${i} (${kind}): door width ${w} m is unusual (0.6-1.4)`);
  });

  // ---- defaultItems ----
  const types = 'types' in opts ? opts.types : knownTypes();
  plan.defaultItems.forEach((it, i) => {
    if (!it || typeof it !== 'object' || Array.isArray(it)) return E(`item ${i} must be an object`);
    if (typeof it.type !== 'string' || !it.type) E(`item ${i} needs a type`);
    else if (types && !types.has(it.type) && !it.type.startsWith('u-')) W(`item ${i}: type "${it.type}" is not in the catalog`);
    for (const k of ['x', 'z']) if (!fin(it[k])) E(`item ${i} needs a finite ${k}`);
    for (const k of ['y', 'rot', 'w', 'd', 'h']) if (k in it && !fin(it[k])) E(`item ${i}: ${k} must be a finite number`);
  });

  if (!wallsOk || !roomsOk) return done(); // geometry below needs sane walls and rooms

  // ---- overall size ----
  const xs = [], ys = [];
  for (const [x1, y1, x2, y2] of plan.faceWalls) xs.push(x1, x2), ys.push(y1, y2);
  for (const [, , pts] of plan.rooms) pts.forEach((v, k) => (k % 2 ? ys : xs).push(v));
  const sx = Math.max(...xs) - Math.min(...xs), sy = Math.max(...ys) - Math.min(...ys);
  if (sx > MAX_SPAN || sy > MAX_SPAN) E(`plan is ${n3(sx)} × ${n3(sy)} m, more than ${MAX_SPAN} m across (wrong scale?)`);

  // ---- walls on top of each other (parallel bodies overlapping) ----
  const F = plan.faceWalls.map(frame);
  F.forEach((f, i) => F.forEach((g, j) => {
    if (j <= i || Math.abs(f.ux * g.uy - f.uy * g.ux) > 0.02) return;
    const a = local(f, g.x1, g.y1), b = local(f, g.x1 + g.ux * g.L, g.y1 + g.uy * g.L);
    const same = f.nx * g.nx + f.ny * g.ny > 0, o0 = same ? a.off : a.off - g.t, o1 = same ? a.off + g.t : a.off;
    const across = Math.min(f.t, o1) - Math.max(0, o0), along = Math.min(f.L, Math.max(a.along, b.along)) - Math.max(0, Math.min(a.along, b.along));
    if (across > 0.01 && along > 0.05) E(`walls ${i} and ${j} overlap (${n3(along)} m side by side: one wall drawn twice?)`);
  }));

  const centres = buildWalls(plan);
  const C = centres.map(([x1, y1, x2, y2, t, h]) => { const L = Math.hypot(x2 - x1, y2 - y1); return { x1, y1, x2, y2, t, h, L, ux: (x2 - x1) / L, uy: (y2 - y1) / L }; });
  const inCentre = (c, x, y, tol) => { const along = (x - c.x1) * c.ux + (y - c.y1) * c.uy, perp = -(x - c.x1) * c.uy + (y - c.y1) * c.ux; return along > -tol && along < c.L + tol && Math.abs(perp) < c.t / 2 + tol; };
  const inBody = (f, x, y, tol) => { const { along, off } = local(f, x, y); return along > -tol && along < f.L + tol && off > -tol && off < f.t + tol; };

  // ---- openings on walls ----
  if (opsOk) {
    const hosted = [];
    plan.openings.forEach((o, i) => {
      const [kind, ox, oy, , w, h, rot] = o, opX = Math.abs(Math.cos(rot * Math.PI / 180)) > 0.5, label = `opening ${i} (${kind} at ${pt(ox, oy)})`;
      const fit = [], loose = [];
      C.forEach((c, wi) => {
        if (!(c.L > 0.01)) return;
        const along = (ox - c.x1) * c.ux + (oy - c.y1) * c.uy, perp = Math.abs(-(ox - c.x1) * c.uy + (oy - c.y1) * c.ux);
        const orient = (Math.abs(c.ux) > 0.5) === opX;
        if (perp <= c.t / 2 + 0.12 && along >= -0.05 && along <= c.L + 0.05) loose.push({ wi, orient, perp, along, c }); // what the 3D build cuts
        if (orient && perp <= c.t / 2 + TOL && along - w / 2 >= -TOL && along + w / 2 <= c.L + TOL) fit.push({ wi, along });
      });
      if (fit.length > 1) return E(`${label} is on ${fit.length} walls (${fit.map((f) => f.wi).join(', ')})`);
      if (!fit.length) {
        const near = loose.sort((a, b) => a.perp - b.perp)[0];
        if (!near) return E(`${label} is on no wall`);
        if (!near.orient) return E(`${label} is on no wall: rot ${rot} does not match the direction of wall ${near.wi}`);
        if (near.perp > near.c.t / 2 + TOL) return E(`${label} is on no wall: ${n3(near.perp)} m off the centre line of wall ${near.wi} (put it on the centre line)`);
        return E(`${label} is on no wall: sticks out of the ends of wall ${near.wi}`);
      }
      const { wi, along } = fit[0];
      hosted.push({ i, wi, a: along - w / 2, b: along + w / 2 });
      const extra = loose.filter((l) => l.orient && l.wi !== wi).map((l) => l.wi);
      if (extra.length) W(`${label} also cuts wall${extra.length > 1 ? 's' : ''} ${extra.join(', ')} (walls closer than 12 cm)`);
      const wh = C[wi].h;
      if (wh != null && o[3] + h > wh + 1e-6 && kind !== 'G') W(`${label} is taller than its wall ${wi} (${wh} m)`);
    });
    for (const p of hosted) for (const q of hosted) if (p.i < q.i && p.wi === q.wi && Math.min(p.b, q.b) - Math.max(p.a, q.a) > 0.01) E(`openings ${p.i} and ${q.i} overlap on wall ${p.wi}`);
    if (!plan.openings.some((o) => o[0] === 'E')) W('no entrance door (kind E)');
  }

  // ---- wall ends that touch nothing ----
  C.forEach((c, i) => {
    for (const [x, y] of [[c.x1, c.y1], [c.x2, c.y2]]) {
      if (!C.some((o, j) => j !== i && inCentre(o, x, y, 0.03))) W(`wall ${i} end (${pt(x, y)}) touches no other wall`);
    }
  });

  // ---- room edges along walls ----
  plan.rooms.forEach(([name, , pts], ri) => {
    const n = pts.length / 2;
    for (let k = 0; k < n; k++) {
      const ax = pts[2 * k], ay = pts[2 * k + 1], bx = pts[(2 * k + 2) % pts.length], by = pts[(2 * k + 3) % pts.length], L = Math.hypot(bx - ax, by - ay);
      if (L <= 0.3) continue;
      const m = Math.max(3, Math.ceil(L / 0.1));
      let hit = 0;
      for (let s = 0; s < m; s++) { const t = (s + 0.5) / m; if (F.some((f) => inBody(f, ax + (bx - ax) * t, ay + (by - ay) * t, TOL))) hit++; }
      if (hit / m < 0.8) W(`room ${ri} (${name}) edge ${k} (${pt(ax, ay)} → ${pt(bx, by)}) is not along a wall (fine for an open plan)`);
    }
  });

  // ---- rooms overlapping each other (5 cm grid) ----
  const box = (pts) => { const X = pts.filter((_, k) => !(k % 2)), Y = pts.filter((_, k) => k % 2); return [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)]; };
  const boxes = plan.rooms.map((r) => box(r[2])), G = 0.05;
  for (let a = 0; a < plan.rooms.length; a++) for (let b = a + 1; b < plan.rooms.length; b++) {
    const x0 = Math.max(boxes[a][0], boxes[b][0]), y0 = Math.max(boxes[a][1], boxes[b][1]), x1 = Math.min(boxes[a][2], boxes[b][2]), y1 = Math.min(boxes[a][3], boxes[b][3]);
    if ((x1 - x0) * (y1 - y0) <= 0.05 || x1 <= x0) continue;
    let cells = 0;
    for (let x = x0 + G / 2; x < x1; x += G) for (let y = y0 + G / 2; y < y1; y += G) if (inPoly(x, y, plan.rooms[a][2]) && inPoly(x, y, plan.rooms[b][2])) cells++;
    const area = cells * G * G;
    if (area > 0.05) W(`rooms ${a} (${plan.rooms[a][0]}) and ${b} (${plan.rooms[b][0]}) overlap by about ${n3(area)} m²`);
  }

  if (plan.walk && plan.rooms.length && !plan.rooms.some((r) => inPoly(plan.walk[0], plan.walk[1], r[2]))) W(`walk start (${pt(...plan.walk)}) is in no room`);
  return done();
}

// ---- CLI ----
if (fs && globalThis.process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
  const { readFileSync } = fs;
  const file = process.argv[2];
  const out = (r, code) => { console.log(JSON.stringify(r)); process.exit(code); };
  if (!file) out({ ok: false, errors: ['usage: node tools/check-plan.mjs <plan.json>'], warnings: [] }, 2);
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (e) { out({ ok: false, errors: [`cannot read ${file}: ${e.code || e.message}`], warnings: [] }, 2); }
  let plan;
  try { plan = JSON.parse(text.replace(/^﻿/, '')); } catch (e) { out({ ok: false, errors: [`not valid JSON: ${e.message}`], warnings: [] }, 1); }
  const extraModels = [];
  for (let i = 3; i < process.argv.length; i++) if (process.argv[i] === '--models' && process.argv[i + 1]) extraModels.push(process.argv[++i]);
  const r = checkPlan(plan, { types: knownTypes(extraModels) });
  out(r, r.ok ? 0 : 1);
}
