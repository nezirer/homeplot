# Where AI-written things run: a minimal environment for every subprocess, Node's permission model for model sources,
# the meta whitelist (same rules as models/meta.mjs) and the id rules shared with projects.js.
#
# The boundary for a model source is the node permission sandbox (sandbox_args): it reads only the three.js package,
# catalog.js, usermodels.js, export.mjs / meta.mjs and the one source file, writes only one temporary folder, and may not
# start processes or workers, load addons or use WASI. The permission model does not cover signals, priorities, host
# information or the network, so the child's trusted code (models/export.mjs lockdown(), run before the source is
# imported) blocks every Node builtin but a short harmless list (no net/http/dns/os/child_process/vm/module/…, via a
# module.registerHooks resolve hook and a wrapped process.getBuiltinModule), replaces process.kill and the other
# process-wide calls with throwing ones, removes fetch / WebSocket, and refuses pipe or socket stdio (so stdout here is
# a file). This parent adds the limits node has none for: a timeout (180 s), the output folder's size (BUILD_MAX, checked
# while it runs, plus RLIMIT_FSIZE per file on POSIX) and a minimal environment. Not covered: CPU and memory use within
# those limits (--max-old-space-size=1024). The regex scan in jobs.py (model_errors) only rejects obvious mistakes
# early; it is NOT a boundary.
import json, os, re, shutil, signal, subprocess, sys, tempfile, threading, time, unicodedata

try:
    import resource
except ImportError:  # Windows: only the periodic size check
    resource = None

RESERVED = re.compile(r'^(con|prn|aux|nul|com[1-9]|lpt[1-9])$')  # Windows device names: never a folder or file name
CATS = ('Salon', 'Hol', 'Yatak odası', 'Mutfak', 'Banyo')
SIZE = (0.01, 6.0)
META_KEYS = ('name', 'cat', 'w', 'd', 'h', 'color', 'wall', 'req', 'light', 'link', 'price', 'brand')
TR = str.maketrans({'ç': 'c', 'ğ': 'g', 'ı': 'i', 'İ': 'i', 'ö': 'o', 'ş': 's', 'ü': 'u', 'Ç': 'c', 'Ğ': 'g', 'Ö': 'o', 'Ş': 's', 'Ü': 'u'})
GLB_MAX = 30 * 1024 * 1024
BUILD_MAX = 64 * 1024 * 1024  # the build folder (source, log, output) may not grow past this (= export.mjs OUT_MAX)

# Environment variables a child may see. Everything else (API keys, tokens, NODE_OPTIONS, …) is dropped.
BASE_ENV = ('PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE')
# `claude` also needs its home (its login lives in ~/.claude or the OS keychain) and the network settings to reach
# Anthropic. CLAUDE_CODE_OAUTH_TOKEN is the subscription login of `claude setup-token`. ANTHROPIC_API_KEY is never
# passed: with it, Claude Code would bill that API key instead of the user's subscription.
CLAUDE_ENV = ('HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'USER', 'USERNAME', 'LOGNAME',
              'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN',
              'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE')


def env(keep=BASE_ENV, environ=None):
    """A minimal environment: only the names in `keep` (case-insensitive on Windows)."""
    src = os.environ if environ is None else environ
    want = {k.upper() for k in keep} if os.name == 'nt' else set(keep)
    return {k: v for k, v in src.items() if (k.upper() if os.name == 'nt' else k) in want}


def claude_env(environ=None):
    return env(BASE_ENV + CLAUDE_ENV, environ)


def reserved(i):
    return bool(RESERVED.match(str(i).lower()))


def slug_base(name):
    """projects.js slug() without the uniqueness step: Turkish letters folded, NFKD with marks dropped, a-z0-9 and -."""
    s = unicodedata.normalize('NFKD', str(name).translate(TR).lower())
    s = ''.join(c for c in s if not unicodedata.category(c).startswith('M'))
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')[:34].rstrip('-')


def slug(name, taken, fallback):
    """Same rule as projects.js slug(); `taken(id)` is asked for every candidate. Windows device names count as taken."""
    base = slug_base(name)
    if len(base) < 2:
        base = fallback
    cid, n = base, 2
    while taken(cid) or reserved(cid):
        cid, n = f'{base}-{n}', n + 1
    return cid


def js_len(s):
    """String length as JavaScript counts it (UTF-16 code units), so limits agree with the Node validators."""
    return len(s.encode('utf-16-le')) // 2


def _num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and v not in (float('inf'), float('-inf'))


def _text(v, mx):
    return isinstance(v, str) and v.strip() != '' and js_len(v) <= mx and not re.search(r'[<>\x00-\x1f\x7f]', v)


