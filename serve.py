# Local dev server: static files with caching off, plus PUT /notlar/<file> (project ev) and PUT /notlar/<id>/<file>
# (any other project) so the app can keep note photos and a readable notes list in notlar/, and the project API:
# GET /__version[?p=<id>] (live reload), GET /__projects, PUT /projects/<id>/plan.json, DELETE /projects/<id> (also its notlar/<id>/),
# POST /projects/<new>/copy-from/<src> (copies the renders of src into new), and the render API:
# GET /projects/<id>/renders (list), PUT /projects/<id>/renders/<ms>-<variant>-<w>x<h>.jpg|png (image, optional X-Cam
# pose header, stored with a .json beside it), DELETE the same path. Run: python3 serve.py [port] [--open]
# Homeplot.command (macOS) starts it with --open: the browser opens on the app, and a second
# start while one is running only opens the browser.
# AI: GET /api/ai, PUT /api/ai/config, POST /api/ai/claude-limit, POST/GET /api/jobs, GET /api/jobs/<id>, POST /api/jobs/<id>/cancel (package ai/).
# Every request must carry Host localhost:<port> or 127.0.0.1:<port> (DNS rebinding), and a PUT/POST/DELETE with an
# Origin header must come from that same origin (no other web page can write plans or start paid jobs).
# Access token: ~/.homeplot/token (env HOMEPLOT_HOME / next to HOMEPLOT_CONFIG; env HOMEPLOT_TOKEN sets it). Every
# /api/* request, every PUT/POST/DELETE and every GET of notlar/ needs it: header X-Homeplot-Token (scripts, agents)
# or the cookie hp_token_<port> that GET /?t=<token> (the launcher's link) sets. Without it: 401, read-only viewing.
# Only an allow-list of paths is served (app code, assets, models, docs, plans and renders): never .git, jobs/, .claude/.
# Responses carry a Content-Security-Policy (inline scripts allowed by their sha256) and X-Frame-Options: DENY.
import sys
import sqlite3
import storage
from storage_backup import Backups
from ai import files as project_files

if sys.version_info < (3, 9):
    sys.exit('Homeplot needs Python 3.9 or newer (this is %d.%d): https://www.python.org/downloads/' % sys.version_info[:2])

import base64, errno, hashlib, hmac, http.server, json, os, re, secrets, shutil, signal, socket, socketserver, tempfile, time
import urllib.parse, urllib.request, webbrowser

from ai import chat, claude_code as ai_claude, config as ai_config, jobs as ai_jobs, photo as ai_photo, sandbox
from ai.files import lock_for, project_lock, write_atomic  # shared with ai/jobs.py: one lock per project for every plan write

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_HOME = os.path.abspath(ai_config.home())
PROJECTS = os.path.join(DATA_HOME, 'projects')
USER_MODELS = os.path.join(DATA_HOME, 'models')
NAME = re.compile(r'^[A-Za-z0-9_-]{1,80}\.(jpg|md)$')
MAX = 15 * 1024 * 1024
PID = re.compile(r'^[a-z0-9-]{2,40}$')
USER_MODEL_FILE = re.compile(r'^(?:[a-z0-9-]{1,64}\.glb|src/[a-z0-9-]{1,64}\.mjs)$')
PLAN_PUT = re.compile(r'^/projects/([a-z0-9-]{2,40})/plan\.json$')
DESIGN_BK = re.compile(r'^/projects/([a-z0-9-]{2,40})/design-backup\.json$')
PLAN_DEL = re.compile(r'^/projects/([a-z0-9-]{2,40})$')
PLAN_MAX = 2 * 1024 * 1024
PLAN_KEYS = {'name': str, 'wallH': (int, float), 'faceWalls': list, 'openings': list, 'rooms': list, 'defaultItems': list}
NOTE_SUB = re.compile(r'^/notlar/([a-z0-9-]{2,40})/([A-Za-z0-9_-]{1,80}\.(?:jpg|md))$')
COPY_FROM = re.compile(r'^/projects/([a-z0-9-]{2,40})/copy-from/([a-z0-9-]{2,40})$')
VERSION = re.compile(r'^/__version(?:\?p=([a-z0-9-]{2,40}))?$')  # an invalid ?p is a 404, not a silent fallback
RENDER_DIR = re.compile(r'^/projects/([a-z0-9-]{2,40})/renders/?$')
RENDER_FILE = re.compile(r'^/projects/([a-z0-9-]{2,40})/renders/((\d{10,14})-([a-z0-9]{1,24})-(\d{2,5})x(\d{2,5})\.(?:jpg|png))$')  # <ms>-<variant>-<w>x<h>
SIGS = {'jpg': b'\xff\xd8\xff', 'png': b'\x89PNG'}
HOME = 'ev'  # the user's own home: never deleted
JOB_PATH = re.compile(r'^/api/jobs/([a-z0-9-]{6,40})$')
JOB_INPUT = re.compile(r'^/api/jobs/([a-z0-9-]{6,40})/input(?:/([1-8]))?$')
REFERENCE_PATH = re.compile(r'^/api/catalog/([a-z0-9-]{1,64})/references(?:/([1-8]))?$')
JOB_CANCEL = re.compile(r'^/api/jobs/([a-z0-9-]{6,40})/cancel$')
JOB_UNDO = re.compile(r'^/api/jobs/([a-z0-9-]{6,40})/undo$')
JOBS_MAX = 40 * 1024 * 1024  # a job body carries up to 4 images of 7 MB as base64
CONFIG_MAX = 64 * 1024
JOBS = None  # ai.jobs.Manager, made in main() (one worker thread per server)
TOKEN = ''  # the access token, set in main()
TOKEN_RE = re.compile(r'^[A-Za-z0-9_-]{16,200}$')
COOKIE_AGE = 400 * 24 * 3600  # browsers cap cookies at 400 days; the token itself never expires
# Served paths: files in the repo root with these extensions, everything under these folders, projects/<id>/plan.json and
# renders, notlar/ (token only). Any path segment starting with '.' (.git, .claude, temp files) is never served.
ROOT_EXT = ('.html', '.js', '.mjs', '.css', '.md', '.json', '.svg', '.png', '.ico', '.txt')
OPEN_DIRS = ('assets', 'models', 'docs', 'src')
PRIVATE = ('/api/', '/notlar/', '/jobs/')  # GET needs the token too
# script-src: the app's modules, three.js etc. from jsDelivr, and each page's inline scripts by hash (see csp()).
CSP = ("default-src 'self'; script-src 'self' https://cdn.jsdelivr.net{hashes}{live}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
       "font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' data: blob:; "
       "connect-src 'self' data: blob: https://cdn.jsdelivr.net{live}; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; "
       "form-action 'self'; frame-ancestors 'none'")
