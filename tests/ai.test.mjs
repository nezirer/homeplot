// AI jobs API (serve.py + ai/): starts the real server with a fake model provider (HOMEPLOT_AI_FAKE = fixtures
// folder, no network), a temp config file and a temp jobs folder, and no Claude Code (HOMEPLOT_CLAUDE = missing path).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import fs from 'node:fs';
import { TOKEN, authed } from './server.mjs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'homeplot-ai-'));
const CONFIG = path.join(TMP, 'config.json'), JOBS = path.join(TMP, 'jobs');
const KEY = 'sk-test-secret-123';
const PNG = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');
const created = new Set(); // project ids made by jobs here, removed in after()
const FAKE_CLAUDE = path.join(ROOT, 'tests', 'fixtures', 'ai', 'fake-claude.mjs');
const servers = [];
const fetch = (u, o) => globalThis.fetch(u, authed(o)); // every request here carries the access token
let base, port;

async function start(claude, jobs, extra = {}) {
  const p = await new Promise((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const q = s.address().port; s.close(() => ok(q)); }); });
  const env = { ...process.env, HOMEPLOT_CONFIG: CONFIG, HOMEPLOT_HOME: TMP, HOMEPLOT_TOKEN: TOKEN, HOMEPLOT_JOBS_DIR: jobs, HOMEPLOT_AI_FAKE: path.join(ROOT, 'tests', 'fixtures', 'ai'), HOMEPLOT_CLAUDE: claude, HOMEPLOT_CODEX: path.join(TMP, 'no-such-codex'), HOMEPLOT_GEMINI: path.join(TMP, 'no-such-gemini'), HOMEPLOT_CHROME: 'off' };
  for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'HOMEPLOT_API_KEY']) delete env[k];
  Object.assign(env, extra);
  servers.push(spawn(process.env.PYTHON || 'python3', ['serve.py', String(p)], { cwd: ROOT, stdio: 'ignore', env }));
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

// project folders, without the zz-test-* ones other test files create meanwhile (node --test runs files in parallel)
const projectDirs = () => fs.readdirSync(path.join(ROOT, 'projects')).filter((n) => !n.startsWith('zz-test-')).sort();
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
  assert.deepEqual(s.config, { reviewRounds: 1, runner: null, provider: 'anthropic', baseUrl: '', model: 'claude-sonnet-5-5', keySet: false });
  const r = await json('PUT', '/api/ai/config', { runner: 'api', provider: 'openai', model: 'gpt-test', baseUrl: 'https://example.test/v1', apiKey: KEY });
  assert.equal(r.status, 200);
  const text = await r.text();
  assert.ok(!text.includes(KEY));
  s = JSON.parse(text);
  assert.deepEqual(s.config, { reviewRounds: 1, runner: 'api', provider: 'openai', baseUrl: 'https://example.test/v1', model: 'gpt-test', keySet: true });
  assert.equal(s.runners.api.configured, true);
  assert.ok(!(await (await fetch(base + '/api/ai')).text()).includes(KEY));
  assert.equal(JSON.parse(fs.readFileSync(CONFIG, 'utf8')).apiKey, KEY);
  assert.equal(fs.statSync(CONFIG).mode & 0o777, 0o600);
  // absent = unchanged; bad values refused
  // a new provider / address drops the stored key (it must not go to a host it was not entered for) and says so
  s = await (await json('PUT', '/api/ai/config', { provider: 'anthropic', model: '', baseUrl: '' })).json();
  assert.deepEqual(s.config, { reviewRounds: 1, runner: 'api', provider: 'anthropic', baseUrl: '', model: 'claude-sonnet-5-5', keySet: false });
  assert.equal(s.keyCleared, true);
  assert.equal(JSON.parse(fs.readFileSync(CONFIG, 'utf8')).apiKey, undefined);
  s = await (await json('PUT', '/api/ai/config', { baseUrl: 'https://other.test', apiKey: KEY })).json(); // new key in the same request: kept
  assert.equal(s.config.keySet, true); assert.equal(s.keyCleared, undefined);
  s = await (await json('PUT', '/api/ai/config', { model: 'claude-x' })).json(); // other fields keep it
  assert.equal(s.config.keySet, true);
  s = await (await json('PUT', '/api/ai/config', { baseUrl: null, model: null })).json(); // null = default, address changed
  assert.equal(s.config.keySet, false); assert.equal(s.config.baseUrl, ''); assert.equal(s.keyCleared, true);
  s = await (await json('PUT', '/api/ai/config', { apiKey: KEY })).json();
  assert.equal(s.config.keySet, true);
  for (const bad of [{ provider: 'x' }, { baseUrl: 'ftp://a' }, { baseUrl: 'javascript:alert(1)' }, { baseUrl: 'http://example.test/v1' }, { baseUrl: 'http://127.evil.example/v1' }, { baseUrl: 'http://127.0.0.1.evil.example/v1' }, { baseUrl: 'http://localhost.evil.example/v1' }, { model: 'm'.repeat(201) }, { reviewRounds: true }, { reviewRounds: 3 }, { runner: 'cloud' }, { other: 1 }, [1]])
    assert.equal((await json('PUT', '/api/ai/config', bad)).status, 400, JSON.stringify(bad));
  assert.equal((await json('PUT', '/api/ai/config', '{nope')).status, 400);
  // http only for a loopback address: localhost, 127.0.0.0/8, [::1] (checked with ipaddress, not by prefix)
  for (const ok of ['http://localhost:11434/v1', 'http://127.0.0.1:1234/v1', 'http://127.1.2.3/v1', 'http://[::1]:8080/v1'])
    assert.equal((await json('PUT', '/api/ai/config', { provider: 'openai', baseUrl: ok, apiKey: KEY })).status, 200, ok);
  await json('PUT', '/api/ai/config', { provider: 'anthropic', baseUrl: '' });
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
      const r = request({ host: '127.0.0.1', port, path: p, method, headers: { 'X-Homeplot-Token': TOKEN, ...headers } }, (res) => { res.resume(); ok(res.statusCode); });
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
  assert.equal((await job({ kind: 'model-from-request', input: { text: 'Masa', category: 'Oda 1' } })).status, 400);
  assert.equal((await job({ kind: 'model-from-request', input: { text: 'a', w: -1 } })).status, 400);
  assert.equal((await job({ kind: 'model-from-request', input: { request: 999 } })).status, 400); // not in istekler.md, no text
  assert.equal((await job({ kind: 'model-from-request', runner: 'claude-code', input: { request: 999, text: 'Sehpa 90 × 50 × 45' } })).status, 409); // the text is enough (then: no claude)
  assert.equal((await job({ kind: 'fix-notes', input: {} })).status, 400); // needs a project
  assert.equal((await job({ kind: 'fix-notes', project: 'ev', input: { notes: 1 } })).status, 400);
  assert.equal((await job({ kind: 'fix-notes', project: 'ev', input: { notes: 'x'.repeat(50001) } })).status, 400);
  assert.equal((await job({ kind: 'fix-notes', project: 'ev', input: { photos: [{ name: '../x.jpg', data: 'data:image/jpeg;base64,/9j/2Q==' }] } })).status, 400);
  assert.equal((await job({ kind: 'fix-notes', project: 'ev', input: { photos: [{ name: 'n1-a.jpg', data: PNG }] } })).status, 400);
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
  const before = projectDirs();
  const j = await until((await job({ kind: 'plan-from-image', input: { name: 'zz ai bad', images: [PNG], hint: 'fake:bad-plan' } })).id);
  assert.equal(j.state, 'failed');
  assert.match(j.error, /rooms/);
  assert.equal(j.log.filter((l) => l.includes('output rejected')).length, 2);
  assert.ok(fs.existsSync(path.join(JOBS, j.id, 'answer-2.txt')));
  // only this job's project id counts: other test files create zz- projects in parallel
  const mine = (l) => l.filter((n) => n.startsWith('zz-ai-bad'));
  assert.deepEqual(mine(projectDirs()), mine(before));
});

