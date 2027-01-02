import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'node:http';
import { startServer } from './server.mjs';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const image = 'data:image/png;base64,' + png;
const input = { messages: [{ role: 'user', content: 'Move the table' }], context: { table: 1 }, tools: 'move(id)' };
const env = { HOMEPLOT_CONFIG: undefined, HOMEPLOT_AI_FAKE: undefined, HOMEPLOT_CLAUDE: '/missing',
  HOMEPLOT_GEMINI: '/missing', HOMEPLOT_CODEX: '/missing', HOMEPLOT_API_KEY: undefined,
  ANTHROPIC_API_KEY: undefined, OPENAI_API_KEY: undefined };

test('authenticated chat, model selection and image requests against a loopback fixture', async t => {
  const calls = [];
  let response;
  const mock = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks) });
    res.end(JSON.stringify(response));
  });
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  t.after(() => mock.close());
  const server = await startServer({ env });
  t.after(server.stop);
  const url = server.base + '/api/chat';
  const post = async (body, status = 200, path = '') => {
    const r = await server.fetch(url + path, { method: 'POST', body: JSON.stringify(body) });
    const data = await r.json();
    assert.equal(r.status, status, JSON.stringify(data));
    if (status !== 200) assert.equal(typeof data.error, 'string');
    return data;
  };
  const configure = async (provider, changes = {}) => {
    const r = await server.fetch(server.base + '/api/ai/config', { method: 'PUT', body: JSON.stringify({
      runner: 'api', provider, model: 'configured', apiKey: 'fixture', baseUrl: 'http://127.0.0.1:' + mock.address().port, ...changes,
    }) });
    assert.equal(r.status, 200);
  };
  for (const path of ['', '/image']) {
    assert.equal((await fetch(url + path, { method: 'POST' })).status, 401);
    assert.equal((await server.fetch(url + path, { method: 'POST', headers: { Origin: 'https://bad.invalid' } })).status, 403);
  }
  await post(input, 409);
  assert.equal((await fetch(url + '/scope')).status, 401);
  const readScope = async () => (await (await server.fetch(url + '/scope')).json()).scope;
  await configure('openai');
  const scope = await readScope();
  assert.match(scope, /^[a-f0-9]{64}$/);
  assert.equal(scope, await readScope());
  for (const changes of [{ apiKey: 'rotated' }, { model: 'changed' }, { baseUrl: 'http://127.0.0.1:1' }]) {
    await configure('openai', changes);
    assert.notEqual(await readScope(), scope);
    await post({ ...input, scope }, 409);
    await post({ prompt: 'room', scope }, 409, '/image');
  }
  await configure('openai');
  await post({ ...input, scope, runner: 'codex' }, 409);
  await post({ ...input, scope, model: 'changed' }, 409);
  for (const change of [{ messages: [] }, { messages: [{ role: 'system', content: 'x' }] }, { tools: {} },
    { context: [] }, { model: '--help' }, { image: 'file:///private' }, { image: 'data:image/png;base64,YQ==' }]) {
    await post({ ...input, ...change }, 400);
  }
  await post({ prompt: ' ' }, 400, '/image');
  assert.equal(calls.length, 0);
  const answer = { reply: 'Öneri', actions: [{ type: 'move', id: 1 }] };
  const completion = content => ({ choices: [{ message: { content } }] });
  response = completion('```json\n' + JSON.stringify(answer) + '\n```');
  assert.deepEqual(await post({ ...input, model: 'override', image }), answer);
  const first = JSON.parse(calls[0].body);
  assert.equal(first.model, 'override');
  assert.ok(first.messages[0].content.includes(input.tools));
  assert.ok(first.messages[1].content[0].text.includes('"table": 1'));
  assert.equal(first.messages[1].content[1].image_url.url, image);
  assert.equal(calls[0].headers.authorization, 'Bearer fixture');
  for (const invalid of ['plain text', '{"reply":"x","actions":["run"]}', '{"reply":"x","actions":[{"x":NaN}]}']) {
    response = completion(invalid);
    await post(input, 502);
  }
  assert.equal(JSON.parse(calls[1].body).model, 'configured');
  response = { data: [{ b64_json: png }] };
  assert.deepEqual(await post({ prompt: 'room', scope }, 200, '/image'), { image });
  assert.equal(calls.at(-1).path, '/images/generations');
  assert.equal(JSON.parse(calls.at(-1).body).model, 'gpt-image-1');
  assert.deepEqual(await post({ prompt: 'yeşil', image, model: 'custom' }, 200, '/image'), { image });
  const edit = calls.at(-1);
  assert.equal(edit.path, '/images/edits');
  assert.match(edit.headers['content-type'], /^multipart\/form-data; boundary=/);
  assert.ok(edit.body.includes(Buffer.from(png, 'base64')) && edit.body.includes('yeşil') && edit.body.includes('custom'));
  response = { data: [{ url: 'https://bad.invalid' }] };
  await post({ prompt: 'room' }, 502, '/image');
  await configure('anthropic');
  const count = calls.length;
  await post({ ...input, scope }, 409);
  assert.equal(calls.length, count);
  response = { content: [{ type: 'text', text: JSON.stringify(answer) }] };
  assert.deepEqual(await post({ ...input, image, scope: await readScope() }), answer);
  assert.equal(calls.at(-1).path, '/v1/messages');
  assert.equal(JSON.parse(calls.at(-1).body).messages[0].content[0].source.data, png);
  await post({ prompt: 'room' }, 409, '/image');
});