INLINE_SCRIPT = re.compile(rb'<script\b(?![^>]*\bsrc\s*=)[^>]*>(.*?)</script>', re.S | re.I)
_csp_cache = {}


def csp(html_path=None):
    """The CSP header; for an HTML file with the sha256 of each inline <script> (importmap, live reload)."""
    if not html_path:
        return CSP.format(hashes='', live='')
    try:
        st = os.stat(html_path)
    except OSError:
        return CSP.format(hashes='', live='')
    hit = _csp_cache.get(html_path)
    if hit and hit[0] == st.st_mtime_ns:
        return hit[1]
    with open(html_path, 'rb') as f:
        src = f.read()
    hashes = ''.join(f" 'sha256-{base64.b64encode(hashlib.sha256(m).digest()).decode()}'" for m in INLINE_SCRIPT.findall(src))
    # Opt in only for a local development session with a trusted picker.
    live = os.environ.get('HOMEPLOT_DEV_LIVE') == '1' and html_path == os.path.join(ROOT, 'index.html')
    v = CSP.format(hashes=hashes, live=' http://localhost:8400' if live else '')
    _csp_cache[html_path] = (st.st_mtime_ns, v)
    return v


def token_path():
    return os.path.join(ai_config.home(), 'token')


def load_token():
    """env HOMEPLOT_TOKEN, else the token file, made (user-only) on first start."""
    t = os.environ.get('HOMEPLOT_TOKEN')
    if t:
        if not TOKEN_RE.match(t):
            sys.exit('HOMEPLOT_TOKEN must be 16-200 characters of A-Z a-z 0-9 _ -')
        return t
    p = token_path()
    for _ in range(20):
        try:
            with open(p, encoding='utf-8-sig') as f:
                t = f.read().strip()
            if TOKEN_RE.match(t):
                return t
            if t:
                sys.exit(f'{p} does not hold a valid token: delete it and start Homeplot again')
        except FileNotFoundError:
            ai_config.make_home(os.path.dirname(p))
            try:  # O_EXCL: two servers starting at once agree on one token
                fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            except FileExistsError:
                continue
            t = secrets.token_urlsafe(32)
            with os.fdopen(fd, 'w', encoding='utf-8') as f:
                f.write(t + '\n')
            try:
                os.chmod(p, 0o600)
            except OSError:
                pass
            return t
        time.sleep(0.05)  # the other server is still writing it
    sys.exit(f'{p}: cannot read the access token')


def notes_folder(pid=HOME):
    return os.path.join(PROJECTS, pid, 'notlar')


def merged_models_json():
    """Built-in models/models.json overlaid with AI-generated models in <home>/models/models.json."""
    merged = {}
    for folder in (os.path.join(ROOT, 'models'), USER_MODELS):
        path = os.path.join(folder, 'models.json')
        try:
            with open(path, encoding='utf-8-sig') as f:
                data = json.load(f)
            if isinstance(data, dict):
                merged.update(data)
        except (OSError, ValueError):
            pass
    return (json.dumps(merged, indent=2, ensure_ascii=False) + '\n').encode('utf-8')


def resolve_static(path):
    """Maps data-backed static routes (projects/, notlar/, models/) to (fs_path, allowed_root).
    Returns None for normal app files under ROOT, or False for disallowed paths."""
    rel = urllib.parse.unquote(path)
    parts = [x for x in rel.split('/') if x]
    if not parts:
        return None
    if parts[0] == 'projects':
        return os.path.join(PROJECTS, *parts[1:]), os.path.realpath(PROJECTS)
    if parts[0] == 'notlar':
        if len(parts) == 2 and NAME.match(parts[1]):
            folder = notes_folder(HOME)
            return os.path.join(folder, parts[1]), os.path.realpath(folder)
        if len(parts) == 3 and PID.match(parts[1]) and parts[1] != HOME and NAME.match(parts[2]):
            folder = notes_folder(parts[1])
            return os.path.join(folder, parts[2]), os.path.realpath(folder)
        return False
    if parts[0] == 'models' and len(parts) >= 2:
        sub = '/'.join(parts[1:])
        if USER_MODEL_FILE.fullmatch(sub):
            cand = os.path.join(USER_MODELS, *parts[1:])
            if os.path.isfile(cand):
                return cand, os.path.realpath(USER_MODELS)
        return os.path.join(ROOT, 'models', *parts[1:]), os.path.realpath(os.path.join(ROOT, 'models'))
    return None


