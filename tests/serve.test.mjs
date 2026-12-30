// serve.py project API: starts the real server on a free port and checks the name checks and the round trip.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { blankPlan } from '../src/projects.js';
import { startServer, authed, TOKEN, ROOT } from './server.mjs';

const TID = `zz-test-${process.pid}`, TID2 = `zz-copy-${process.pid}`;
const fetch = (u, o) => globalThis.fetch(u, authed(o)); // every request here carries the access token
let srv, base;
const homePath = (...p) => path.join(srv.home, ...p);
before(async () => { srv = await startServer({ env: { HOMEPLOT_DEV_LIVE: undefined } }); base = srv.base; });
after(() => srv?.stop());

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
  assert.ok(!fs.existsSync(homePath('projects', TID)));
  assert.ok(!fs.existsSync(path.join(ROOT, 'projects', TID)));
});

test('PUT + list + DELETE round trip; ev and traversal are never deleted', async () => {
  const plan = blankPlan('Deneme ğü', 4, 3);
  plan.openings.push(['D', 1, 0, 0, 0.9, 2.1, 0, { door: 'glazed', glass: 'frosted' }]);
  assert.equal(await put(`/projects/${TID}/plan.json`, plan), 204);
  const saved = JSON.parse(fs.readFileSync(homePath('projects', TID, 'plan.json'), 'utf8'));
  assert.ok(!fs.existsSync(path.join(ROOT, 'projects', TID)), 'checkout stays untouched');
  assert.equal(saved.name, 'Deneme ğü');
  assert.deepEqual(saved.openings, plan.openings);
  assert.deepEqual((await (await fetch(base + `/projects/${TID}/plan.json`)).json()).openings, plan.openings);
  assert.ok((await (await fetch(base + '/__projects')).json()).some((p) => p.id === TID));
  assert.equal(await del('/projects/ev'), 403);
  assert.equal(await del('/projects/..'), 400);
  assert.equal(await del('/projects/%2e%2e'), 400);
  assert.equal(await del('/projects/nope-missing'), 404);
  assert.equal(await del(`/projects/${TID}`), 204);
  assert.ok(!fs.existsSync(homePath('projects', TID)));
  assert.ok(fs.existsSync(homePath('projects', 'ev', 'plan.json')));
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
  assert.equal(fs.readdirSync(homePath('projects', TID, 'renders')).filter((f) => f.startsWith('.')).length, 0);
  // camera sidecar from X-Cam: listed as cam, removed with the render, bad JSON refused
  const camOf = async () => (await (await fetch(base + `/projects/${TID}/renders/`)).json()).find((r) => r.file === b.split('/').pop()).cam;
  const cam = { mode: 2, pos: [1, 2, 3], target: [0, 1, 0], fov: 50, zoom: 1 };
  const preview = 'data:image/jpeg;base64,/9j/AA==';
  const cards = async () => (await fetch(base + `/projects/${TID}/renders/?cards`)).json();
  assert.equal((await fetch(base + b, { method: 'PUT', body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]), headers: { 'X-Cam': JSON.stringify(cam), 'X-Preview': preview } })).status, 204);
  const [card] = await cards();
  assert.equal(card.preview, preview);
  assert.equal(card.cam, undefined);
  assert.deepEqual(await camOf(), cam);
  assert.equal((await fetch(base + b, { method: 'PUT', body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]), headers: { 'X-Cam': '[1' } })).status, 400);
  assert.equal(await put(b, Buffer.from([0x89, 0x50, 0x4e, 0x47, 2])), 204); // replaced without a pose: the old pose goes
  assert.equal((await cards())[0].preview, undefined);
  assert.equal(await camOf(), undefined);
  assert.equal(await del(b), 204);
  assert.equal(fs.readdirSync(homePath('projects', TID, 'renders')).length, 0);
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
  fs.rmSync(homePath('projects', TID, 'renders'), { recursive: true, force: true });
  assert.equal(await post(`/projects/${TID2}/copy-from/${TID}`), 204); // nothing to copy
  assert.ok(!fs.existsSync(homePath('projects', TID2, 'renders')));
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9]), cam = { mode: 3, pos: [1, 1.6, 2], target: [0, 1.6, 0], fov: 70, zoom: 1 };
  const a = '1700000000000-main-640x480.jpg', b = '1700000005000-v2-800x600.jpg';
  assert.equal(await put(`/projects/${TID}/renders/${a}`, jpg), 204);
  assert.equal((await fetch(base + `/projects/${TID}/renders/${b}`, { method: 'PUT', body: jpg, headers: { 'X-Cam': JSON.stringify(cam) } })).status, 204);
  fs.writeFileSync(homePath('projects', TID, 'renders', 'stray.txt'), 'x'); // not a render: not copied
  const twice = await Promise.all([1, 2].map(() => post(`/projects/${TID2}/copy-from/${TID}`))); // locked: one copies, one is refused
  assert.deepEqual(twice.sort(), [204, 409]);
  assert.deepEqual(fs.readdirSync(homePath('projects', TID2, 'renders')).sort(), [a, b, b.replace('.jpg', '.json')].sort());
  const list = await (await fetch(base + `/projects/${TID2}/renders/`)).json();
  assert.deepEqual(list.map((r) => [r.file, r.cam]), [[b, cam], [a, undefined]]);
  assert.deepEqual(fs.readFileSync(homePath('projects', TID2, 'renders', a)), jpg);
  assert.equal(await post(`/projects/${TID2}/copy-from/${TID}`), 409); // target already has renders
  assert.equal(fs.readdirSync(homePath('projects', TID2)).filter((f) => f.startsWith('.')).length, 0);
  assert.equal(await post(`/projects/ev/copy-from/${TID}`), 403); // the home is never a copy target
  assert.equal(await del(`/projects/${TID2}`), 204);
  assert.equal(await put(`/projects/${TID2}/renders/${a}`, jpg), 404); // a deleted project's folder never comes back
  assert.ok(!fs.existsSync(homePath('projects', TID2)));
  assert.equal(await del(`/projects/${TID}`), 204);
});

