# File helpers shared by serve.py and ai/jobs.py: one registry of per-key locks (a plan PUT and an AI job that checks
# and writes the same plan.json take the same lock, so neither can slip a write between the other's check and write)
# and an atomic write through a unique temp file in the target's folder.
import os, tempfile, threading

_locks, _locks_lock = {}, threading.Lock()
try:
    _UMASK = os.umask(0o022)
    os.umask(_UMASK)
except OSError:
    _UMASK = 0o022


_storage_lock = _before_plan = _stored_ids = None


def configure_storage(lock, before_plan, stored_ids):
    global _storage_lock, _before_plan, _stored_ids
    _storage_lock, _before_plan, _stored_ids = lock, before_plan, stored_ids


def stored_ids():
    """Project ids that hold data in the store, also without a folder: never given to a new project."""
    return _stored_ids() if _stored_ids else []


def lock_for(key):
    """The one lock for `key`, e.g. ('project', '<id>') or ('models', 'catalog')."""
    if _storage_lock and key[0] in ('project', 'models'):
        return _storage_lock  # snapshots and restores span every project and AI model
    with _locks_lock:
        return _locks.setdefault(key, threading.Lock())


def project_lock(pid):
    return lock_for(('project', pid))


def write_atomic(final, data):
    """Writes data (bytes, or str as UTF-8) to final via a unique temp file in the same folder, so parallel writers
    never share a temp file and a reader never sees half a file."""
    if _before_plan and os.path.basename(final) == 'plan.json':
        _before_plan()
    if isinstance(data, str):
        data = data.encode('utf-8')
    folder, name = os.path.split(final)
    fd, tmp = tempfile.mkstemp(prefix='.' + name + '.', suffix='.tmp', dir=folder or '.')
    try:
        with os.fdopen(fd, 'wb') as f:
            f.write(data)
        try:
            os.chmod(tmp, 0o666 & ~_UMASK)  # mkstemp makes it 0600; keep the usual mode
        except OSError:
            pass
        os.replace(tmp, final)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