def static_ok(path):
    """Whether a GET/HEAD path (no query) is in the allow-list of static files."""
    rel = urllib.parse.unquote(path)
    if '\\' in rel or '\0' in rel or ':' in rel:
        return False
    parts = [x for x in rel.split('/') if x]
    if any(x.startswith('.') for x in parts):
        return False
    if not parts:
        return True  # / = index.html
    if len(parts) == 1:
        return parts[0] in OPEN_DIRS or os.path.splitext(parts[0])[1].lower() in ROOT_EXT
    if parts[0] in OPEN_DIRS:
        return True
    if parts[0] == 'tools' and len(parts) == 2 and parts[1].endswith(('.mjs', '.js')):
        return True  # tools/check-plan.mjs: the DXF import checks a plan in the browser before creating it
    if parts[0] == 'notlar':
        return 'private'  # the token is needed (parse_request asks for it; send_head checks again)
    if parts[0] == 'projects' and PID.match(parts[1]):
        if len(parts) == 3 and parts[2] == 'plan.json':
            return True
        if len(parts) == 4 and parts[2] == 'renders':
            n = parts[3]
            return bool(RENDER_FILE.match(f'/projects/{parts[1]}/renders/{n}') or
                        (n.endswith('.json') and RENDER_FILE.match(f'/projects/{parts[1]}/renders/{n[:-5]}.jpg')))
    return False


BAD_NAME = re.compile(r'[<>\x00-\x1f\x7f-\x9f]')  # names end up in the page: no markup, no control characters


def good_name(n):
    return isinstance(n, str) and 0 < sandbox.js_len(n) <= 80 and not BAD_NAME.search(n)


def valid_plan(p):
    return isinstance(p, dict) and all(isinstance(p.get(k), t) and not isinstance(p.get(k), bool) for k, t in PLAN_KEYS.items()) \
        and good_name(p['name']) and 1 <= p['wallH'] <= 10 \
        and all(isinstance(r, list) and r and good_name(r[0]) for r in p['rooms'])


def dump_plan(p):
    """plan.json layout: one top-level key per line, one wall/opening/room/item per line (readable diffs)."""
    j = lambda v: json.dumps(v, ensure_ascii=False)
    val = lambda v: '[\n' + ',\n'.join('    ' + j(r) for r in v) + '\n  ]' if isinstance(v, list) and v and isinstance(v[0], (list, dict, str)) else j(v)
    return '{\n' + ',\n'.join(f'  {j(k)}: {val(v)}' for k, v in p.items()) + '\n}\n'


def plan_etag(body):
    return '"' + hashlib.sha256(body).hexdigest() + '"'


def project_list():
    out = []
    for e in sorted(os.scandir(PROJECTS), key=lambda e: e.name) if os.path.isdir(PROJECTS) else []:
        if not (PID.match(e.name) and e.is_dir()):
            continue
        try:
            with open(os.path.join(e.path, 'plan.json'), encoding='utf-8-sig') as f:  # -sig: Notepad's BOM
                out.append({'id': e.name, 'name': str(json.load(f).get('name') or e.name)})
        except (OSError, ValueError, AttributeError):
            continue
    return out


def has_plan(pid):
    return os.path.isfile(os.path.join(PROJECTS, pid, 'plan.json'))


def copy_renders(src, dst):
    """Copies src's renders (images + camera sidecars) into dst's empty renders/. Returns an HTTP status."""
    if dst == HOME:
        return 403  # a copy target is always a new project
    if src == dst:
        return 400
    a, b = sorted((src, dst))  # both project locks, always in the same order
    with project_lock(a), project_lock(b):
        with STORE.transaction(True) as db:
            storage.copy_project(db, src, dst)
            code = _copy_renders(src, dst)
            if code != 204:
                db.rollback()
            return code


def _copy_renders(src, dst):
    if not has_plan(src) or not has_plan(dst):
        return 404
    sdir, ddir = os.path.join(PROJECTS, src, 'renders'), os.path.join(PROJECTS, dst, 'renders')
    if os.path.lexists(ddir) and (not os.path.isdir(ddir) or os.path.islink(ddir) or os.listdir(ddir)):
        return 409  # never overwrite or merge into renders the target already has
    files = []
    for r in render_list(src):
        for name in (r['file'], r['file'].rsplit('.', 1)[0] + '.json'):
            p = os.path.join(sdir, name)
            if os.path.isfile(p) and not os.path.islink(p):
                files.append((name, p))
    if not files:
        return 204
    if sum(os.path.getsize(p) for _, p in files) > shutil.disk_usage(PROJECTS).free - 512 * 1024 * 1024:
        return 507  # keep 512 MB of disk free
    tmp = tempfile.mkdtemp(prefix='.renders.', dir=os.path.join(PROJECTS, dst))  # one per copy
    try:
        for name, p in files:
            shutil.copyfile(p, os.path.join(tmp, name))
        if os.path.isdir(ddir):
            os.rmdir(ddir)  # empty (checked above)
        os.replace(tmp, ddir)  # all or nothing: a failed copy leaves no half gallery
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return 204


def cam_path(pid, name):
    return os.path.join(PROJECTS, pid, 'renders', name.rsplit('.', 1)[0] + '.json')


def render_list(pid, cards=False):
    """Renders of one project, newest first. Metadata lives in the file name."""
    out = []
    for e in os.scandir(os.path.join(PROJECTS, pid, 'renders')) if os.path.isdir(os.path.join(PROJECTS, pid, 'renders')) else []:
        m = RENDER_FILE.match(f'/projects/{pid}/renders/{e.name}')
        if m:
            r = {'file': e.name, 'ts': int(m[3]), 'variant': m[4], 'w': int(m[5]), 'h': int(m[6])}
            out.append(r)
    out.sort(key=lambda r: -r['ts'])
    for r in out:
        try:
            with open(cam_path(pid, r['file']), encoding='utf-8-sig') as f:
                cam = json.load(f)
            if isinstance(cam, dict):
                preview = cam.pop('_preview', None)
                if cards:
                    if isinstance(preview, str) and preview.startswith('data:image/jpeg;base64,'):
                        r['preview'] = preview
                else:
                    r['cam'] = cam
                if cards:  # the start screen: badge AI pictures, and a reference taken only for one is not a render
                    r.update({k: True for k in ('ai', 'ref') if cam.get(k)})
        except (OSError, ValueError):
            pass
    return [r for r in out if not r.get('ref')]  # `ref` is set in cards mode only; other callers see every file


