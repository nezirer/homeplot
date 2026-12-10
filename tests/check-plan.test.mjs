import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkPlan, FLOORS } from '../tools/check-plan.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const SAMPLE = read('./fixtures/ev-plan.json');
const L_SHAPE = read('./fixtures/plan-l-shape.json');
const fresh = () => structuredClone(SAMPLE);
const CLI = fileURLToPath(new URL('../tools/check-plan.mjs', import.meta.url));
const FIXTURE = (f) => fileURLToPath(new URL(`./fixtures/${f}`, import.meta.url));

// Broken plan → expected error (a substring of one of the errors).
const hasError = (plan, re) => {
  const r = checkPlan(plan);
  assert.equal(r.ok, false, `expected an error matching ${re}`);
  assert.ok(r.errors.some((e) => re.test(e)), `no error matching ${re} in ${JSON.stringify(r.errors)}`);
};
const hasWarning = (plan, re) => {
  const r = checkPlan(plan);
  assert.ok(r.warnings.some((e) => re.test(e)), `no warning matching ${re} in ${JSON.stringify(r.warnings)}`);
  return r;
};

test('the sample flat and the L-shaped fixture pass with no errors and no warnings', () => {
  assert.deepEqual(checkPlan(SAMPLE), { ok: true, errors: [], warnings: [] });
  assert.deepEqual(checkPlan(L_SHAPE), { ok: true, errors: [], warnings: [] });
});

test('the worked example and the output format in the plan prompt pass the check', () => {
  const md = readFileSync(new URL('../ai/prompts/plan-from-image.md', import.meta.url), 'utf8');
  const example = JSON.parse(md.match(/```json\n([\s\S]*?)```/)[1]);
  assert.deepEqual(checkPlan(example), { ok: true, errors: [], warnings: [] });
  for (const p of ['{{NAME}}', '{{HINT}}', '{{SAMPLE_PLAN}}', '{{FLOORS}}', '{{OUTPUT_PATH}}']) assert.ok(md.includes(p), p);
});

test('FLOORS is the key list of FLOORS in app.js', () => {
  const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('const FLOORS = {'), src.indexOf('};', src.indexOf('const FLOORS = {')));
  assert.deepEqual([...block.matchAll(/'([^']+)': \{ k:/g)].map((m) => m[1]), FLOORS);
});

test('top-level keys: missing or wrong-typed', () => {
  hasError({ ...fresh(), name: '' }, /^name must be/);
  hasError({ ...fresh(), name: '<img src=x onerror=alert(1)>' }, /^name must not contain/);
  hasError({ ...fresh(), name: 'a\nb' }, /^name must not contain/);
  let r = fresh(); r.rooms[0][0] = '<b>Salon</b>'; hasError(r, /^room 0 .* name must not contain/);
  r = fresh(); r.rooms[0][0] = 'x'.repeat(81); hasError(r, /^room 0 .* longer than 80/);
  r = fresh(); r.rooms[0][3] = { ...r.rooms[0][3], tile: '' }; assert.ok(checkPlan(r).ok, 'tile "" = no tiles');
  hasError({ ...fresh(), wallH: 6 }, /^wallH must be a number from 2 to 5/);
  hasError({ ...fresh(), wallH: '2.7' }, /^wallH/);
  hasError({ ...fresh(), rooms: {} }, /^rooms must be an array/);
  const p = fresh(); delete p.defaultItems; hasError(p, /^defaultItems must be an array/);
  hasError({ ...fresh(), center: [0] }, /^center must be/);
  hasError({ ...fresh(), notes: 'x' }, /^notes must be/);
  hasError({ ...fresh(), faceWalls: [] }, /^faceWalls is empty/);
  hasError(null, /not a JSON object/);
});

test('faceWalls rows', () => {
  let p = fresh(); p.faceWalls[4] = [0, 0, 0.05, 0, 0.1]; hasError(p, /^wall 4 .* shorter than 0.1 m/);
  p = fresh(); p.faceWalls[2][4] = 0.8; hasError(p, /^wall 2 thickness 0.8/);
  p = fresh(); p.faceWalls[9][5] = 3; hasError(p, /^wall 9 height 3/);
  p = fresh(); p.faceWalls[0][1] = null; hasError(p, /^wall 0 has a non-number/);
  p = fresh(); p.faceWalls[1] = [1, 2, 3]; hasError(p, /^wall 1 must be/);
  p = fresh(); p.faceWalls.push([1.45, 1.05, -5, 1.05, 0.1]); hasError(p, /^walls 4 and 12 overlap/); // wall 4 drawn again from the other room
});

