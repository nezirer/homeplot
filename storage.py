"""One private SQLite store per installation. Callers commit before acknowledging writes."""
import hashlib
import json
import os
from contextlib import closing, contextmanager
from pathlib import Path
import re
import secrets
import sqlite3
import threading

SCHEMA = """
BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS projects(
 id TEXT PRIMARY KEY, revision TEXT NOT NULL, active TEXT, previous TEXT, migrated INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS variants(
 project TEXT REFERENCES projects ON DELETE CASCADE, id TEXT, name TEXT NOT NULL,
 position INTEGER, design TEXT NOT NULL, PRIMARY KEY(project,id), UNIQUE(project,position));
CREATE TABLE IF NOT EXISTS shared_data(
 project TEXT PRIMARY KEY REFERENCES projects ON DELETE CASCADE, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS photos(
 project TEXT REFERENCES projects ON DELETE CASCADE, key TEXT, path TEXT, size INTEGER,
 digest TEXT, mime TEXT, PRIMARY KEY(project,key));
CREATE TABLE IF NOT EXISTS user_models(
 id TEXT PRIMARY KEY, path TEXT, size INTEGER, digest TEXT, meta TEXT);
CREATE TABLE IF NOT EXISTS migrations(
 project TEXT PRIMARY KEY REFERENCES projects ON DELETE CASCADE, source TEXT,
 counts TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP);
PRAGMA user_version=1;
COMMIT;
"""


class Error(Exception):
    def __init__(self, status, message):
        self.status = status
        super().__init__(message)


def require(ok, message='invalid data', status=400):
    if not ok:
        raise Error(status, message)


def encode(data):
    return json.dumps(data, allow_nan=False, separators=(',', ':'))


def revision():
    return secrets.token_hex(16)


def checkout_store(home, root):
    """The store folder of a checkout, named after its path. The marker file travels with a moved or renamed checkout,
    so its store follows it; a copy (the old path still exists) and a new git worktree (no marker) get their own."""
    def folder_of(path):
        return Path(home) / 'stores' / hashlib.sha256(bytes(path)).hexdigest()

    folder, marker = folder_of(root), root / '.homeplot-store'
    try:
        before = Path(os.fsdecode(marker.read_bytes()))
    except (OSError, ValueError):
        before = None
    known = folder.exists()
    if before and before.is_absolute() and before != root and not known and not before.exists() \
            and folder_of(before).is_dir():
        folder_of(before).rename(folder)
        known = True
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    # A server with another home (tests) must not forget where the real home's store still is.
    if before is None or (known and before != root):
        try:
            marker.write_bytes(bytes(root))
        except OSError:
            pass  # read-only checkout: only a later move is not followed
    return folder


class Storage:
    def __init__(self, home, root):
        self.projects = Path(root).resolve() / 'projects'
        self.folder = checkout_store(home, self.projects.parent)
        self.scope = self.folder.name
        self.path = self.folder / 'homeplot.db'
        self.lock = threading.RLock()
        with closing(self.connect()) as db:
            version = db.execute('PRAGMA user_version').fetchone()[0]
            require(version in (0, 1), 'unsupported storage version', 500)
            db.execute('PRAGMA journal_mode=WAL')
            if not version:
                db.executescript(SCHEMA)

    def connect(self):
        db = sqlite3.connect(self.path, timeout=5)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON')
        return db

    @contextmanager
    def transaction(self, write=False):
        with self.lock, closing(self.connect()) as db, db:
            db.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
            yield db

    def project_ids(self):
        """Projects with stored data, also those whose folder was deleted by hand."""
        with self.transaction() as db:
            return [row[0] for row in db.execute('SELECT id FROM projects ORDER BY id')]

    def missing_assets(self):
        """How many photos and models have lost their file (a cheap check: presence and size, no hashing)."""
        def lost(row):
            path = self.folder / row['path']
            return not path.is_file() or path.stat().st_size != row['size']

        with self.transaction() as db:
            return sum(map(lost, db.execute('SELECT path,size FROM photos UNION SELECT path,size FROM user_models')))