DESIGN = re.compile(r'/api/projects/([a-z0-9-]{2,40})/(design|migrate)')


def storage_routes(handler):
    def dispatch(self):
        path = self.path.partition('?')[0]
        try:
            if self.command == 'GET' and path == '/api/storage/projects':
                return self.send_json(200, STORE.project_ids())
            if self.command == 'DELETE' and path.startswith('/api/storage/backup/'):
                BACKUPS.delete(path.split('/')[-1])
                self.send_response(204)
                return self.end_headers()
            if path in ('/api/storage/backup', '/api/storage/restore'):
                if self.command == 'GET' and path.endswith('/backup'):
                    return self.send_json(200, {'names': BACKUPS.names(), 'problem': BACKUPS.problem,
                                                'missing': STORE.missing_assets()})
                storage.require(self.command == 'POST', 'bad method', 405)
                if path.endswith('/backup'):
                    return self.send_json(200, {'name': BACKUPS.create('manual')})
                data = self.read_json(1024)
                if data is None:
                    return
                storage.require(isinstance(data, dict))
                return self.send_json(200, {'safety': BACKUPS.restore(data.get('name'))})
            if self.command in ('PUT', 'POST', 'DELETE') and (
                    path.startswith(('/projects/', '/api/projects/', '/api/models/'))):
                BACKUPS.daily()
            if self.command == 'PUT' and path in ('/api/storage/photos', '/api/storage/models'):
                return self.stage_asset(path.split('/')[-1])
            asset = re.fullmatch(r'/api/(?:projects/([a-z0-9-]{2,40})/photos|models)(?:/([a-zA-Z0-9_-]{1,128}))?', path)
            if asset:
                return self.asset(*asset.groups())
            match = DESIGN.fullmatch(path)
            if match:
                return self.design(*match.groups())
            return handler(self)
        except storage.Error as error:
            return self.send_error(error.status, str(error))
        except (ValueError, RecursionError):
            return self.send_error(400, 'invalid storage data')
        except (sqlite3.Error, OSError) as error:
            print('Storage error:', error, file=sys.stderr)
            return self.send_error(507 if getattr(error, 'errno', None) == errno.ENOSPC or
                                   'disk is full' in str(error) else 500, 'storage unavailable')
    return dispatch


