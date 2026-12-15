"""Run the signed-in Codex CLI with a permission profile scoped to one job."""
import atexit
import functools
import json
import os
import shutil
import signal
import subprocess
import time

from . import sandbox, usage

_live = set()
_FLAGS = ('--ignore-user-config', '--ignore-rules', '--strict-config', '--ephemeral',
          '--skip-git-repo-check', '--json')
_ENV = sandbox.BASE_ENV + ('HOME', 'USER', 'LOGNAME', 'CODEX_HOME',
                          'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy',
                          'SSL_CERT_FILE')


def executable():
    exe = shutil.which(os.environ.get('HOMEPLOT_CODEX') or 'codex')
    return os.path.realpath(exe) if exe else None


@functools.lru_cache(maxsize=8)
def _probe(exe, minute):
    options = dict(capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=10,
                   stdin=subprocess.DEVNULL, env=sandbox.env(_ENV))
    try:
        version = subprocess.run([exe, '--version'], check=True, **options).stdout.strip()
        helptext = subprocess.run([exe, 'exec', '--help'], check=True, **options).stdout
        return {'available': bool(version) and all(flag in helptext for flag in _FLAGS),
                'version': version.removeprefix('codex-cli ') or None}
    except (OSError, subprocess.SubprocessError):
        return {'available': False, 'version': None}


def status():
    exe = executable()
    return _probe(exe, int(time.monotonic() // 60)) if exe else {'available': False, 'version': None}


def args(exe, images, model=None):
    # The Codex filesystem helper executes the CLI binary from within the profile.
    fs = '{":minimal"="read",":workspace_roots"="write",' + json.dumps(exe, ensure_ascii=False) + '="read"}'
    command = [exe, '-a', 'never', 'exec', *_FLAGS, '--disable', 'hooks',
               '-c', 'approval_policy="never"', '-c', 'web_search="disabled"', '-c', 'mcp_servers={}',
               '-c', 'default_permissions="homeplot"', '-c', 'permissions.homeplot.filesystem=' + fs,
               '-c', 'permissions.homeplot.network.enabled=false']
    if model:
        command.extend(('--model', model))
    for name in images:
        command.extend(('--image', name))
    return [*command, '-']


def kill(p):
    try:
        os.killpg(p.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


@atexit.register
def _kill_all():
    for p in list(_live):
        kill(p)


def run(prompt, cwd, cancelled, log, images=(), limit=1800, model=None):
    exe = executable()
    if not exe or not _probe(exe, int(time.monotonic() // 60))['available']:
        raise RuntimeError('Codex CLI is not installed or does not support the required flags')
    log('codex exec in an isolated work folder')
    p = subprocess.Popen(args(exe, images, model), cwd=cwd, start_new_session=True, stdin=subprocess.PIPE,
                         stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=sandbox.env(_ENV),
                         text=True, encoding='utf-8', errors='replace')
    _live.add(p)
    try:
        end = time.monotonic() + limit
        while True:
            if cancelled() or time.monotonic() >= end:
                kill(p)
                p.communicate()
                raise RuntimeError('cancelled' if cancelled() else 'Codex did not finish within the job time limit')
            try:
                out, _ = p.communicate(prompt, timeout=0.5)
                break
            except subprocess.TimeoutExpired:
                prompt = None
    finally:
        _live.discard(p)
    if p.returncode:
        raise RuntimeError('Codex CLI failed; check its installation and run codex login')
    summary = ''
    for line in out.splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue
        limits = usage.codex_limits(event)
        if limits:
            usage.save('codex', limits)
        item = event.get('item', {})
        if event.get('type') == 'item.completed' and item.get('type') == 'agent_message':
            summary = item.get('text', '')
    return summary
