"""One private SQLite store and unified data home per user. Callers commit before acknowledging writes."""
import hashlib
import json
import os
from contextlib import closing, contextmanager
from pathlib import Path
import re
import secrets
import shutil
import sqlite3
import sys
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

PID_RE = re.compile(r'^[a-z0-9-]{2,40}$')
NOTE_RE = re.compile(r'^[A-Za-z0-9_-]{1,80}\.(jpg|md)$')
RENDER_RE = re.compile(r'^[0-9]{10,14}-[a-z0-9]{1,24}-[0-9]{2,5}x[0-9]{2,5}\.(jpg|png|json)$')
MODEL_ID_RE = re.compile(r'^[a-z0-9-]{1,64}$')
BACKUP_RE = re.compile(r'^(daily|manual|safety)-[0-9]{8}-[0-9]{12}-[a-f0-9]{16}$')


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


def _copy_file(src, dst):
    """Copies one regular file if the destination does not exist yet (atomic via a temp file)."""
    if dst.exists() or not src.is_file() or src.is_symlink():
        return False
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.parent / ('.' + dst.name + '.' + secrets.token_hex(6) + '.tmp')
    try:
        shutil.copyfile(src, tmp)
        os.replace(tmp, dst)
    finally:
        if tmp.exists():
            tmp.unlink()
    return True


def _copy_tree_safe(src, dst):
    """Recursively copies regular files (skipping symlinks) into dst without overwriting existing files."""
    if not src.is_dir() or src.is_symlink():
        return
    dst.mkdir(parents=True, exist_ok=True)
    for entry in os.scandir(src):
        if entry.is_symlink():
            continue
        sp, dp = Path(entry.path), dst / entry.name
        if entry.is_dir():
            _copy_tree_safe(sp, dp)
        elif entry.is_file():
            _copy_file(sp, dp)


def _find_legacy_store(home, root):
    """Returns the old per-checkout store folder (<home>/stores/<sha256(root)>) if one exists."""
    def folder_of(path):
        return home / 'stores' / hashlib.sha256(bytes(path)).hexdigest()

    candidates = [folder_of(root)]
    marker = root / '.homeplot-store'
    try:
        before = Path(os.fsdecode(marker.read_bytes()))
        if before.is_absolute() and before != root:
            candidates.append(folder_of(before))
    except (OSError, ValueError):
        pass
    for folder in candidates:
        if (folder / 'homeplot.db').is_file() and not (folder / 'homeplot.db').is_symlink():
            return folder
    return None


def _has_legacy_checkout_data(root):
    """True when an older checkout holds personal projects, notes or AI models outside the sample."""
    projects = root / 'projects'
    if projects.is_dir() and not projects.is_symlink():
        for entry in os.scandir(projects):
            if entry.is_dir() and not entry.is_symlink() and PID_RE.fullmatch(entry.name) \
                    and entry.name != 'ev' and not entry.name.startswith('zz-') \
                    and os.path.isfile(os.path.join(entry.path, 'plan.json')):
                return True
    if (root / 'notlar').is_dir() and not (root / 'notlar').is_symlink():
        return True
    manifest = root / 'models' / 'models.json'
    if manifest.is_file() and not manifest.is_symlink():
        try:
            data = json.loads(manifest.read_text('utf-8-sig'))
            if isinstance(data, dict) and any(isinstance(v, dict) and v.get('ai') is True for v in data.values()):
                return True
        except (OSError, ValueError):
            pass
    return False


