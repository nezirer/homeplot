import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDXF } from '../dxf.js';
import { extractPlan, guessRoles, mergeLines, pairLines, roomName, floorFor, poorResult } from '../dxf-plan.js';
import { checkPlan } from '../tools/check-plan.mjs';
import { buildWalls } from '../plan.js';

const fx = (f) => parseDXF(readFileSync(new URL(`./fixtures/dxf/${f}`, import.meta.url)));
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const run = (f, extra = {}) => { const d = fx(f); return extractPlan(d, { ...guessRoles(d), name: 'zz ' + f, ...extra }); };
const S = (x1, y1, x2, y2, layer = 'W') => ({ x1, y1, x2, y2, layer, kind: 'line', ins: -1 });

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