test('notes mirror: stored inside projects/<id>/notlar/, served via /notlar/, removed with the project', async () => {
  const dir = (f = '') => homePath('projects', TID, 'notlar', f);
  assert.equal(await put(`/notlar/${TID}/notlar.md`, '# x'), 404); // no such project yet
  assert.equal(await put(`/projects/${TID}/plan.json`, blankPlan('Notlu', 3, 3)), 204);
  assert.equal(await put(`/notlar/${TID}/notlar.md`, '# Ev notları\n1. deneme'), 204);
  assert.equal(await put(`/notlar/${TID}/istekler.md`, '# Katalog istekleri'), 204);
  assert.equal(await put(`/notlar/${TID}/n1-abc.jpg`, Buffer.from([0xff, 0xd8, 0xff])), 204);
  assert.equal(await put(`/notlar/${TID}/k2-abc.jpg`, Buffer.from([0xff, 0xd8, 0xff])), 204);
  assert.deepEqual(fs.readdirSync(dir()).sort(), ['istekler.md', 'k2-abc.jpg', 'n1-abc.jpg', 'notlar.md']);
  assert.equal(fs.readFileSync(dir('notlar.md'), 'utf8'), '# Ev notları\n1. deneme');
  assert.equal(Buffer.from(await (await fetch(base + `/notlar/${TID}/n1-abc.jpg`)).arrayBuffer()).length, 3);
  // Notes are never served directly under /projects/ (always behind token-protected /notlar/).
  assert.equal((await globalThis.fetch(base + `/projects/${TID}/notlar/notlar.md`)).status, 404);
  assert.equal((await fetch(base + `/projects/${TID}/notlar/notlar.md`)).status, 404);
  // Project ev mirrors into projects/ev/notlar/ via /notlar/<file>.
  assert.equal(await put('/notlar/notlar.md', '# ev notu'), 204);
  assert.equal(fs.readFileSync(homePath('projects', 'ev', 'notlar', 'notlar.md'), 'utf8'), '# ev notu');
  assert.equal(await (await fetch(base + '/notlar/notlar.md')).text(), '# ev notu');
  assert.equal((await fetch(base + '/notlar/ev/notlar.md')).status, 404);
  for (const bad of [`/notlar/${TID}/x.txt`, `/notlar/${TID}/..%2Fx.md`, `/notlar/${TID}/a/b.md`, '/notlar/../x.md', '/notlar/%2e%2e/x.md',
    '/notlar/A-B/x.md', '/notlar/ev/notlar.md', `/notlar/${TID}/`, '/notlar/x/y.md'])
    assert.equal(await put(bad, '# x'), 400, bad);
  assert.equal(await put('/notlar/nope-missing/notlar.md', '# x'), 404);
  assert.ok(!fs.existsSync(homePath('projects', 'nope-missing')));
  assert.equal(await put(`/notlar/${TID}/notlar.md`, ''), 413);
  assert.equal(fs.readdirSync(dir()).filter((f) => f.startsWith('.')).length, 0);
  assert.equal(await del(`/projects/${TID}`), 204);
  assert.ok(!fs.existsSync(homePath('projects', TID)));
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

test('access token: API, writes and notlar/ need it; ?t= sets the cookie; static files are an allow-list', async () => {
  // no token; the body is always read (an unread body of a closed connection trips undici)
  const bare = async (p, o) => { const r = await globalThis.fetch(base + p, { redirect: 'manual', ...o }); await r.arrayBuffer().catch(() => {}); return r; };
  for (const p of ['/api/ai', '/api/jobs', '/notlar/notlar.md', '/%6eotlar/notlar.md', '//notlar/notlar.md', '/__auth'])
    assert.equal((await bare(p)).status, 401, p);
  assert.equal((await bare('/notlar/notlar.md', { method: 'HEAD' })).status, 401);
  assert.equal((await bare(`/projects/${TID}/plan.json`, { method: 'PUT', body: JSON.stringify(blankPlan('x', 3, 3)) })).status, 401);
  assert.equal((await bare('/projects/ev', { method: 'DELETE' })).status, 401);
  assert.equal((await bare('/api/ai/config', { method: 'PUT', body: '{"baseUrl":"https://evil.example"}' })).status, 401);
  assert.equal((await bare('/api/ai', { headers: { 'X-Homeplot-Token': 'wrong-token-1234567890' } })).status, 401);
  assert.ok(!fs.existsSync(homePath('projects', TID)));
  // read-only viewing works without it
  for (const p of ['/', '/index.html', '/src/start.js', '/tools/check-plan.mjs', '/src/plan-geo.js', '/__projects', '/__version', '/projects/ev/plan.json', '/models/models.json', '/models/preview.html', '/docs/'])
    assert.equal((await bare(p)).status, 200, p);
  // never served
  for (const p of ['/.git/config', '/.git/HEAD', '/.claude/workflows/glb.js', '/jobs/', '/__pycache__/', '/ai/config.py', '/serve.py',
    '/tests/server.mjs', '/node_modules/three/package.json', '/projects/', '/models/', '/projects/ev/.plan.json.tmp', '/%2egit/config', '/projects/ev/x.json',
    '/homeplot.db', '/token', '/config.json', '/backups/manifest.json'])
    assert.equal((await bare(p, { headers: { 'X-Homeplot-Token': TOKEN } })).status, 404, p);
  // the launcher's link: 303 to the same URL without t, the cookie authorises this browser from then on
  const r = await bare(`/?p=ev&t=${TOKEN}&ciz`);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/?p=ev&ciz');
  const cookie = r.headers.get('set-cookie');
  assert.match(cookie, new RegExp(`^hp_token_${srv.port}=[^;]+; HttpOnly; SameSite=Strict; Path=/`));
  const c = cookie.split(';')[0];
  assert.equal((await bare('/api/ai', { headers: { Cookie: c } })).status, 200);
  assert.equal((await bare('/__auth', { headers: { Cookie: c } })).status, 204);
  const wrong = await bare('/?t=nope-nope-nope-nope');
  assert.equal(wrong.status, 303); assert.equal(wrong.headers.get('set-cookie'), null); assert.equal(wrong.headers.get('location'), '/');
});

test('development picker permission is opt-in and scoped to the app page', async (t) => {
  const dev = await startServer({ env: { HOMEPLOT_DEV_LIVE: '1' } });
  t.after(dev.stop);
  const policy = async (url) => (await fetch(url)).headers.get('content-security-policy');
  const origin = ' http://localhost:8400';
  const normal = await policy(base + '/');
  assert.ok(!normal.includes(origin));
  for (const path of ['/', '/index.html?p=ev']) {
    const page = await policy(dev.base + path);
    assert.deepEqual(page.split('; ').filter(d => d.includes(origin)).map(d => d.split(' ')[0]), ['script-src', 'connect-src']);
    assert.equal(page.replaceAll(origin, ''), normal);
  }
  assert.ok(!(await policy(dev.base + '/src/app.js')).includes(origin));
});

test('security headers: CSP with the inline scripts\' hashes, no framing', async () => {
  const { createHash } = await import('node:crypto');
  const r = await fetch(base + '/');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  const csp = r.headers.get('content-security-policy');
  for (const d of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'", "script-src 'self' https://cdn.jsdelivr.net"]) assert.ok(csp.includes(d), d);
  const html = await r.text();
  const inline = [...html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  assert.ok(inline.length >= 2); // importmap + live reload
  for (const s of inline) assert.ok(csp.includes(`'sha256-${createHash('sha256').update(s).digest('base64')}'`));
  assert.ok(!/\son[a-z]+\s*=/i.test(html.replace(/<script[\s\S]*?<\/script>/gi, '')), 'no inline event handlers in index.html');
  const js = await fetch(base + '/src/app.js'); await js.arrayBuffer();
  assert.ok(js.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
});

test('names with markup or control characters are refused; parallel PUTs never break plan.json; create-only PUT', async () => {
  const ok = blankPlan('Ad', 3, 3);
  for (const bad of [{ ...ok, name: '<img src=x onerror=alert(1)>' }, { ...ok, name: 'a\u0007b' }, { ...ok, name: 'x'.repeat(81) },
    { ...ok, rooms: [['<b>Salon</b>', 'Meşe', [0, 0, 1, 0, 1, 1]]] }, { ...ok, rooms: [[1, 'Meşe', [0, 0, 1, 0, 1, 1]]] }, { ...ok, rooms: ['Salon'] }])
    assert.equal(await put(`/projects/${TID}/plan.json`, bad), 400, JSON.stringify(bad).slice(0, 60));
  const { request } = await import('node:http'); // a garbage Content-Length is a 400, not a 500 (fetch cannot send one)
  const rawPut = (p, len) => new Promise((ok, no) => { const r = request({ host: '127.0.0.1', port: srv.port, path: p, method: 'PUT', headers: { 'X-Homeplot-Token': TOKEN, 'Content-Length': len } }, (res) => { res.resume(); ok(res.statusCode); }); r.on('error', no); r.end(); });
  for (const p of [`/projects/${TID}/plan.json`, `/projects/${TID}/renders/1700000000000-main-640x480.jpg`, '/notlar/notlar.md', '/api/ai/config'])
    assert.equal(await rawPut(p, 'abc'), 400, p);
  const rs = await Promise.all(Array.from({ length: 40 }, (_, i) => put(`/projects/${TID}/plan.json`, blankPlan('P ' + i, 3 + i / 10, 3))));
  assert.deepEqual([...new Set(rs)], [204]);
  assert.match(JSON.parse(fs.readFileSync(homePath('projects', TID, 'plan.json'), 'utf8')).name, /^P \d+$/);
  assert.equal(fs.readdirSync(homePath('projects', TID)).filter((f) => f.startsWith('.')).length, 0);
  const create = (body) => fetch(base + `/projects/${TID}/plan.json`, { method: 'PUT', body: JSON.stringify(body), headers: { 'If-None-Match': '*' } }).then((r) => r.status);
  assert.equal(await create(ok), 412);
  assert.equal(await del(`/projects/${TID}`), 204);
  assert.equal(await create(ok), 204);
  // a plan saved with a BOM (Notepad) is still listed, so slug() never picks its id again
  fs.writeFileSync(homePath('projects', TID, 'plan.json'), '﻿' + JSON.stringify({ ...ok, name: 'Bomlu' }));
  assert.ok((await (await fetch(base + '/__projects')).json()).some((p) => p.id === TID && p.name === 'Bomlu'));
  assert.equal(await del(`/projects/${TID}`), 204);
});

test('conditional plan writes reject stale tabs and do not recreate deleted projects', async () => {
  const route = `/projects/${TID}/plan.json`;
  const plan = blankPlan('Original', 3, 3);
  const update = (body, etag) => fetch(base + route, {
    method: 'PUT', headers: { 'If-Match': etag }, body: JSON.stringify(body),
  });
  try {
    assert.equal(await put(route, plan), 204);
    const first = await fetch(base + route);
    const revision = first.headers.get('ETag');
    assert.match(revision, /^"[a-f0-9]{64}"$/);
    const [a, b] = await Promise.all([
      update({ ...plan, wallH: 3.1 }, revision),
      update({ ...plan, name: 'Rename' }, revision),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [204, 412]);
    const saved = await fetch(base + route);
    const latest = (a.ok ? a : b).headers.get('ETag');
    assert.equal(saved.headers.get('ETag'), latest);
    assert.notEqual(latest, revision);
    assert.deepEqual(await saved.json(), a.ok ? { ...plan, wallH: 3.1 } : { ...plan, name: 'Rename' });
    assert.equal((await update(plan, latest)).status, 204);
    assert.equal(await del(`/projects/${TID}`), 204);
    assert.equal((await update(plan, revision)).status, 412);
    assert.equal((await fetch(base + route)).status, 404);
  } finally {
    if (fs.existsSync(homePath('projects', TID))) await del(`/projects/${TID}`);
  }
});

test('legacy design backup: read only, needs the token', async () => {
  const url = `/projects/${TID}/design-backup.json`, bk = { format: 'homeplot-design-backup-1', designs: { main: { items: [] } } };
  assert.equal(await put(`/projects/${TID}/plan.json`, blankPlan('B', 3, 3)), 204);
  assert.equal((await fetch(base + url)).status, 404);
  assert.notEqual(await put(url, bk), 204);
  fs.writeFileSync(homePath('projects', TID, 'design-backup.json'), JSON.stringify(bk));
  assert.deepEqual(await (await fetch(base + url)).json(), bk);
  assert.equal((await globalThis.fetch(base + url, { redirect: 'manual' })).status, 401);
  assert.equal(await del(`/projects/${TID}`), 204);
});

test('user AI models in HOMEPLOT_HOME overlay built-in models/ and trigger live reload', async () => {
  const v0 = await (await fetch(base + '/__version')).text();
  await new Promise((r) => setTimeout(r, 20));
  const udir = homePath('models');
  fs.mkdirSync(path.join(udir, 'src'), { recursive: true });
  const glb = Buffer.from('glTF\x02\x00\x00\x00\x0c\x00\x00\x00');
  fs.writeFileSync(path.join(udir, 'zz-custom.glb'), glb);
  fs.writeFileSync(path.join(udir, 'src', 'zz-custom.mjs'), 'export const meta = {};\n');
  fs.writeFileSync(path.join(udir, 'models.json'), JSON.stringify({
    'zz-custom': { name: 'Özel', cat: 'Salon', w: 1, d: 1, h: 1, color: '#ffffff', glb: 'models/zz-custom.glb', ai: true },
  }));
  const merged = await (await fetch(base + '/models/models.json')).json();
  assert.ok(merged['zz-custom'] && merged['zz-custom'].ai === true);
  // Built-in catalog entries remain present alongside the user overlay.
  const builtin = JSON.parse(fs.readFileSync(path.join(ROOT, 'models', 'models.json'), 'utf8'));
  for (const id of Object.keys(builtin)) assert.ok(merged[id], id);
  assert.deepEqual(Buffer.from(await (await fetch(base + '/models/zz-custom.glb')).arrayBuffer()), glb);
  assert.equal((await fetch(base + '/models/models.json', { method: 'HEAD' })).status, 200);
  assert.notEqual(await (await fetch(base + '/__version')).text(), v0);
  assert.ok(!fs.existsSync(path.join(ROOT, 'models', 'zz-custom.glb')));
});
