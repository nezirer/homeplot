import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { restoreProject } from '../src/project-backup.js';
import { startServer, ROOT, PYTHON, authed } from './server.mjs';
import { blankPlan } from '../src/projects.js';
import { memoryStore, saveQueue, sameSnapshot, unpackDesignImport } from '../src/design-storage.js';
import { modelMetadata, readModel } from '../src/usermodels.js';
import { variantStore } from '../src/variants.js';
import { transfer } from '../src/storage-migration.js';

const design = {
  index: { active: 'v2', prev: 'main', list: [{ id: 'main', name: 'İlk' }, { id: 'v2', name: 'İkinci' }] },
  designs: { main: { items: [], notes: [{ text: 'not' }], requests: [{ name: 'lamba' }] }, v2: { items: [{ type: 'u-abc123' }] } },
};
const meta = { id: 'u-abc123', name: 'Işık', cat: 'Oda', w: 1, d: 1, h: 1 };
const jpeg = Buffer.from([255, 216, 255, 1]), glb = Buffer.from('glTFabcdefgh');
const plan = blankPlan('Test', 4, 4);
const project = '/api/projects/zz-a', url = project + '/design', photo = project + '/photos/sky-photo';
const model = '/api/models/' + meta.id;
const json = (data) => JSON.stringify(data);
const etag = (r) => r.headers.get('etag');