def meta_rule_errors(m):
    """The models/meta.mjs whitelist (same messages)."""
    if not isinstance(m, dict):
        return ['meta must be an object']
    e = [f'meta.{k} is not allowed' for k in m if k not in META_KEYS]
    if not _text(m.get('name'), 60):
        e.append('meta.name must be 1-60 characters without < > or control characters')
    if m.get('cat') not in CATS:
        e.append('meta.cat must be one of ' + ', '.join(CATS))
    for k in ('w', 'd', 'h'):
        if not (_num(m.get(k)) and SIZE[0] <= m[k] <= SIZE[1]):
            e.append(f'meta.{k} must be a number of metres from {SIZE[0]:g} to {SIZE[1]:g}')
    if not (isinstance(m.get('color'), str) and re.fullmatch(r'#[0-9a-fA-F]{6}', m['color'])):
        e.append('meta.color must be #rrggbb')
    if 'wall' in m and not isinstance(m['wall'], bool):
        e.append('meta.wall must be true or false')
    if 'req' in m and m['req'] is not None and not (isinstance(m['req'], int) and not isinstance(m['req'], bool) and 1 <= m['req'] <= 1e9):
        e.append('meta.req must be a request id or null')
    if 'light' in m and not isinstance(m['light'], bool):
        lt = m['light']
        if not (isinstance(lt, dict) and set(lt) <= {'kind', 'y'} and lt.get('kind') in ('hang', 'stand')
                and ('y' not in lt or (_num(lt['y']) and 0 <= lt['y'] <= SIZE[1]))):
            e.append("meta.light must be true, false or { kind: 'hang' | 'stand', y?: metres }")
    if 'link' in m and not (isinstance(m['link'], str) and len(m['link']) <= 500 and re.fullmatch(r'https?://[^\s<>"\']+', m['link'])):
        e.append('meta.link must be an http(s) URL')
    if 'price' in m and not (_num(m['price']) and 0 <= m['price'] <= 1e9):
        e.append('meta.price must be a number')
    if 'brand' in m and not _text(m['brand'], 60):
        e.append('meta.brand must be 1-60 characters without < > or control characters')
    return e


def valid_glb(b):
    return 12 <= len(b) <= GLB_MAX and b[:4] == b'glTF' and int.from_bytes(b[4:8], 'little') == 2 and int.from_bytes(b[8:12], 'little') == len(b)


_flags, _flags_lock = {}, threading.Lock()


