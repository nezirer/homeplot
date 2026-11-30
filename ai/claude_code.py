# Claude Code runner: the user's own `claude` CLI (their Claude subscription), run headless (`claude -p`).
# It never runs in the repository: jobs.py gives it a throwaway folder holding only the job's inputs and read-only
# references, and the server validates the file it leaves there with its own validators before anything is moved into
# the repository. The CLI is locked down as far as its flags allow (see ARGS); a `claude` without them is refused.
# The prompt goes in on stdin (no command-line length limit).
# HOMEPLOT_CLAUDE overrides the executable (tests: a path that does not exist = runner unavailable).
import atexit, json, os, shutil, subprocess, threading, time

from . import sandbox

_cache = {'t': 0, 'v': None}
_lock = threading.Lock()
_live = set()  # running claude processes: killed when the server exits
TOOLS = ('Read', 'Write', 'Edit', 'Glob', 'Grep')  # no Bash, no web, no MCP: file tools in the work folder only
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
    a = [exe, '-p', '--output-format', 'json', '--restricted', '--tools', ','.join(TOOLS), '--allowedTools', ','.join(TOOLS),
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


def run(prompt, cwd, cancelled, log, limit=1800, started=None):
    """Runs `claude -p` in the folder `cwd` (the job's throwaway work folder) with the prompt on stdin.
    Returns the final result text. Raises RuntimeError on failure. `cancelled()` is polled; a cancel kills the process."""
    exe = executable()
    if not exe:
        raise RuntimeError('Claude Code (the `claude` command) was not found')
    missing, optional = flags()
    if missing:
        raise RuntimeError('this Claude Code is too old to run jobs safely (no ' + ', '.join(missing) + '); update it with `claude update`')
    a = args(exe, optional)
    log('claude -p in a work folder (tools: ' + ', '.join(TOOLS) + '; no Bash, web or MCP)')
    p = subprocess.Popen(a, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=sandbox.claude_env(),
                         text=True, encoding='utf-8', errors='replace')
    _live.add(p)
    try:
        if started:
            started(p)  # lets a cancel kill the process at once
        start, inp = time.time(), prompt
        while True:
            try:
                out, err = p.communicate(inp, timeout=0.5)
                break
            except subprocess.TimeoutExpired:
                inp = None  # stdin was written and closed by the first call
                if cancelled() or time.time() - start > limit:
                    kill(p)
                    p.communicate()
                    if cancelled():
                        raise RuntimeError('cancelled')
                    raise RuntimeError(f'Claude Code did not finish within {limit // 60} minutes')
    finally:
        _live.discard(p)
    try:
        r = json.loads(out)
    except ValueError:
        r = None
    if not isinstance(r, dict):
        tail = (err or out or '').strip()[-500:]
        raise RuntimeError(f'Claude Code exited with code {p.returncode}: {tail}')
    if r.get('total_cost_usd') is not None:
        log(f'Claude Code finished: {r.get("num_turns", "?")} turns, ${r["total_cost_usd"]:.2f} equivalent')
    if r.get('is_error') or p.returncode:
        raise RuntimeError('Claude Code failed: ' + str(r.get('result') or r.get('subtype') or p.returncode)[:500])
    return str(r.get('result') or '')
