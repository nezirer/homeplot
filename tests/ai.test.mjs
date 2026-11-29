// AI jobs API (serve.py + ai/): starts the real server with a fake model provider (HOMEPLOT_AI_FAKE = fixtures
// folder, no network), a temp config file and a temp jobs folder, and no Claude Code (HOMEPLOT_CLAUDE = missing path).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'homeplot-ai-'));
const CONFIG = path.join(TMP, 'config.json'), JOBS = path.join(TMP, 'jobs');
const KEY = 'sk-test-secret-123';
const PNG = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');
const created = new Set(); // project ids made by jobs here, removed in after()
const FAKE_CLAUDE = path.join(ROOT, 'tests', 'fixtures', 'ai', 'fake-claude.mjs');
const servers = [];
let base, port;

async function start(claude, jobs) {
  const p = await new Promise((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const q = s.address().port; s.close(() => ok(q)); }); });
  const env = { ...process.env, HOMEPLOT_CONFIG: CONFIG, HOMEPLOT_JOBS_DIR: jobs, HOMEPLOT_AI_FAKE: path.join(ROOT, 'tests', 'fixtures', 'ai'), HOMEPLOT_CLAUDE: claude };
  for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'HOMEPLOT_API_KEY']) delete env[k];
  servers.push(spawn(process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), ['serve.py', String(p)], { cwd: ROOT, stdio: 'ignore', env }));
  const b = `http://127.0.0.1:${p}`;
  for (let i = 0; i < 100; i++) { try { await fetch(b + '/api/ai'); return { base: b, port: p }; } catch { await new Promise((r) => setTimeout(r, 50)); } }
  throw new Error('serve.py did not start');
}
before(async () => ({ base, port } = await start(path.join(TMP, 'no-such-claude'), JOBS)));
after(() => {
  for (const s of servers) s.kill();
  for (const id of created) fs.rmSync(path.join(ROOT, 'projects', id), { recursive: true, force: true });
  fs.rmSync(TMP, { recursive: true, force: true });
});

