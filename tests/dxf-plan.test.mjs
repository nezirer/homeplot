import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDXF } from '../src/dxf.js';
import { extractPlan, guessRoles, mergeLines, pairLines, roomName, floorFor, poorResult } from '../src/dxf-plan.js';
import { checkPlan } from '../tools/check-plan.mjs';
import { buildWalls } from '../src/plan.js';

const fx = (f) => parseDXF(readFileSync(new URL(`./fixtures/dxf/${f}`, import.meta.url)));
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const run = (f, extra = {}) => { const d = fx(f); return extractPlan(d, { ...guessRoles(d), name: 'zz ' + f, ...extra }); };
const S = (x1, y1, x2, y2, layer = 'W') => ({ x1, y1, x2, y2, layer, kind: 'line', ins: -1 });

test('wall-layer HATCH rectangles extract a room but do not become single-line walls', () => {
  const hatch = (points) => ['0', 'HATCH', '8', 'W', '91', '1', '92', '2', '72', '0', '73', '1', '93', String(points.length),
    ...points.flatMap(([x, y]) => ['10', String(x), '20', String(y)]), '97', '0'];
  const edges = (points) => ['0', 'HATCH', '8', 'W', '91', '1', '92', '1', '93', String(points.length),
    ...points.flatMap(([x, y], i) => ['72', '1', '10', String(x), '20', String(y), '11', String(points[(i + 1) % points.length][0]), '21', String(points[(i + 1) % points.length][1])]), '97', '0'];
  for (const build of [hatch, edges]) {
    const rect = (x0, y0, x1, y1) => build([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
    const ents = [rect(0, 0, 4, 0.2), rect(0, 2.8, 4, 3), rect(0, 0.2, 0.2, 2.8), rect(3.8, 0.2, 4, 2.8)];
    const input = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES', ...ents.flat(), '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
    const dxf = parseDXF(input), p = extractPlan(dxf, { walls: ['W'] }).plan;
    assert.equal(p.faceWalls.length, 4);
    assert.equal(p.rooms.length, 1);
    assert.deepEqual(checkPlan(p).errors, []);
    assert.equal(extractPlan(dxf, { centers: ['W'], centerWidth: 0.15 }).plan, null);
  }
});

test('single centre lines become walls only with an explicit thickness', () => {
  const dxf = { segments: [S(0, 0, 4, 0), S(4, 0, 4, 3), S(4, 3, 0, 3), S(0, 3, 0, 0),
    { ...S(1, 1, 1.3, 1.2), kind: 'circle' }], texts: [], inserts: [] };
  assert.equal(extractPlan(dxf, { walls: ['W'] }).plan, null);
  const p = extractPlan(dxf, { centers: ['W'], centerWidth: 0.15 }).plan;
  assert.equal(p.faceWalls.length, 4);
  assert.ok(p.faceWalls.every((w) => w[4] === 0.15));
  assert.equal(p.rooms.length, 1);
  assert.deepEqual(checkPlan(p).errors, []);
  const thin = extractPlan(dxf, { centers: ['W'], centerWidth: 0.05 }).plan;
  assert.ok(thin.faceWalls.every((w) => w[4] === 0.05));
  assert.deepEqual(checkPlan(thin).errors, []);
});

test('an opt-in single-line semicircle closes a room as chord walls', () => {
  const segments = [S(-3, 0, 3, 0)];
  for (let i = 0; i < 24; i++) {
    const a = Math.PI * i / 24, b = Math.PI * (i + 1) / 24;
    segments.push({ ...S(3 * Math.cos(a), 3 * Math.sin(a), 3 * Math.cos(b), 3 * Math.sin(b)), kind: 'arc' });
  }
  const dxf = { segments, texts: [], inserts: [] };
  const { plan } = extractPlan(dxf, { centers: ['W'], centerWidth: 0.15 });
  assert.equal(plan.faceWalls.length, 25);
  assert.equal(plan.rooms.length, 1);
  assert.deepEqual(checkPlan(plan).errors, []);
});

test('collinear pieces merge; parallel lines pair nearest first into centre line + thickness', () => {
  const lines = mergeLines([S(0, 0, 2, 0), S(1.5, 0, 4, 0), S(4, 0, 2, 0), S(0, 0.2, 4, 0.2), S(0, 0.9, 4, 0.9)]);
  assert.equal(lines.length, 3);
  const p = pairLines(lines);
  assert.equal(p.length, 1); // 0 ↔ 0.2; the line 0.7 further is too far once both faces are taken
  close(p[0].t, 0.2); close(p[0].c, 0.1); close(p[0].s1 - p[0].s0, 4);
  // door jambs (short perpendicular lines 50 cm apart) are not a wall
  assert.equal(pairLines(mergeLines([S(1, 0, 1, 0.2), S(1.5, 0, 1.5, 0.2)])).length, 0);
});

test('layer roles: by name (A-WALL / A-DOOR / A-GLAZ), else walls by geometry and windows by block name', () => {
  assert.deepEqual(guessRoles(fx('iki-oda-mm.dxf')), { walls: ['A-WALL'], doors: ['A-DOOR'], windows: ['A-GLAZ'], by: 'name' });
  // studio: walls on KATMAN1 found by their double lines (not MOBILYA's 60 cm counter), PENCERE100 blocks mark MIMARI-DETAY
  assert.deepEqual(guessRoles(fx('studyo-cm.dxf')), { walls: ['KATMAN1'], doors: ['KAPILAR'], windows: ['MIMARI-DETAY'], by: 'geometry' });
});

test('2-room flat in mm: 5 walls, entrance + inner door, 3 windows, 2 named rooms, centred, passes check-plan', () => {
  const { plan, stats } = run('iki-oda-mm.dxf');
  assert.deepEqual(checkPlan(plan), { ok: true, errors: [], warnings: [] });
  assert.deepEqual([stats.walls, stats.doors, stats.windows, stats.passages, stats.rooms], [5, 2, 3, 0, 2]);
  assert.deepEqual(plan.faceWalls.map((w) => w[4]).sort(), [0.1, 0.2, 0.2, 0.2, 0.2]);
  // origin = centre of the walls' box (the drawing spans 0..9 × 0..6 m)
  const xs = plan.faceWalls.flatMap((w) => [w[0], w[2]]), ys = plan.faceWalls.flatMap((w) => [w[1], w[3]]);
  close(Math.min(...xs) + Math.max(...xs), 0, 0.2 + 1e-9); close(Math.min(...ys) + Math.max(...ys), 0, 0.2 + 1e-9);
  // the outer box keeps its 9 × 6 m size after face → centre conversion
  const c = buildWalls(plan);
  const cx = c.flatMap((w) => [w[0], w[2]]);
  close(Math.max(...cx) - Math.min(...cx), 9, 0.01); // corners filled out to the outer faces
  const kinds = plan.openings.map((o) => o[0]).sort();
  assert.deepEqual(kinds, ['D', 'E', 'W', 'W', 'W']);
  const E = plan.openings.find((o) => o[0] === 'E'), D = plan.openings.find((o) => o[0] === 'D');
  assert.deepEqual([E[1], E[2], E[4], E[6]], [-3.05, -2.9, 0.9, 0]); // 1000..1900 mm on the front wall's centre line
  assert.deepEqual([D[1], D[2], D[4], D[6]], [0.5, -0.6, 0.8, 90]);
  assert.deepEqual(plan.openings.filter((o) => o[0] === 'W').map((o) => o[4]).sort(), [1, 1.2, 1.2]);
  assert.deepEqual(plan.rooms.map((r) => [r[0], r[1]]), [['Salon', 'Laminat meşe'], ['Yatak Odası', 'Laminat meşe']]);
  assert.ok(plan.walk);
});

test('studio in cm (rectangle walls, hand-drawn door, windows over a continuous wall) passes check-plan', () => {
  const { plan, stats } = run('studyo-cm.dxf');
  const r = checkPlan(plan);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.warnings, []);
  assert.deepEqual([stats.doors, stats.windows, stats.rooms], [2, 2, 2]);
  assert.deepEqual(plan.rooms.map((x) => [x[0], x[1]]), [['Yaşam Alanı', 'Laminat meşe'], ['Banyo', 'Gri seramik']]);
  const E = plan.openings.find((o) => o[0] === 'E');
  assert.equal(E[4], 0.9);
  const W = plan.openings.filter((o) => o[0] === 'W').map((o) => [o[4], o[6]]).sort();
  assert.deepEqual(W, [[1, 90], [1.5, 0]]);
  assert.equal(plan.openings.find((o) => o[0] === 'D')[4], 0.7);
});

test('deterministic: the same drawing gives the same plan', () => {
  assert.deepEqual(run('iki-oda-mm.dxf').plan, run('iki-oda-mm.dxf').plan);
  assert.deepEqual(run('studyo-cm.dxf').plan, run('studyo-cm.dxf').plan);
});

test('without wall layers there is no plan; poorResult says why', () => {
  const r = run('iki-oda-mm.dxf', { walls: [] });
  assert.equal(r.plan, null);
  assert.match(poorResult(r.stats), /az duvar/);
  assert.equal(poorResult(run('iki-oda-mm.dxf').stats), '');
  // walls on a furniture layer only: no closed room
  const f = run('iki-oda-mm.dxf', { walls: ['A-FURN'] });
  assert.notEqual(poorResult(f.stats), '');
});

test('an empty gap with no door/window geometry becomes a passage; a wide one splits the wall', () => {
  const box = (gap) => [
    // 6 × 3 m room, 20 cm walls, front wall broken at x 1..1+gap (both faces)
    S(0, 0, 1, 0), S(1 + gap, 0, 6, 0), S(0.2, 0.2, 1, 0.2), S(1 + gap, 0.2, 5.8, 0.2),
    S(0, 3, 6, 3), S(0.2, 2.8, 5.8, 2.8), S(0, 0, 0, 3), S(0.2, 0.2, 0.2, 2.8), S(6, 0, 6, 3), S(5.8, 0.2, 5.8, 2.8)];
  const d = (gap) => ({ segments: box(gap), texts: [], inserts: [], layers: [{ name: 'W', n: 10 }] });
  const p = extractPlan(d(1.2), { walls: ['W'] }).plan;
  assert.deepEqual(p.openings.map((o) => [o[0], o[4]]), [['P', 1.2]]);
  assert.equal(p.faceWalls.length, 4);
  assert.equal(checkPlan(p).ok, true);
  const wide = extractPlan(d(2.8), { walls: ['W'] });
  assert.equal(wide.plan.openings.length, 0);
  assert.equal(wide.plan.faceWalls.length, 5);
});

test('room names from texts and floors by name', () => {
  const sq = [[0, 0], [4, 0], [4, 4], [0, 4]];
  assert.equal(roomName(sq, [{ x: 1, y: 1, h: 0.2, text: 'YATAK ODASI 2\n12,5 m²' }, { x: 2, y: 2, h: 0.1, text: 'dolap' }]), 'Yatak Odası');
  assert.equal(roomName(sq, [{ x: 9, y: 1, h: 0.2, text: 'MUTFAK' }]), '');
  assert.doesNotMatch(roomName(sq, [{ x: 1, y: 1, h: 0.2, text: 'Salon<img src=x onerror=alert(1)>\u0007' }]), /[<>\u0000-\u001f]/); // no markup reaches the page
  assert.equal(floorFor('Banyo'), 'Gri seramik'); assert.equal(floorFor('Mutfak'), 'Bej seramik'); assert.equal(floorFor('Salon'), 'Laminat meşe');
});

// ---- extra lines near / inside walls (window glass and sills on the wall layer, niches), angle wrap ----
// 4 × 3 m room, 20 cm walls; the top wall (y 2.8..3) has a window gap x 1.5..2.5 unless `top` is given
const room = (extra, top = [S(0, 3, 1.5, 3), S(2.5, 3, 4, 3), S(0.2, 2.8, 1.5, 2.8), S(2.5, 2.8, 3.8, 2.8)]) => ({
  segments: [S(0, 0, 4, 0), S(0.2, 0.2, 3.8, 0.2), S(0, 0, 0, 3), S(0.2, 0.2, 0.2, 2.8), S(4, 0, 4, 3), S(3.8, 0.2, 3.8, 2.8), ...top, ...extra],
  texts: [], inserts: [], layers: [{ name: 'W', n: 20 }] });
const solid = (p) => { const r = checkPlan(p); assert.deepEqual(r.errors, []); return r; };
const thick = (p) => p.faceWalls.map((w) => w[4]).sort();

test('a short line between two wall faces does not cut the wall (partial overlaps keep their free parts)', () => {
  const p = pairLines(mergeLines([S(0, 0, 6, 0), S(0, 0.2, 6, 0.2), S(2, 0.1, 3, 0.1)]));
  assert.equal(p.length, 1); close(p[0].t, 0.2); close(p[0].s0, 0); close(p[0].s1, 6);
  // a line 5 cm outside a face, shorter than the wall: still one 20 cm wall
  const q = pairLines(mergeLines([S(0, 0, 6, 0), S(0, 0.2, 6, 0.2), S(2, 0.25, 3, 0.25)]));
  assert.deepEqual(q.map((x) => [+x.t.toFixed(3), x.s0, x.s1]), [[0.2, 0, 6]]);
  // two 20 cm walls 40 cm apart stay two walls (nearest pairs), also where one face is broken by a wall abutting it
  const duct = pairLines(mergeLines([S(0, 0, 2, 0), S(2.2, 0, 5, 0), S(0, 0.2, 5, 0.2), S(0, 0.6, 5, 0.6), S(0, 0.8, 5, 0.8)]));
  assert.deepEqual(duct.map((x) => [+x.c.toFixed(3), +x.t.toFixed(3)]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), [[0.1, 0.2], [0.1, 0.2], [0.7, 0.2]]);
  // an insulation line inside an outer wall: one wall of the full thickness
  const sand = pairLines(mergeLines([S(0, 0, 5, 0), S(0, 0.05, 5, 0.05), S(0, 0.3, 5, 0.3)]));
  assert.deepEqual(sand.map((x) => [+x.c.toFixed(3), +x.t.toFixed(3)]), [[0.15, 0.3]]);
});

test('window glass and sill lines drawn on the wall layer: the wall stays, the gap is a window', () => {
  const glass = [S(1.5, 2.85, 2.5, 2.85), S(1.5, 2.9, 2.5, 2.9), S(1.5, 2.95, 2.5, 2.95), S(1.5, 2.8, 1.5, 3), S(2.5, 2.8, 2.5, 3)];
  for (const extra of [glass, [...glass, S(1.4, 3.05, 2.6, 3.05), S(1.4, 3, 1.4, 3.05), S(2.6, 3, 2.6, 3.05)], [S(1.5, 2.9, 2.5, 2.9)]]) {
    const { plan } = extractPlan(room(extra), { walls: ['W'] });
    solid(plan);
    assert.deepEqual(thick(plan), [0.2, 0.2, 0.2, 0.2]);
    assert.deepEqual(plan.openings.map((o) => [o[0], o[4]]), [['W', 1]]);
    assert.equal(plan.rooms.length, 1);
  }
  // faces drawn straight through the window with the glass between them: one continuous wall, no sliver walls
  const through = extractPlan(room(glass.slice(0, 3), [S(0, 3, 4, 3), S(0.2, 2.8, 3.8, 2.8)]), { walls: ['W'] }).plan;
  solid(through);
  assert.deepEqual(thick(through), [0.2, 0.2, 0.2, 0.2]);
});

test('a niche in a wall face keeps the wall whole', () => {
  // the top wall's inner face steps back 10 cm over x 1.5..2.5
  const top = [S(0, 3, 4, 3), S(0.2, 2.8, 1.5, 2.8), S(1.5, 2.8, 1.5, 2.9), S(1.5, 2.9, 2.5, 2.9), S(2.5, 2.9, 2.5, 2.8), S(2.5, 2.8, 3.8, 2.8)];
  const { plan } = extractPlan(room([], top), { walls: ['W'] });
  solid(plan);
  assert.deepEqual(thick(plan), [0.2, 0.2, 0.2, 0.2]);
  assert.equal(plan.openings.length, 0);
  assert.equal(plan.rooms.length, 1);
});

test('directions wrap at 180°: lines at -0.2° and +0.1° pair', () => {
  const r = (deg, off) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return S(-s * off, c * off, 5 * c - s * off, 5 * s + c * off); };
  const lines = mergeLines([r(-0.2, 0), r(0.1, 0.2)]);
  assert.equal(new Set(lines.map((l) => l.k)).size, 1);
  const p = pairLines(lines);
  assert.equal(p.length, 1); close(p[0].t, 0.2, 0.02); close(p[0].s1 - p[0].s0, 5, 0.02);
  // the same with one line drawn backwards (179.8°)
  const b = pairLines(mergeLines([S(5 * Math.cos(-0.2 * Math.PI / 180), 5 * Math.sin(-0.2 * Math.PI / 180), 0, 0), r(0.1, 0.2)]));
  assert.equal(b.length, 1);
});

