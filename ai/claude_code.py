# Claude Code runner: the user's own `claude` CLI (their Claude subscription), run headless (`claude -p`).
# It never runs in the repository: jobs.py gives it a throwaway folder holding only the job's inputs and read-only
# references, and the server validates the file it leaves there with its own validators before anything is moved into
# the repository. The CLI is locked down as far as its flags allow (see ARGS); a `claude` without them is refused.
# The prompt goes in on stdin (no command-line length limit).
# HOMEPLOT_CLAUDE overrides the executable (tests: a path that does not exist = runner unavailable).
import atexit, json, os, queue, shutil, subprocess, tempfile, threading, time

from . import config, sandbox, usage
from .files import write_atomic

_cache = {'t': 0, 'v': None}
_lock = threading.Lock()
_live = set()  # running claude processes: killed when the server exits
TOOLS = ('Read', 'Write', 'Edit')  # no Bash, web or MCP; no search tools: the prompt names every file, and each tool costs tokens
# --restricted: no command/code tools, user/project/local settings ignored (a planted .claude/ in the folder does
# nothing), file tools confined to the working directory, bypassPermissions refused.
REQUIRED = ('--restricted', '--tools', '--allowedTools', '--disallowedTools', '--permission-mode', '--strict-mcp-config', '--mcp-config')
OPTIONAL = ('--safe-mode', '--permission-prompts', '--no-session-persistence')  # used when this claude has them


def executable():
    override = os.environ.get('HOMEPLOT_CLAUDE')
    if override:
        return override if os.path.isfile(override) else shutil.which(override)
    return shutil.which('claude')


def _run(exe, *a):
    return subprocess.run([exe, *a], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=15,
                          stdin=subprocess.DEVNULL, env=sandbox.claude_env()).stdout


def status():
    """{ available, version }; `claude --version` (and `--help`, for the flags) is cached for a minute."""
    exe = executable()
    if not exe:
        return {'available': False, 'version': None}
    with _lock:
        if time.time() - _cache['t'] > 60 or _cache.get('exe') != exe:
            try:
                out = _run(exe, '--version').strip()
                v = out.split()[0] if out else None
                helptext = _run(exe, '--help') if v else ''
            except (OSError, subprocess.SubprocessError):
                v, helptext = None, ''
            _cache.update(t=time.time(), v=v, exe=exe, help=helptext)
        return {'available': _cache['v'] is not None, 'version': _cache['v']}


def flags():
    """(missing required flags, optional flags present) of the installed claude."""
    status()
    h = _cache.get('help') or ''
    return [f for f in REQUIRED if f not in h], [f for f in OPTIONAL if f in h]


def args(exe, optional):
    # stream-json (needs --verbose): one event per line, so the job shows what Claude is doing and the usage limit
    a = [exe, '-p', '--output-format', 'stream-json', '--verbose', '--restricted', '--tools', ','.join(TOOLS), '--allowedTools', ','.join(TOOLS),
         '--disallowedTools', 'Bash,WebFetch,WebSearch', '--permission-mode', 'dontAsk',
         '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}']
    if '--safe-mode' in optional:
        a.append('--safe-mode')  # no CLAUDE.md, skills, plugins, hooks, MCP servers
    if '--permission-prompts' in optional:
        a += ['--permission-prompts', 'none']  # anything that would ask is denied
    if '--no-session-persistence' in optional:
        a.append('--no-session-persistence')
    return a


def kill(p):
    """Stops the process."""
    if p.poll() is not None:
        return
    try:
        p.kill()
    except OSError:
        pass


@atexit.register
def _kill_all():
    for p in list(_live):
        kill(p)


