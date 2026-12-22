"""Shared by the Codex and Gemini runners: finding and probing the CLI, and running it for one job in its own process group."""
import atexit
import functools
import os
import re
import shutil
import signal
import subprocess
import time

from . import sandbox

_live = set()


def executable(env, name):
    exe = shutil.which(os.environ.get(env) or name)
    return os.path.realpath(exe) if exe else None


@functools.lru_cache(maxsize=16)
def _probe(exe, help_args, flags, keep, minute):  # minute: cache key, so an install or update is noticed
    options = dict(capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=10,
                   stdin=subprocess.DEVNULL, env=sandbox.env(keep))
    try:
        version = re.search(r'\d[\w.+-]*', subprocess.run([exe, '--version'], check=True, **options).stdout)
        helped = subprocess.run([exe, *help_args], check=True, **options)
        return {'available': bool(version) and all(f in helped.stdout + helped.stderr for f in flags),
                'version': version[0] if version else None}
    except (OSError, subprocess.SubprocessError):
        return {'available': False, 'version': None}


def status(exe, help_args, flags, keep):
    return _probe(exe, help_args, flags, keep, int(time.monotonic() // 60)) if exe else {'available': False, 'version': None}


def kill(p):
    try:
        os.killpg(p.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


@atexit.register
def _kill_all():
    for p in list(_live):
        kill(p)


def run(name, args, payload, cwd, keep, cancelled, limit):
    """Runs the CLI with `payload` on stdin. Returns (exit code, stdout, stderr); a cancel or the time limit kills its group."""
    p = subprocess.Popen(args, cwd=cwd, start_new_session=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=subprocess.PIPE, env=sandbox.env(keep), text=True, encoding='utf-8', errors='replace')
    _live.add(p)
    try:
        end = time.monotonic() + limit
        while True:
            if cancelled() or time.monotonic() >= end:
                kill(p)
                p.communicate()
                raise RuntimeError('cancelled' if cancelled() else f'{name} did not finish within the job time limit')
            try:
                out, err = p.communicate(payload, timeout=0.5)
                return p.returncode, out, err
            except subprocess.TimeoutExpired:
                payload = None
    finally:
        _live.discard(p)


def failure(name, login, reason):
    """The job error: what to check, then the CLI's own last words (wrong model, quota, login)."""
    reason = str(reason or '').strip()[-500:]
    return RuntimeError(f'{name} CLI failed; check its installation and run {login}' + (f': {reason}' if reason else ''))