class Handler(http.server.SimpleHTTPRequestHandler):
    # Fixed types, not the OS's guesses (mimetypes reads system files that may map .js or .mjs to something else, and ES
    # modules then refuse to load).
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.mjs': 'text/javascript',
                      '.json': 'application/json', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml',
                      '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream', '.webp': 'image/webp', '.md': 'text/markdown; charset=utf-8'}

    def __init__(self, *a, **k):
        self.csp = None
        self._mapped_path = None
        super().__init__(*a, directory=ROOT, **k)

    def translate_path(self, path):
        if self._mapped_path is not None:
            return self._mapped_path
        return super().translate_path(path)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy', self.csp or csp())
        super().end_headers()

    def cookie_name(self):
        return f'hp_token_{self.server.server_address[1]}'  # cookies ignore the port: one per server

    def authed(self):
        """The request carries the token (X-Homeplot-Token header or the hp_token_<port> cookie)."""
        got = [self.headers.get('X-Homeplot-Token') or '']
        for part in (self.headers.get('Cookie') or '').split(';'):
            k, _, v = part.strip().partition('=')
            if k == self.cookie_name():
                got.append(v.strip().strip('"'))
        return any(t and hmac.compare_digest(t.encode(), TOKEN.encode()) for t in got)

    def send_head(self):
        """Static files: only the allow-list; HTML gets its CSP with the hashes of its inline scripts."""
        self._mapped_path = None
        path = self.path.split('?', 1)[0].split('#', 1)[0]
        ok = static_ok(path)
        if not ok:
            self.send_error(404, 'File not found')
            return None
        if ok == 'private' and not self.authed():
            self.send_error(401, 'not connected')
            return None
        mapped = resolve_static(path)
        if mapped is False:
            self.send_error(404, 'File not found')
            return None
        if mapped is not None:
            fs, allowed = mapped
            real = os.path.realpath(fs)
            if not real.startswith(allowed + os.sep):
                self.send_error(404, 'File not found')  # a symlink out of the allowed data folder
                return None
            self._mapped_path = fs
        else:
            fs = super().translate_path(self.path)
            real, root = os.path.realpath(fs), os.path.realpath(ROOT)
            private = os.path.realpath(STORE.folder)
            if real == private or real.startswith(private + os.sep) or (real != root and not real.startswith(root + os.sep)):
                self.send_error(404, 'File not found')  # a symlink out of the folder
                return None
        page = os.path.join(fs, 'index.html') if os.path.isdir(fs) else fs
        if page.endswith('.html') and os.path.isfile(page):
            self.csp = csp(page)
        try:
            return super().send_head()
        finally:
            self._mapped_path = None

    def list_directory(self, path):
        self.send_error(404, 'File not found')  # no folder listings
        return None

    def send_error(self, code, message=None, explain=None):
        """API errors as JSON { error } so the app can show the reason; everything else keeps the default HTML page."""
        if not (self.path or '').startswith('/api/') or code < 400:
            return super().send_error(code, message, explain)
        self.close_connection = True
        body = json.dumps({'error': message or self.responses.get(code, ('',))[0]}, ensure_ascii=False).encode()
        self.send_response(code)  # reason phrase stays ASCII; the message goes in the body
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Connection', 'close')
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def send_body(self, code, body, ctype='text/plain', etag=None, headers=None):
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        if etag is not None:
            self.send_header('ETag', etag)
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def do_HEAD(self):
        path = self.path.split('?', 1)[0]
        if path == '/models/models.json':
            return self.send_body(200, merged_models_json(), 'application/json')
        m = PLAN_PUT.match(path)
        if m:
            try:
                with open(os.path.join(PROJECTS, m[1], 'plan.json'), 'rb') as f:
                    body = f.read()
            except OSError:
                return self.send_error(404, 'no such plan')
            return self.send_body(200, body, 'application/json', plan_etag(body))
        super().do_HEAD()

    def parse_request(self):
        """Runs for every request (any method): Host must be this server; a writing request's Origin too."""
        self.csp = None  # keep-alive: the last response's page CSP must not stick
        if not super().parse_request():
            return False
        port = self.server.server_address[1]
        hosts = {f'localhost:{port}', f'127.0.0.1:{port}'} | ({'localhost', '127.0.0.1'} if port == 80 else set())
        if (self.headers.get('Host') or '').lower() not in hosts:
            self.send_error(403, 'bad Host')
            return False
        origin = self.headers.get('Origin')
        if self.command in ('PUT', 'POST', 'DELETE', 'PATCH') and origin is not None \
                and origin.lower() not in (f'http://localhost:{port}', f'http://127.0.0.1:{port}'):
            self.send_error(403, 'bad Origin')
            return False
        path = '/' + '/'.join(x for x in urllib.parse.unquote((self.path or '').split('?', 1)[0]).split('/') if x) + '/'
        if (self.command not in ('GET', 'HEAD') or path.startswith(PRIVATE) or DESIGN_BK.match(path.rstrip('/'))) and not self.authed():
            self.send_error(401, 'not connected to Homeplot: open it from its launcher or the link printed in the terminal '
                                 '(scripts: header X-Homeplot-Token, from ~/.homeplot/token)')
            return False
        return True

    def body_size(self, limit, empty=413):
        """Content-Length as an int in 1..limit, or None after an error reply: 400 garbage, `empty` for none, 413 too big."""
        raw = (self.headers.get('Content-Length') or '0').strip()
        if not raw.isdigit():
            self.send_error(400, 'bad Content-Length')
            return None
        size = int(raw)
        if size <= 0 or size > limit:
            self.send_error(413 if size > limit else empty, 'bad size')
            return None
        return size

    def login(self, query):
        """GET /?t=<token>: set the cookie (when the token is right) and redirect to the same URL without t."""
        rest = '&'.join(x for x in query.split('&') if x and not x.startswith('t='))
        ok = any(hmac.compare_digest(x[2:].encode(), TOKEN.encode()) for x in query.split('&') if x.startswith('t='))
        self.send_response(303)
        self.send_header('Location', self.path.split('?', 1)[0] + ('?' + rest if rest else ''))
        if ok:
            self.send_header('Set-Cookie', f'{self.cookie_name()}={TOKEN}; HttpOnly; SameSite=Strict; Path=/; Max-Age={COOKIE_AGE}')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def send_json(self, code, value):
        return self.send_body(code, json.dumps(value, ensure_ascii=False).encode(), 'application/json')

    def read_json(self, limit):
        """The JSON body, or None after an error reply."""
        size = self.body_size(limit, empty=400)
        if size is None:
            return None
        try:
            value = json.loads(self.rfile.read(size).decode('utf-8'))
            if value is None:
                raise ValueError()
            return value
        except (ValueError, RecursionError):
            self.send_error(400, 'bad json')
            return None

    def ai_status(self):
        runners, c = JOBS.runners()
        return {'runners': runners, 'config': ai_config.public(c), 'photo': ai_photo.capability(c)}

    def asset(self, pid, key):
        kind = 'photos' if pid else 'models'
        storage.require(self.command == 'GET' or key and self.command in ('PUT', 'DELETE'), 'bad method', 405)
        if self.command == 'PUT':
            size = self.body_size((30 if not pid else 15) * 1024 * 1024)
            if size is None:
                return
            body = self.rfile.read(size)
            storage.require(len(body) == size)
        with STORE.transaction(self.command != 'GET') as db:
            storage.require(not pid or has_plan(pid), 'no such project', 404)
            if self.command == 'PUT':
                try:
                    meta = None if pid else json.loads(urllib.parse.unquote(self.headers.get('X-Model-Meta', '')))
                    digest = storage.stage(STORE, kind, body)
                    storage.attach(STORE, db, pid, kind, key, digest, meta)
                except (ValueError, TypeError):
                    raise storage.Error(400, 'invalid asset')
            elif self.command == 'DELETE':
                if pid:
                    db.execute('DELETE FROM photos WHERE project=? AND key=?', (pid, key))
                else:
                    storage.delete_model(STORE, db, key)
            elif not key:
                rows = ([r[0] for r in db.execute('SELECT key FROM photos WHERE project=?', (pid,))] if pid else
                        [json.loads(r[0]) for r in db.execute('SELECT meta FROM user_models ORDER BY id')])
                return self.send_json(200, rows)
            else:
                row = (db.execute('SELECT * FROM photos WHERE project=? AND key=?', (pid, key)) if pid else
                       db.execute('SELECT * FROM user_models WHERE id=?', (key,))).fetchone()
                storage.require(row, 'no such asset', 404)
                body = (STORE.folder / row['path']).read_bytes()
                storage.require(hashlib.sha256(body).hexdigest() == row['digest'], 'damaged asset', 500)
                mime = row['mime'] if pid else 'model/gltf-binary'
                extra = None if pid else {'X-Model-Meta': urllib.parse.quote(row['meta'])}
        if self.command == 'GET':
            return self.send_body(200, body, mime, headers=extra)
        return self.send_json(200, {'ok': True})

    def stage_asset(self, kind):
        size = self.body_size((30 if kind == 'models' else 15) * 1024 * 1024)
        if size is None:
            return
        body = self.rfile.read(size)
        storage.require(len(body) == size)
        return self.send_json(200, {'digest': storage.stage(STORE, kind, body)})

    def design(self, pid, action):
        write = self.command != 'GET'
        storage.require((action, self.command) in (('design', 'GET'), ('design', 'PUT'), ('migrate', 'POST')),
                        'bad method', 405)
        if write:
            data = self.read_json(32 * 1024 * 1024)
            if data is None:
                return
        with STORE.transaction(write) as db:
            storage.require(has_plan(pid), 'no such project', 404)
            current, rev = storage.read(db, pid)
            if write:
                storage.require(self.headers.get('If-Match') == f'"{rev}"', 'design changed', 412)
                try:
                    if action == 'migrate':
                        storage.require(isinstance(data, dict))
                        rev, counts = storage.migrate(STORE, db, pid, data)
                        result = {'counts': counts}
                    else:
                        rev = storage.save(db, pid, data)
                        result = {'saved': True}
                except (TypeError, ValueError, RecursionError):
                    raise storage.Error(400, 'invalid design')
            else:
                result = dict(current, scope=STORE.scope)
        return self.send_body(200, storage.encode(result).encode(), 'application/json', f'"{rev}"')

    @storage_routes
    def do_GET(self):
        path, _, query = self.path.partition('?')
        if re.search(r'(^|&)t=', query):
            return self.login(query)
        if path == '/__auth':  # 204 when this tab/script holds the token, else 401 (parse_request lets it through)
            if not self.authed():
                return self.send_error(401, 'not connected')
            self.send_response(204)
            self.end_headers()
            return
        if path == '/__homeplot':  # marker: a second start checks that the port is really Homeplot's
            return self.send_json(200, {'app': 'homeplot'})
        if path == '/api/chat/scope':
            try:
                return self.send_json(200, {'scope': chat.scope(*chat.settings({}))})
            except ai_jobs.Unavailable as e:
                return self.send_error(409, str(e))
        if path == '/api/ai':
            return self.send_json(200, self.ai_status())
        if path == '/api/jobs':
            return self.send_json(200, JOBS.list())
        m = JOB_PATH.match(path)
        if m:
            j = JOBS.get(m[1])
            return self.send_json(200, j) if j else self.send_error(404, 'no such job')
        m = JOB_INPUT.fullmatch(path)
        if m:  # a model job's own request text and photos (the failed-job card); images only, by slot number
            try:
                inp, files, folder = JOBS.job_input(m[1])
                if m[2] is None:
                    return self.send_json(200, {k: inp[k] for k in ('text', 'requestText', 'w', 'd', 'h', 'category') if k in inp} | {'photos': len(files)})
                if not 1 <= int(m[2]) <= len(files):
                    raise ai_jobs.BadInput('no such photo')
                name = files[int(m[2]) - 1]
                with open(os.path.join(folder, name), 'rb') as f:
                    return self.send_body(200, f.read(), ai_jobs.MIME[name.rsplit('.', 1)[1]])
            except (ai_jobs.BadInput, OSError):
                return self.send_error(404, 'no such job input')
        m = REFERENCE_PATH.fullmatch(path)
        if m:
            try:
                if m[2] is None:
                    _, _, files = JOBS.read_reference(m[1])
                    return self.send_json(200, {'photos': len(files)})
                body, mime = JOBS.reference_photo(m[1], int(m[2]))
            except (ai_jobs.BadInput, FileNotFoundError):
                return self.send_error(404, 'no such reference photo')
            return self.send_body(200, body, mime)
        if path.startswith('/api/'):
            return self.send_error(404, 'unknown API path')
        if self.path == '/__projects':
            return self.send_json(200, project_list())
        if path == '/models/models.json':
            return self.send_body(200, merged_models_json(), 'application/json')
        m = VERSION.match(self.path)
        if m:  # live reload: newest mtime of app code (root + src/), built-in + user models/ and ?p=<id> plan.json
            dirs = [ROOT, os.path.join(ROOT, 'src'), os.path.join(ROOT, 'models'), USER_MODELS]
            files = [e for d in dirs if os.path.isdir(d) for e in os.scandir(d)]
            ids = [m[1]] if m[1] else []
            if not m[1] and os.path.isdir(PROJECTS):
                ids = [e.name for e in os.scandir(PROJECTS) if PID.match(e.name) and e.is_dir()]
            files += [p for p in (os.path.join(PROJECTS, i, 'plan.json') for i in ids) if os.path.isfile(p)]
            v = max((os.stat(e).st_mtime_ns for e in files if os.fspath(e).endswith(('.js', '.html', '.css', '.json', '.glb'))), default=0)
            return self.send_body(200, str(v).encode())
        m = RENDER_DIR.match(path)
        if m:
            rows = render_list(m[1], cards=self.path.endswith('?cards'))
            return self.send_body(200, json.dumps(rows).encode(), 'application/json')
        m = DESIGN_BK.match(path)
        if m:  # the browser design backup (token-only, see parse_request); never a static file
            try:
                with open(os.path.join(PROJECTS, m[1], 'design-backup.json'), 'rb') as f:
                    return self.send_body(200, f.read(), 'application/json')
            except OSError:
                return self.send_error(404, 'no backup')
        m = PLAN_PUT.match(path)
        if m:
            try:
                with open(os.path.join(PROJECTS, m[1], 'plan.json'), 'rb') as f:
                    body = f.read()
            except OSError:
                return self.send_error(404, 'no such plan')
            return self.send_body(200, body, 'application/json', plan_etag(body))
        super().do_GET()

    def put_plan(self, pid):
        size = self.body_size(PLAN_MAX)
        if size is None:
            return
        try:
            plan = json.loads(self.rfile.read(size).decode('utf-8-sig'))
        except ValueError:
            return self.send_error(400, 'bad json')
        if not valid_plan(plan):
            return self.send_error(400, 'bad plan (needs name, wallH 1-10, faceWalls, openings, rooms, defaultItems; '
                                        'names 1-80 characters without < > or control characters)')
        create = (self.headers.get('If-None-Match') or '').strip() == '*'  # create-only: never replace another project
        expected = self.headers.get('If-Match')
        folder = os.path.join(PROJECTS, pid)
        path = os.path.join(folder, 'plan.json')
        body = dump_plan(plan).encode('utf-8')
        with project_lock(pid):
            # A hand-deleted folder leaves its design in the store: a new project must not open with it.
            if create and (os.path.exists(path) or pid in STORE.project_ids()):
                return self.send_error(412, 'project exists')
            if expected is not None:
                try:
                    with open(path, 'rb') as f:
                        current = plan_etag(f.read())
                except FileNotFoundError:
                    current = None
                if expected != current:
                    return self.send_error(412, 'plan changed')
            os.makedirs(folder, exist_ok=True)
            write_atomic(path, body)
        self.send_response(204)
        self.send_header('ETag', plan_etag(body))
        self.end_headers()

    def put_render(self, m):
        size = self.body_size(MAX)
        if size is None:
            return
        if not os.path.isfile(os.path.join(PROJECTS, m[1], 'plan.json')):
            return self.send_error(404, 'no such project')
        body = self.rfile.read(size)
        if not body.startswith(SIGS[m[2].rsplit('.', 1)[1]]):
            return self.send_error(400, 'not an image')
        cam = self.headers.get('X-Cam')  # optional camera pose the render was taken from
        if cam is not None:
            try:
                cam = json.loads(cam) if len(cam) <= 2048 else None
            except ValueError:
                cam = None
            if not isinstance(cam, dict):
                return self.send_error(400, 'bad X-Cam')
            preview = self.headers.get('X-Preview', '')
            if len(preview) <= 12000 and re.fullmatch(r'data:image/jpeg;base64,[A-Za-z0-9+/]+=*', preview):
                cam['_preview'] = preview
        folder = os.path.join(PROJECTS, m[1], 'renders')
        with project_lock(m[1]):
            if not has_plan(m[1]):  # deleted while the body was read: never bring its folder back
                return self.send_error(404, 'no such project')
            os.makedirs(folder, exist_ok=True)
            # sidecar first, image second; a failed image write puts the old sidecar back, so the pair always matches
            cp = cam_path(m[1], m[2])
            try:
                with open(cp, 'rb') as f:
                    old_cam = f.read()
            except FileNotFoundError:
                old_cam = None
            if cam is not None:
                write_atomic(cp, json.dumps(cam).encode('utf-8'))
            elif old_cam is not None:
                os.remove(cp)  # a render replaced without a pose: the old pose no longer belongs to it
            try:
                write_atomic(os.path.join(folder, m[2]), body)
            except OSError:
                if old_cam is not None:
                    write_atomic(cp, old_cam)
                elif os.path.isfile(cp):
                    os.remove(cp)
                raise
        self.send_response(204)
        self.end_headers()

    def chat_disconnected(self):
        # The request body has been consumed. Peek for EOF without reading any pipelined request.
        try:
            return not self.connection.recv(1, socket.MSG_PEEK | socket.MSG_DONTWAIT)
        except BlockingIOError:
            return False
        except OSError:
            return True

    @storage_routes
    def do_POST(self):
        path = self.path.split('?')[0]
        if path in ('/api/chat', '/api/chat/image'):
            body = self.read_json(12 * 1024 * 1024)
            if body is None:
                return
            try:
                result = chat.request(body, path == '/api/chat/image', self.chat_disconnected)
            except ai_jobs.BadInput as e:
                return self.send_error(400, str(e))
            except ai_jobs.Unavailable as e:
                return self.send_error(409, str(e))
            except chat.ChatError as e:
                if self.chat_disconnected():
                    return
                return self.send_error(502, str(e))
            return self.send_json(200, result)
        if path == '/api/jobs':
            body = self.read_json(JOBS_MAX)
            if body is None:
                return
            try:
                return self.send_json(202, {'id': JOBS.submit(body)})
            except ai_jobs.BadInput as e:
                return self.send_error(400, str(e))
            except ai_jobs.Unavailable as e:
                return self.send_error(409, str(e))
        if path == '/api/ai/claude-limit':  # one tiny `claude -p` run, only to read the subscription's usage limit
            if not ai_claude.status()['available']:
                return self.send_error(409, 'Claude Code is not available')
            try:
                return self.send_json(200, {'limit': ai_claude.probe()})
            except RuntimeError as e:
                return self.send_error(502, str(e)[:300])
        m = JOB_CANCEL.match(path)
        if m:
            if not JOBS.cancel(m[1]):
                return self.send_error(404, 'no such job')
            self.send_response(204)
            self.end_headers()
            return
        m = JOB_UNDO.match(path)
        if m:  # fix-notes: put the plan before the job back (only while the plan is still the job's result)
            code, why = JOBS.undo(m[1])
            if code != 204:
                return self.send_error(code, why)
            self.send_response(204)
            self.end_headers()
            return
        m = COPY_FROM.match(path)
        if not m:
            return self.send_error(400, 'bad name')
        code = copy_renders(m[2], m[1])
        if code != 204:
            return self.send_error(code, {400: 'same project', 403: 'the home project is never a copy target', 404: 'no such project', 409: 'target already has renders', 507: 'disk full'}[code])
        self.send_response(204)
        self.end_headers()

    @storage_routes
    def do_DELETE(self):
        m = RENDER_FILE.match(self.path.split('?')[0])
        if m:
            p = os.path.join(PROJECTS, m[1], 'renders', m[2])
            with project_lock(m[1]):
                if not os.path.isfile(p):
                    return self.send_error(404, 'no such render')
                os.remove(p)
                if os.path.isfile(cam_path(m[1], m[2])):
                    os.remove(cam_path(m[1], m[2]))
            self.send_response(204)
            self.end_headers()
            return
        m = PLAN_DEL.match(self.path.split('?')[0])
        if not m:
            return self.send_error(400, 'bad name')
        if m[1] == HOME:
            return self.send_error(403, 'the home project is never deleted')
        folder = os.path.join(PROJECTS, m[1])
        with project_lock(m[1]):  # the lock every plan/render writer takes: no write lands half-way
            if not os.path.isfile(os.path.join(folder, 'plan.json')):
                return self.send_error(404, 'no such project')
            trash = os.path.join(PROJECTS, '.deleted-' + secrets.token_hex(12))
            with STORE.lock:
                try:
                    with STORE.transaction(True) as db:
                        db.execute('DELETE FROM projects WHERE id=?', (m[1],))
                        os.rename(folder, trash)
                except Exception:
                    if os.path.isdir(trash):
                        os.rename(trash, folder)
                    raise
                shutil.rmtree(trash)
        self.send_response(204)
        self.end_headers()

    @storage_routes
    def do_PUT(self):
        if self.path.split('?')[0] == '/api/ai/config':
            body = self.read_json(CONFIG_MAX)
            if body is None:
                return
            try:
                c, err, cleared = ai_config.update(body)
            except ai_config.ConfigError as e:
                return self.send_error(500, str(e))
            if err:
                return self.send_error(400, err)
            return self.send_json(200, {**self.ai_status(), **({'keyCleared': True} if cleared else {})})
        m = RENDER_FILE.match(self.path.split('?')[0])
        if m:
            return self.put_render(m)
        m = PLAN_PUT.match(self.path.split('?')[0])
        if m:
            return self.put_plan(m[1])
        path = self.path.split('?')[0]
        m = NOTE_SUB.match(path)  # notlar/<id>/<file>: the mirror of a project other than ev
        if m:
            if m[1] == HOME:
                return self.send_error(400, 'ev mirrors into notlar/ itself')
            if not has_plan(m[1]):
                return self.send_error(404, 'no such project')
            folder, name = notes_folder(m[1]), m[2]
        else:
            name = path.removeprefix('/notlar/')
            if not path.startswith('/notlar/') or not NAME.match(name):
                return self.send_error(400, 'bad name')
            folder = notes_folder(HOME)
        size = self.body_size(MAX)
        if size is None:
            return
        if not m and not has_plan(HOME):
            return self.send_error(404, 'no such project')
        if os.path.islink(folder):
            return self.send_error(400, 'bad folder')
        body = self.rfile.read(size)
        with lock_for(('notes', folder)):
            os.makedirs(folder, exist_ok=True)
            write_atomic(os.path.join(folder, name), body)  # atomic: a half-written photo never replaces a good one
        self.send_response(204)
        self.end_headers()


