// serve.py project API: starts the real server on a free port and checks the name checks and the round trip.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import fs from 'node:fs';
import { blankPlan } from '../projects.js';

const ROOT = new URL('..', import.meta.url), TID = `zz-test-${process.pid}`, TID2 = `zz-copy-${process.pid}`;
let srv, base;
before(async () => {
  const port = await new Promise((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  srv = spawn(process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), ['serve.py', String(port)], { cwd: ROOT, stdio: 'ignore' });
  base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) { try { await fetch(base + '/__projects'); return; } catch { await new Promise((r) => setTimeout(r, 50)); } }
  throw new Error('serve.py did not start');
});
after(() => {
  srv?.kill();
  for (const d of [`projects/${TID}`, `projects/${TID2}`, `notlar/${TID}`, `notlar/${TID2}`]) fs.rmSync(new URL(d, ROOT), { recursive: true, force: true });
});

const put = (path, body) => fetch(base + path, { method: 'PUT', body: typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body) }).then((r) => r.status);
const post = (path) => fetch(base + path, { method: 'POST' }).then((r) => r.status);
const del = (path) => fetch(base + path, { method: 'DELETE' }).then((r) => r.status);

test('GET /__projects lists ev', async () => {
  const list = await (await fetch(base + '/__projects')).json();
  assert.ok(list.some((p) => p.id === 'ev' && p.name === 'Örnek daire'));
});

test('PUT rejects odd ids, traversal, bad JSON and incomplete plans', async () => {
  const ok = blankPlan('T', 3, 3);
  for (const id of ['..%2Fnotlar', '%2e%2e', 'A', 'EV', 'a', 'a_b', 'x'.repeat(41), 'ab/..', 'a.b'])
    assert.equal(await put(`/projects/${id}/plan.json`, ok), 400, id);
  assert.equal(await put('/projects/../notlar/plan.json', ok), 400);
  assert.equal(await put(`/projects/${TID}/other.json`, ok), 400);
  assert.equal(await put(`/projects/${TID}/plan.json`, '{nope'), 400);
  assert.equal(await put(`/projects/${TID}/plan.json`, { ...ok, rooms: undefined }), 400);
  assert.equal(await put(`/projects/${TID}/plan.json`, { ...ok, wallH: 'high' }), 400);
  assert.equal(await put(`/projects/${TID}/plan.json`, { ...ok, name: '' }), 400);
  assert.equal(await put(`/projects/${TID}/plan.json`, [1]), 400);
  assert.ok(!fs.existsSync(new URL(`projects/${TID}`, ROOT)));
});

test('PUT + list + DELETE round trip; ev and traversal are never deleted', async () => {
  assert.equal(await put(`/projects/${TID}/plan.json`, blankPlan('Deneme ğü', 4, 3)), 204);
  const saved = JSON.parse(fs.readFileSync(new URL(`projects/${TID}/plan.json`, ROOT), 'utf8'));
  assert.equal(saved.name, 'Deneme ğü');
  assert.ok((await (await fetch(base + '/__projects')).json()).some((p) => p.id === TID));
  assert.equal(await del('/projects/ev'), 403);
  assert.equal(await del('/projects/..'), 400);
  assert.equal(await del('/projects/%2e%2e'), 400);
  assert.equal(await del('/projects/nope-missing'), 404);
  assert.equal(await del(`/projects/${TID}`), 204);
  assert.ok(!fs.existsSync(new URL(`projects/${TID}`, ROOT)));
  assert.ok(fs.existsSync(new URL('projects/ev/plan.json', ROOT)));
});