def permission_flag(node):
    """`--permission` or `--experimental-permission` when this node enforces it (checked by running it once), else None."""
    with _flags_lock:
        if node in _flags:
            return _flags[node]
        found = None
        probe = "process.exit(process.permission && !process.permission.has('child') && !process.permission.has('worker') ? 0 : 3)"
        for flag in ('--permission', '--experimental-permission'):
            try:
                r = subprocess.run([node, flag, '-e', probe], capture_output=True, timeout=30, stdin=subprocess.DEVNULL,
                                   env=env(), cwd=tempfile.gettempdir(), creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            except (OSError, subprocess.SubprocessError):
                continue
            if r.returncode == 0:
                found = flag
                break
        _flags[node] = found
        return found


def sandbox_args(flag, root, src, out):
    """Same list as models/export.mjs sandboxArgs() (real paths: the permission model compares them literally)."""
    root = os.path.realpath(root)
    m = os.path.join(root, 'models')
    read = [os.path.join(m, 'export.mjs'), os.path.join(m, 'meta.mjs'), os.path.join(root, 'catalog.js'), os.path.join(root, 'usermodels.js'),
            os.path.join(root, 'package.json'), os.path.join(root, 'node_modules', 'three'), src]
    return [flag, *(f'--allow-fs-read={p}' for p in read), f'--allow-fs-write={out}', '--max-old-space-size=1024',
            os.path.join(m, 'export.mjs'), '--sandbox', src, out]


def dir_size(d, stop=None):
    """Bytes in the files under d (links not followed); stops counting once past `stop`."""
    n = 0
    for top, dirs, files in os.walk(d):
        for f in files:
            try:
                n += os.lstat(os.path.join(top, f)).st_size
            except OSError:
                pass
            if stop is not None and n > stop:
                return n
    return n


def _limit_file_size():  # POSIX child, before exec: no single file (output or log) past BUILD_MAX (SIGXFSZ kills it)
    resource.setrlimit(resource.RLIMIT_FSIZE, (BUILD_MAX, BUILD_MAX))


def build_model(root, src_text, work, started=None, timeout=180, limit=BUILD_MAX):
    """Builds a model source in the sandbox inside the folder `work` (created, then filled with src.mjs and out/).
    Returns (meta, glb bytes, size [w, d, h], output text, errors). Never writes outside `work`."""
    node = shutil.which('node')
    if not node:
        return None, None, None, '', ['Node.js (`node`) is needed to export a model; install it from nodejs.org']
    flag = permission_flag(node)
    if not flag:
        return None, None, None, '', ['this Node.js has no permission model (`--permission`), and a model source only runs inside it: '
                                      'install Node.js 22 or newer']
    os.makedirs(work, mode=0o700, exist_ok=True)
    work = os.path.realpath(work)
    src, out = os.path.join(work, 'src.mjs'), os.path.join(work, 'out')
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out, mode=0o700)
    with open(src, 'w', encoding='utf-8') as f:
        f.write(src_text)
    log = os.path.join(work, 'build.log')
    with open(log, 'w+b') as lf:
        # stdout is a file, never a pipe: the sandboxed child refuses pipe / socket stdio (export.mjs lockdown)
        p = subprocess.Popen([node, *sandbox_args(flag, root, src, out)], cwd=out, env=env(), stdin=subprocess.DEVNULL,
                             stdout=lf, stderr=subprocess.STDOUT, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
                             preexec_fn=_limit_file_size if resource and os.name != 'nt' else None)
        if started:
            started(p)
        rc, too_big, end = None, False, time.monotonic() + timeout
        while True:  # the size check runs while it builds: a source could otherwise fill the disk before the timeout
            try:
                rc = p.wait(0.2)
                break
            except subprocess.TimeoutExpired:
                pass
            if dir_size(work, limit) > limit:
                too_big = True
            if too_big or time.monotonic() > end:
                p.kill()
                p.wait()
                rc = None
                break
        # node ignores SIGXFSZ: a write past RLIMIT_FSIZE fails with EFBIG, and the file stays at the limit
        too_big = too_big or rc == -getattr(signal, 'SIGXFSZ', -1000) or dir_size(work, limit) >= limit
        lf.seek(0, 2)
        n = lf.tell()
        lf.seek(max(0, n - 4000))
        text = lf.read().decode('utf-8', 'replace').strip()
    if too_big:
        shutil.rmtree(out, ignore_errors=True)
        return None, None, None, text[-1500:], [f'the model build wrote more than {limit // (1024 * 1024)} MB; stopped']
    if rc is None:
        shutil.rmtree(out, ignore_errors=True)
        return None, None, None, text, [f'the model build did not finish within {timeout} s']
    if rc:
        shutil.rmtree(out, ignore_errors=True)
        return None, None, None, text, [('export failed: ' + text[-1500:]) if text else 'export failed']
    try:
        with open(os.path.join(out, 'entry.json'), encoding='utf-8') as f:
            entry = json.load(f)
        with open(os.path.join(out, 'model.glb'), 'rb') as f:
            glb = f.read(GLB_MAX + 1)
    except (OSError, ValueError):
        return None, None, None, text, ['the build wrote no model.glb / entry.json']
    finally:
        shutil.rmtree(out, ignore_errors=True)  # read into memory; the job folder keeps only src.mjs and build.log
    meta = entry.get('meta') if isinstance(entry, dict) else None
    size = entry.get('size') if isinstance(entry, dict) else None
    errs = meta_rule_errors(meta)
    if not valid_glb(glb):
        errs.append('the build did not produce a valid GLB (≤ 30 MB)')
    if not (isinstance(size, list) and len(size) == 3 and all(_num(x) for x in size)):
        errs.append('the build did not report its size')
    errs += [ln for ln in text.split('\n') if ln.startswith('warning:')]
    return meta, glb, size, text, errs


if __name__ == '__main__':  # tests: python3 -m ai.sandbox build <src.mjs> <work>  |  meta <json>  |  slug <name>
    cmd = sys.argv[1]
    if cmd == 'build':
        with open(sys.argv[2], encoding='utf-8') as f:
            meta, glb, size, text, errs = build_model(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), f.read(), sys.argv[3])
        print(json.dumps({'meta': meta, 'size': size, 'glb': len(glb) if glb else 0, 'errors': errs, 'output': text}, ensure_ascii=False))
    elif cmd == 'meta':
        print(json.dumps([meta_rule_errors(m) for m in json.loads(sys.stdin.read())], ensure_ascii=False))
    elif cmd == 'slug':
        print(json.dumps([slug(n, lambda i: False, 'proje') for n in json.loads(sys.stdin.read())], ensure_ascii=False))