async function isolated(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-storage-')), home = path.join(root, '.private');
  let server;
  t.after(() => { server?.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  for (const f of ['ai', 'serve.py', 'storage.py', 'storage_backup.py']) fs.cpSync(path.join(ROOT, f), path.join(root, f), { recursive: true });
  fs.mkdirSync(path.join(root, 'projects'));
  async function restart() {
    if (server) { const exit = once(server.proc, 'exit'); server.stop(); await exit; }
    server = await startServer({ root, env: { HOMEPLOT_HOME: home } });
  }
  await restart();
  const request = (p, method = 'GET', body, match, headers) => server.fetch(server.base + p, {
    method, body: Buffer.isBuffer(body) ? body : json(body), headers: { ...(match && { 'If-Match': match }), ...headers },
  });
  assert.equal((await request('/projects/zz-a/plan.json', 'PUT', plan)).status, 204);
  return { request, folder: home, root, restart, base: server.base };
}

test('authenticated, durable design writes serialize competing tabs and keep the shared fields', async (t) => {
  const { request, restart, base, folder } = await isolated(t);
  for (const p of [url, photo, model, '/api/models', '/api/storage/backup']) assert.equal((await fetch(base + p)).status, 401);
  for (const p of ['/homeplot.db', '/storage.py', '/backups/manifest.json']) assert.ok(!(await request(p)).ok);
  const first = etag(await request(url));
  const writes = await Promise.all([1, 2].map(() => request(url, 'PUT', design, first)));
  assert.deepEqual(writes.map((r) => r.status).sort(), [200, 412]);
  const rev = etag(writes.find((r) => r.ok));
  assert.equal((await request(url, 'PUT', { designs: {} }, rev)).status, 400);
  assert.equal((await request(url, 'PUT', design)).status, 412);
  await restart();
  const response = await request(url), data = await response.json();
  assert.equal(etag(response), rev);
  assert.deepEqual(data.index, design.index);
  assert.deepEqual(data.designs, design.designs);
  const store = memoryStore('ev', data, () => {});
  const variants = variantStore(() => store, 'ev-tasarim-v1');
  assert.deepEqual(variants.read('v2').notes, design.designs.main.notes);
  assert.equal(fs.readdirSync(path.join(folder, 'backups')).length, 1);
});

test('interrupted migration rolls back, retry is idempotent, project copy survives source deletion', async (t) => {
  const { request, folder } = await isolated(t);
  const stage = async (kind, body) => (await (await request('/api/storage/' + kind, 'PUT', body)).json()).digest;
  const digest = await stage('photos', jpeg);
  const body = {
    ...design, source: 'browser', photos: [{ key: 'sky-photo', digest }], models: [{ key: meta.id, meta, digest: await stage('models', glb) }],
    counts: { photos: 1, models: 1, variants: 2, designs: 2 },
  };
  const migrate = (data, tag) => request(project + '/migrate', 'POST', data, tag);
  const tag = etag(await request(url));
  assert.equal((await migrate({ ...body, counts: {} }, tag)).status, 400);
  assert.equal((await request(photo)).status, 404);
  assert.equal((await request(model)).status, 404);
  assert.equal((await request(url)).headers.get('etag'), tag);
  const ok = await migrate(body, tag);
  assert.deepEqual((await ok.json()).counts, body.counts);
  assert.equal((await migrate(body, tag)).status, 412);
  assert.equal((await migrate(body, etag(ok))).status, 200);
  assert.equal((await (await request(url)).json()).migrated, true);
  assert.deepEqual(await (await request('/api/models')).json(), [meta]);
  assert.equal((await request('/projects/zz-b/plan.json', 'PUT', plan)).status, 204);
  assert.equal((await request('/projects/zz-b/copy-from/zz-a', 'POST')).status, 204);
  assert.equal((await request('/projects/zz-a', 'DELETE')).status, 204);
  assert.equal((await request(model, 'DELETE')).status, 409);
  assert.deepEqual((await (await request(url.replace('zz-a', 'zz-b'))).json()).designs, design.designs);
  assert.deepEqual(Buffer.from(await (await request(photo.replace('zz-a', 'zz-b'))).arrayBuffer()), jpeg);
  assert.deepEqual(fs.readdirSync(path.join(folder, 'assets/photos')), [digest]);
});

test('backup restores assets, plans, renders, AI models and design, makes safety copy and rejects damaged backups', async (t) => {
  const { request, folder } = await isolated(t);
  const render = '/projects/zz-a/renders/1700000000000-main-600x400.jpg';
  assert.equal((await request(photo, 'PUT', jpeg)).status, 200);
  assert.equal((await request(model, 'PUT', glb, null, { 'X-Model-Meta': encodeURIComponent(json(meta)) })).status, 200);
  assert.equal((await request(render, 'PUT', jpeg)).status, 204);
  fs.mkdirSync(path.join(folder, 'models', 'src'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'models', 'ai-sofa.glb'), glb);
  fs.writeFileSync(path.join(folder, 'models', 'src', 'ai-sofa.mjs'), 'export const meta = {};\n');
  fs.writeFileSync(path.join(folder, 'models', 'models.json'), json({ 'ai-sofa': { name: 'Koltuk', glb: 'models/ai-sofa.glb', ai: true } }));
  const old = etag(await request(url, 'PUT', design, etag(await request(url))));
  const backup = '/api/storage/backup', { name } = await (await request(backup, 'POST')).json();
  assert.equal((await request('/projects/zz-a', 'DELETE')).status, 204);
  assert.equal((await request(model, 'DELETE')).status, 200);
  fs.rmSync(path.join(folder, 'assets'), { recursive: true });
  fs.rmSync(path.join(folder, 'models'), { recursive: true });
  const restore = () => request('/api/storage/restore', 'POST', { name });
  assert.match((await (await restore()).json()).safety, /^safety-/);
  for (const [p, bytes] of [[photo, jpeg], [render, jpeg], [model, glb], ['/models/ai-sofa.glb', glb]])
    assert.deepEqual(Buffer.from(await (await request(p)).arrayBuffer()), bytes);
  assert.equal((await (await request('/models/models.json')).json())['ai-sofa'].ai, true);
  assert.equal((await request(url, 'PUT', design, old)).status, 412);
  assert.deepEqual((await (await request(url)).json()).designs, design.designs);
  const file = path.join(folder, 'backups', name, render);
  fs.writeFileSync(file, 'damaged');
  assert.equal((await restore()).status, 400);
  fs.unlinkSync(file);
  assert.equal((await restore()).status, 400);
  assert.deepEqual((await (await request(url)).json()).designs, design.designs);
});

test('a portable project imports into the server with its variants, photos and GLB', async (t) => {
  const { base, request } = await isolated(t);
  const nativeFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (p, opts) => nativeFetch(new URL(p, base), authed(opts)));
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
  t.after(() => { if (old) Object.defineProperty(globalThis, 'localStorage', old); else delete globalThis.localStorage; });
  const pack = {
    format: 'homeplot-project-1', ...structuredClone(design), plan, renders: [],
    photos: [['sky-photo', 'data:image/jpeg;base64,' + jpeg.toString('base64')]],
    models: [{ type: meta.id, meta, data: 'data:model/gltf-binary;base64,' + glb.toString('base64') }],
  };
  Object.assign(pack.designs.v2.items[0], { x: 1, z: 2 });
  await restoreProject(pack, 'zz-new', 'New', async (id, data) => {
    assert.equal((await request('/projects/' + id + '/plan.json', 'PUT', data)).status, 204);
  });
  assert.deepEqual((await (await request(url.replace('zz-a', 'zz-new'))).json()).designs, pack.designs);
  assert.deepEqual(Buffer.from(await (await request(photo.replace('zz-a', 'zz-new'))).arrayBuffer()), jpeg);
  assert.deepEqual(Buffer.from(await (await request(model)).arrayBuffer()), glb);
});

test('save queue keeps newer edits during writes and retains recovery after disconnect or conflict', async (t) => {
  const calls = [], states = [];
  let journal, respond;
  t.mock.method(globalThis, 'fetch', (_, options) => {
    calls.push(options);
    return new Promise((resolve) => { respond = resolve; });
  });
  const q = saveQueue(url, '"0"', (entry) => { journal = entry; return true; }, (s) => states.push(s));
  q.change({ n: 1 });
  const first = q.flush();
  q.change({ n: 2 }); await q.flush(); assert.equal(calls.length, 1);
  respond(new Response(null, { headers: { etag: '"1"' } })); await first;
  assert.equal(journal.etag, '"1"'); assert.equal(journal.data.n, 2);
  const second = q.flush(); respond(Promise.reject(new TypeError())); await second;
  assert.equal(states.at(-1), 'offline'); assert.equal(journal.data.n, 2);
  const third = q.flush(); respond(new Response(null, { headers: { etag: '"2"' } })); await third;
  assert.equal(journal, null);
  q.change({ n: 3 });
  const stale = q.flush(); respond(new Response(null, { status: 412 }));
  await new Promise(setImmediate); respond(Response.json({ designs: { main: { n: 'theirs' } } })); await stale;
  assert.equal(journal.data.n, 3); assert.equal(states.at(-1), 'conflict');
});

test('SQLite schema, scope, rollback on disk error and seven daily snapshots', () => {
  execFileSync(PYTHON, ['-c', `
import tempfile, storage, storage_backup, sqlite3
from pathlib import Path
from unittest.mock import patch
with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp)
    s = storage.Storage(tmp / 'home1', tmp / 'app')
    s2 = storage.Storage(tmp / 'home2', tmp / 'app')
    assert s.path != s2.path and s.scope != s2.scope
    # Opening from a different app/checkout folder with the same data home uses the exact same store.
    same = storage.Storage(tmp / 'home1', tmp / 'app-v2')
    assert same.path == s.path and same.scope == s.scope
    with s.transaction() as db:
        for pragma, value in [('user_version',1), ('busy_timeout',5000), ('foreign_keys',1), ('journal_mode','wal')]:
            assert db.execute('pragma ' + pragma).fetchone()[0] == value
    b = storage_backup.Backups(s)
    for i in range(9):
        with patch('storage_backup.datetime') as clock, patch('storage_backup.date') as day:
            d = '2026120' + str(i+1)
            day.today.return_value.strftime.return_value = d
            clock.now.return_value.strftime.return_value = '-' + d + '-000000000000-'
            b.daily()
    assert len(b.names()) == 7
    try:
        with s.transaction(True) as db:
            storage.save(db,'zz',{'designs':{'main':{'items':[]}}})
            raise sqlite3.OperationalError('database or disk is full')
    except sqlite3.OperationalError:
        pass
    with s.transaction() as db:
        assert not storage.read(db,'zz')[0]['designs']
`], { cwd: ROOT });
});

test('orphan disk deletion or damaged live assets never brick writes or backup restore', async (t) => {
  const { request, folder, restart } = await isolated(t);
  assert.equal((await request('/projects/zz-b/plan.json', 'PUT', plan)).status, 204);
  assert.equal((await request(url, 'PUT', design, etag(await request(url)))).status, 200);
  assert.equal((await request(url.replace('zz-a', 'zz-b'), 'PUT', design, etag(await request(url.replace('zz-a', 'zz-b'))))).status, 200);
  assert.equal((await request(photo, 'PUT', jpeg)).status, 200);
  const { name } = await (await request('/api/storage/backup', 'POST')).json();

  // Deleting a project folder manually out-of-band must not block daily backups or saves after restart.
  fs.rmSync(path.join(folder, 'projects', 'zz-b'), { recursive: true, force: true });
  await restart();
  const rev = etag(await request(url));
  assert.equal((await request(url, 'PUT', design, rev)).status, 200);

  // Even if live assets are missing while still referenced in SQLite, restoring a verified backup must succeed.
  fs.rmSync(path.join(folder, 'assets'), { recursive: true, force: true });
  const restored = await request('/api/storage/restore', 'POST', { name });
  assert.equal(restored.status, 200);
  // The safety copy leaves out the lost photo but still holds everything the restore replaces.
  const { safety } = await restored.json();
  assert.match(safety, /^safety-/);
  assert.equal(fs.existsSync(path.join(folder, 'backups', safety, 'projects', 'zz-a', 'plan.json')), true);
  assert.deepEqual(Buffer.from(await (await request(photo)).arrayBuffer()), jpeg);
  assert.equal(fs.existsSync(path.join(folder, 'projects', 'zz-b', 'plan.json')), true);
});

test('lazy user-model loading reads metadata and X-Model-Meta; boolean dimensions are rejected', async (t) => {
  const { base, request } = await isolated(t);
  const nativeFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (p, opts) => nativeFetch(new URL(p, base), authed(opts)));
  assert.equal((await request(model, 'PUT', glb, null, {
    'X-Model-Meta': encodeURIComponent(json({ ...meta, w: true })),
  })).status, 400);
  assert.equal((await request(model, 'PUT', glb, null, { 'X-Model-Meta': encodeURIComponent(json(meta)) })).status, 200);
  const list = await modelMetadata();
  assert.deepEqual(list, [meta]);
  const loaded = await readModel(meta.id);
  assert.deepEqual(loaded.meta, meta);
  assert.deepEqual(Buffer.from(loaded.buf), glb);
});