def read(db, pid):
    project = db.execute('SELECT * FROM projects WHERE id=?', (pid,)).fetchone()
    result = {'index': None, 'designs': {}, 'migrated': bool(project and project['migrated'])}
    if project and project['active']:
        index = {'active': project['active'], 'list': []}
        if project['previous']:
            index['prev'] = project['previous']
        for row in db.execute('SELECT * FROM variants WHERE project=? ORDER BY position', (pid,)):
            index['list'].append({'id': row['id'], 'name': row['name']})
            result['designs'][row['id']] = json.loads(row['design'])
        result['designs']['main'].update(json.loads(db.execute(
            'SELECT data FROM shared_data WHERE project=?', (pid,)).fetchone()[0]))
        result['index'] = index
    return result, project['revision'] if project else '0'


def save(db, pid, data):
    require(isinstance(data, dict) and isinstance(data.get('designs'), dict))
    designs = data['designs']
    index = data.get('index')
    if index is None and set(designs) == {'main'}:
        index = {'active': 'main', 'list': [{'id': 'main', 'name': 'Tasarım 1'}]}
    require(isinstance(index, dict) and isinstance(index.get('list'), list))
    entries = index['list']
    require(all(isinstance(v, dict) and isinstance(v.get('id'), str) and
                re.fullmatch('[a-z0-9-]{1,40}', v['id']) and isinstance(v.get('name'), str)
                and 0 < len(v['name']) <= 256 for v in entries))
    ids = {v['id'] for v in entries}
    require(len(ids) == len(entries) and ids == set(designs) and 'main' in ids
            and index.get('active') in ids and index.get('prev') in ids | {None})
    rows, shared = [], {}
    for pos, v in enumerate(entries):
        state = designs[v['id']]
        require(isinstance(state, dict) and isinstance(state.get('items'), list)
                and all(isinstance(item, dict) for item in state['items']))
        state = state.copy()
        for key in ('notes', 'requests'):
            if key in state:
                require(isinstance(state[key], list) and all(isinstance(n, dict) for n in state[key]))
                values = state.pop(key)
                if v['id'] == 'main':
                    shared[key] = values
        rows.append((pid, v['id'], v['name'], pos, encode(state)))
    rev = revision()
    db.execute('INSERT OR IGNORE INTO projects(id,revision) VALUES(?,?)', (pid, rev))
    db.execute('UPDATE projects SET revision=?, active=?, previous=? WHERE id=?',
               (rev, index['active'], index.get('prev'), pid))
    db.execute('DELETE FROM variants WHERE project=?', (pid,))
    db.executemany('INSERT INTO variants VALUES(?,?,?,?,?)', rows)
    db.execute('INSERT OR REPLACE INTO shared_data VALUES(?,?)', (pid, encode(shared)))
    return rev


def copy_project(db, src, dst):
    require(not db.execute('SELECT 1 FROM projects WHERE id=?', (dst,)).fetchone(), 'target has data', 409)
    data, rev = read(db, src)
    if rev == '0' and not db.execute('SELECT 1 FROM photos WHERE project=?', (src,)).fetchone():
        return
    if data['designs']:
        save(db, dst, data)
    else:
        db.execute('INSERT INTO projects(id,revision) VALUES(?,?)', (dst, revision()))
    db.execute('UPDATE projects SET migrated=1 WHERE id=?', (dst,))
    db.execute('INSERT INTO photos SELECT ?,key,path,size,digest,mime FROM photos WHERE project=?', (dst, src))


def stage(store, kind, body):
    from ai.files import write_atomic
    if kind == 'models':
        require(len(body) >= 12 and body.startswith(b'glTF'), 'invalid GLB')
    else:
        require(body.startswith((b'\xff\xd8\xff', b'\x89PNG\r\n\x1a\n')) or
                (body[:4] == b'RIFF' and body[8:12] == b'WEBP'), 'invalid photo')
    digest = hashlib.sha256(body).hexdigest()
    path = store.folder / 'assets' / kind / digest
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        write_atomic(path, body)
    return digest