def migrate_legacy(home, root):
    """Non-destructive one-time migration from the old split layout (<home>/stores/<hash> + <root>/projects,notlar,jobs,models)
    into the unified <home> data folder. Leaves originals intact; commits homeplot.db last so an interrupted run retries."""
    home, root = Path(home).resolve(), Path(root).resolve()
    db_path = home / 'homeplot.db'
    if db_path.exists() or root == home:
        return False
    legacy = _find_legacy_store(home, root)
    default_home = (Path.home() / '.homeplot').resolve()
    is_default_upgrade = (
        legacy is None
        and home == default_home
        and not os.environ.get('HOMEPLOT_HOME')
        and not os.environ.get('HOMEPLOT_CONFIG')
        and not (home / 'projects' / 'ev' / 'plan.json').exists()
        and _has_legacy_checkout_data(root)
    )
    if legacy is None and not is_default_upgrade:
        return False

    # 1. Copy assets and verified backup folders from the old per-checkout store.
    if legacy is not None:
        for kind in ('photos', 'models'):
            _copy_tree_safe(legacy / 'assets' / kind, home / 'assets' / kind)
        legacy_backups = legacy / 'backups'
        if legacy_backups.is_dir() and not legacy_backups.is_symlink():
            for entry in os.scandir(legacy_backups):
                if entry.is_dir() and not entry.is_symlink() and BACKUP_RE.fullmatch(entry.name):
                    dst = home / 'backups' / entry.name
                    if not dst.exists():
                        _copy_tree_safe(Path(entry.path), dst)

    # 2. Copy projects (plan.json, renders, legacy design-backup.json) from the checkout.
    src_projects = root / 'projects'
    dst_projects = home / 'projects'
    if src_projects.is_dir() and not src_projects.is_symlink():
        for entry in os.scandir(src_projects):
            if not (entry.is_dir() and not entry.is_symlink() and PID_RE.fullmatch(entry.name)):
                continue
            if legacy is None and entry.name.startswith('zz-'):
                continue
            sp = Path(entry.path)
            if not (sp / 'plan.json').is_file() or (sp / 'plan.json').is_symlink():
                continue
            dp = dst_projects / entry.name
            _copy_file(sp / 'plan.json', dp / 'plan.json')
            _copy_file(sp / 'design-backup.json', dp / 'design-backup.json')
            renders = sp / 'renders'
            if renders.is_dir() and not renders.is_symlink():
                for rf in os.scandir(renders):
                    if rf.is_file() and not rf.is_symlink() and RENDER_RE.fullmatch(rf.name):
                        _copy_file(Path(rf.path), dp / 'renders' / rf.name)

    # 3. Copy readable notes mirrors from <root>/notlar/ into <home>/projects/<id>/notlar/.
    src_notes = root / 'notlar'
    if src_notes.is_dir() and not src_notes.is_symlink():
        for entry in os.scandir(src_notes):
            if entry.is_symlink():
                continue
            ep = Path(entry.path)
            if entry.is_file() and NOTE_RE.fullmatch(entry.name):
                _copy_file(ep, dst_projects / 'ev' / 'notlar' / entry.name)
            elif entry.is_dir() and PID_RE.fullmatch(entry.name) and entry.name != 'ev' \
                    and (dst_projects / entry.name / 'plan.json').is_file():
                for nf in os.scandir(ep):
                    if nf.is_file() and not nf.is_symlink() and NOTE_RE.fullmatch(nf.name):
                        _copy_file(Path(nf.path), dst_projects / entry.name / 'notlar' / nf.name)

    # 4. Copy AI jobs folder if no custom jobs dir is set and destination does not exist yet.
    src_jobs = root / 'jobs'
    dst_jobs = home / 'jobs'
    if not os.environ.get('HOMEPLOT_JOBS_DIR') and src_jobs.is_dir() and not src_jobs.is_symlink() and not dst_jobs.exists():
        _copy_tree_safe(src_jobs, dst_jobs)
        try:
            os.chmod(dst_jobs, 0o700)
        except OSError:
            pass

    # 5. Copy AI-generated models (entries with ai: true) from <root>/models/ into <home>/models/.
    src_models = root / 'models'
    src_manifest = src_models / 'models.json'
    if src_manifest.is_file() and not src_manifest.is_symlink():
        try:
            raw = json.loads(src_manifest.read_text('utf-8-sig'))
        except (OSError, ValueError):
            raw = {}
        ai_entries = {
            mid: meta for mid, meta in (raw.items() if isinstance(raw, dict) else [])
            if MODEL_ID_RE.fullmatch(str(mid)) and isinstance(meta, dict) and meta.get('ai') is True
        }
        if ai_entries:
            dst_models = home / 'models'
            dst_manifest = dst_models / 'models.json'
            try:
                existing = json.loads(dst_manifest.read_text('utf-8-sig')) if dst_manifest.is_file() else {}
                if not isinstance(existing, dict):
                    existing = {}
            except (OSError, ValueError):
                existing = {}
            for mid, meta in ai_entries.items():
                _copy_file(src_models / (mid + '.glb'), dst_models / (mid + '.glb'))
                _copy_file(src_models / 'src' / (mid + '.mjs'), dst_models / 'src' / (mid + '.mjs'))
                existing.setdefault(mid, meta)
            dst_models.mkdir(parents=True, exist_ok=True)
            tmp = dst_models / ('.models.json.' + secrets.token_hex(6) + '.tmp')
            try:
                tmp.write_text(json.dumps(existing, indent=2, ensure_ascii=False) + '\n', 'utf-8')
                os.replace(tmp, dst_manifest)
            finally:
                if tmp.exists():
                    tmp.unlink()

    # 6. Copy SQLite database LAST (online backup cleanly merges any WAL frames).
    if legacy is not None:
        tmp_db = home / ('.homeplot.db.' + secrets.token_hex(6) + '.tmp')
        try:
            with closing(sqlite3.connect(legacy / 'homeplot.db', timeout=5)) as src, \
                    closing(sqlite3.connect(tmp_db)) as dst:
                src.backup(dst)
                dst.execute('PRAGMA journal_mode=DELETE')
            os.replace(tmp_db, db_path)
        finally:
            if tmp_db.exists():
                tmp_db.unlink()

    print(f'Migrated legacy Homeplot data into {home}', file=sys.stderr)
    return True


def seed_sample(projects, root):
    """Seeds the built-in sample project ('ev') into <home>/projects/ev/ if it does not exist yet."""
    target = projects / 'ev' / 'plan.json'
    if target.exists():
        return
    src = root / 'projects' / 'ev' / 'plan.json'
    _copy_file(src, target)


class Storage:
    def __init__(self, home, root=None):
        self.home = Path(home).resolve()
        self.root = Path(root).resolve() if root is not None else None
        self.folder = self.home
        self.projects = self.home / 'projects'
        self.models = self.home / 'models'
        self.jobs = self.home / 'jobs'
        self.scope = hashlib.sha256(bytes(self.home)).hexdigest()
        self.home.mkdir(mode=0o700, parents=True, exist_ok=True)
        try:
            os.chmod(self.home, 0o700)
        except OSError:
            pass
        self.projects.mkdir(parents=True, exist_ok=True)
        self.path = self.home / 'homeplot.db'
        if self.root is not None:
            migrate_legacy(self.home, self.root)
            seed_sample(self.projects, self.root)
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