test('sameSnapshot matches implicit single-main index and unpackDesignImport handles recovery downloads', () => {
  const implicit = { index: null, designs: { main: { items: [{ type: 'a', x: 1 }], notes: [] } } };
  const server = {
    index: { active: 'main', list: [{ id: 'main', name: 'Tasarım 1' }] },
    designs: { main: { notes: [], items: [{ x: 1, type: 'a' }] } },
  };
  assert.equal(sameSnapshot(implicit, server), true);
  assert.equal(sameSnapshot(implicit, { ...server, designs: { main: { items: [] } } }), false);

  const single = unpackDesignImport({ items: [{ type: 'chair' }] });
  assert.deepEqual(single, { state: { items: [{ type: 'chair' }] }, variantName: null });

  const recovered = unpackDesignImport(design);
  assert.equal(recovered.variantName, 'İkinci');
  assert.deepEqual(recovered.state.items, design.designs.v2.items);
  assert.deepEqual(recovered.state.notes, design.designs.main.notes);
  assert.deepEqual(recovered.state.requests, design.designs.main.requests);
  assert.equal(unpackDesignImport({ foo: 'bar' }), null);
});

test('portable project import succeeds even when stale browser localStorage holds old keys for that id', async (t) => {
  const { base, request } = await isolated(t);
  const nativeFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (p, opts) => nativeFetch(new URL(p, base), authed(opts)));
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => '{"items":[]}' } });
  t.after(() => { if (old) Object.defineProperty(globalThis, 'localStorage', old); else delete globalThis.localStorage; });
  const pack = { format: 'homeplot-project-1', ...structuredClone(design), plan, renders: [], photos: [], models: [] };
  Object.assign(pack.designs.v2.items[0], { x: 1, z: 2 });
  await restoreProject(pack, 'zz-stale', 'Stale', async (id, data) => {
    assert.equal((await request('/projects/' + id + '/plan.json', 'PUT', data)).status, 204);
  });
  assert.deepEqual((await (await request(url.replace('zz-a', 'zz-stale'))).json()).designs, pack.designs);
});