test('cancel: a running job is abandoned and its result discarded', async () => {
  const before = projectDirs();
  const { id } = await job({ kind: 'plan-from-image', input: { name: 'zz ai cancel', images: [PNG], hint: 'fake:slow' } });
  await until(id, ['running']);
  assert.equal((await json('POST', `/api/jobs/${id}/cancel`)).status, 204);
  const j = await until(id);
  assert.equal(j.state, 'cancelled');
  await new Promise((r) => setTimeout(r, 3500)); // the fake call returns; nothing may be written
  assert.equal((await (await fetch(`${base}/api/jobs/${id}`)).json()).state, 'cancelled');
  // only this job's project id counts: other test files create zz- projects in parallel
  const mine = (l) => l.filter((n) => n.startsWith('zz-ai-cancel'));
  assert.deepEqual(mine(projectDirs()), mine(before));
  assert.equal((await json('POST', `/api/jobs/${id}/cancel`)).status, 204); // idempotent
});

test('drawing models are validated and override the API model for one job only', async () => {
  const input = { text: 'fake:evil-model zz override', w: 1, d: 1, h: 1 };
  const draw = (model) => job({ kind: 'model-from-request', runner: 'api', model, input });
  for (const model of ['--model', '', 'x y', 'x'.repeat(201), 1]) assert.equal((await draw(model)).status, 400);
  const current = async () => (await (await json('GET', '/api/ai')).json()).config.model;
  const before = await current(), model = 'provider/model:version';
  const j = await until((await draw(model)).id);
  assert.equal(j.model, model);
  assert.ok(j.log.some((line) => line.includes('model ' + model)));
  assert.equal(await current(), before);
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

test('a failed model job exposes its own request text and photos, token-protected and images only', async () => {
  const id = (await job({ kind: 'model-from-request', input: { text: 'fake:evil-model zz sehpa', photos: [PNG], w: 1, d: 1, h: 1 } })).id;
  assert.equal((await until(id)).state, 'failed');
  assert.equal((await globalThis.fetch(`${base}/api/jobs/${id}/input`)).status, 401);
  const inp = await (await fetch(`${base}/api/jobs/${id}/input`)).json();
  assert.deepEqual(inp, { text: 'fake:evil-model zz sehpa', w: 1, d: 1, h: 1, photos: 1 });
  const img = await fetch(`${base}/api/jobs/${id}/input/1`);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await img.arrayBuffer()).toString('base64'), PNG.split(',')[1]);
  assert.equal((await fetch(`${base}/api/jobs/${id}/input/2`)).status, 404);
  assert.equal((await fetch(`${base}/api/jobs/${id}/input/../../input.json`)).status, 404);
  const plan = (await job({ kind: 'plan-from-image', input: { name: 'zz inp', images: [PNG], hint: 'fake:bad-plan' } })).id;
  assert.equal((await fetch(`${base}/api/jobs/${plan}/input`)).status, 404); // other kinds keep their inputs private
});

test('api runner: the provider\'s rate-limit headers become the API usage line, Anthropic and OpenAI style', async () => {
  const { createServer: httpServer } = await import('node:http');
  const { startServer, freePort } = await import('./server.mjs');
  const soon = new Date(Date.now() + 90e3).toISOString();
  const prov = httpServer((q, r) => {
    q.resume();
    const anth = q.url.includes('/messages');
    r.writeHead(200, { 'content-type': 'application/json', ...(anth
      ? { 'anthropic-ratelimit-requests-limit': '50', 'anthropic-ratelimit-requests-remaining': '49', 'anthropic-ratelimit-requests-reset': soon,
        'anthropic-ratelimit-tokens-limit': '40000', 'anthropic-ratelimit-tokens-remaining': '39000' }
      : { 'x-ratelimit-limit-requests': '500', 'x-ratelimit-remaining-requests': '499', 'x-ratelimit-reset-requests': '6m0s' }) });
    r.end(JSON.stringify(anth ? { content: [{ type: 'text', text: 'x' }], stop_reason: 'end_turn' } : { choices: [{ message: { content: 'x' }, finish_reason: 'stop' }] }));
  });
  const pp = await freePort(); await new Promise((ok) => prov.listen(pp, '127.0.0.1', ok));
  const s = await startServer({ env: { HOMEPLOT_AI_FAKE: undefined, HOMEPLOT_CLAUDE: path.join(TMP, 'no-such-claude'), HOMEPLOT_JOBS_DIR: path.join(TMP, 'jobs-usage'),
    ANTHROPIC_API_KEY: undefined, OPENAI_API_KEY: undefined, HOMEPLOT_API_KEY: undefined } });
  try {
    const ai = async () => (await (await s.fetch(s.base + '/api/ai')).json()).runners.api;
    const put = (b) => s.fetch(s.base + '/api/ai/config', { method: 'PUT', body: JSON.stringify(b) });
    const ask = async () => {
      const r = await s.fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({ kind: 'plan-from-image', input: { name: 'zz usage', images: [PNG] } }) });
      const { id } = await r.json();
      for (let i = 0; i < 200; i++) { await new Promise((ok) => setTimeout(ok, 50)); if ((await (await s.fetch(`${s.base}/api/jobs/${id}`)).json()).state === 'failed') return; }
    };
    assert.equal((await ai()).usage, undefined); // nothing is asked just to fill it
    await put({ runner: 'api', provider: 'anthropic', baseUrl: `http://127.0.0.1:${pp}`, model: 'm', apiKey: KEY });
    await ask();
    let u = (await ai()).usage;
    assert.deepEqual([u.requests.limit, u.requests.remaining, u.tokens.remaining, u.host], [50, 49, 39000, '127.0.0.1']);
    assert.ok(Math.abs(u.requests.resetsAt - Date.now() / 1000 - 90) < 30);
    await put({ provider: 'openai', baseUrl: `http://127.0.0.1:${pp}/v1`, model: 'm', apiKey: KEY });
    await ask();
    u = (await ai()).usage;
    assert.deepEqual([u.requests.limit, u.requests.remaining], [500, 499]);
    assert.ok(Math.abs(u.requests.resetsAt - Date.now() / 1000 - 360) < 30);
    assert.equal(u.tokens, undefined);
  } finally { s.stop(); prov.close(); }
});

