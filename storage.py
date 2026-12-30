"""One private SQLite store per installation. Callers commit before acknowledging writes."""
import hashlib
import json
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


class Storage:
    def __init__(self, home, root):
        self.projects = Path(root).resolve() / 'projects'
        self.scope = hashlib.sha256(bytes(self.projects.parent)).hexdigest()
        self.folder = Path(home) / 'stores' / self.scope
        self.folder.mkdir(mode=0o700, parents=True, exist_ok=True)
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
                require(isinstance(state[key], list))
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
    if rev == '0':
        return
    if data['designs']:
        save(db, dst, data)
    else:
        db.execute('INSERT INTO projects(id,revision) VALUES(?,?)', (dst, revision()))
    db.execute('INSERT INTO photos SELECT ?,key,path,size,digest,mime FROM photos WHERE project=?', (dst, src))