test('renders: put, list (newest first), static get, delete, bad names and traversal', async () => {
  assert.equal(await put(`/projects/${TID}/plan.json`, blankPlan('R', 3, 3)), 204);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const a = `/projects/${TID}/renders/1700000000000-main-640x480.jpg`, b = `/projects/${TID}/renders/1700000009000-vabc-800x600.png`;
  assert.equal(await put(a, jpg), 204);
  assert.equal(await put(b, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1])), 204);
  assert.equal(await put(`/projects/${TID}/renders/1700000000001-main-640x480.jpg`, 'not an image'), 400);
  for (const bad of ['x.jpg', '..%2Fplan.json', '1700000000000-Main-1x1.jpg', '1700000000000-main-640x480.gif', '1700000000000-main-640x480.jpg%00'])
    assert.equal(await put(`/projects/${TID}/renders/${bad}`, jpg), 400, bad);
  assert.equal(await put('/projects/nope-missing/renders/1700000000000-main-640x480.jpg', jpg), 404);
  const list = await (await fetch(base + `/projects/${TID}/renders/`)).json();
  assert.deepEqual(list.map((r) => [r.file, r.variant, r.w, r.h]), [['1700000009000-vabc-800x600.png', 'vabc', 800, 600], ['1700000000000-main-640x480.jpg', 'main', 640, 480]]);
  assert.deepEqual(Buffer.from(await (await fetch(base + a)).arrayBuffer()), jpg);
  assert.equal(await del(a), 204);
  assert.equal(await del(a), 404);
  assert.equal(await del(`/projects/${TID}/renders/..%2Fplan.json`), 400);
  assert.equal((await (await fetch(base + `/projects/${TID}/renders/`)).json()).length, 1);
  assert.equal(fs.readdirSync(new URL(`projects/${TID}/renders`, ROOT)).filter((f) => f.startsWith('.')).length, 0);
  // camera sidecar from X-Cam: listed as cam, removed with the render, bad JSON refused
  const camOf = async () => (await (await fetch(base + `/projects/${TID}/renders/`)).json()).find((r) => r.file === b.split('/').pop()).cam;
  const cam = { mode: 2, pos: [1, 2, 3], target: [0, 1, 0], fov: 50, zoom: 1 };
  assert.equal((await fetch(base + b, { method: 'PUT', body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]), headers: { 'X-Cam': JSON.stringify(cam) } })).status, 204);
  assert.deepEqual(await camOf(), cam);
  assert.equal((await fetch(base + b, { method: 'PUT', body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]), headers: { 'X-Cam': '[1' } })).status, 400);
  assert.equal(await del(b), 204);
  assert.equal(fs.readdirSync(new URL(`projects/${TID}/renders`, ROOT)).length, 0);
  assert.equal(await put(b, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1])), 204);
  assert.equal(await camOf(), undefined);
  const v1 = await (await fetch(base + '/__version')).text();
  assert.equal(await put(a, jpg), 204);
  assert.equal(await (await fetch(base + '/__version')).text(), v1); // renders must not trigger live reload
});

test('copy-from copies renders and camera sidecars, never into a target that has renders', async () => {
  assert.equal(await put(`/projects/${TID}/plan.json`, blankPlan('Kaynak', 3, 3)), 204);
  assert.equal(await post(`/projects/${TID2}/copy-from/${TID}`), 404); // target plan missing
  assert.equal(await put(`/projects/${TID2}/plan.json`, blankPlan('Kopya', 3, 3)), 204);
  for (const bad of [`/projects/${TID2}/copy-from/..`, `/projects/${TID2}/copy-from/%2e%2e`, `/projects/${TID2}/copy-from/A`, `/projects/../copy-from/${TID}`, `/projects/${TID2}/copy-from/${TID}/x`])
    assert.equal(await post(bad), 400, bad);
  assert.equal(await post(`/projects/${TID}/copy-from/${TID}`), 400);
  assert.equal(await post(`/projects/${TID2}/copy-from/nope-missing`), 404);
  fs.rmSync(new URL(`projects/${TID}/renders`, ROOT), { recursive: true, force: true });
  assert.equal(await post(`/projects/${TID2}/copy-from/${TID}`), 204); // nothing to copy
  assert.ok(!fs.existsSync(new URL(`projects/${TID2}/renders`, ROOT)));
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9]), cam = { mode: 3, pos: [1, 1.6, 2], target: [0, 1.6, 0], fov: 70, zoom: 1 };
  const a = '1700000000000-main-640x480.jpg', b = '1700000005000-v2-800x600.jpg';
  assert.equal(await put(`/projects/${TID}/renders/${a}`, jpg), 204);
  assert.equal((await fetch(base + `/projects/${TID}/renders/${b}`, { method: 'PUT', body: jpg, headers: { 'X-Cam': JSON.stringify(cam) } })).status, 204);
  fs.writeFileSync(new URL(`projects/${TID}/renders/stray.txt`, ROOT), 'x'); // not a render: not copied
  assert.equal(await post(`/projects/${TID2}/copy-from/${TID}`), 204);
  assert.deepEqual(fs.readdirSync(new URL(`projects/${TID2}/renders`, ROOT)).sort(), [a, b, b.replace('.jpg', '.json')].sort());
  const list = await (await fetch(base + `/projects/${TID2}/renders/`)).json();
  assert.deepEqual(list.map((r) => [r.file, r.cam]), [[b, cam], [a, undefined]]);
  assert.deepEqual(fs.readFileSync(new URL(`projects/${TID2}/renders/${a}`, ROOT)), jpg);
  assert.equal(await post(`/projects/${TID2}/copy-from/${TID}`), 409); // target already has renders
  assert.equal(fs.readdirSync(new URL(`projects/${TID2}`, ROOT)).filter((f) => f.startsWith('.')).length, 0);
  assert.equal(await post(`/projects/ev/copy-from/${TID}`), 403); // the home is never a copy target
  assert.equal(await del(`/projects/${TID2}`), 204);
  assert.equal(await del(`/projects/${TID}`), 204);
});

