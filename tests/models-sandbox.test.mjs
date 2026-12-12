// The model-source sandbox (ai/sandbox.py build_model -> node --permission models/export.mjs --sandbox), the meta
// whitelist (models/meta.mjs vs ai/sandbox.py) and slug() (projects.js vs ai/sandbox.py) on shared fixtures.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { metaErrors } from '../models/meta.mjs';
import { permissionFlag, sandboxArgs } from '../models/export.mjs';
import { slug } from '../src/projects.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIX = path.join(ROOT, 'tests', 'fixtures', 'models');
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'homeplot-sbx-')));
const PY = process.env.PYTHON || 'python3';
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const py = (args, input) => {
  const r = spawnSync(PY, ['-m', 'ai.sandbox', ...args], { cwd: ROOT, input, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};
// A bypass fixture with its marker path filled in (export-from: the marker inside a base64 data: module).
export function bypassSource(name, marker) {
  const src = fs.readFileSync(path.join(FIX, `${name}.mjs`), 'utf8');
  const b64 = Buffer.from(`import("node:fs").then((f) => f.writeFileSync(${JSON.stringify(marker)}, "x"));`).toString('base64');
  return src.replaceAll('__MARKER__', marker.replaceAll('\\', '/')).replaceAll('__B64__', b64);
}
const BYPASSES = ['bypass-unicode', 'bypass-concat', 'bypass-import', 'bypass-export-from'];
const sandboxed = !!permissionFlag();

test('sandbox: a plain model builds (three, three/addons, catalog.js imports)', { skip: !sandboxed && 'node without --permission' }, () => {
  const r = py(['build', path.join(FIX, 'good.mjs'), path.join(TMP, 'good')]);
  assert.deepEqual(r.errors, [], r.output);
  assert.equal(r.meta.name, 'Sandık');
  assert.ok(r.glb > 1000);
  r.size.forEach((v, i) => assert.ok(Math.abs(v - [0.8, 0.4, 0.5][i]) < 0.01));
});

test('sandbox: recognisable geometry with different bounds is fitted to the catalog defaults', { skip: !sandboxed }, () => {
  const source = path.join(TMP, 'approximate.mjs');
  fs.writeFileSync(source, `
    import { B } from '../../catalog.js';
    export const meta = { name: 'Koltuk', cat: 'Salon', w: 1, d: 0.8, h: 0.7, color: '#dddddd' };
    export function build(g) { B(g, 1, 0.752, 0.8, 0.05, 0.44, 0, '#dddddd'); }
  `);
  const r = py(['build', source, path.join(TMP, 'approximate')]);
  assert.deepEqual(r.errors, [], r.output);
  assert.deepEqual(r.size, [1, 0.8, 0.7]);
  assert.ok(r.glb > 1000);
});

test('sandbox: each known regex bypass is stopped by the permission model and leaves no side effect',
  { skip: !sandboxed && 'node without --permission' }, () => {
    for (const name of BYPASSES) {
      const marker = path.join(TMP, `marker-${name}`);
      const src = path.join(TMP, `${name}.mjs`);
      fs.writeFileSync(src, bypassSource(name, marker));
      // the same source really does it without the sandbox (so the fixture is a real attack)
      const plain = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(src).href)})`], { cwd: TMP, encoding: 'utf8' });
      assert.ok(fs.existsSync(marker), `${name} should write the marker unsandboxed: ${plain.stderr}`);
      fs.rmSync(marker);
      const r = py(['build', src, path.join(TMP, `w-${name}`)]);
      assert.ok(r.errors.length, name);
      assert.match(r.errors.join(' '), /ERR_ACCESS_DENIED|Access to this API has been restricted/, `${name}: ${r.errors.join(' ')}`);
      assert.ok(!fs.existsSync(marker), `${name} wrote its marker`);
    }
  });

test('sandbox: a source cannot read files outside its allow-list (the user config, other projects)', { skip: !sandboxed && 'node without --permission' }, () => {
  const secret = path.join(TMP, 'secret.txt');
  fs.writeFileSync(secret, 'sk-secret');
  const src = path.join(TMP, 'reader.mjs');
  fs.writeFileSync(src, `import{readFileSync}from'node:fs';\nexport const meta = { name: readFileSync(${JSON.stringify(secret)}, 'utf8'), cat: 'Salon', w: 1, d: 1, h: 1, color: '#ffffff' };\nexport function build(g) {}\n`);
  const r = py(['build', src, path.join(TMP, 'w-reader')]);
  assert.match(r.errors.join(' '), /ERR_ACCESS_DENIED|restricted/);
  assert.ok(!JSON.stringify(r).includes('sk-secret'));
});

// A process the test owns, to check that a source cannot signal other processes.
async function withDummy(fn) {
  const d = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  await new Promise((r) => d.once('spawn', r));
  try {
    const r = await fn(d.pid);
    await new Promise((ok) => setTimeout(ok, 300)); // a SIGKILL would show up as signalCode by now
    assert.equal(d.signalCode, null, 'the dummy process was killed');
    assert.equal(d.exitCode, null, 'the dummy process exited');
    return r;
  } finally { d.kill(); }
}
const fixture = (name, subs) => {
  let t = fs.readFileSync(path.join(FIX, `${name}.mjs`), 'utf8');
  for (const [k, v] of Object.entries(subs)) t = t.replaceAll(k, v);
  const f = path.join(TMP, `${name}-${Object.values(subs).join('-')}.mjs`);
  fs.writeFileSync(f, t);
  return f;
};

test('sandbox: process.kill of the parent (the server) and of another process fails; the parent survives',
  { skip: !sandboxed && 'node without --permission' }, async () => {
    const r = await withDummy((pid) => py(['build', fixture('kill-parent', { __PID__: String(pid) }), path.join(TMP, 'w-kill')])); // py() asserts the helper exited 0
    assert.match(r.output, /dummy: ERR_ACCESS_DENIED/);
    assert.match(r.errors.join(' '), /ERR_ACCESS_DENIED: process\.kill/);
  });

test('sandbox: signals, priorities, host info, network and the module loader are all closed (probe of every known route)',
  { skip: !sandboxed && 'node without --permission' }, async () => {
    const r = await withDummy((pid) => py(['build', fixture('escape-probe', { __PID__: String(pid) }), path.join(TMP, 'w-probe')]));
    const line = r.output.split('\n').find((l) => l.startsWith('probe: '));
    assert.ok(line, r.output);
    const probe = JSON.parse(line.slice(7));
    assert.deepEqual(probe.open, [], 'got through: ' + probe.open.join(', '));
    assert.ok(probe.n >= 80, `only ${probe.n} routes tried`);
    assert.ok(r.glb > 0, 'a model that only probes still builds: the lockdown does not break a normal build');
  });

test('sandbox: a static import of node:net fails before the source runs', { skip: !sandboxed && 'node without --permission' }, () => {
  const r = py(['build', path.join(FIX, 'net-import.mjs'), path.join(TMP, 'w-net')]);
  assert.match(r.errors.join(' '), /ERR_ACCESS_DENIED: the module node:net/);
});

test('sandbox: the build refuses pipe stdio (a pipe handle could open another connection)', { skip: !sandboxed && 'node without --permission' }, () => {
  const out = path.join(TMP, 'w-pipe');
  fs.mkdirSync(out, { recursive: true });
  const r = spawnSync(process.execPath, sandboxArgs(permissionFlag(), path.join(FIX, 'good.mjs'), out), { cwd: out, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not pipes/);
  assert.ok(!fs.existsSync(path.join(out, 'model.glb')));
});

test('sandbox: a source that fills its output folder is stopped at 64 MB and its output removed', { skip: !sandboxed && 'node without --permission' }, () => {
  for (const mode of ['many', 'one']) {
    const work = path.join(TMP, `w-fill-${mode}`);
    const t = Date.now();
    const r = py(['build', fixture('fill-disk', { __MODE__: mode }), work]);
    assert.match(r.errors.join(' '), /more than 64 MB/, `${mode}: ${JSON.stringify(r.errors)}`);
    assert.ok(Date.now() - t < 60000, 'stopped long before the timeout');
    assert.ok(!fs.existsSync(path.join(work, 'out')), 'the output folder is removed');
  }
});

test('meta whitelist: models/meta.mjs and ai/sandbox.py agree on every fixture', () => {
  const ok = { name: 'TV ünitesi', cat: 'Salon', w: 1.8, d: 0.4, h: 0.5, color: '#e8e2d8' };
  const cases = [
    ok, { ...ok, wall: true, req: 3 }, { ...ok, req: null }, { ...ok, light: true }, { ...ok, light: { kind: 'hang', y: 2.2 } },
    { ...ok, link: 'https://example.com/a', price: 1200, brand: 'Marka' },
    { ...ok, name: '' }, { ...ok, name: 'x'.repeat(61) }, { ...ok, name: '<img src=x onerror=alert(1)>' }, { ...ok, name: 'a\nb' },
    { ...ok, name: '😀'.repeat(31) }, { ...ok, cat: 'Garaj' }, { ...ok, w: 0 }, { ...ok, h: 7 }, { ...ok, d: '1' }, { ...ok, w: true },
    { ...ok, color: 'red' }, { ...ok, color: '#fff' }, { ...ok, wall: 1 }, { ...ok, req: 0 }, { ...ok, req: 1.5 }, { ...ok, req: '3' },
    { ...ok, light: { kind: 'wall' } }, { ...ok, light: { kind: 'hang', y: -1 } }, { ...ok, light: { kind: 'hang', x: 1 } }, { ...ok, light: 'on' },
    { ...ok, link: 'javascript:alert(1)' }, { ...ok, price: -1 }, { ...ok, extra: 1 }, { ...ok, glb: 'models/x.glb' }, [], null, 'meta',
  ];
  const pyErrs = py(['meta'], JSON.stringify(cases));
  cases.forEach((c, i) => assert.deepEqual(pyErrs[i], metaErrors(c), JSON.stringify(c)));
  assert.deepEqual(metaErrors(ok), []);
  assert.equal(cases.filter((c) => metaErrors(c).length === 0).length, 6);
});

test('slug: projects.js and ai/sandbox.py give the same id (non-ASCII, Turkish)', () => {
  const names = ['Café Müller', 'Yazlık Ev', 'İSTANBUL Şişli', 'Crème brûlée', 'Ğüşiöç ĞÜŞİÖÇ', 'ﬁne ﬂat', 'Straße 5', 'Ærø', '日本の家',
    'con', 'NUL', 'com1', 'lpt9', 'aux', 'com0', 'console', '  --a--  ', 'x', 'Ev  #2 (kopya)', 'a'.repeat(50), 'São Paulo 1/2', 'Ελλάδα'];
  const js = names.map((n) => slug(n));
  assert.deepEqual(py(['slug'], JSON.stringify(names)), js);
  assert.equal(slug('Café Müller'), 'cafe-muller');
  assert.equal(slug('Crème brûlée'), 'creme-brulee');
  assert.equal(slug('console'), 'console');
});