test('a room drawn rotated across 0° (walls at -0.2°) still closes and passes check-plan', () => {
  const a = -0.2 * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const R = (x1, y1, x2, y2) => S(x1 * c - y1 * s, x1 * s + y1 * c, x2 * c - y2 * s, x2 * s + y2 * c);
  const d = room([]); d.segments = d.segments.map((g) => R(g.x1, g.y1, g.x2, g.y2));
  const { plan, stats } = extractPlan(d, { walls: ['W'] });
  assert.equal(stats.walls, 4); assert.equal(stats.rooms, 1);
  assert.equal(checkPlan(plan).ok, true, JSON.stringify(checkPlan(plan).errors));
});

test('detail drawing on one wall layer (glass, sill, niche) with an OCS-mirrored door block passes check-plan', () => {
  const { plan, stats } = run('detay-m.dxf');
  assert.deepEqual(checkPlan(plan), { ok: true, errors: [], warnings: [] });
  assert.deepEqual([stats.walls, stats.doors, stats.windows, stats.passages, stats.rooms], [5, 2, 2, 0, 2]);
  assert.deepEqual(thick(plan), [0.1, 0.2, 0.2, 0.2, 0.2]);
  // the entrance comes from the block with extrusion (0, 0, -1): world x 1..1.9 (centred: -2..-1.1)
  const E = plan.openings.find((o) => o[0] === 'E');
  assert.deepEqual([E[1], E[4]], [-1.55, 0.9]);
  assert.deepEqual(plan.openings.filter((o) => o[0] === 'W').map((o) => [o[4], o[6]]).sort(), [[1, 90], [1.5, 0]]);
  // the mirrored TEXT names the right room
  assert.deepEqual(plan.rooms.map((r) => r[0]), ['Salon', 'Yatak Odası']);
});

test('concentric millimetre arcs yield one continuous curved wall alongside a centre-line layer', () => {
  const arc = (r) => [0, 'ARC', 8, 'MUR', 10, 0, 20, 0, 40, r, 50, 0, 51, 90];
  const d = parseDXF([0, 'SECTION', 2, 'HEADER', 9, '$INSUNITS', 70, 4, 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES',
    ...arc(2000), ...arc(2200), 0, 'LINE', 8, 'AXIS', 10, -4000, 20, 0, 11, -1000, 21, 0, 0, 'ENDSEC', 0, 'EOF', ''].join('\n'));
  close(d.arcs[1].r, 2.2);
  const { plan } = extractPlan(d, { walls: ['MUR'], centers: ['AXIS'], centerWidth: 0.15 });
  assert.equal(plan.faceWalls.filter((w) => w[4] === 0.2).length, 12);
  assert.equal(plan.faceWalls.filter((w) => w[4] === 0.15).length, 1);
  assert.ok(checkPlan(plan).ok);
});
