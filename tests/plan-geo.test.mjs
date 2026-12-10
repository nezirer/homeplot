// plan-geo.js (pure plan geometry) and the validator's independence from the user's project: check-plan must run
// with no projects/ev/plan.json, and must load in a browser (no static node: imports, nothing that fetches a plan).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as geo from '../src/plan-geo.js';
import * as plan from '../src/plan.js';
import { checkPlan } from '../tools/check-plan.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SAMPLE = JSON.parse(readFileSync(new URL('./fixtures/ev-plan.json', import.meta.url), 'utf8'));
const node = (args, env = {}) => spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });

test('plan.js re-exports the pure geometry of plan-geo.js', () => {
  for (const k of ['toCentreLines', 'trimOrphanEnds', 'buildWalls', 'roundPlan']) assert.equal(plan[k], geo[k], k);
  assert.deepEqual(geo.buildWalls(SAMPLE), plan.WALLS);
});

test('plan-geo.js and check-plan.mjs have no top-level IO a browser cannot do', () => {
  for (const f of ['src/plan-geo.js', 'tools/check-plan.mjs', 'src/structure-geo.js']) {
    const src = readFileSync(path.join(ROOT, f), 'utf8');
    assert.doesNotMatch(src, /^\s*import\s[^;]*from\s*['"]node:/m, `${f}: static node: import`);
    assert.doesNotMatch(src, /from\s*['"]\.\.?\/plan\.js['"]/, `${f}: imports plan.js (loads a project)`);
  }
  const code = readFileSync(path.join(ROOT, 'src/plan-geo.js'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /\bawait\b|fetch\(|readFileSync|^\s*import\s/m);
});

test('check-plan runs without the user\'s plan: missing or broken projects/ev/plan.json does not matter', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hp-geo-'));
  try {
    const good = path.join(dir, 'good.json'); writeFileSync(good, JSON.stringify(SAMPLE));
    const broken = path.join(dir, 'broken.json'); writeFileSync(broken, '{ nope');
    for (const EV_PLAN of [path.join(dir, 'missing.json'), broken]) {
      const r = node(['tools/check-plan.mjs', good], { EV_PLAN });
      assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).ok, true);
      const i = node(['--input-type=module', '-e', `import { checkPlan } from './tools/check-plan.mjs'; console.log(checkPlan(${JSON.stringify(SAMPLE)}).ok)`], { EV_PLAN });
      assert.equal(i.stdout.trim(), 'true', i.stderr);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('plan.js in Node tolerates a UTF-8 BOM in plan.json', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hp-geo-'));
  try {
    const f = path.join(dir, 'bom.json'); writeFileSync(f, '﻿' + JSON.stringify(SAMPLE));
    const r = node(['--input-type=module', '-e', "import { WALL_H, WALLS } from './src/plan.js'; console.log(WALL_H, WALLS.length)"], { EV_PLAN: f });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), `${SAMPLE.wallH} ${SAMPLE.faceWalls.length}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('checkPlan item types: injectable, null skips the catalog check (the browser has no catalog text)', () => {
  const p = structuredClone(SAMPLE); p.defaultItems[0].type = 'nosuch';
  assert.ok(checkPlan(p).warnings.some((w) => /not in the catalog/.test(w)));
  assert.deepEqual(checkPlan(p, { types: null }).warnings, []);
  assert.ok(checkPlan(p, { types: new Set(['sofa']) }).warnings.some((w) => /type "nosuch"/.test(w)));
});