test('CLI runners receive a validated model and only a temporary attachment', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const exe = path.join(dir, 'runner');
  fs.writeFileSync(exe, `#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
if '--version' in args:
    print('1.0')
elif '--help' in args:
    print('--restricted --tools --allowedTools --disallowedTools --permission-mode --strict-mcp-config --mcp-config')
    print('--ignore-user-config --ignore-rules --strict-config --ephemeral --skip-git-repo-check --json')
    print('--input-format --output-format --mode --sandbox --disable-slash-commands --settings')
else:
    assert 'move(id)' in sys.stdin.read()
    assert os.listdir('.') == ['attachment.png']
    if 'wait' in args:
        import time
        with open(__file__ + '.pid', 'w') as marker:
            marker.write(str(os.getpid()))
        time.sleep(15)
    assert args[args.index('--model') + 1] == 'selected'
    text = json.dumps(dict(reply=os.getcwd(), actions=[]))
    if 'exec' in args:
        assert '--image' in args and 'shell_tool' in args and 'unified_exec' in args
        print(json.dumps(dict(type='item.completed', item=dict(type='agent_message', text=text))))
    elif '--restricted' in args:
        print(json.dumps(dict(type='result', result=text)))
    else:
        assert 'command(*)' in args[args.index('--settings') + 1]
        print(json.dumps(dict(event='result', result=dict(response=text))))
`, { mode: 0o700 });
  const server = await startServer({ env: { ...env, HOMEPLOT_CLAUDE: exe, HOMEPLOT_CODEX: exe, HOMEPLOT_GEMINI: exe } });
  t.after(server.stop);
  for (const runner of ['claude-code', 'codex', 'gemini']) {
    const r = await server.fetch(server.base + '/api/chat', {
      method: 'POST', body: JSON.stringify({ ...input, runner, image, model: 'selected' }),
    });
    const data = await r.json();
    assert.equal(r.status, 200, JSON.stringify(data));
    assert.match(data.reply, /homeplot-chat-/);
    assert.equal(fs.existsSync(data.reply), false);
  }
  const controller = new AbortController();
  const pending = server.fetch(server.base + '/api/chat', { method: 'POST', signal: controller.signal,
    body: JSON.stringify({ ...input, runner: 'codex', model: 'wait', image }) });
  const marker = exe + '.pid';
  for (let i = 0; i < 100 && !fs.existsSync(marker); i++) await delay(50);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  const pid = Number(fs.readFileSync(marker, 'utf8'));
  assert.ok(pid > 0);
  for (let i = 0; i < 60; i++) {
    try { process.kill(pid, 0); } catch (e) { assert.equal(e.code, 'ESRCH'); return; }
    await delay(50);
  }
  assert.fail('CLI process still running after client disconnected');
});