test('migration: a stale variant entry is dropped, and keeping the server design keeps its sky photo', async (t) => {
  const { base, request } = await isolated(t);
  const nativeFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (p, opts) => nativeFetch(new URL(p, base), authed(opts)));
  const stale = { index: { active: 'gone', prev: 'main', list: [{ id: 'main', name: 'A' }, { id: 'gone', name: 'B' }] }, designs: { main: { items: [] } } };
  await transfer('zz-a', etag(await request(url)), 'browser', stale, [['sky-photo', jpeg]], []);
  const r = await request(url), server = await r.json();
  assert.deepEqual(server.index, { active: 'main', list: [{ id: 'main', name: 'A' }], prev: 'main' });
  const other = Buffer.from([255, 216, 255, 2]);
  await transfer('zz-a', etag(r), 'server', server, [['sky-photo', other], ['n1', other]], []);
  const bytes = async (key) => Buffer.from(await (await request(project + '/photos/' + key)).arrayBuffer());
  assert.deepEqual(await bytes('sky-photo'), jpeg);
  assert.deepEqual(await bytes('n1'), other);
});

test('upgrading or moving the app folder keeps all data, and legacy stores migrate safely without deleting originals', () => {
  execFileSync(PYTHON, ['-c', `
import hashlib, json, sqlite3, tempfile, storage
from contextlib import closing
from pathlib import Path
with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp).resolve()
    home, old_app, moved_app, new_app = tmp / 'home', tmp / 'app-v1', tmp / 'app-v1-renamed', tmp / 'app-v2'
    # Build a realistic legacy split installation: <home>/stores/<sha256(old_app)> + <old_app>/projects, notlar, jobs, models.
    legacy = home / 'stores' / hashlib.sha256(bytes(old_app)).hexdigest()
    (legacy / 'assets' / 'photos').mkdir(parents=True)
    jpeg = b'\\xff\\xd8\\xff\\xe0test'
    dg = hashlib.sha256(jpeg).hexdigest()
    (legacy / 'assets' / 'photos' / dg).write_bytes(jpeg)
    with closing(sqlite3.connect(legacy / 'homeplot.db')) as db:
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('PRAGMA journal_mode=WAL')
        db.executescript(storage.SCHEMA)
        with db:
            storage.save(db, 'evim', {'designs': {'main': {'items': [{'type': 'chair'}]}}})
            db.execute('INSERT INTO photos VALUES(?,?,?,?,?,?)',
                       ('evim', 'sky-photo', 'assets/photos/' + dg, len(jpeg), dg, 'image/jpeg'))
    (old_app / 'projects' / 'ev').mkdir(parents=True)
    (old_app / 'projects' / 'ev' / 'plan.json').write_text('{"name":"Sample"}', 'utf-8')
    (old_app / 'projects' / 'evim' / 'renders').mkdir(parents=True)
    (old_app / 'projects' / 'evim' / 'plan.json').write_text('{"name":"Evim"}', 'utf-8')
    (old_app / 'projects' / 'evim' / 'renders' / '1700000000000-main-640x480.jpg').write_bytes(jpeg)
    (old_app / 'notlar' / 'evim').mkdir(parents=True)
    (old_app / 'notlar' / 'notlar.md').write_text('# ev notu', 'utf-8')
    (old_app / 'notlar' / 'evim' / 'notlar.md').write_text('# evim notu', 'utf-8')
    (old_app / 'jobs' / '20260101-000000-abcdef').mkdir(parents=True)
    (old_app / 'jobs' / '20260101-000000-abcdef' / 'job.json').write_text('{"id":"20260101-000000-abcdef"}', 'utf-8')
    (old_app / 'models' / 'src').mkdir(parents=True)
    (old_app / 'models' / 'ai-masa.glb').write_bytes(b'glTFabcdefgh')
    (old_app / 'models' / 'src' / 'ai-masa.mjs').write_text('export const meta = {};', 'utf-8')
    (old_app / 'models' / 'builtin.glb').write_bytes(b'glTFbuiltinn')
    (old_app / 'models' / 'models.json').write_text(json.dumps({
        'ai-masa': {'name': 'Masa', 'glb': 'models/ai-masa.glb', 'ai': True},
        'builtin': {'name': 'Built-in', 'glb': 'models/builtin.glb'},
    }), 'utf-8')
    # Even if the checkout was renamed before upgrading, .homeplot-store still locates the legacy store.
    (old_app / '.homeplot-store').write_bytes(bytes(old_app))
    old_app.rename(moved_app)

    s = storage.Storage(home, moved_app)
    assert s.project_ids() == ['evim']
    with s.transaction() as db:
        data, _ = storage.read(db, 'evim')
        assert data['designs']['main']['items'] == [{'type': 'chair'}]
    assert (home / 'assets' / 'photos' / dg).read_bytes() == jpeg
    assert (home / 'projects' / 'evim' / 'plan.json').read_text('utf-8') == '{"name":"Evim"}'
    assert (home / 'projects' / 'evim' / 'renders' / '1700000000000-main-640x480.jpg').read_bytes() == jpeg
    assert (home / 'projects' / 'ev' / 'notlar' / 'notlar.md').read_text('utf-8') == '# ev notu'
    assert (home / 'projects' / 'evim' / 'notlar' / 'notlar.md').read_text('utf-8') == '# evim notu'
    assert (home / 'jobs' / '20260101-000000-abcdef' / 'job.json').is_file()
    migrated_manifest = json.loads((home / 'models' / 'models.json').read_text('utf-8'))
    assert set(migrated_manifest) == {'ai-masa'}
    assert (home / 'models' / 'ai-masa.glb').read_bytes() == b'glTFabcdefgh'
    assert not (home / 'models' / 'builtin.glb').exists()
    # Originals remain untouched as a safety net.
    assert (legacy / 'homeplot.db').is_file()
    assert (moved_app / 'projects' / 'evim' / 'plan.json').is_file()

    # Subsequent edits survive upgrading to a brand-new app folder (new_app) and re-running never overwrites them.
    with s.transaction(True) as db:
        storage.save(db, 'evim', {'designs': {'main': {'items': [{'type': 'sofa'}]}}})
    (new_app / 'projects' / 'ev').mkdir(parents=True)
    (new_app / 'projects' / 'ev' / 'plan.json').write_text('{"name":"Sample v2"}', 'utf-8')
    upgraded = storage.Storage(home, new_app)
    assert upgraded.scope == s.scope and upgraded.project_ids() == ['evim']
    with upgraded.transaction() as db:
        assert storage.read(db, 'evim')[0]['designs']['main']['items'] == [{'type': 'sofa'}]
`], { cwd: ROOT });
});