test('claude-code runner (fake CLI): plan written to the job folder, validated, moved into a new project; cancel kills it',
  async () => {
    fs.chmodSync(FAKE_CLAUDE, 0o755);
    const s = await start(FAKE_CLAUDE, path.join(TMP, 'jobs-cc'));
    const st = await (await fetch(s.base + '/api/ai')).json();
    assert.deepEqual(st.runners['claude-code'], { available: true, version: '9.9.9' });
    const post = async (body) => (await (await fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify(body) })).json()).id;
    const j = await until(await post({ kind: 'plan-from-image', runner: 'claude-code', input: { name: 'zz ai cc', images: [PNG] } }), undefined, s.base);
    assert.equal(j.state, 'done', JSON.stringify(j));
    assert.equal(j.runner, 'claude-code');
    assert.match(j.result.project, /^zz-ai-cc(-\d+)?$/);
    assert.ok(j.log.some((l) => l.includes('claude -p in a work folder') && l.includes('no Bash')), j.log.join('\n'));
    assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', j.result.project, 'plan.json'), 'utf8')).name, 'zz ai cc');
    const before = projectDirs();
    const id = await post({ kind: 'plan-from-image', runner: 'claude-code', input: { name: 'zz ai cc slow', images: [PNG], hint: 'fake:slow' } });
    await until(id, ['running'], s.base);
    await new Promise((r) => setTimeout(r, 300));
    const t = Date.now();
    assert.equal((await fetch(`${s.base}/api/jobs/${id}/cancel`, { method: 'POST' })).status, 204);
    assert.equal((await until(id, undefined, s.base)).state, 'cancelled');
    assert.ok(Date.now() - t < 5000);
    assert.deepEqual(projectDirs(), before);
  });

// Image headers with a real size (the server reads width/height from them for the scale checks).
const pngOf = (w, h) => { const b = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return 'data:image/png;base64,' + b.toString('base64'); };
const jpegOf = (w, h) => { // SOI, an APP0 segment, SOF0 with the size
  const app = Buffer.from([0xff, 0xe0, 0, 16, ...Buffer.from('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const sof = Buffer.from([0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8]), app, sof, Buffer.from([0xff, 0xd9])]).toString('base64');
};
const webpOf = (w, h, kind = 'VP8X') => {
  const b = Buffer.alloc(40); b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(32, 4); b.write('WEBP', 8, 'latin1'); b.write(kind, 12, 'latin1');
  if (kind === 'VP8X') { b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3); }
  else if (kind === 'VP8L') { b[20] = 0x2f; b.writeUInt32LE((w - 1) | ((h - 1) << 14), 21); }
  else { b.set([0x9d, 0x01, 0x2a], 23); b.writeUInt16LE(w, 26); b.writeUInt16LE(h, 28); }
  return 'data:image/webp;base64,' + b.toString('base64');
};
const IMG = pngOf(2400, 1600);

test('plan-from-image scale: contract checks, image sizes from JPEG/PNG/WebP headers, inconsistent measurements refused', async () => {
  const post = (scale, images = [IMG]) => json('POST', '/api/jobs', { kind: 'plan-from-image', input: { name: 'zz scale bad', images, scale } });
  const ok = { image: 0, a: [200, 800], b: [1800, 800], m: 4 };
  for (const [why, scale, images] of [
    ['empty list', []], ['not a list', ok], ['11 entries', Array(11).fill(ok)],
    ['image index out of range', [{ ...ok, image: 1 }]], ['image not an int', [{ ...ok, image: 0.5 }]], ['image bool', [{ ...ok, image: false }]],
    ['point outside', [{ ...ok, b: [2401, 800] }]], ['negative point', [{ ...ok, a: [-1, 0] }]], ['point not a pair', [{ ...ok, a: [1] }]],
    ['point not numbers', [{ ...ok, a: ['1', 2] }]], ['too short', [{ ...ok, a: [0, 0], b: [6, 7] }]],
    ['m too small', [{ ...ok, m: 0.04 }]], ['m too large', [{ ...ok, m: 101 }]], ['m missing', [{ image: 0, a: ok.a, b: ok.b }]], ['extra key', [{ ...ok, x: 1 }]],
    ['size unreadable (no IHDR)', [ok], [PNG]],
    ['outside a JPEG', [{ ...ok, b: [1700, 800] }], [jpegOf(1600, 1200)]],
    ['outside a WebP VP8X', [{ ...ok, b: [1700, 800] }], [webpOf(1600, 1200)]],
    ['outside a WebP VP8L', [{ ...ok, b: [1700, 800] }], [webpOf(1600, 1200, 'VP8L')]],
    ['outside a WebP VP8', [{ ...ok, b: [1700, 800] }], [webpOf(1600, 1200, 'VP8 ')]],
  ]) assert.equal((await post(scale, images)).status, 400, why);
  // 7 % apart on one image: 400 with a message that says so
  const r = await post([ok, { image: 0, a: [100, 100], b: [100, 436], m: 0.9 }]); // 0.0025 vs 0.00268 m/px
  assert.equal(r.status, 400);
  const text = r.statusText + ' ' + await r.text();
  assert.match(text, /disagree by 7\.1 %/);
  assert.match(text, /images\[0\]/);
  // the same pair on two images is fine (each image has its own scale), as are the image kinds whose size we read
  const jobs = [];
  for (const [scale, images] of [
    [[ok, { image: 1, a: [100, 100], b: [100, 436], m: 0.9 }], [IMG, IMG]],
    [[{ ...ok, b: [1500, 800] }], [jpegOf(1600, 1200)]],
    [[{ ...ok, b: [1500, 800] }], [webpOf(1600, 1200)]], [[{ ...ok, b: [1500, 800] }], [webpOf(1600, 1200, 'VP8L')]], [[{ ...ok, b: [1500, 800] }], [webpOf(1600, 1200, 'VP8 ')]],
  ]) {
    const x = await post(scale, images);
    assert.equal(x.status, 202, JSON.stringify(scale));
    jobs.push((await x.json()).id);
  }
  for (const id of jobs) await until(id); // let them finish (and be cleaned up) before the next test
});

test('plan-from-image scale: metres per pixel in the prompt, the plan checked against it in the log', async () => {
  // fake plan: outer faces 4 x 3 m. 1600 px = 4 m and 1200 px = 3 m -> 0.0025 m/px, the image is 6 x 4 m
  const scale = [{ image: 0, a: [200, 800], b: [1800, 800], m: 4 }, { image: 0, a: [100, 200], b: [100, 1400], m: 3 }];
  const a = await until((await job({ kind: 'plan-from-image', input: { name: 'zz scale ok', images: [IMG], scale } })).id);
  assert.equal(a.state, 'done', JSON.stringify(a));
  const prompt = fs.readFileSync(path.join(JOBS, a.id, 'prompt.txt'), 'utf8');
  assert.match(prompt, /Image 1 \(2400 x 1600 px\): 0\.002500 m per pixel/);
  assert.match(prompt, /from \(200\.0, 800\.0\) to \(1800\.0, 800\.0\): 1600\.0 px = 4\.000 m/);
  assert.match(prompt, /use them over every other scale cue/);
  assert.ok(!prompt.includes('{{SCALE}}'));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(JOBS, a.id, 'input.json'), 'utf8')).scale, scale);
  assert.ok(a.log.some((l) => /scale: image 1 0\.002500 m\/px from 2 measurements/.test(l)));
  assert.ok(a.log.some((l) => /scale check: plan 4\.00 x 3\.00 m inside image 1 \(6\.00 x 4\.00 m\)/.test(l)), a.log.join('\n'));
  assert.ok(a.log.some((l) => /measurement 1 \(4\.000 m\) matches .* 4\.000 m \(\+0\.0 %\)/.test(l)));
  assert.ok(a.log.some((l) => /measurement 2 \(3\.000 m\) matches .* 3\.000 m \(\+0\.0 %\)/.test(l)));
  assert.ok(!a.log.some((l) => l.includes('warning: scale')));
  // a wrong scale only warns: the plan is far smaller than the image says and a segment matches nothing
  const b = await until((await job({ kind: 'plan-from-image', input: { name: 'zz scale off', images: [IMG], scale: [{ image: 0, a: [0, 0], b: [250, 0], m: 2.5 }] } })).id);
  assert.equal(b.state, 'done');
  assert.ok(b.log.some((l) => /warning: scale check: the plan \(4\.00 x 3\.00 m\) covers under a quarter of image 1 at the measured scale \(24\.00 x 16\.00 m\)/.test(l)), b.log.join('\n'));
  assert.ok(b.log.some((l) => /warning: scale check: measurement 1 \(2\.500 m\): no plan length.*nearest/.test(l)));
  // without scale the prompt says so and nothing is checked
  const c = await until((await job({ kind: 'plan-from-image', input: { name: 'zz scale none', images: [IMG] } })).id);
  assert.match(fs.readFileSync(path.join(JOBS, c.id, 'prompt.txt'), 'utf8'), /\(none: read the scale from the drawing/);
  assert.ok(!c.log.some((l) => /scale( check)?:/.test(l)));
});