def run(prompt, cwd, cancelled, log, limit=1800, started=None, activity=None, model=None):
    """Runs `claude -p` in the folder `cwd` (the job's throwaway work folder) with the prompt on stdin.
    Returns the final result text. Raises RuntimeError on failure. `cancelled()` is polled; a cancel kills the process.
    `activity(tool, target)` hears each tool call (e.g. 'Read', 'photo-1.jpg'); usage limits are kept (last_limit())."""
    exe = executable()
    if not exe:
        raise RuntimeError('Claude Code (the `claude` command) was not found')
    missing, optional = flags()
    if missing:
        raise RuntimeError('this Claude Code is too old to run jobs safely (no ' + ', '.join(missing) + '); update it with `claude update`')
    a = args(exe, optional)
    if model:
        a.extend(('--model', model))
    log('claude -p in a work folder (tools: ' + ', '.join(TOOLS) + '; no Bash, web or MCP)')
    p = subprocess.Popen(a, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=sandbox.claude_env(),
                         text=True, encoding='utf-8', errors='replace')
    _live.add(p)
    lines, err = queue.Queue(), []

    def feed():
        try:
            p.stdin.write(prompt)
            p.stdin.close()
        except (OSError, ValueError):
            pass

    def pump():
        for line in p.stdout:
            lines.put(line)
        lines.put(None)
    for f in (feed, pump, lambda: err.append(p.stderr.read())):
        threading.Thread(target=f, daemon=True).start()
    result, tail = None, []
    try:
        if started:
            started(p)  # lets a cancel kill the process at once
        start = time.time()
        while True:
            try:
                line = lines.get(timeout=0.5)
            except queue.Empty:
                line = ''
            if line is None:
                break
            if line.strip():
                tail = (tail + [line.strip()[-1000:]])[-5:]
                ev = _event(line)
                if ev.get('type') == 'result':
                    result = ev
                elif ev.get('type') == 'rate_limit_event':
                    save_limit(ev.get('rate_limit_info'))
                elif ev.get('type') == 'assistant' and activity:
                    for c in ((ev.get('message') or {}).get('content') or []):
                        if isinstance(c, dict) and c.get('type') == 'tool_use':
                            inp = c.get('input') if isinstance(c.get('input'), dict) else {}
                            target = inp.get('file_path') or inp.get('pattern') or ''
                            activity(str(c.get('name') or '')[:40], os.path.basename(str(target))[:80])
            if cancelled() or time.time() - start > limit:
                kill(p)
                p.wait()
                if cancelled():
                    raise RuntimeError('cancelled')
                raise RuntimeError(f'Claude Code did not finish within {limit // 60} minutes')
        p.wait()
    finally:
        _live.discard(p)
    if cancelled():  # killed from outside (the job's cancel): not a Claude failure
        raise RuntimeError('cancelled')
    r = result
    if not isinstance(r, dict):
        t = ((err[0] if err else '') or '\n'.join(tail)).strip()[-500:]
        raise RuntimeError(f'Claude Code exited with code {p.returncode}: {t}')
    if r.get('total_cost_usd') is not None:
        log(f'Claude Code finished: {r.get("num_turns", "?")} turns, ${r["total_cost_usd"]:.2f} equivalent')
    u = r.get('usage')
    if isinstance(u, dict):
        cached = u.get('cache_read_input_tokens') or 0
        log(usage.tokens((u.get('input_tokens') or 0) + (u.get('cache_creation_input_tokens') or 0) + cached, cached, u.get('output_tokens') or 0))
    if r.get('is_error') or p.returncode:
        raise RuntimeError('Claude Code failed: ' + str(r.get('result') or r.get('subtype') or p.returncode)[:500])
    return str(r.get('result') or '')


def _event(line):
    try:
        ev = json.loads(line)
    except ValueError:
        return {}
    return ev if isinstance(ev, dict) else {}


# ---------- usage limit of the subscription (from the CLI's rate_limit_event) ----------
WINDOWS = ('five_hour', 'seven_day')
LIMIT_STATES = ('allowed', 'allowed_warning', 'rejected')


def limit_path():
    return os.path.join(config.home(), 'claude-limit.json')


def save_limit(info):
    """Keeps only numbers and known words of the CLI's rate_limit_info: { at, status, windows: { five_hour: { used, resetsAt } } }."""
    if not isinstance(info, dict):
        return
    num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and abs(v) < 1e13
    wins = {}
    for k, w in (info.get('unifiedWindows') or {}).items() if isinstance(info.get('unifiedWindows'), dict) else ():
        if k in WINDOWS and isinstance(w, dict):
            wins[k] = {'used': w['utilization'] if num(w.get('utilization')) else None,
                       'resetsAt': int(w['resetsAt']) if num(w.get('resetsAt')) else None,
                       'status': w.get('status') if w.get('status') in LIMIT_STATES else None}
    if not wins and info.get('rateLimitType') in WINDOWS:
        wins[info['rateLimitType']] = {'used': None, 'resetsAt': int(info['resetsAt']) if num(info.get('resetsAt')) else None,
                                       'status': info.get('status') if info.get('status') in LIMIT_STATES else None}
    rec = {'at': int(time.time() * 1000), 'status': info.get('status') if info.get('status') in LIMIT_STATES else None, 'windows': wins}
    try:
        config.make_home(config.home())
        write_atomic(limit_path(), json.dumps(rec))
    except OSError:
        pass


def last_limit():
    """The last usage limit seen (any job or probe), or None."""
    try:
        with open(limit_path(), encoding='utf-8') as f:
            r = json.load(f)
        return r if isinstance(r, dict) else None
    except (OSError, ValueError):
        return None


_probe_lock = threading.Lock()


def probe():
    """A one-word claude run in an empty throwaway folder, only to read the usage limit. Returns last_limit()."""
    with _probe_lock:
        d = os.path.realpath(tempfile.mkdtemp(prefix='homeplot-limit-'))
        try:
            run('Reply with the single word ok. Do not use any tool.', d, lambda: False, lambda s: None, limit=120)
        finally:
            shutil.rmtree(d, ignore_errors=True)
    return last_limit()