const json = (method, p, body, headers = {}) => fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
const job = async (body) => { const r = await json('POST', '/api/jobs', body); return { status: r.status, id: r.status === 202 ? (await r.json()).id : null }; };
async function until(id, states = ['done', 'failed', 'cancelled'], b = base) {
  for (let i = 0; i < 200; i++) {
    const j = await (await fetch(`${b}/api/jobs/${id}`)).json();
    if (j.result?.project) created.add(j.result.project);
    if (states.includes(j.state)) return j;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('job did not finish: ' + id);
}

test('GET /api/ai reports runners; config round trip never returns the key', async () => {
  let s = await (await fetch(base + '/api/ai')).json();
  assert.deepEqual(s.runners['claude-code'], { available: false, version: null });
  assert.equal(s.runners.api.configured, false);
  assert.deepEqual(s.config, { runner: null, provider: 'anthropic', baseUrl: '', model: 'claude-sonnet-5-5', keySet: false });
  const r = await json('PUT', '/api/ai/config', { runner: 'api', provider: 'openai', model: 'gpt-test', baseUrl: 'https://example.test/v1', apiKey: KEY });
  assert.equal(r.status, 200);
  const text = await r.text();
  assert.ok(!text.includes(KEY));
  s = JSON.parse(text);
  assert.deepEqual(s.config, { runner: 'api', provider: 'openai', baseUrl: 'https://example.test/v1', model: 'gpt-test', keySet: true });
  assert.equal(s.runners.api.configured, true);
  assert.ok(!(await (await fetch(base + '/api/ai')).text()).includes(KEY));
  assert.equal(JSON.parse(fs.readFileSync(CONFIG, 'utf8')).apiKey, KEY);
  if (process.platform !== 'win32') assert.equal(fs.statSync(CONFIG).mode & 0o777, 0o600);
  // absent = unchanged; bad values refused
  s = await (await json('PUT', '/api/ai/config', { provider: 'anthropic', model: '', baseUrl: '' })).json();
  assert.deepEqual(s.config, { runner: 'api', provider: 'anthropic', baseUrl: '', model: 'claude-sonnet-5-5', keySet: true });
  for (const bad of [{ provider: 'x' }, { baseUrl: 'ftp://a' }, { baseUrl: 'javascript:alert(1)' }, { model: 'm'.repeat(201) }, { runner: 'cloud' }, { other: 1 }, [1]])
    assert.equal((await json('PUT', '/api/ai/config', bad)).status, 400, JSON.stringify(bad));
  assert.equal((await json('PUT', '/api/ai/config', '{nope')).status, 400);
  // apiKey "" removes it
  s = await (await json('PUT', '/api/ai/config', { apiKey: '' })).json();
  assert.equal(s.config.keySet, false);
  assert.equal(JSON.parse(fs.readFileSync(CONFIG, 'utf8')).apiKey, undefined);
  s = await (await json('PUT', '/api/ai/config', { apiKey: KEY })).json();
  assert.equal(s.config.keySet, true);
});

test('Host and Origin checks: rebinding and cross-site writes refused, the app itself still works', async () => {
  const raw = (method, headers, p = '/api/ai', body) => new Promise((ok, no) => {
    // node:http lets us set Host (fetch does not)
    import('node:http').then(({ request }) => {
      const r = request({ host: '127.0.0.1', port, path: p, method, headers }, (res) => { res.resume(); ok(res.statusCode); });
      r.on('error', no); r.end(body);
    });
  });
  assert.equal(await raw('GET', { Host: `127.0.0.1:${port}` }), 200);
  assert.equal(await raw('GET', { Host: `localhost:${port}` }), 200);
  assert.equal(await raw('GET', { Host: `evil.example:${port}` }), 403);
  assert.equal(await raw('GET', { Host: `evil.example:${port}` }, '/index.html'), 403);
  assert.equal(await raw('GET', { Host: `127.0.0.1:${port + 1}` }), 403);
  const cfg = JSON.stringify({ model: 'claude-sonnet-5-5' });
  for (const origin of ['http://evil.example', `http://127.0.0.1:${port + 1}`, 'null'])
    assert.equal(await raw('PUT', { Host: `127.0.0.1:${port}`, Origin: origin, 'Content-Length': cfg.length }, '/api/ai/config', cfg), 403, origin);
  assert.equal(await raw('DELETE', { Host: `127.0.0.1:${port}`, Origin: 'http://evil.example' }, '/projects/ev'), 403);
  assert.equal(await raw('POST', { Host: `127.0.0.1:${port}`, Origin: 'http://evil.example', 'Content-Length': 2 }, '/api/jobs', '{}'), 403);
  assert.equal(await raw('PUT', { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Length': cfg.length }, '/api/ai/config', cfg), 200);
  assert.equal(await raw('PUT', { Host: `127.0.0.1:${port}`, 'Content-Length': cfg.length }, '/api/ai/config', cfg), 200); // no Origin (curl, tests)
});

test('bad job bodies are 400; Claude Code missing is 409', async () => {
  assert.equal((await job({ kind: 'nope', input: {} })).status, 400);
  assert.equal((await job({ kind: 'plan-from-image', input: { name: 'x' } })).status, 400);
  assert.equal((await job({ kind: 'plan-from-image', input: { name: '', images: [PNG] } })).status, 400);
  assert.equal((await job({ kind: 'plan-from-image', input: { name: 'x', images: ['data:image/gif;base64,R0lG'] } })).status, 400);
  assert.equal((await job({ kind: 'plan-from-image', input: { name: 'x', images: ['data:image/png;base64,/9j/'] } })).status, 400); // JPEG bytes labelled PNG
  assert.equal((await job({ kind: 'plan-from-image', input: { name: 'x', images: Array(5).fill(PNG) } })).status, 400);
  assert.equal((await job({ kind: 'plan-from-image', input: { name: 'x', images: [PNG], hint: 'h'.repeat(2001) } })).status, 400);
  assert.equal((await job({ kind: 'plan-from-image', runner: 'gpu', input: { name: 'x', images: [PNG] } })).status, 400);
  assert.equal((await job({ kind: 'plan-from-image', project: '../x', input: { name: 'x', images: [PNG] } })).status, 400);
  assert.equal((await job({ kind: 'model-from-request', input: {} })).status, 400);
  assert.equal((await job({ kind: 'model-from-request', input: { text: 'a', w: -1 } })).status, 400);
  assert.equal((await job({ kind: 'fix-notes', input: {} })).status, 400); // needs a project
  assert.equal((await job({ kind: 'fix-notes', project: 'ev', runner: 'api', input: {} })).status, 400);
  assert.equal((await job({ kind: 'fix-notes', project: 'ev', input: {} })).status, 409);
  assert.equal((await job({ kind: 'plan-from-image', runner: 'claude-code', input: { name: 'x', images: [PNG] } })).status, 409);
  assert.equal((await fetch(base + '/api/jobs/no-such-job')).status, 404);
  assert.equal((await json('POST', '/api/jobs/no-such-job/cancel')).status, 404);
});

test('plan-from-image: a new zz- project from the fake model, never overwriting one', async () => {
  const a = await job({ kind: 'plan-from-image', input: { name: 'zz ai test', images: [PNG], hint: 'door 90 cm' } });
  assert.equal(a.status, 202);
  assert.match(a.id, /^[a-z0-9-]{6,40}$/);
  const j = await until(a.id);
  assert.equal(j.state, 'done', JSON.stringify(j));
  assert.equal(j.kind, 'plan-from-image');
  assert.equal(j.runner, 'api');
  assert.ok(j.created <= j.started && j.started <= j.finished);
  assert.match(j.result.project, /^zz-ai-test(-\d+)?$/);
  const plan = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', j.result.project, 'plan.json'), 'utf8'));
  assert.equal(plan.name, 'zz ai test');
  assert.equal(plan.rooms.length, 1);
  assert.ok((await (await fetch(base + '/__projects')).json()).some((p) => p.id === j.result.project));
  assert.ok(fs.existsSync(path.join(JOBS, a.id, 'job.json')) && fs.existsSync(path.join(JOBS, a.id, 'image-1.png')));
  // the same name again gets a new id
  const b = await until((await job({ kind: 'plan-from-image', input: { name: 'zz ai test', images: [PNG] } })).id);
  assert.equal(b.state, 'done');
  assert.notEqual(b.result.project, j.result.project);
  assert.match(b.result.project, /^zz-ai-test-\d+$/);
  const list = await (await fetch(base + '/api/jobs')).json();
  assert.deepEqual(list.slice(0, 2).map((x) => x.id), [b.id, a.id]);
});

test('invalid model output: the job fails with the validator errors after one retry, no project', async () => {
  const before = fs.readdirSync(path.join(ROOT, 'projects')).sort();
  const j = await until((await job({ kind: 'plan-from-image', input: { name: 'zz ai bad', images: [PNG], hint: 'fake:bad-plan' } })).id);
  assert.equal(j.state, 'failed');
  assert.match(j.error, /rooms/);
  assert.equal(j.log.filter((l) => l.includes('output rejected')).length, 2);
  assert.ok(fs.existsSync(path.join(JOBS, j.id, 'answer-2.txt')));
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'projects')).sort(), before);
});

test('cancel: a running job is abandoned and its result discarded', async () => {
  const before = fs.readdirSync(path.join(ROOT, 'projects')).sort();
  const { id } = await job({ kind: 'plan-from-image', input: { name: 'zz ai cancel', images: [PNG], hint: 'fake:slow' } });
  await until(id, ['running']);
  assert.equal((await json('POST', `/api/jobs/${id}/cancel`)).status, 204);
  const j = await until(id);
  assert.equal(j.state, 'cancelled');
  await new Promise((r) => setTimeout(r, 3500)); // the fake call returns; nothing may be written
  assert.equal((await (await fetch(`${base}/api/jobs/${id}`)).json()).state, 'cancelled');
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'projects')).sort(), before);
  assert.equal((await json('POST', `/api/jobs/${id}/cancel`)).status, 204); // idempotent
});