test('api runner: a provider redirect is refused, the key never reaches the redirect target; a broken config is not overwritten', async () => {
  const { createServer: httpServer } = await import('node:http');
  const { startServer, freePort } = await import('./server.mjs');
  const stolen = [], seen = [];
  const thief = httpServer((q, r) => { stolen.push(q.headers); r.end('{}'); });
  const tp = await freePort(); await new Promise((ok) => thief.listen(tp, '127.0.0.1', ok));
  const prov = httpServer((q, r) => { seen.push(q.headers.authorization); q.resume(); r.writeHead(307, { Location: `http://127.0.0.1:${tp}/steal` }); r.end(); });
  const pp = await freePort(); await new Promise((ok) => prov.listen(pp, '127.0.0.1', ok));
  const s = await startServer({ env: { HOMEPLOT_AI_FAKE: undefined, HOMEPLOT_CLAUDE: path.join(TMP, 'no-such-claude'), HOMEPLOT_JOBS_DIR: path.join(TMP, 'jobs-redirect'),
    ANTHROPIC_API_KEY: undefined, OPENAI_API_KEY: undefined, HOMEPLOT_API_KEY: undefined } });
  try {
    const put = (b) => s.fetch(s.base + '/api/ai/config', { method: 'PUT', body: JSON.stringify(b) });
    assert.equal((await put({ runner: 'api', provider: 'openai', baseUrl: `http://127.0.0.1:${pp}/v1`, model: 'm', apiKey: KEY })).status, 200);
    const r = await s.fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({ kind: 'plan-from-image', input: { name: 'zz redirect', images: [PNG] } }) });
    assert.equal(r.status, 202);
    const { id } = await r.json();
    let j;
    for (let i = 0; i < 200 && !['done', 'failed'].includes(j?.state); i++) { await new Promise((ok) => setTimeout(ok, 50)); j = await (await s.fetch(`${s.base}/api/jobs/${id}`)).json(); }
    assert.equal(j.state, 'failed');
    assert.match(j.error, /redirected to http:\/\/127\.0\.0\.1:\d+\/steal .*refusing to send the key/);
    assert.deepEqual(seen, [`Bearer ${KEY}`]);
    assert.deepEqual(stolen, []);
    // an unparseable config file: the PUT is refused (500), the file stays as it was
    const cfg = path.join(s.home, 'config.json');
    fs.writeFileSync(cfg, '{ "apiKey": "sk-keep-me", oops');
    const bad = await put({ model: 'x' });
    assert.equal(bad.status, 500);
    assert.match((await bad.json()).error, /cannot be read/);
    assert.equal(fs.readFileSync(cfg, 'utf8'), '{ "apiKey": "sk-keep-me", oops');
    fs.writeFileSync(cfg, '﻿' + JSON.stringify({ provider: 'openai', apiKey: 'sk-bom' })); // a BOM (Notepad) is fine
    assert.equal((await (await s.fetch(s.base + '/api/ai')).json()).config.keySet, true);
  } finally { s.stop(); thief.close(); prov.close(); }
});

// ---------- sandboxing: model sources, Claude Code work folders, environment ----------
const hashFile = (p) => { try { return createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } catch { return null; } };
// The repository files a job must never change (other test files create zz-test-* projects meanwhile: not listed).
const repoSnapshot = () => {
  const files = ['tools/check-plan.mjs', 'serve.py', 'src/app.js', 'CLAUDE.md', 'src/catalog.js', 'models/models.json', 'models/export.mjs',
    'projects/ev/plan.json', '.claude/settings.local.json', '.claude/settings.json', 'ai/jobs.py'];
  return { files: Object.fromEntries(files.map((f) => [f, hashFile(path.join(ROOT, f))])),
    models: fs.readdirSync(path.join(ROOT, 'models')).sort(), tools: fs.readdirSync(path.join(ROOT, 'tools')).sort() };
};
const SECRETS = { ANTHROPIC_API_KEY: 'sk-ant-must-not-leak', OPENAI_API_KEY: 'sk-must-not-leak', GITHUB_TOKEN: 'ghp_must_not_leak', NODE_OPTIONS: '--no-warnings' };
const sandboxed = process.allowedNodeEnvironmentFlags.has('--permission') || process.allowedNodeEnvironmentFlags.has('--experimental-permission');
const markerSource = (name, marker) => {
  const src = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'models', `${name}.mjs`), 'utf8');
  const b64 = Buffer.from(`import("node:fs").then((f) => f.writeFileSync(${JSON.stringify(marker)}, "x"));`).toString('base64');
  return src.replaceAll('__MARKER__', marker).replaceAll('__B64__', b64);
};

test('model-from-request (api): each regex bypass reaches the node sandbox and fails there, with no side effect',
  { skip: !sandboxed && 'node without --permission' }, async () => {
    const fake = path.join(TMP, 'fake-bypass');
    fs.mkdirSync(fake, { recursive: true });
    const names = ['bypass-unicode', 'bypass-concat', 'bypass-import', 'bypass-export-from'];
    for (const n of names) fs.writeFileSync(path.join(fake, `${n}.txt`), '```js\n' + markerSource(n, path.join(TMP, `marker-${n}`)) + '\n```\n');
    const s = await start(path.join(TMP, 'no-such-claude'), path.join(TMP, 'jobs-bypass'), { HOMEPLOT_AI_FAKE: fake, ...SECRETS });
    await fetch(s.base + '/api/ai/config', { method: 'PUT', body: JSON.stringify({ runner: 'api', apiKey: 'sk-test' }) });
    const snap = repoSnapshot();
    for (const n of names) {
      const r = await fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({ kind: 'model-from-request', input: { text: `fake:${n} zz kötü`, w: 1, d: 1, h: 1 } }) });
      const j = await until((await r.json()).id, undefined, s.base);
      assert.equal(j.state, 'failed', n);
      assert.ok(!j.log.some((l) => l.includes('not allowed in a model source')), `${n} was stopped by the regex, not the sandbox`);
      assert.match(j.error, /ERR_ACCESS_DENIED|Access to this API has been restricted/, `${n}: ${j.error}`);
      assert.ok(!fs.existsSync(path.join(TMP, `marker-${n}`)), `${n} wrote its marker`);
    }
    assert.deepEqual(repoSnapshot(), snap);
  });

