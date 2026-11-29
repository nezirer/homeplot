# File helpers shared by serve.py and ai/jobs.py: one registry of per-key locks (a plan PUT and an AI job that checks
# and writes the same plan.json take the same lock, so neither can slip a write between the other's check and write)
# and an atomic write through a unique temp file in the target's folder.
import os, tempfile, threading, time

_locks, _locks_lock = {}, threading.Lock()
try:
    _UMASK = os.umask(0o022)
    os.umask(_UMASK)
except OSError:
    _UMASK = 0o022


def lock_for(key):
    """The one lock for `key`, e.g. ('project', '<id>') for projects/<id>/ (plan.json, renders)."""
    with _locks_lock:
        return _locks.setdefault(key, threading.Lock())


def project_lock(pid):
    return lock_for(('project', pid))


def write_atomic(final, data):
    """Writes data (bytes, or str as UTF-8) to final via a unique temp file in the same folder, so parallel writers
    never share a temp file and a reader never sees half a file. Windows: os.replace fails while the target is open
    elsewhere, so retry."""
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
        for i in range(20):
            try:
                os.replace(tmp, final)
                return
            except PermissionError:
                if i == 19:
                    raise
                time.sleep(0.05)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