test('a new project never opens with the design of a hand-deleted folder', async (t) => {
  const { request, folder } = await isolated(t);
  assert.equal((await request(url, 'PUT', design, etag(await request(url)))).status, 200);
  fs.rmSync(path.join(folder, 'projects', 'zz-a'), { recursive: true });
  const create = (id) => request(`/projects/${id}/plan.json`, 'PUT', plan, null, { 'If-None-Match': '*' });
  assert.equal((await create('zz-a')).status, 412);
  assert.deepEqual(await (await request('/api/storage/projects')).json(), ['zz-a']);
  assert.equal((await create('zz-c')).status, 204);
  // putting the folder back brings the design back: nothing was deleted
  assert.equal((await request('/projects/zz-a/plan.json', 'PUT', plan)).status, 204);
  assert.deepEqual((await (await request(url)).json()).designs, design.designs);
  assert.equal((await request('/projects/zz-a', 'DELETE')).status, 204);
  assert.equal((await create('zz-a')).status, 204);
  assert.deepEqual((await (await request(url)).json()).designs, {});
});

test('backups can be deleted by name, and lost files and a failed daily snapshot are reported', async (t) => {
  const { request, folder, base } = await isolated(t);
  const backup = '/api/storage/backup', list = async () => (await request(backup)).json();
  assert.equal((await request(photo, 'PUT', jpeg)).status, 200);
  const { name } = await (await request(backup, 'POST')).json();
  const before = await list();
  assert.ok(before.names.includes(name));
  assert.deepEqual([before.problem, before.missing], [null, 0]);
  assert.equal((await fetch(base + backup + '/' + name, { method: 'DELETE' })).status, 401);
  for (const bad of ['..', '%2e%2e', 'manual-x', name + '/projects']) assert.ok(!(await request(backup + '/' + bad, 'DELETE')).ok, bad);
  assert.ok(fs.existsSync(path.join(folder, 'homeplot.db')));
  assert.equal((await request(backup + '/' + name, 'DELETE')).status, 204);
  assert.equal((await request(backup + '/' + name, 'DELETE')).status, 404);
  assert.deepEqual((await list()).names, before.names.filter((n) => n !== name));
  fs.rmSync(path.join(folder, 'assets', 'photos'), { recursive: true });
  assert.equal((await list()).missing, 1);
  execFileSync(PYTHON, ['-c', `
import tempfile, storage, storage_backup
from unittest.mock import patch
with tempfile.TemporaryDirectory() as root:
    b = storage_backup.Backups(storage.Storage(root, root))
    with patch.object(b, 'create', side_effect=storage.Error(507, 'disk full')) as create:
        b.daily(); b.daily()
        assert create.call_count == 1 and b.problem == 'disk full' and not b.names()
    b.retry = 0
    b.daily()
    assert b.problem is None and len(b.names()) == 1
`], { cwd: ROOT, stdio: 'ignore' });
});

test('an AI plan job skips an id that still has stored data', () => {
  execFileSync(PYTHON, ['-c', `
import tempfile, threading
from types import SimpleNamespace
from ai import files, jobs
with tempfile.TemporaryDirectory() as root:
    files.configure_storage(threading.RLock(), None, lambda: ['yazlik'])
    manager = SimpleNamespace(root=root, dump_plan=lambda plan: '{}')
    assert jobs.Manager.new_project(manager, {}, 'Yazlık') == 'yazlik-2'
`], { cwd: ROOT });
});