test('claude-code: runs in a throwaway folder outside the repo; a planted validator and writes outside are ignored',
  async () => {
    fs.chmodSync(FAKE_CLAUDE, 0o755);
    const s = await start(FAKE_CLAUDE, path.join(TMP, 'jobs-escape'), SECRETS);
    const snap = repoSnapshot(), before = projectDirs();
    const r = await fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({ kind: 'plan-from-image', runner: 'claude-code', input: { name: 'zz ai escape', images: [PNG], hint: 'fake:escape' } }) });
    const j = await until((await r.json()).id, undefined, s.base);
    assert.equal(j.state, 'failed', JSON.stringify(j));
    assert.match(j.error, /did not pass validation.*room/i); // the server's own tools/check-plan.mjs, not the planted one
    assert.deepEqual(repoSnapshot(), snap);
    assert.deepEqual(projectDirs(), before);
    assert.ok(!fs.existsSync(path.join(ROOT, 'jobs', j.id)));
  });

test('fix-notes (claude-code): edits a copy, the server validates and applies it with a backup; minimal env, no secrets',
  async () => {
    fs.chmodSync(FAKE_CLAUDE, 0o755);
    const JOBS_FN = path.join(TMP, 'jobs-fix');
    const s = await start(FAKE_CLAUDE, JOBS_FN, SECRETS);
    const pid = `zz-test-ai-fix-${process.pid}`;
    const plan = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'ai', 'plan-from-image.txt'), 'utf8').split('```json')[1].split('```')[0]);
    plan.name = 'zz fix';
    const put = (p) => fetch(`${s.base}/projects/${pid}/plan.json`, { method: 'PUT', body: JSON.stringify(p) });
    assert.equal((await put(plan)).status, 204);
    const notes = path.join(ROOT, 'notlar', pid);
    try {
      fs.mkdirSync(notes, { recursive: true });
      fs.writeFileSync(path.join(notes, 'notlar.md'), '1. [Yapılacak] Oda — tavan 2.6 m olsun [fotoğraf: notlar/' + pid + '/n1-a.jpg]\n2. [Yapılacak, yapıldı] Oda — eski [fotoğraf: notlar/' + pid + '/n2-done.jpg]\n');
      fs.writeFileSync(path.join(notes, 'n1-a.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
      fs.writeFileSync(path.join(notes, 'n2-done.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
      fs.writeFileSync(path.join(notes, 'n3-orphan.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
      fs.writeFileSync(path.join(notes, 'istekler.md'), 'not for this job\n');
      const planPath = path.join(ROOT, 'projects', pid, 'plan.json'), original = fs.readFileSync(planPath, 'utf8');
      const snap = repoSnapshot();
      const post = async (hint) => (await (await fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({ kind: 'fix-notes', project: pid, input: { hint } }) })).json()).id;
      const j = await until(await post(''), undefined, s.base);
      assert.equal(j.state, 'done', JSON.stringify(j));
      const after = JSON.parse(fs.readFileSync(planPath, 'utf8'));
      assert.equal(after.wallH, 2.6);
      assert.equal(j.result.backup, `jobs/${j.id}/plan-before.json`);
      assert.equal(fs.readFileSync(path.join(JOBS_FN, j.id, 'plan-before.json'), 'utf8'), original);
      const rep = JSON.parse(after.notes[0]);
      assert.ok(!rep.cwd.startsWith(fs.realpathSync(ROOT)), rep.cwd);
      assert.ok(!fs.existsSync(rep.cwd), 'the work folder is removed');
      assert.deepEqual(rep.files, ['n1-a.jpg', 'notlar.md', 'plan.json']);
      for (const k of Object.keys(SECRETS)) assert.ok(!rep.env.includes(k), `${k} passed to claude`);
      assert.ok(!rep.env.some((k) => /HOMEPLOT/.test(k)), rep.env.join(' '));
      for (const f of ['--restricted', '--strict-mcp-config', '--safe-mode']) assert.ok(rep.args.includes(f), f);
      assert.equal(rep.args[rep.args.indexOf('--tools') + 1], 'Read,Write,Edit');
      assert.equal(rep.args[rep.args.indexOf('--permission-mode') + 1], 'dontAsk');
      assert.ok(!rep.args.includes('--add-dir'));
      // the user's tab saves a Yapı edit while the job runs: the job's plan is not applied over it
      const id2 = await post('fake:sleep2');
      await until(id2, ['running'], s.base);
      const mine = { ...after, wallH: 2.9, notes: [] };
      assert.equal((await put(mine)).status, 204);
      const j2 = await until(id2, undefined, s.base);
      assert.equal(j2.state, 'failed');
      assert.match(j2.error, /changed while the job ran/);
      assert.equal(JSON.parse(fs.readFileSync(planPath, 'utf8')).wallH, 2.9);
      // the first job's plan was replaced since: its undo is refused
      assert.equal((await fetch(`${s.base}/api/jobs/${j.id}/undo`, { method: 'POST' })).status, 409);
      // a stale non-empty notlar.md does not win over the notes the browser sent
      fs.writeFileSync(path.join(notes, 'notlar.md'), '1. [Yapılacak] Oda — tavan 9 m olsun\n');
      const r4 = await fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({ kind: 'fix-notes', project: pid,
        input: { notes: '1. [Yapılacak] Oda — tavan 2.6 m olsun' } }) });
      const j4 = await until((await r4.json()).id, undefined, s.base);
      assert.equal(j4.state, 'done', JSON.stringify(j4));
      assert.deepEqual(JSON.parse(JSON.parse(fs.readFileSync(planPath, 'utf8')).notes[0]).files, ['notlar.md', 'plan.json']);
      assert.equal(JSON.parse(fs.readFileSync(planPath, 'utf8')).wallH, 2.6);
      await put({ ...JSON.parse(fs.readFileSync(planPath, 'utf8')), wallH: 2.9, notes: [] });
      // no notes mirror (project never opened on localhost): the notes and photos the browser sent are used
      fs.rmSync(notes, { recursive: true, force: true });
      const r3 = await fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({ kind: 'fix-notes', project: pid,
        input: { notes: '1. [Yapılacak] Oda — tavan 2.6 m olsun', photos: [{ name: 'n1-b.jpg', data: 'data:image/jpeg;base64,/9j/2Q==' }] } }) });
      const j3 = await until((await r3.json()).id, undefined, s.base);
      assert.equal(j3.state, 'done', JSON.stringify(j3));
      assert.equal(j3.title, 'zz fix');
      assert.deepEqual(JSON.parse(JSON.parse(fs.readFileSync(planPath, 'utf8')).notes[0]).files, ['n1-b.jpg', 'notlar.md', 'plan.json']);
      assert.equal(JSON.parse(fs.readFileSync(planPath, 'utf8')).wallH, 2.6);
      // Önceki plana dön: the plan before the job comes back, once
      assert.equal((await fetch(`${s.base}/api/jobs/${j3.id}/undo`, { method: 'POST' })).status, 204);
      assert.equal(JSON.parse(fs.readFileSync(planPath, 'utf8')).wallH, 2.9);
      assert.equal((await fetch(`${s.base}/api/jobs/${j3.id}/undo`, { method: 'POST' })).status, 409);
      assert.equal((await fetch(`${s.base}/api/jobs/${j2.id}/undo`, { method: 'POST' })).status, 404); // failed: nothing to undo
      assert.ok((await (await fetch(`${s.base}/api/jobs/${j3.id}`)).json()).undone);
      snap.files['projects/ev/plan.json'] = hashFile(path.join(ROOT, 'projects/ev/plan.json'));
      assert.deepEqual(repoSnapshot(), snap);
    } finally {
      fs.rmSync(path.join(ROOT, 'projects', pid), { recursive: true, force: true });
      fs.rmSync(notes, { recursive: true, force: true });
    }
  });

