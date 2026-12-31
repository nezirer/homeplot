"""Local snapshots inside the user's data home. Only managed files are restored."""
from contextlib import closing
from datetime import date, datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import sys
import tempfile
import time

from storage import Error, encode, require, revision

NAME = re.compile(r'(daily|manual|safety)-[0-9]{8}-[0-9]{12}-[a-f0-9]{16}')
PROJECT_FILE = re.compile(r'projects/[a-z0-9-]{2,40}/(plan\.json|renders/[0-9]{10,14}-[a-z0-9]{1,24}-[0-9]{2,5}x[0-9]{2,5}\.(jpg|png|json))')
MODEL_FILE = re.compile(r'models/(models\.json|[a-z0-9-]{1,64}\.glb|src/[a-z0-9-]{1,64}\.mjs)')
MIN_FREE_BYTES = 512 * 1024 * 1024
RETRY_SECONDS = 600


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def project_files(store):
    for pattern in ('*/plan.json', '*/renders/*'):
        for path in store.projects.glob(pattern):
            rel = str(path.relative_to(store.folder))
            if PROJECT_FILE.fullmatch(rel):
                require(path.is_file() and path.resolve() == path, 'unsafe project file')
                yield rel, path


def model_files(store):
    if not store.models.is_dir():
        return
    for pattern in ('models.json', '*.glb', 'src/*.mjs'):
        for path in store.models.glob(pattern):
            rel = str(path.relative_to(store.folder))
            if MODEL_FILE.fullmatch(rel):
                require(path.is_file() and path.resolve() == path, 'unsafe model file')
                yield rel, path


def managed_files(store):
    yield from project_files(store)
    yield from model_files(store)


def assets(db):
    for kind, table in [('photos', 'photos'), ('models', 'user_models')]:
        for path, checksum in db.execute(f'SELECT DISTINCT path,digest FROM {table}'):
            require(re.fullmatch('[0-9a-f]{64}', checksum) and path == f'assets/{kind}/{checksum}')
            yield path, checksum


def verify(folder, checksum):
    manifest = folder / 'manifest.json'
    require(manifest.is_file() and not manifest.is_symlink() and digest(manifest)[:16] == checksum)
    files = json.loads(manifest.read_text('utf8'))
    require(isinstance(files, dict) and 'homeplot.db' in files)
    for rel, expected in files.items():
        require(rel == 'homeplot.db' or PROJECT_FILE.fullmatch(rel) or MODEL_FILE.fullmatch(rel) or
                re.fullmatch('assets/(photos|models)/[a-f0-9]{64}', rel))
        path = folder / rel
        require(path.is_file() and path.resolve() == path and digest(path) == expected, 'damaged backup: ' + rel)
    with closing(sqlite3.connect((folder / 'homeplot.db').as_uri() + '?immutable=1', uri=True)) as db:
        require(db.execute('PRAGMA integrity_check').fetchone() == ('ok',) and
                db.execute('PRAGMA user_version').fetchone() == (1,) and
                not db.execute('PRAGMA foreign_key_check').fetchone())
        for rel, expected in assets(db):
            require(files.get(rel) == expected, 'damaged backup: ' + rel)
        for pid, in db.execute('SELECT id FROM projects'):
            require(f'projects/{pid}/plan.json' in files, 'missing plan')
    return files


