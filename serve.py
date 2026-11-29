# Local dev server: static files with caching off, plus PUT /notlar/<file> (project ev) and PUT /notlar/<id>/<file>
# (any other project) so the app can keep note photos and a readable notes list in notlar/, and the project API:
# GET /__version[?p=<id>] (live reload), GET /__projects, PUT /projects/<id>/plan.json, DELETE /projects/<id> (also its notlar/<id>/),
# POST /projects/<new>/copy-from/<src> (copies the renders of src into new), and the render API:
# GET /projects/<id>/renders (list), PUT /projects/<id>/renders/<ms>-<variant>-<w>x<h>.jpg|png (image, optional X-Cam
# pose header, stored with a .json beside it), DELETE the same path. Run: python3 serve.py [port] [--open]
# (Windows: py serve.py). Homeplot.command / Homeplot.bat start it with --open: the browser opens on the app, and a second
# start while one is running only opens the browser.
import errno, http.server, json, os, re, shutil, sys, webbrowser

ROOT = os.path.dirname(os.path.abspath(__file__))
NOTES = os.path.join(ROOT, 'notlar')
NAME = re.compile(r'^[A-Za-z0-9_-]{1,80}\.(jpg|md)$')
MAX = 15 * 1024 * 1024
PROJECTS = os.path.join(ROOT, 'projects')
PID = re.compile(r'^[a-z0-9-]{2,40}$')
PLAN_PUT = re.compile(r'^/projects/([a-z0-9-]{2,40})/plan\.json$')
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


def valid_plan(p):
    return isinstance(p, dict) and all(isinstance(p.get(k), t) and not isinstance(p.get(k), bool) for k, t in PLAN_KEYS.items()) \
        and 0 < len(p['name']) <= 80 and 1 <= p['wallH'] <= 10


def dump_plan(p):
    """plan.json layout: one top-level key per line, one wall/opening/room/item per line (readable diffs)."""
    j = lambda v: json.dumps(v, ensure_ascii=False)
    val = lambda v: '[\n' + ',\n'.join('    ' + j(r) for r in v) + '\n  ]' if isinstance(v, list) and v and isinstance(v[0], (list, dict, str)) else j(v)
    return '{\n' + ',\n'.join(f'  {j(k)}: {val(v)}' for k, v in p.items()) + '\n}\n'


def project_list():
    out = []
    for e in sorted(os.scandir(PROJECTS), key=lambda e: e.name) if os.path.isdir(PROJECTS) else []:
        if not (PID.match(e.name) and e.is_dir()):
            continue
        try:
            with open(os.path.join(e.path, 'plan.json'), encoding='utf-8') as f:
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
    if src == dst or not has_plan(src) or not has_plan(dst):
        return 404 if src != dst else 400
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
    tmp = os.path.join(PROJECTS, dst, '.renders.tmp')
    shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(tmp)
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


def render_list(pid):
    """Renders of one project, newest first. Metadata lives in the file name."""
    out = []
    for e in os.scandir(os.path.join(PROJECTS, pid, 'renders')) if os.path.isdir(os.path.join(PROJECTS, pid, 'renders')) else []:
        m = RENDER_FILE.match(f'/projects/{pid}/renders/{e.name}')
        if m:
            r = {'file': e.name, 'ts': int(m[3]), 'variant': m[4], 'w': int(m[5]), 'h': int(m[6])}
            try:  # camera sidecar <name>.json, written from the X-Cam header
                with open(cam_path(pid, e.name), encoding='utf-8') as f:
                    r['cam'] = json.load(f)
            except (OSError, ValueError):
                pass
            out.append(r)
    return sorted(out, key=lambda r: -r['ts'])