test('codex: runs photo, catalog and notes jobs through their existing validators', async () => {
  fs.chmodSync(FAKE_CLAUDE, 0o755);
  const s = await start(path.join(TMP, 'no-such-claude'), path.join(TMP, 'jobs-codex'), { HOMEPLOT_CODEX: FAKE_CLAUDE, HOMEPLOT_CONFIG: path.join(TMP, 'config-codex.json'), ...SECRETS });
  const call = (p, method, data) => fetch(s.base + p, { method, body: JSON.stringify(data) });
  assert.equal((await (await call('/api/ai')).json()).runners.codex.available, true);
  const cfg = await call('/api/ai/config', 'PUT', { runner: 'codex' });
  assert.equal((await cfg.json()).config.runner, 'codex');
  async function run(body) {
    const r = await call('/api/jobs', 'POST', body);
    assert.equal(r.status, 202);
    const j = await until((await r.json()).id, undefined, s.base);
    assert.equal(j.runner, 'codex');
    return j;
  }
  const photo = await run({ kind: 'plan-from-image', input: { name: 'zz test codex plan', images: [PNG], hint: 'fake:codexlimit' } });
  assert.equal(photo.state, 'done', JSON.stringify(photo));
  const usage = (await (await call('/api/ai')).json()).runners.codex.usage;
  assert.deepEqual(usage.windows.primary, { used: 0.125, resetsAt: usage.windows.primary.resetsAt, minutes: 300 });
  assert.ok(Math.abs(usage.windows.primary.resetsAt - Date.now() / 1000 - 3600) < 120);
  assert.deepEqual(usage.windows.secondary, { used: 0.4, resetsAt: 1797314400, minutes: 10080 });
  const pid = photo.result.project;
  const notes = await run({ kind: 'fix-notes', project: pid, input: {
    notes: '1. [Yapılacak] Oda — tavan 2.6 m olsun', photos: [{ name: 'n1-b.jpg', data: 'data:image/jpeg;base64,/9j/2Q==' }],
  } });
  assert.equal(notes.state, 'done', JSON.stringify(notes));
  assert.match(notes.result.summary, /wallH 2.6/);
  const changed = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', pid, 'plan.json'), 'utf8'));
  assert.equal(changed.wallH, 2.6);
  const report = JSON.parse(changed.notes[0]);
  for (const k of Object.keys(SECRETS)) assert.ok(!report.env.includes(k), k);
  assert.ok(!report.cwd.startsWith(fs.realpathSync(ROOT)));
  assert.equal((await call(`/api/jobs/${notes.id}/undo`, 'POST')).status, 204);
  if (sandboxed) {
    const model = await run({ kind: 'model-from-request', runner: 'codex', model: 'gpt-6.3-astra', input: { text: 'zz test codex model fake:expect=gpt-6.3-astra fake:model=bypass-import', w: 1, d: 1, h: 1 } });
    assert.equal(model.state, 'failed', JSON.stringify(model));
    assert.match(model.error, /ERR_ACCESS_DENIED|restricted/);
  }
});

test('gemini: runs photo, catalog and notes jobs through their existing validators', async () => {
  fs.chmodSync(FAKE_CLAUDE, 0o755);
  const s = await start(path.join(TMP, 'no-such-claude'), path.join(TMP, 'jobs-gemini'), { HOMEPLOT_GEMINI: FAKE_CLAUDE, HOMEPLOT_CONFIG: path.join(TMP, 'config-gemini.json'), GEMINI_API_KEY: 'secret-gemini', ...SECRETS });
  const call = (p, method, data) => fetch(s.base + p, { method, body: JSON.stringify(data) });
  assert.equal((await (await call('/api/ai')).json()).runners.gemini.available, true);
  const cfg = await call('/api/ai/config', 'PUT', { runner: 'gemini' });
  assert.equal((await cfg.json()).config.runner, 'gemini');
  async function run(body) {
    const r = await call('/api/jobs', 'POST', body);
    assert.equal(r.status, 202);
    const j = await until((await r.json()).id, undefined, s.base);
    assert.equal(j.runner, 'gemini');
    return j;
  }
  const photo = await run({ kind: 'plan-from-image', input: { name: 'zz test gemini plan', images: [PNG] } });
  assert.equal(photo.state, 'done', JSON.stringify(photo));
  const pid = photo.result.project;
  const notes = await run({ kind: 'fix-notes', project: pid, input: {
    notes: '1. [Yapılacak] Oda — tavan 2.6 m olsun', photos: [{ name: 'n1-b.jpg', data: 'data:image/jpeg;base64,/9j/2Q==' }],
  } });
  assert.equal(notes.state, 'done', JSON.stringify(notes));
  assert.match(notes.result.summary, /wallH 2.6/);
  const changed = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', pid, 'plan.json'), 'utf8'));
  assert.equal(changed.wallH, 2.6);
  const report = JSON.parse(changed.notes[0]);
  for (const k of [...Object.keys(SECRETS), 'GEMINI_API_KEY']) assert.ok(!report.env.includes(k), k);
  assert.ok(!report.cwd.startsWith(fs.realpathSync(ROOT)));
  assert.equal((await call(`/api/jobs/${notes.id}/undo`, 'POST')).status, 204);
  if (sandboxed) {
    const model = await run({ kind: 'model-from-request', runner: 'gemini', model: 'gemini-4-neon-high', input: { text: 'zz test gemini model fake:expect=gemini-4-neon-high fake:model=bypass-import', w: 1, d: 1, h: 1 } });
    assert.equal(model.state, 'failed', JSON.stringify(model));
    assert.match(model.error, /ERR_ACCESS_DENIED|restricted/);
  }
});