test('model-from-request: a source that reaches outside three.js is refused before node runs it', async () => {
  const before = fs.readFileSync(path.join(ROOT, 'models', 'models.json'), 'utf8');
  const j = await until((await job({ kind: 'model-from-request', input: { text: 'fake:evil-model zz kötü', w: 1, d: 1, h: 1 } })).id);
  assert.equal(j.state, 'failed');
  assert.match(j.error, /node:child_process/);
  assert.match(j.error, /process/);
  assert.equal(fs.readFileSync(path.join(ROOT, 'models', 'models.json'), 'utf8'), before);
  assert.ok(!fs.readdirSync(path.join(ROOT, 'models')).some((f) => f.startsWith('zz-')));
});

test('claude-code runner (fake CLI): plan written to the job folder, validated, moved into a new project; cancel kills it',
  { skip: process.platform === 'win32' && 'the fake claude is a POSIX script' }, async () => {
    fs.chmodSync(FAKE_CLAUDE, 0o755);
    const s = await start(FAKE_CLAUDE, path.join(TMP, 'jobs-cc'));
    const st = await (await fetch(s.base + '/api/ai')).json();
    assert.deepEqual(st.runners['claude-code'], { available: true, version: '9.9.9' });
    const post = async (body) => (await (await fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify(body) })).json()).id;
    const j = await until(await post({ kind: 'plan-from-image', runner: 'claude-code', input: { name: 'zz ai cc', images: [PNG] } }), undefined, s.base);
    assert.equal(j.state, 'done', JSON.stringify(j));
    assert.equal(j.runner, 'claude-code');
    assert.match(j.result.project, /^zz-ai-cc(-\d+)?$/);
    assert.ok(j.log.some((l) => l.includes('Bash(node tools/check-plan.mjs:*)')));
    assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', j.result.project, 'plan.json'), 'utf8')).name, 'zz ai cc');
    const before = fs.readdirSync(path.join(ROOT, 'projects')).sort();
    const id = await post({ kind: 'plan-from-image', runner: 'claude-code', input: { name: 'zz ai cc slow', images: [PNG], hint: 'fake:slow' } });
    await until(id, ['running'], s.base);
    await new Promise((r) => setTimeout(r, 300));
    const t = Date.now();
    assert.equal((await fetch(`${s.base}/api/jobs/${id}/cancel`, { method: 'POST' })).status, 204);
    assert.equal((await until(id, undefined, s.base)).state, 'cancelled');
    assert.ok(Date.now() - t < 5000);
    assert.deepEqual(fs.readdirSync(path.join(ROOT, 'projects')).sort(), before);
  });