test('opening appearance validates while old openings remain valid', () => {
  const p = fresh();
  p.openings[0].push({ door: 'glazed', colour: 'wood', frame: 'white', handle: 'brass', glass: 'frosted' });
  assert.equal(checkPlan(p).ok, true);
  p.openings[0][7].glass = 'unknown'; hasError(p, /^opening 0 has invalid appearance/);
  p.openings[0][7] = { colour: '<script>' }; hasError(p, /^opening 0 has invalid appearance/);
  p.openings[0][7] = JSON.parse('{"constructor":"name"}'); hasError(p, /^opening 0 has invalid appearance/);
});

test('openings: shape and host wall', () => {
  let p = fresh(); p.openings[1][0] = 'X'; hasError(p, /^opening 1 kind "X"/);
  p = fresh(); p.openings[1][4] = 0.2; hasError(p, /^opening 1 width 0.2/);
  p = fresh(); p.openings[7][3] = 1.5; hasError(p, /^opening 7 sill \+ height 2.9 is above wallH 2.7/);
  p = fresh(); p.openings[1][2] = 1.15; hasError(p, /^opening 1 \(D at -3, 1.15\) is on no wall: 0.15 m off the centre line of wall 4/);
  p = fresh(); p.openings[1][6] = 90; hasError(p, /^opening 1 .* rot 90 does not match/);
  p = fresh(); p.openings[1][1] = -4.8; hasError(p, /^opening 1 .* sticks out of the ends of wall 4/);
  p = fresh(); p.openings[1][1] = 0; p.openings[1][2] = 0; hasError(p, /^opening 1 \(D at 0, 0\) is on no wall$/);
  p = fresh(); p.openings[8][1] = 0.8; hasError(p, /^openings 7 and 8 overlap on wall 3/);
});

test('rooms', () => {
  let p = fresh(); p.rooms[0][1] = 'Parke'; hasError(p, /^room 0 \(Salon\) floor "Parke" is not one of/);
  p = fresh(); p.rooms[1][2] = [1.55, -4, 5, -4]; hasError(p, /^room 1 \(Mutfak\) needs at least 3 points/);
  p = fresh(); p.rooms[1][2] = [1.55, -4, 5, -4, 3, -4]; hasError(p, /^room 1 .* zero area/);
  p = fresh(); p.rooms[1][2] = [1.55, -4, 5, -0.55, 5, -4, 2, -1]; hasError(p, /^room 1 .* self-intersecting/);
  p = fresh(); p.rooms[4][3] = { tile: 'Fayans' }; hasError(p, /^room 4 \(Banyo\) tile "Fayans"/);
  p = fresh(); p.rooms[2] = ['Hol', 'Beyaz mermer']; hasError(p, /^room 2 \(Hol\) must be/);
});

test('defaultItems and overall size', () => {
  let p = fresh(); delete p.defaultItems[0].type; hasError(p, /^item 0 needs a type/);
  p = fresh(); p.defaultItems[1].z = 'a'; hasError(p, /^item 1 needs a finite z/);
  p = fresh(); // a plan read in centimetres instead of metres
  for (const w of p.faceWalls) for (let k = 0; k < 4; k++) w[k] *= 100;
  for (const r of p.rooms) r[2] = r[2].map((v) => v * 100);
  hasError(p, /^plan is 1000 × 940 m, more than 60 m across/);
});

test('warnings: style issues that do not break the app', () => {
  let p = fresh(); p.openings[0][0] = 'D';
  assert.equal(hasWarning(p, /^no entrance door/).ok, true);
  p = fresh(); p.rooms[2][2][1] = -1; hasWarning(p, /^rooms 1 \(Mutfak\) and 2 \(Hol\) overlap by about 0\.6\d* m²/);
  p = fresh(); p.faceWalls.push([-3, -2, -3, -1, 0.1]); hasWarning(p, /^wall 12 end \(-3.05, -2\) touches no other wall/);
  p = fresh(); p.faceWalls.splice(8, 1); // kitchen / hall wall gone: open plan
  const r = hasWarning(p, /^room 1 \(Mutfak\) edge 2 .* is not along a wall/);
  assert.equal(r.ok, false, 'the hall door hosted by that wall is now on no wall');
  p = fresh(); p.defaultItems[0].type = 'nosuch'; hasWarning(p, /^item 0: type "nosuch" is not in the catalog/);
  p = fresh(); p.foo = 1; hasWarning(p, /unknown top-level key "foo"/);
});

test('CLI: one JSON line, exit 0 / 1 / 2', () => {
  const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8' });
  let r = run(FIXTURE('plan-l-shape.json'));
  assert.equal(r.status, 0); assert.deepEqual(JSON.parse(r.stdout), { ok: true, errors: [], warnings: [] });
  r = run(FIXTURE('nope.json'));
  assert.equal(r.status, 2); assert.equal(JSON.parse(r.stdout).ok, false);
  r = run(CLI); // not JSON
  assert.equal(r.status, 1); assert.match(JSON.parse(r.stdout).errors[0], /^not valid JSON/);
});