class Server(http.server.ThreadingHTTPServer):
    allow_reuse_address = True  # POSIX: a restart may bind at once over TIME_WAIT; a port in use still fails (EADDRINUSE)
    # listen() backlog. socketserver's default is 5: macOS refuses connections past it (a page loading its ~30 ES modules
    # at once, parallel plan PUTs: "fetch failed"), where Linux quietly lets them wait.
    request_queue_size = 128

    def server_bind(self):
        # Not HTTPServer.server_bind: it calls socket.getfqdn(host), a reverse DNS lookup that can take 30 s on macOS
        # (mDNSResponder), between bind() and listen(). macOS drops SYNs to a bound socket that does not listen yet, so
        # every client hung until a SYN retransmit after the lookup. server_name is only used in CGI variables.
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = 'localhost', self.server_address[1]


def is_homeplot(port):
    """Whether the server on this port answers like Homeplot."""
    try:
        with urllib.request.urlopen(f'http://127.0.0.1:{port}/__homeplot', timeout=3) as r:
            return json.loads(r.read().decode('utf-8')).get('app') == 'homeplot'
    except (OSError, ValueError, AttributeError):
        return False


def main(argv):
    global JOBS, TOKEN, STORE, BACKUPS, DATA_HOME, PROJECTS, USER_MODELS
    args = [a for a in argv if not a.startswith('--')]
    port = int(args[0]) if args else 8780
    TOKEN = load_token()
    url = f'http://localhost:{port}/'
    link = f'{url}?t={TOKEN}'  # sets this browser's access cookie, then drops ?t from the address
    try:
        srv = Server(('127.0.0.1', port), Handler)
    except OSError as e:
        if e.errno == errno.EADDRINUSE:
            if not is_homeplot(port):
                print(f'Port {port} is used by another program: close it or start Homeplot on another port (python3 serve.py 8781).')
                return 1
            print(f'Homeplot is already running on port {port}. Open: {link}')
            if '--open' in argv:
                webbrowser.open(link)
            return 0
        raise
    STORE = storage.Storage(ai_config.home(), ROOT)
    DATA_HOME = str(STORE.home)
    PROJECTS = str(STORE.projects)
    USER_MODELS = str(STORE.models)
    BACKUPS = Backups(STORE)
    project_files.configure_storage(STORE.lock, BACKUPS.daily, STORE.project_ids)
    JOBS = ai_jobs.Manager(ROOT, valid_plan, dump_plan, data_dir=DATA_HOME)  # after the bind: a second start must not touch the first one's jobs
    print(f'Homeplot: {url}  (Ctrl+C to stop)')
    print(f'Data folder: {DATA_HOME}')
    print(f'Open this link once in each browser to connect it (it holds your access token, keep it private):\n  {link}')
    if '--open' in argv:
        webbrowser.open(link)
    for s in (signal.SIGHUP, signal.SIGTERM):  # closing the Terminal window: exit normally, so running AI CLIs are stopped
        if signal.getsignal(s) != signal.SIG_IGN:  # nohup keeps the server running
            signal.signal(s, lambda *_: sys.exit(0))
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