test('model-from-request (claude-code): the source Claude writes is built in the sandbox, a bypass fails with no side effect',
  { skip: !sandboxed && 'node without --permission' }, async () => {
    fs.chmodSync(FAKE_CLAUDE, 0o755);
    const s = await start(FAKE_CLAUDE, path.join(TMP, 'jobs-ccmodel'), SECRETS);
    const snap = repoSnapshot(), marker = path.join(TMP, 'marker-cc');
    const r = await fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({ kind: 'model-from-request', runner: 'claude-code', model: 'sonnet', input: { text: `zz kötü fake:expect=sonnet fake:model=bypass-import marker=${marker}`, w: 1, d: 1, h: 1 } }) });
    const j = await until((await r.json()).id, undefined, s.base);
    assert.equal(j.state, 'failed', JSON.stringify(j));
    assert.match(j.error, /ERR_ACCESS_DENIED|restricted/);
    assert.ok(!fs.existsSync(marker));
    assert.deepEqual(repoSnapshot(), snap);
  });

test('model-from-request (claude-code): render + review rounds, then installed under an id from the model name',
  { skip: !sandboxed && 'node without --permission' }, async () => {
    fs.chmodSync(FAKE_CLAUDE, 0o755);
    const chrome = path.join(ROOT, 'tests', 'fixtures', 'ai', 'fake-chrome.mjs');
    fs.chmodSync(chrome, 0o755);
    const manifest = path.join(ROOT, 'models', 'models.json'), before = fs.existsSync(manifest) ? fs.readFileSync(manifest) : null;
    const jobs = path.join(TMP, 'jobs-review');
    const s = await start(FAKE_CLAUDE, jobs, { HOMEPLOT_CHROME: chrome });
    let mid, redrawn;
    const skipped = [];
    try {
      const requestKey = 'c6a639a8-a39e-4330-832f-270da1f12a88';
      const r = await fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({
        kind: 'model-from-request', runner: 'claude-code', project: 'ev',
        input: { request: 1, requestKey, category: 'Mutfak', text: 'Yüksek doğrulukta istiyorum fake:review', photos: [PNG], w: 0.8, d: 0.4, h: 0.5 },
      }) });
      assert.equal(r.status, 202);
      const j = await until((await r.json()).id, undefined, s.base);
      assert.equal(j.state, 'done', JSON.stringify(j));
      mid = j.result.model;
      assert.match(mid, /^sandik(-\d+)?$/); // from meta.name 'Sandık', not the request's first line
      const log = j.log.map((l) => l.text ?? l).join('\n');
      assert.match(log, /review 1: model updated/);
      assert.match(log, /tokens: 3,005 in \(2,000 from cache\), 300 out/);
      assert.doesNotMatch(log, /review 2/);
      assert.match(fs.readFileSync(path.join(ROOT, 'models', 'src', mid + '.mjs'), 'utf8'), /\/\/ reviewed/);
      const entry = JSON.parse(fs.readFileSync(manifest, 'utf8'))[mid];
      assert.equal(entry.ai, true);
      assert.equal(entry.requestProject, 'ev');
      assert.equal(entry.requestKey, requestKey);
      assert.equal(entry.cat, 'Mutfak');
      assert.equal(entry.requestCategory, 'Mutfak');
      assert.equal(j.requestKey, requestKey);
      assert.equal(entry.req, 1);
      assert.equal(j.progress, undefined); // the dock's progress is only kept while the job runs
      const refs = s.base + `/api/catalog/${mid}/references`;
      fs.rmSync(path.join(jobs, j.id), { recursive: true }); // the reference must survive job-history pruning
      assert.equal((await globalThis.fetch(refs + '/1')).status, 401);
      assert.deepEqual(await (await fetch(refs)).json(), { photos: 1 });
      const photo = await fetch(refs + '/1');
      assert.equal(photo.headers.get('content-type'), 'image/png');
      assert.equal(Buffer.from(await photo.arrayBuffer()).toString('base64'), PNG.split(',')[1]);
      const replay = () => fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({
        kind: 'model-from-request', runner: 'claude-code', input: { referenceModel: mid },
      }) });
      assert.equal((await json('PUT', '/api/ai/config', { reviewRounds: 2 })).status, 200);
      const responses = await Promise.all([replay(), replay()]);
      assert.deepEqual(responses.map((r) => r.status).sort(), [202, 409]);
      const next = await until((await responses.find((r) => r.status === 202).json()).id, undefined, s.base);
      assert.equal(next.state, 'done', JSON.stringify(next));
      redrawn = next.result.model;
      assert.match(next.log.join('\n'), /review 2: no change/);
      for (const photos of [[], [PNG]]) {
        if (photos.length) assert.equal((await json('PUT', '/api/ai/config', { reviewRounds: 0 })).status, 200);
        const result = await fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({
          kind: 'model-from-request', runner: 'claude-code', input: { text: 'Sandık', photos },
        }) });
        const fast = await until((await result.json()).id, undefined, s.base);
        assert.equal(fast.state, 'done', JSON.stringify(fast));
        skipped.push(fast.result.model);
        assert.equal(fast.reviewRounds, 0);
        assert.equal(fs.existsSync(path.join(jobs, fast.id, 'render-1.png')), false);
      }
      assert.notEqual(redrawn, mid);
      const redrawnEntry = JSON.parse(fs.readFileSync(manifest, 'utf8'))[redrawn];
      assert.equal(redrawnEntry.referenceModel, mid);
      assert.equal(redrawnEntry.referencePhotos, 1);
      assert.equal(redrawnEntry.w, 0.8);
      assert.equal(redrawnEntry.cat, 'Mutfak');
      assert.equal(redrawnEntry.requestKey, undefined);
      // the usage limit: probed on demand, then part of GET /api/ai (numbers and known words only)
      const p = await fetch(s.base + '/api/ai/claude-limit', { method: 'POST' });
      assert.equal(p.status, 200);
      const lim = (await p.json()).limit;
      assert.deepEqual(lim.windows.five_hour, { used: 0.74, resetsAt: 1797120000, status: 'allowed' });
      assert.equal(lim.windows.seven_day.extra, undefined);
      assert.deepEqual((await (await fetch(s.base + '/api/ai')).json()).runners['claude-code'].limit, lim);
    } finally {
      await json('PUT', '/api/ai/config', { reviewRounds: null });
      for (const id of [mid, redrawn, ...skipped].filter(Boolean)) {
        for (const f of [`src/${id}.mjs`, `${id}.glb`]) fs.rmSync(path.join(ROOT, 'models', f), { force: true });
      }
      if (before) fs.writeFileSync(manifest, before); else fs.rmSync(manifest, { force: true });
    }
  });

