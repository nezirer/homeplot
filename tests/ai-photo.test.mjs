// AI picture of a camera angle (ai/photo.py, src/ai-ui-logic.js): capability, the three ways a picture arrives (fake
// Codex, fake agy, fake API), what lands in the render gallery, and what is refused.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer, ROOT, PYTHON } from './server.mjs';
import { photoRunners, designFacts, errorText, jobResult } from '../src/ai-ui-logic.js';

const FAKE = path.join(ROOT, 'tests', 'fixtures', 'ai', 'fake-image-cli.mjs');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'homeplot-photo-'));
const REF = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 1, 0x90, 2, 0x80, 1, 1, 0x11, 0, 0xff, 0xd9]).toString('base64'); // 640 x 400
const POSE = { mode: 3, pos: [1, 1.6, 2], target: [1, 1.6, 1], fov: 72, zoom: 1 };
const KEY = 'sk-photo-secret';
let s;

before(async () => {
  fs.chmodSync(FAKE, 0o755);
  s = await startServer({ env: { HOMEPLOT_CODEX: FAKE, HOMEPLOT_GEMINI: FAKE, HOMEPLOT_CLAUDE: path.join(TMP, 'none'), CODEX_HOME: path.join(TMP, 'codex'),
    HOME: TMP, HOMEPLOT_AI_FAKE: path.join(ROOT, 'tests', 'fixtures', 'ai'), ANTHROPIC_API_KEY: undefined, OPENAI_API_KEY: undefined, HOMEPLOT_API_KEY: undefined } });
});
after(() => { s.stop(); fs.rmSync(TMP, { recursive: true, force: true }); });

