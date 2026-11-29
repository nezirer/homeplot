# Claude Code runner: the user's own `claude` CLI (their Claude subscription), run headless in the repo folder.
# The prompt goes in on stdin (no command-line length limit on Windows); tools are limited to an allow-list.
# HOMEPLOT_CLAUDE overrides the executable (tests: a path that does not exist = runner unavailable).
import json, os, shutil, subprocess, threading, time

_cache = {'t': 0, 'v': None}
_lock = threading.Lock()


def executable():
    override = os.environ.get('HOMEPLOT_CLAUDE')
    if override:
        return override if os.path.isfile(override) else shutil.which(override)
    return shutil.which('claude')


def status():
    """{ available, version }; `claude --version` is cached for a minute."""
    exe = executable()
    if not exe:
        return {'available': False, 'version': None}
    with _lock:
        if time.time() - _cache['t'] > 60 or _cache.get('exe') != exe:
            try:
                out = subprocess.run([exe, '--version'], capture_output=True, text=True, timeout=15,
                                     stdin=subprocess.DEVNULL).stdout.strip()
                v = out.split()[0] if out else None
            except (OSError, subprocess.SubprocessError):
                v = None
            _cache.update(t=time.time(), v=v, exe=exe)
        return {'available': _cache['v'] is not None, 'version': _cache['v']}


def kill(p):
    """Stops the process and its children (on Windows `claude` is a .cmd wrapper around node: kill the tree)."""
    if p.poll() is not None:
        return
    if os.name == 'nt':
        subprocess.run(['taskkill', '/T', '/F', '/PID', str(p.pid)], capture_output=True, stdin=subprocess.DEVNULL,
                       creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    try:
        p.kill()
    except OSError:
        pass


def run(prompt, cwd, allowed, cancelled, log, add_dirs=(), limit=1800, started=None):
    """Runs `claude -p` with the prompt on stdin. Returns the final result text. Raises RuntimeError on failure.
    `cancelled()` is polled; a cancel kills the process."""
    exe = executable()
    if not exe:
        raise RuntimeError('Claude Code (the `claude` command) was not found')
    args = [exe, '-p', '--output-format', 'json', '--allowedTools', ','.join(allowed)]
    for d in add_dirs:
        args += ['--add-dir', d]
    log('claude -p (tools: ' + ', '.join(allowed) + ')')
    flags = getattr(subprocess, 'CREATE_NO_WINDOW', 0)  # Windows: no console window pops up
    p = subprocess.Popen(args, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                         text=True, encoding='utf-8', errors='replace', creationflags=flags)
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