test('notes mirror: notlar/<id>/ for projects other than ev, removed with the project', async () => {
  const dir = (f = '') => new URL(`notlar/${TID}/${f}`, ROOT);
  assert.equal(await put(`/notlar/${TID}/notlar.md`, '# x'), 404); // no such project yet
  assert.equal(await put(`/projects/${TID}/plan.json`, blankPlan('Notlu', 3, 3)), 204);
  assert.equal(await put(`/notlar/${TID}/notlar.md`, '# Ev notları\n1. deneme'), 204);
  assert.equal(await put(`/notlar/${TID}/istekler.md`, '# Katalog istekleri'), 204);
  assert.equal(await put(`/notlar/${TID}/n1-abc.jpg`, Buffer.from([0xff, 0xd8, 0xff])), 204);
  assert.equal(await put(`/notlar/${TID}/k2-abc.jpg`, Buffer.from([0xff, 0xd8, 0xff])), 204);
  assert.deepEqual(fs.readdirSync(dir()).sort(), ['istekler.md', 'k2-abc.jpg', 'n1-abc.jpg', 'notlar.md']);
  assert.equal(fs.readFileSync(dir('notlar.md'), 'utf8'), '# Ev notları\n1. deneme');
  assert.equal(Buffer.from(await (await fetch(base + `/notlar/${TID}/n1-abc.jpg`)).arrayBuffer()).length, 3);
  for (const bad of [`/notlar/${TID}/x.txt`, `/notlar/${TID}/..%2Fx.md`, `/notlar/${TID}/a/b.md`, '/notlar/../x.md', '/notlar/%2e%2e/x.md',
    '/notlar/A-B/x.md', '/notlar/ev/notlar.md', `/notlar/${TID}/`, '/notlar/x/y.md'])
    assert.equal(await put(bad, '# x'), 400, bad);
  assert.equal(await put('/notlar/nope-missing/notlar.md', '# x'), 404);
  assert.ok(!fs.existsSync(new URL('notlar/nope-missing', ROOT)) && !fs.existsSync(new URL('notlar/ev', ROOT)));
  assert.equal(await put(`/notlar/${TID}/notlar.md`, ''), 413);
  assert.equal(fs.readdirSync(dir()).filter((f) => f.startsWith('.')).length, 0);
  assert.equal(await del(`/projects/${TID}`), 204);
  assert.ok(!fs.existsSync(dir()));
});

test('/__version?p=<id> watches only that project plan; no ?p watches every plan', async () => {
  const ver = async (q = '') => { const r = await fetch(base + '/__version' + q); assert.equal(r.status, 200); return r.text(); };
  const tick = () => new Promise((r) => setTimeout(r, 20));
  assert.equal(await put(`/projects/${TID}/plan.json`, blankPlan('Bir', 3, 3)), 204);
  assert.equal(await put(`/projects/${TID2}/plan.json`, blankPlan('İki', 3, 3)), 204);
  const own = await ver(`?p=${TID}`), all = await ver();
  await tick();
  assert.equal(await put(`/projects/${TID2}/plan.json`, blankPlan('İki b', 3, 3)), 204);
  assert.equal(await ver(`?p=${TID}`), own); // another project's write must not reload this tab
  assert.notEqual(await ver(), all); // backwards compatible: no ?p still sees every plan
  assert.notEqual(await ver(`?p=${TID2}`), own);
  await tick();
  assert.equal(await put(`/projects/${TID}/plan.json`, blankPlan('Bir b', 3, 3)), 204);
  assert.notEqual(await ver(`?p=${TID}`), own); // its own plan still does
  assert.equal((await fetch(base + '/__version?p=../x')).status, 404);
  assert.ok(Number(await ver('?p=nope-missing')) > 0); // unknown project: code files only
  assert.equal(await del(`/projects/${TID}`), 204);
  assert.equal(await del(`/projects/${TID2}`), 204);
});