class Handler(http.server.SimpleHTTPRequestHandler):
    # Fixed types: on Windows the guessed ones come from the registry, where .js is often text/plain and ES modules
    # then refuse to load.
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.mjs': 'text/javascript',
                      '.json': 'application/json', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml',
                      '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream', '.webp': 'image/webp', '.md': 'text/markdown; charset=utf-8'}

    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def send_body(self, code, body, ctype='text/plain'):
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == '/__projects':
            return self.send_body(200, json.dumps(project_list(), ensure_ascii=False).encode(), 'application/json')
        m = VERSION.match(self.path)
        if m:  # live reload: newest mtime of the app's code files, models/ and the plan.json of ?p=<id> (no ?p: every project's)
            dirs = [ROOT, os.path.join(ROOT, 'models')]
            files = [e for d in dirs if os.path.isdir(d) for e in os.scandir(d)]
            ids = [m[1]] if m[1] else [x['id'] for x in project_list()]
            files += [p for p in (os.path.join(PROJECTS, i, 'plan.json') for i in ids) if os.path.isfile(p)]
            v = max((os.stat(e).st_mtime_ns for e in files if os.fspath(e).endswith(('.js', '.html', '.css', '.json', '.glb'))), default=0)
            return self.send_body(200, str(v).encode())
        m = RENDER_DIR.match(self.path.split('?')[0])
        if m:
            return self.send_body(200, json.dumps(render_list(m[1])).encode(), 'application/json')
        super().do_GET()

    def put_plan(self, pid):
        size = int(self.headers.get('Content-Length') or 0)
        if size <= 0 or size > PLAN_MAX:
            return self.send_error(413, 'bad size')
        try:
            plan = json.loads(self.rfile.read(size).decode('utf-8'))
        except (ValueError, UnicodeDecodeError):
            return self.send_error(400, 'bad json')
        if not valid_plan(plan):
            return self.send_error(400, 'bad plan')
        folder = os.path.join(PROJECTS, pid)
        os.makedirs(folder, exist_ok=True)
        tmp = os.path.join(folder, '.plan.json.tmp')
        with open(tmp, 'w', encoding='utf-8') as f:
            f.write(dump_plan(plan))
        os.replace(tmp, os.path.join(folder, 'plan.json'))  # atomic: a reader never sees half a plan
        self.send_response(204)
        self.end_headers()

    def put_render(self, m):
        size = int(self.headers.get('Content-Length') or 0)
        if size <= 0 or size > MAX:
            return self.send_error(413, 'bad size')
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
        folder = os.path.join(PROJECTS, m[1], 'renders')
        os.makedirs(folder, exist_ok=True)
        tmp = os.path.join(folder, '.' + m[2] + '.tmp')
        with open(tmp, 'wb') as f:
            f.write(body)
        os.replace(tmp, os.path.join(folder, m[2]))
        if cam is not None:
            with open(tmp, 'w', encoding='utf-8') as f:
                json.dump(cam, f)
            os.replace(tmp, cam_path(m[1], m[2]))
        self.send_response(204)
        self.end_headers()

    def do_POST(self):
        m = COPY_FROM.match(self.path.split('?')[0])
        if not m:
            return self.send_error(400, 'bad name')
        code = copy_renders(m[2], m[1])
        if code != 204:
            return self.send_error(code, {400: 'same project', 403: 'the home project is never a copy target', 404: 'no such project', 409: 'target already has renders', 507: 'disk full'}[code])
        self.send_response(204)
        self.end_headers()

    def do_DELETE(self):
        m = RENDER_FILE.match(self.path.split('?')[0])
        if m:
            p = os.path.join(PROJECTS, m[1], 'renders', m[2])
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
        if not os.path.isfile(os.path.join(folder, 'plan.json')):
            return self.send_error(404, 'no such project')
        shutil.rmtree(folder)
        notes = os.path.join(NOTES, m[1])  # its notes mirror (never ev's: ev uses notlar/ itself)
        if os.path.isdir(notes) and not os.path.islink(notes):
            shutil.rmtree(notes)
        self.send_response(204)
        self.end_headers()

    def do_PUT(self):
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
            folder, name = os.path.join(NOTES, m[1]), m[2]
        else:
            folder, name = NOTES, path.removeprefix('/notlar/')
            if not path.startswith('/notlar/') or not NAME.match(name):
                return self.send_error(400, 'bad name')
        size = int(self.headers.get('Content-Length') or 0)
        if size <= 0 or size > MAX:
            return self.send_error(413, 'bad size')
        if folder != NOTES and os.path.islink(folder):
            return self.send_error(400, 'bad folder')
        os.makedirs(folder, exist_ok=True)
        tmp = os.path.join(folder, '.' + name + '.tmp')
        with open(tmp, 'wb') as f:
            f.write(self.rfile.read(size))
        os.replace(tmp, os.path.join(folder, name))  # atomic: a half-written photo never replaces a good one
        self.send_response(204)
        self.end_headers()


def main(argv):
    args = [a for a in argv if not a.startswith('--')]
    port = int(args[0]) if args else 8780
    url = f'http://localhost:{port}/'
    try:
        srv = http.server.ThreadingHTTPServer(('127.0.0.1', port), Handler)
    except OSError as e:
        if e.errno in (errno.EADDRINUSE, getattr(errno, 'WSAEADDRINUSE', -1)) or getattr(e, 'winerror', None) == 10048:
            print(f'Port {port} is in use (Homeplot already running?): {url}')
            if '--open' in argv:
                webbrowser.open(url)
            return 0
        raise
    print(f'Homeplot: {url}  (Ctrl+C to stop)')
    if '--open' in argv:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