class Backups:
    def __init__(self, store):
        self.store = store
        self.folder = (store.folder / 'backups').resolve()
        self.folder.mkdir(exist_ok=True)
        self.day = None
        self.problem = None  # why today's automatic snapshot failed; shown in Ayarlar
        self.retry = 0

    def names(self):
        return sorted((p.name for p in self.folder.iterdir() if NAME.fullmatch(p.name)
                       and p.is_dir() and not p.is_symlink()), key=lambda n: n.split('-', 1)[1], reverse=True)

    def daily(self):
        today = date.today().strftime('%Y%m%d')
        if self.day == today:
            return
        with self.store.lock:
            if self.day == today or time.monotonic() < self.retry:
                return
            try:
                if not any(n.startswith('daily-' + today) for n in self.names()):
                    self.create('daily')
                self.day, self.problem = today, None
                for old in [n for n in self.names() if n.startswith('daily-')][7:]:
                    shutil.rmtree(self.folder / old)
            except (Error, OSError, sqlite3.Error) as error:
                # Automatic daily snapshots must never block user edits or deletes.
                self.problem = str(error)
                self.retry = time.monotonic() + RETRY_SECONDS  # a failing copy of everything must not slow down each save
                print('Daily backup skipped:', error, file=sys.stderr)

    def delete(self, name):
        with self.store.lock:
            require(name in self.names(), 'unknown backup', 404)
            shutil.rmtree(self.folder / name)

    def create(self, kind):
        with self.store.lock, tempfile.TemporaryDirectory(dir=self.folder) as tmp:
            folder = Path(tmp)
            managed = list(managed_files(self.store))
            plan_ids = {rel.split('/')[1] for rel, _ in managed if rel.startswith('projects/') and rel.endswith('/plan.json')}
            with closing(self.store.connect()) as src, closing(sqlite3.connect(folder / 'homeplot.db')) as dst:
                src.backup(dst)
                dst.execute('PRAGMA foreign_keys=ON')
                orphans = [pid for pid, in dst.execute('SELECT id FROM projects') if pid not in plan_ids]
                linked = []
                with dst:
                    dst.executemany('DELETE FROM projects WHERE id=?', [(pid,) for pid in orphans])
                    for rel, checksum in list(assets(dst)):
                        path = self.store.folder / rel
                        if path.is_file() and digest(path) == checksum:
                            linked.append(rel)
                            continue
                        # One lost file must not stop every later backup: leave out only its row.
                        print('Backup without damaged asset:', rel, file=sys.stderr)
                        for table in ('photos', 'user_models'):
                            dst.execute(f'DELETE FROM {table} WHERE path=?', (rel,))
                dst.execute('PRAGMA journal_mode=DELETE')
            to_copy = managed + [(r, self.store.folder / r) for r in linked]
            needed = sum(path.stat().st_size for _, path in to_copy)
            require(needed <= shutil.disk_usage(self.folder).free - MIN_FREE_BYTES, 'disk full', 507)
            files = {'homeplot.db': digest(folder / 'homeplot.db')}
            for rel, path in to_copy:
                target = folder / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, target)
                files[rel] = digest(target)
            manifest = folder / 'manifest.json'
            manifest.write_text(encode(files), 'utf8')
            checksum = digest(manifest)[:16]
            verify(folder, checksum)
            name = kind + datetime.now().strftime('-%Y%m%d-%H%M%S%f-') + checksum
            folder.rename(self.folder / name)
            return name

    def restore(self, name):
        with self.store.lock:
            require(isinstance(name, str) and name in self.names(), 'unknown backup')
            folder = self.folder / name
            files = verify(folder, name.split('-')[-1])
            safety = self.create('safety')  # no safety copy, no restore: newer projects/models are kept in safety
            # Everything lives in one data folder (one volume): stage here and roll back file swaps if SQLite fails.
            with tempfile.TemporaryDirectory(dir=self.store.folder) as temp:
                stage = Path(temp)
                current = dict(managed_files(self.store))
                targets = {}
                for rel, expected in files.items():
                    if rel.startswith('assets/'):
                        target = self.store.folder / rel
                        if not target.exists() or digest(target) != expected:
                            target.parent.mkdir(parents=True, exist_ok=True)
                            tmp = stage / 'asset'
                            shutil.copyfile(folder / rel, tmp)
                            os.replace(tmp, target)
                    elif rel.startswith(('projects/', 'models/')):
                        path = self.store.folder / rel
                        require(path.resolve() == path, 'unsafe restore path')
                        targets[rel] = path
                        tmp = stage / 'new' / rel
                        tmp.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copyfile(folder / rel, tmp)
                source = stage / 'restore.db'
                shutil.copyfile(folder / 'homeplot.db', source)
                with closing(sqlite3.connect(source)) as src, closing(self.store.connect()) as dst:
                    # An old tab must never regain its former If-Match after restore.
                    with src:
                        for pid, in list(src.execute('SELECT id FROM projects')):
                            src.execute('UPDATE projects SET revision=? WHERE id=?', (revision(), pid))
                    removed, added = [], []
                    try:
                        for rel, path in current.items():
                            old = stage / 'old' / rel
                            old.parent.mkdir(parents=True, exist_ok=True)
                            path.rename(old)
                            removed.append((old, path))
                        for rel, path in targets.items():
                            path.parent.mkdir(parents=True, exist_ok=True)
                            (stage / 'new' / rel).rename(path)
                            added.append(path)
                        src.backup(dst)
                    except BaseException:
                        for path in added:
                            path.unlink()
                        for old, path in removed:
                            old.rename(path)
                        raise
                stops = {self.store.projects, self.store.models, self.store.folder}
                for rel, path in current.items():
                    if rel in targets:
                        continue
                    parent = path.parent
                    while parent not in stops and parent != parent.parent:
                        try:
                            parent.rmdir()
                        except OSError:
                            break
                        parent = parent.parent
            return safety