def attach(store, db, pid, kind, key, digest, meta=None):
    require(isinstance(digest, str) and re.fullmatch('[0-9a-f]{64}', digest) and isinstance(key, str))
    rel = f'assets/{kind}/{digest}'
    path = store.folder / rel
    require(path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == digest, 'missing asset')
    size = path.stat().st_size
    if kind == 'models':
        require(re.fullmatch('u-[a-z0-9]{6}', key) and isinstance(meta, dict) and meta.get('id') == key
                and all(isinstance(meta.get(k), str) and 0 < len(meta[k]) <= 256 for k in ('name', 'cat'))
                and all(isinstance(meta.get(k), (float, int)) and not isinstance(meta.get(k), bool)
                        and .01 <= meta[k] <= 10 for k in ('w', 'd', 'h')))
        old = db.execute('SELECT digest,meta FROM user_models WHERE id=?', (key,)).fetchone()
        require(not old or (old[0] == digest and json.loads(old[1]) == meta), 'model id in use', 409)
        db.execute('INSERT OR IGNORE INTO user_models VALUES(?,?,?,?,?)', (key, rel, size, digest, encode(meta)))
    else:
        require(re.fullmatch('[a-zA-Z0-9_-]{1,128}', key))
        with path.open('rb') as f:
            mime = {b'\xff': 'image/jpeg', b'\x89': 'image/png', b'R': 'image/webp'}[f.read(1)]
        db.execute('INSERT OR IGNORE INTO projects(id,revision) VALUES(?,?)', (pid, '0'))
        db.execute('INSERT OR REPLACE INTO photos VALUES(?,?,?,?,?,?)', (pid, key, rel, size, digest, mime))


def migrate(store, db, pid, data):
    source = data.get('source')
    require(source in ('browser', 'backup', 'server', 'import'))
    if source != 'server' and data.get('designs'):
        save(db, pid, data)
    db.execute('INSERT OR IGNORE INTO projects(id,revision) VALUES(?,?)', (pid, '0'))
    counts = {}
    for kind in ('photos', 'models'):
        entries = data.get(kind, [])
        require(isinstance(entries, list))
        seen = set()
        for entry in entries:
            require(isinstance(entry, dict) and entry.get('key') not in seen)
            key = entry.get('key')
            # Keeping the server's design keeps its photos too (another browser may hold a different sky photo).
            if not (source == 'server' and kind == 'photos' and isinstance(key, str) and db.execute(
                    'SELECT 1 FROM photos WHERE project=? AND key=?', (pid, key)).fetchone()):
                attach(store, db, pid, kind, key, entry.get('digest'), entry.get('meta'))
            seen.add(key)
        counts[kind] = len(seen)
    result, _ = read(db, pid)
    counts.update(designs=len(result['designs']), variants=len((result['index'] or {}).get('list', [])))
    require(data.get('counts') == counts, 'migration counts differ')
    rev = revision()
    db.execute('UPDATE projects SET migrated=1, revision=? WHERE id=?', (rev, pid))
    db.execute('INSERT OR REPLACE INTO migrations(project,source,counts) VALUES(?,?,?)', (pid, source, encode(counts)))
    return rev, counts


def delete_model(store, db, key):
    def unused(items):
        require(not any(item.get('type') == key for item in items), 'model in use', 409)

    for row in db.execute('SELECT design FROM variants'):
        unused(json.loads(row[0])['items'])
    for plan in store.projects.glob('*/plan.json'):
        if re.fullmatch('[a-z0-9-]{2,40}', plan.parent.name):
            unused(json.loads(plan.read_text('utf-8-sig'))['defaultItems'])
    db.execute('DELETE FROM user_models WHERE id=?', (key,))