const call = (p, method = 'GET', body, headers) => s.fetch(s.base + p, { method, headers, body: body && JSON.stringify(body) });
const json = async (p) => (await call(p)).json();
const config = async (c) => assert.equal((await call('/api/ai/config', 'PUT', c)).status, 200);
const submit = (input, runner, project = 'ev') => call('/api/jobs', 'POST', { kind: 'photo-from-render', project, input, ...(runner ? { runner } : {}) });
async function run(input, runner) {
  const r = await submit(input, runner);
  assert.equal(r.status, 202, await r.clone().text());
  const { id } = await r.json();
  for (let i = 0; i < 200; i++) {
    const j = await json('/api/jobs/' + id);
    if (!['queued', 'running'].includes(j.state)) return j;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  throw new Error('job did not finish');
}
const gallery = () => json('/projects/ev/renders/');
const input = (wishes = '') => ({ image: REF, pose: POSE, wishes, variant: 'main', facts: { room: 'Salon', items: [{ name: 'Kanepe <x>', color: '#aabbcc', w: 200, d: 90, h: 80 }], evil: 'x' } });

test('capability: CLIs with an image tool and an OpenAI / Gemini API at its own address; never Claude Code', async () => {
  let cap = (await json('/api/ai')).photo;
  assert.deepEqual([cap['claude-code'].available, cap.codex.available, cap.gemini.available, cap.api.available], [false, true, true, false]);
  await config({ provider: 'openai', apiKey: KEY });
  assert.equal((await json('/api/ai')).photo.api.model, 'gpt-image-2.6-sunburst');
  await config({ provider: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', apiKey: KEY });
  assert.equal((await json('/api/ai')).photo.api.model, 'gemini-nano-banana-3');
  for (const c of [{ provider: 'openai', baseUrl: 'https://openrouter.example/api/v1', apiKey: KEY }, { provider: 'anthropic', baseUrl: '', apiKey: KEY }]) {
    await config(c);
    assert.equal((await json('/api/ai')).photo.api.available, false);
    assert.equal((await submit(input(), 'api')).status, 409);
  }
  assert.equal((await submit(input(), 'claude-code')).status, 409);
});

test('codex: the picture and its reference land in the gallery; a project copy keeps both and the AI mark', async () => {
  await config({ runner: 'claude-code' }); // a default that cannot: the server takes the first that can
  const j = await run(input('warm light'));
  assert.equal(j.state, 'done', JSON.stringify(j));
  assert.equal(j.runner, 'codex');
  assert.equal(j.title, 'Salon');
  const list = await gallery(), pic = list.find((r) => r.file === j.result.render), ref = list.find((r) => r.file === pic.cam.ai.ref);
  assert.deepEqual(pic.cam, { ...POSE, ai: { runner: 'codex', model: 'image_gen', ref: ref.file } });
  assert.equal(ref.cam.ref, true);
  assert.deepEqual([pic.w, pic.h, ref.w, ref.h], [512, 320, 640, 400]);
  assert.ok(pic.file.endsWith('.png') && ref.file.endsWith('.jpg') && pic.ts > ref.ts);
  const cards = await json('/projects/ev/renders/?cards');
  assert.deepEqual(cards.map((r) => [r.file, r.ai]), [[pic.file, true]]); // the start screen: no reference, AI badge

  const prompt = fs.readFileSync(path.join(s.home, 'jobs', j.id, 'prompt.txt'), 'utf8');
  assert.match(prompt, /"name": "Kanepe  x"/);
  assert.ok(!prompt.includes('evil') && prompt.includes('Wishes: "warm light"'));

  const plan = await json('/projects/ev/plan.json');
  assert.equal((await call('/projects/kopya/plan.json', 'PUT', { ...plan, name: 'Kopya' }, { 'If-None-Match': '*' })).status, 204);
  assert.equal((await call('/projects/kopya/copy-from/ev', 'POST')).status, 204);
  assert.deepEqual((await json('/projects/kopya/renders/')).map((r) => [r.file, r.cam]), list.map((r) => [r.file, r.cam]));
});

test('gemini: a gallery picture as the reference adds only the new picture; retry works from the job folder', async () => {
  const before = await gallery(), src = before.find((r) => r.cam.ref);
  const j = await run({ source: src.file, wishes: '', variant: 'main', facts: {} }, 'gemini');
  assert.equal(j.state, 'done', JSON.stringify(j));
  const list = await gallery();
  assert.equal(list.length, before.length + 1);
  assert.deepEqual(list[0].cam.ai, { runner: 'gemini', model: 'generate_image', ref: src.file });
  const again = await run({ retryOf: j.id }, 'codex');
  assert.equal(again.state, 'done', JSON.stringify(again));
  assert.equal((await gallery()).length, list.length + 1);
});

test('API: the fake provider picture is saved; the key appears nowhere in the job', async () => {
  await config({ runner: 'api', provider: 'openai', baseUrl: '', apiKey: KEY });
  const j = await run(input());
  assert.equal(j.state, 'done', JSON.stringify(j));
  assert.equal(j.runner, 'api');
  assert.ok(!JSON.stringify(j).includes(KEY));
});

test('no picture, a used-up limit and a linked output fail without touching the gallery; cancel ends a run', async () => {
  const n = (await gallery()).length;
  for (const [wish, why, said] of [['fake:none', /no usable image/, 'reddetti'], ['fake:limit', /usage limit/, 'sınır'], ['fake:link', /no usable image/, 'Görsel gelmedi']]) {
    for (const runner of ['codex', 'gemini']) {
      const j = await run(input(wish), runner);
      assert.equal(j.state, 'failed', wish);
      assert.match(j.error, why);
      assert.ok(errorText(j.error).text.includes(said), errorText(j.error).text);
    }
  }
  const { id } = await (await submit(input('fake:slow'), 'codex')).json();
  await new Promise((ok) => setTimeout(ok, 500));
  assert.equal((await call(`/api/jobs/${id}/cancel`, 'POST')).status, 204);
  assert.equal((await json('/api/jobs/' + id)).state, 'cancelled');
  assert.equal((await gallery()).length, n);
});

test('bad input is refused at submit', async () => {
  for (const bad of [{ image: 'data:image/png;base64,aGVsbG8=' }, { image: 'data:image/jpeg;base64,/9j/2Q==' }, { source: '../plan.json' },
    { source: '1700000000000-main-10x10.jpg' }, { image: REF, wishes: 'x'.repeat(301) }, { image: REF, variant: '../x' }, { retryOf: 'nope' }]) {
    assert.equal((await submit(bad, 'codex')).status, 400, JSON.stringify(bad));
  }
  assert.equal((await submit(input(), 'codex', null)).status, 400);
});

test('provider requests: OpenAI multipart edit and Gemini interactions', () => {
  const code = `
import json, base64
from ai import providers, config
sent = []
def post(url, headers, body):
    sent.append((url, headers, body))
    return {'data': [{'b64_json': base64.b64encode(b'ONE').decode()}]} if 'openai.com' in url else {'steps': [{'type': 'model_output', 'content': [{'type': 'image', 'data': base64.b64encode(b'TWO').decode()}]}]}
providers.post = post
o = providers.image({'provider': 'openai', 'apiKey': 'k1'}, 'openai', 'PROMPT', b'JPEGBYTES', 'image/jpeg', (1600, 1000), 'x')
g = providers.image({'provider': 'openai', 'apiKey': 'k2', 'baseUrl': 'https://generativelanguage.googleapis.com/v1beta/openai'}, 'gemini', 'PROMPT', b'JPEGBYTES', 'image/jpeg', (1600, 900), 'x')
body = sent[0][2]
print(json.dumps({'o': o.decode(), 'g': g.decode(), 'urls': [x[0] for x in sent], 'parts': [b'name="model"' in body, b'gpt-image-2.6-sunburst' in body, b'name="image"; filename="reference.jpeg"' in body, b'JPEGBYTES' in body, b'1536x960' in body], 'key': sent[1][1]['x-goog-api-key'], 'ratio': sent[1][2]['response_format']['aspect_ratio'], 'sizes': [providers.openai_size(390, 844), providers.openai_size(4000, 500)]}))`;
  const r = JSON.parse(execFileSync(PYTHON, ['-c', code], { cwd: ROOT, env: { ...process.env, HOMEPLOT_AI_FAKE: '' } }).toString());
  assert.deepEqual([r.o, r.g, r.key, r.ratio], ['ONE', 'TWO', 'k2', '16:9']);
  assert.deepEqual(r.urls, ['https://api.openai.com/v1/images/edits', 'https://generativelanguage.googleapis.com/v1beta/interactions']);
  assert.deepEqual(r.parts, [true, true, true, true, true]);
  for (const size of r.sizes) {
    const [w, h] = size.split('x').map(Number);
    assert.ok(w % 16 === 0 && h % 16 === 0 && w * h >= 655360 && w / h <= 3 && h / w <= 3, size);
  }
});

test('ui logic: runner choice, design facts, result text', () => {
  const info = (runner, photo) => ({ config: { runner }, photo });
  const both = { codex: { available: true }, gemini: { available: true }, api: { available: false } };
  assert.equal(photoRunners(info('gemini', both)).preferred, 'gemini');
  assert.equal(photoRunners(info('gemini', both)).note, '');
  assert.match(photoRunners(info('claude-code', both)).note, /Claude Code görsel üretemez/);
  assert.match(photoRunners(info(null, {})).note, /API anahtarı ekle/);
  assert.deepEqual(photoRunners(null).runners, []);
  const f = designFacts({ mode: 3, at: [1, 1.6, -1], rooms: [['Salon', 'Meşe', [0, 0, 4, 0, 4, 4, 0, 4]]], catalog: { sofa: { name: 'Kanepe', color: '#111111', w: 2, d: 0.9, h: 0.8 } },
    state: { items: [{ type: 'sofa', x: 2, z: -2 }, { type: 'sofa', x: 9, z: 9 }, { type: 'gone', x: 0, z: 0 }], floors: {} }, night: false, window: 'Deniz', visible: (x) => x < 5 });
  assert.deepEqual([f.room, f.floor, f.items.length, f.items[0].w, f.light], ['Salon', 'Meşe', 1, 200, 'daylight']);
  assert.match(jobResult({ kind: 'photo-from-render', state: 'done', result: { render: 'x' } }).text, /galeri/);
});