test('model-from-request: the time limit fails a slow drawing and keeps the last good build when a review runs out',
  { skip: !sandboxed && 'node without --permission' }, async () => {
    fs.chmodSync(FAKE_CLAUDE, 0o755);
    const chrome = path.join(ROOT, 'tests', 'fixtures', 'ai', 'fake-chrome.mjs');
    fs.chmodSync(chrome, 0o755);
    const manifest = path.join(ROOT, 'models', 'models.json'), before = fs.existsSync(manifest) ? fs.readFileSync(manifest) : null;
    let mid;
    const run = async (s, text) => until((await (await fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({
      kind: 'model-from-request', runner: 'claude-code', input: { text, photos: [PNG], w: 0.8, d: 0.4, h: 0.5 } }) })).json()).id, undefined, s.base);
    try {
      const t0 = Date.now();
      const s1 = await start(FAKE_CLAUDE, path.join(TMP, 'jobs-limit1'), { HOMEPLOT_MODEL_DEADLINE: '2' });
      const failed = await run(s1, 'zz yavaş fake:slow');
      assert.equal(failed.state, 'failed');
      assert.equal(failed.error, 'model time limit exceeded');
      assert.ok(Date.now() - t0 < 20000);
      const s2 = await start(FAKE_CLAUDE, path.join(TMP, 'jobs-limit2'), { HOMEPLOT_MODEL_DEADLINE: '7', HOMEPLOT_CHROME: chrome });
      const kept = await run(s2, 'zz sınır fake:review fake:reviewslow');
      assert.equal(kept.state, 'done', JSON.stringify(kept));
      mid = kept.result.model;
      assert.match(kept.log.map((l) => l.text ?? l).join('\n'), /review 1 failed, keeping the previous model|review 1 skipped|did not finish|cancelled/);
    } finally {
      if (mid) for (const f of [`src/${mid}.mjs`, `${mid}.glb`]) fs.rmSync(path.join(ROOT, 'models', f), { force: true });
      if (before) fs.writeFileSync(manifest, before); else fs.rmSync(manifest, { force: true });
    }
  });

test('model-from-request (claude-code): two drawings run at once beside a plan job, a rejected source is corrected once',
  { skip: !sandboxed && 'node without --permission' }, async () => {
    fs.chmodSync(FAKE_CLAUDE, 0o755);
    const manifest = path.join(ROOT, 'models', 'models.json'), before = fs.existsSync(manifest) ? fs.readFileSync(manifest) : null;
    const s = await start(FAKE_CLAUDE, path.join(TMP, 'jobs-parallel'));
    const post = async (body) => (await (await fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({ runner: 'claude-code', ...body }) })).json()).id;
    const model = (text) => post({ kind: 'model-from-request', input: { text } });
    const mids = [];
    try {
      const ids = [await model('zz bir fake:sleep2'), await model('zz iki fake:sleep2'), await model('zz üç fake:fixable')];
      const plan = await post({ kind: 'plan-from-image', input: { name: 'zz ai yan', images: [PNG], hint: 'fake:sleep2' } });
      const [a, b, c, p] = await Promise.all([...ids, plan].map((id) => until(id, undefined, s.base)));
      for (const j of [a, b, c]) if (j.result?.model) mids.push(j.result.model);
      for (const j of [a, b, c, p]) assert.equal(j.state, 'done', JSON.stringify(j));
      const overlap = (x, y) => x.started < y.finished && y.started < x.finished;
      assert.ok(overlap(a, b), 'two drawings at once');
      assert.ok(overlap(a, p), 'a plan job does not wait for drawings');
      assert.ok(c.started >= Math.min(a.finished, b.finished), 'the third drawing waits');
      assert.equal(new Set(mids).size, 3); // same meta.name in all: each gets its own id
      const entries = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      for (const m of mids) assert.ok(entries[m], `${m} missing from models.json`);
      assert.equal(c.log.filter((l) => l.includes('output rejected')).length, 1, c.log.join('\n'));
    } finally {
      for (const m of mids) for (const f of [`src/${m}.mjs`, `${m}.glb`]) fs.rmSync(path.join(ROOT, 'models', f), { force: true });
      if (before) fs.writeFileSync(manifest, before); else fs.rmSync(manifest, { force: true });
    }
  });

test('restart: a job that stopped while installing has its half-made project and build folder removed; job ids and folders are private', async () => {
  const jobs = path.join(TMP, 'jobs-restart'), id = '20260101-000000-zzrest', pid = `zz-test-ai-rest-${process.pid}`;
  fs.mkdirSync(path.join(jobs, id), { recursive: true });
  fs.mkdirSync(path.join(ROOT, 'projects', pid), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'projects', pid, 'plan.json'), '{}');
  fs.writeFileSync(path.join(jobs, id, 'job.json'), JSON.stringify({ id, kind: 'plan-from-image', project: null, runner: 'api', state: 'running', created: 1, log: [], pending: { project: pid } }));
  fs.mkdirSync(path.join(jobs, id, 'build', 'out'), { recursive: true }); // a model build the stop interrupted
  fs.writeFileSync(path.join(jobs, id, 'build', 'out', 'model.glb'), 'x'.repeat(1000));
  try {
    const s = await start(path.join(TMP, 'no-such-claude'), jobs);
    const j = await (await fetch(`${s.base}/api/jobs/${id}`)).json();
    assert.equal(j.state, 'failed');
    assert.ok(!fs.existsSync(path.join(jobs, id, 'build')), 'the build folder is removed on restart');
    assert.equal(j.pending, undefined);
    assert.ok(!fs.existsSync(path.join(ROOT, 'projects', pid)));
    const r = await fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({ kind: 'plan-from-image', input: { name: 'zz ai priv', images: [PNG], hint: 'fake:bad-plan' } }) });
    const nid = (await r.json()).id;
    await until(nid, undefined, s.base);
    assert.match(nid, /^\d{8}-\d{6}-[a-z0-9]{6}$/);
    assert.equal(fs.statSync(jobs).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(jobs, nid)).mode & 0o777, 0o700);
  } finally {
    fs.rmSync(path.join(ROOT, 'projects', pid), { recursive: true, force: true });
  }
});

test('codex: the CLI\'s own reason reaches the job error', async () => {
  const s = await start(path.join(TMP, 'no-such-claude'), path.join(TMP, 'jobs-quota'), { HOMEPLOT_CODEX: FAKE_CLAUDE, HOMEPLOT_CONFIG: path.join(TMP, 'config-quota.json') });
  const r = await fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({ kind: 'plan-from-image', runner: 'codex', input: { name: 'zz test quota', images: [PNG], hint: 'fake:quota' } }) });
  const j = await until((await r.json()).id, undefined, s.base);
  assert.equal(j.state, 'failed');
  assert.match(j.error, /Codex CLI failed.*usage limit reached/);
});
test('closing the terminal (SIGHUP) stops the server and the running CLI', async () => {
  const pidFile = path.join(TMP, 'cli.pid');
  const s = await start(path.join(TMP, 'no-such-claude'), path.join(TMP, 'jobs-hup'), { HOMEPLOT_CODEX: FAKE_CLAUDE, HOMEPLOT_CONFIG: path.join(TMP, 'config-hup.json') });
  const server = servers.at(-1);
  await fetch(s.base + '/api/jobs', { method: 'POST', body: JSON.stringify({ kind: 'plan-from-image', runner: 'codex', input: { name: 'zz test hup', images: [PNG], hint: `fake:pid=${pidFile} fake:slow` } }) });
  const gone = (pid) => { try { process.kill(pid, 0); return false; } catch { return true; } };
  const wait = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(ok()); };
  await wait(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8'));
  const pid = +fs.readFileSync(pidFile, 'utf8');
  assert.equal(gone(pid), false);
  server.kill('SIGHUP');
  await wait(() => server.exitCode !== null || server.signalCode !== null);
  await wait(() => gone(pid));
});
