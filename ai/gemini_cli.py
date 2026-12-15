"""Run the signed-in Gemini (Antigravity) CLI with permissions scoped to one job."""
import atexit
import functools
import json
import os
import shutil
import signal
import subprocess
import time

from . import sandbox

_live = set()
_FLAGS = ('--input-format', '--output-format', '--mode', '--sandbox',
          '--disable-slash-commands', '--settings')
_ENV = sandbox.BASE_ENV + ('HOME', 'USER', 'LOGNAME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME',
                           'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'HTTPS_PROXY', 'HTTP_PROXY',
                           'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy',
                           'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS')
_SETTINGS = json.dumps({
    'agentMode': 'accept-edits',
    'allowNonWorkspaceAccess': False,
    'enableTerminalSandbox': True,
    'disableSlashCommands': True,
    'toolPermission': 'request-review',
    'permissions': {
        'deny': ['command(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)', 'mcp(*)'],
    },
}, separators=(',', ':'))


def executable():
    exe = shutil.which(os.environ.get('HOMEPLOT_GEMINI') or 'agy')
    return os.path.realpath(exe) if exe else None


@functools.lru_cache(maxsize=8)
def _probe(exe, minute):
    options = dict(capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=10,
                   stdin=subprocess.DEVNULL, env=sandbox.env(_ENV))
    try:
        version = subprocess.run([exe, '--version'], check=True, **options).stdout.strip()
        help_res = subprocess.run([exe, '--help'], check=True, **options)
        helptext = help_res.stdout + '\n' + help_res.stderr
        ver = version.split()[0] if version else None
        return {'available': bool(ver) and all(flag in helptext for flag in _FLAGS),
                'version': ver}
    except (OSError, subprocess.SubprocessError):
        return {'available': False, 'version': None}


def status():
    exe = executable()
    return _probe(exe, int(time.monotonic() // 60)) if exe else {'available': False, 'version': None}


def args(exe, model=None):
    return [exe, '--input-format', 'stream-json', '--output-format', 'stream-json',
            '--mode', 'accept-edits', '--sandbox', '--disable-slash-commands',
            '--settings', _SETTINGS] + (['--model', model] if model else [])


def kill(p):
    try:
        os.killpg(p.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


@atexit.register
def _kill_all():
    for p in list(_live):
        kill(p)


def run(prompt, cwd, cancelled, log, limit=1800, model=None):
    exe = executable()
    if not exe or not _probe(exe, int(time.monotonic() // 60))['available']:
        raise RuntimeError('Gemini CLI is not installed or does not support the required flags')
    log('agy headless in an isolated work folder (file tools only; no shell, web or MCP)')
    payload = json.dumps({'event': 'user', 'message': {'content': prompt}}, ensure_ascii=False) + '\n'
    p = subprocess.Popen(args(exe, model), cwd=cwd, start_new_session=True, stdin=subprocess.PIPE,
                         stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=sandbox.env(_ENV),
                         text=True, encoding='utf-8', errors='replace')
    _live.add(p)
    try:
        end = time.monotonic() + limit
        while True:
            if cancelled() or time.monotonic() >= end:
                kill(p)
                p.communicate()
                raise RuntimeError('cancelled' if cancelled() else 'Gemini did not finish within the job time limit')
            try:
                out, _ = p.communicate(payload, timeout=0.5)
                break
            except subprocess.TimeoutExpired:
                payload = None
    finally:
        _live.discard(p)
    summary = ''
    err = None
    for line in out.splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if event.get('event') == 'result' and isinstance(event.get('result'), dict):
            res = event['result']
            if res.get('status') and res.get('status') != 'SUCCESS':
                err = res.get('error') or 'Gemini CLI failed; check its installation and run agy login'
            elif isinstance(res.get('response'), str):
                summary = res['response']
    if err:
        raise RuntimeError(err)
    if p.returncode:
        raise RuntimeError('Gemini CLI failed; check its installation and run agy login')
    return summary
