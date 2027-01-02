# AI jobs: a queue run by one background worker thread, one job at a time. Each job keeps its JSON and inputs in
# jobs/<id>/ (env HOMEPLOT_JOBS_DIR overrides the folder, for tests); the last 50 are kept, in memory and on disk.
# Every output is validated by the server before it is written: an AI never overwrites a project or a model.
# Claude Code runs in a throwaway work folder outside the repository (work_dir); model sources run only in Node's
# permission sandbox (sandbox.build_model); every subprocess gets a minimal environment (no API keys).
import base64, binascii, hashlib, json, math, os, queue, re, secrets, shutil, string, struct, subprocess, tempfile, threading, time

from . import claude_code, codex_cli, config, gemini_cli, photo, providers, render, sandbox, usage
from .files import lock_for, project_lock, stored_ids, write_atomic  # the same per-project lock serve.py takes for a plan PUT

KEEP = 50
JOB_ID = re.compile(r'^[a-z0-9-]{6,40}$')
PID = re.compile(r'^[a-z0-9-]{2,40}$')
MODEL_ID = re.compile(r'^[a-z0-9-]{1,64}$')
REFERENCE_FILE = re.compile(r'^(?:photo|request)-[1-8]\.(?:jpg|png|webp)$')
KINDS = ('plan-from-image', 'model-from-request', 'fix-notes', photo.KIND)
NOTES_MAX, NOTE_PHOTOS = 50000, 12  # fix-notes input: the notes text and photos the browser sends
NOTE_PHOTO = re.compile(r'^n\d+-[A-Za-z0-9_-]{0,80}\.jpg$')
MODEL_WORKERS = 2  # model drawings at the same time; every other kind runs one at a time
MODEL_DEADLINE = 120  # seconds for a whole model-from-request job (draw + review); env HOMEPLOT_MODEL_DEADLINE (tests)
TIMEOUT_ERROR = 'model time limit exceeded'  # job.error; ai-ui-logic.js errorText turns it into Turkish
IMAGE_MAX = 7 * 1024 * 1024  # 4 images as base64 (4 x 9.4 MB) stay under serve.py JOBS_MAX (40 MB)
DATA_URL = re.compile(r'^data:image/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$')
SIGS = {'jpeg': (b'\xff\xd8\xff',), 'png': (b'\x89PNG',), 'webp': (b'RIFF',)}
EXT = {'jpeg': 'jpg', 'png': 'png', 'webp': 'webp'}
MIME = {'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'png': 'image/png', 'webp': 'image/webp'}
# A cheap first filter for model sources, to send obvious mistakes back to the model early. NOT the security boundary
# (unicode escapes, string concatenation, Function via .constructor, `export … from` all pass it): that is the node
# permission sandbox in sandbox.build_model.
MODEL_IMPORTS = re.compile(r"""^\s*import\s[^;]*?from\s+['"]([^'"]+)['"]""", re.M)
MODEL_DENY = re.compile(r'\b(process|require|child_process|globalThis|global|eval|Function|fetch|XMLHttpRequest|WebSocket|Deno|Bun|import\s*\(|import\.meta)\b')


def open_note_photos(text):
    """Photo files named by the OPEN notes of a notlar.md (a note marked "yapıldı" sends none), at most NOTE_PHOTOS."""
    out = []
    for line in text.split('\n'):
        m = re.match(r'^\d+\. \[([^\]]*)\]', line)
        if not m or 'yapıldı' in m.group(1):
            continue
        for grp in re.findall(r'\[fotoğraf: ([^\]]*)\]', line):
            for ref in grp.split(','):
                n = ref.strip().rsplit('/', 1)[-1]
                if NOTE_PHOTO.match(n) and n not in out:
                    out.append(n)
    return out[:NOTE_PHOTOS]


class BadInput(Exception):
    pass


class Unavailable(Exception):
    pass


class Cancelled(Exception):
    pass


def now_ms():
    return int(time.time() * 1000)


slug = sandbox.slug  # same rule as projects.js slug() (tests/slug-parity.test.mjs runs both)


def file_hash(p):
    try:
        with open(p, 'rb') as f:
            return hashlib.sha256(f.read()).hexdigest()
    except OSError:
        return None


def decode_image(s):
    if not isinstance(s, str):
        raise BadInput('images must be data URLs')
    m = DATA_URL.match(s)
    if not m:
        raise BadInput('images must be JPEG, PNG or WebP data URLs')
    kind = 'jpeg' if m[1] == 'jpg' else m[1]
    if len(m[2]) > IMAGE_MAX * 4 // 3 + 16:
        raise BadInput('image larger than 7 MB')
    try:
        b = base64.b64decode(re.sub(r'\s', '', m[2]), validate=True)
    except (binascii.Error, ValueError):
        raise BadInput('image data is not base64')
    if len(b) > IMAGE_MAX:
        raise BadInput('image larger than 7 MB')
    if not b.startswith(SIGS[kind]):
        raise BadInput('image data does not match its type')
    return kind, b


def extract(text, langs):
    """The first fenced block in one of `langs`, else None."""
    for m in re.finditer(r'```([A-Za-z]*)[ \t]*\r?\n(.*?)```', text, re.S):
        if m[1].lower() in langs:
            return m[2]
    return None


def image_size(b):
    """(width, height) in pixels from a JPEG / PNG / WebP header (stdlib only), or None when it cannot be read."""
    try:
        if b[:8] == b'\x89PNG\r\n\x1a\n' and b[12:16] == b'IHDR':
            return struct.unpack('>II', b[16:24])
        if b[:4] == b'RIFF' and b[8:12] == b'WEBP':
            c = b[12:16]
            if c == b'VP8 ' and b[23:26] == b'\x9d\x01\x2a':
                w, h = struct.unpack('<HH', b[26:30])
                return w & 0x3fff, h & 0x3fff
            if c == b'VP8L' and b[20] == 0x2f:
                v = int.from_bytes(b[21:25], 'little')
                return (v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1
            if c == b'VP8X':
                return int.from_bytes(b[24:27], 'little') + 1, int.from_bytes(b[27:30], 'little') + 1
            return None
        if b[:2] == b'\xff\xd8':
            i = 2
            while i + 4 <= len(b):
                if b[i] != 0xFF:
                    return None
                while i < len(b) and b[i] == 0xFF:  # fill bytes
                    i += 1
                mk = b[i]
                i += 1
                if mk in (0x01, 0xD8) or 0xD0 <= mk <= 0xD7:
                    continue
                if mk in (0xD9, 0xDA):  # end / start of scan before any frame header
                    return None
                ln = struct.unpack('>H', b[i:i + 2])[0]
                if 0xC0 <= mk <= 0xCF and mk not in (0xC4, 0xC8, 0xCC):
                    h, w = struct.unpack('>HH', b[i + 3:i + 7])
                    return (w, h) if w and h else None
                i += ln
    except (struct.error, IndexError):
        return None
    return None


SCALE_TOL = 0.03  # user measurements on one image may disagree by at most 3 % (same rule as ai-ui-logic.js)


def num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def check_scale(scale, sizes):
    """Validates plan-from-image `scale` ([{ image, a, b, m }], pixels of the uploaded images, sizes = [(w, h)|None]).
    Returns the clean list. Raises BadInput (also when measurements on one image disagree by more than 3 %)."""
    if not isinstance(scale, list) or not 1 <= len(scale) <= 10:
        raise BadInput('scale must be a list of 1-10 measurements')
    out = []
    for n, e in enumerate(scale, 1):
        if not isinstance(e, dict) or set(e) - {'image', 'a', 'b', 'm'}:
            raise BadInput(f'scale {n}: must be {{ image, a, b, m }}')
        img = e.get('image')
        if not isinstance(img, int) or isinstance(img, bool) or not 0 <= img < len(sizes):
            raise BadInput(f'scale {n}: image must be an index into images (0-{len(sizes) - 1})')
        if sizes[img] is None:
            raise BadInput(f'scale {n}: the size of images[{img}] cannot be read from its header')
        w, h = sizes[img]
        pts = []
        for k in ('a', 'b'):
            p = e.get(k)
            if not isinstance(p, list) or len(p) != 2 or not all(num(x) for x in p):
                raise BadInput(f'scale {n}: {k} must be [x, y] in pixels')
            if not (0 <= p[0] <= w and 0 <= p[1] <= h):
                raise BadInput(f'scale {n}: {k} lies outside images[{img}] ({w} x {h} px)')
            pts.append([float(p[0]), float(p[1])])
        px = math.dist(*pts)
        if px < 10:
            raise BadInput(f'scale {n}: a and b must be at least 10 px apart')
        m = e.get('m')
        if not num(m) or not 0.05 <= m <= 100:
            raise BadInput(f'scale {n}: m must be 0.05-100 (metres)')
        out.append({'image': img, 'a': pts[0], 'b': pts[1], 'm': float(m)})
    for g in scale_groups(out):
        if g['spread'] > SCALE_TOL:
            raise BadInput(f'scale: the measurements on images[{g["image"]}] disagree by {g["spread"] * 100:.1f} % '
                           f'({g["lo"]:.5f} vs {g["hi"]:.5f} m/px); remove the wrong one')
    return out


def scale_groups(scale):
    """Per image: { image, n, mpp (mean), lo, hi, spread (hi / lo - 1), entries: [(entry, px, mpp)] }."""
    groups = {}
    for e in scale:
        px = math.dist(e['a'], e['b'])
        groups.setdefault(e['image'], []).append((e, px, e['m'] / px))
    out = []
    for img in sorted(groups):
        v = [x[2] for x in groups[img]]
        out.append({'image': img, 'n': len(v), 'mpp': sum(v) / len(v), 'lo': min(v), 'hi': max(v),
                    'spread': max(v) / min(v) - 1, 'entries': groups[img]})
    return out


def scale_prompt(scale, sizes):
    """The {{SCALE}} text of the plan-from-image prompt."""
    if not scale:
        return '(none: read the scale from the drawing as described below)'
    lines = ['The user measured known lengths on the images. These are exact: use them over every other scale cue '
             '(printed dimensions, door widths, the notes above). Pixel coordinates are in the attached image as sent: '
             'x to the right, y DOWN from its top-left corner (the plan\'s +y is up on the image, so flip y). '
             'A length in the plan = its length in pixels x the image\'s metres per pixel.', '']
    for g in scale_groups(scale):
        w, h = sizes[g['image']]
        lines.append(f'- Image {g["image"] + 1} ({w} x {h} px): {g["mpp"]:.6f} m per pixel '
                     f'(1 m = {1 / g["mpp"]:.1f} px; {g["n"]} measurement{"s" if g["n"] > 1 else ""}'
                     + (f', agreeing within {g["spread"] * 100:.1f} %' if g['n'] > 1 else '') + ')')
        for e, px, _ in g['entries']:
            (ax, ay), (bx, by) = e['a'], e['b']
            lines.append(f'  - from ({ax:.1f}, {ay:.1f}) to ({bx:.1f}, {by:.1f}): {px:.1f} px = {e["m"]:.3f} m')
    lines += ['', 'Find what each measured segment is on the drawing (a wall, a door, a dimension line) and make that '
              'length exactly right in your plan. Say in `notes` that the scale came from the user\'s measurements.']
    return '\n  '.join(lines)  # indented under the prompt's bullet


def plan_scale_warnings(plan, scale, sizes):
    """Best effort check of a plan against the user's measurements; returns warning lines for the job log
    (never an error: the plan already passed validation)."""
    if not scale:
        return []
    warn, info = [], []
    walls = [w for w in plan.get('faceWalls') or [] if isinstance(w, list) and len(w) >= 5 and all(num(x) for x in w[:5])]
    if walls:
        xs = [x for w in walls for x in (w[0], w[2])]
        ys = [y for w in walls for y in (w[1], w[3])]
        pw, ph = max(xs) - min(xs), max(ys) - min(ys)
        for g in scale_groups(scale):
            iw, ih = (s * g['mpp'] for s in sizes[g['image']])
            # the drawing fits inside the image (with some slack), and fills a fair part of it
            if pw > iw * 1.15 or ph > ih * 1.15:
                warn.append(f'scale check: the plan ({pw:.2f} x {ph:.2f} m) is larger than image {g["image"] + 1} at the '
                            f'measured scale ({iw:.2f} x {ih:.2f} m)')
            elif max(pw / iw, ph / ih) < 0.25:
                warn.append(f'scale check: the plan ({pw:.2f} x {ph:.2f} m) covers under a quarter of image '
                            f'{g["image"] + 1} at the measured scale ({iw:.2f} x {ih:.2f} m)')
            else:
                info.append(f'scale check: plan {pw:.2f} x {ph:.2f} m inside image {g["image"] + 1} ({iw:.2f} x {ih:.2f} m)')
    # candidate lengths with a direction: wall faces, wall centre lines are the same length; openings; room edges
    cands = []
    for i, w in enumerate(walls):
        cands.append((math.dist(w[:2], w[2:4]), math.atan2(w[3] - w[1], w[2] - w[0]), f'wall {i}'))
        cands.append((w[4], math.atan2(w[2] - w[0], -(w[3] - w[1])), f'wall {i} thickness'))
    for i, o in enumerate(plan.get('openings') or []):
        if isinstance(o, list) and len(o) >= 7 and all(num(x) for x in (o[4], o[6])):
            cands.append((o[4], math.radians(o[6]), f'opening {i} ({o[0]}) width'))
    for i, r in enumerate(plan.get('rooms') or []):
        pts = r[2] if isinstance(r, list) and len(r) >= 3 and isinstance(r[2], list) else []
        if len(pts) >= 6 and all(num(x) for x in pts):
            name = r[0] if isinstance(r[0], str) else f'room {i}'
            n = len(pts) // 2
            for k in range(n):
                a, b = pts[2 * k:2 * k + 2], pts[2 * ((k + 1) % n):2 * ((k + 1) % n) + 2]
                cands.append((math.dist(a, b), math.atan2(b[1] - a[1], b[0] - a[0]), f'{name} edge'))
    for n, e in enumerate(scale, 1):
        ang = math.atan2(-(e['b'][1] - e['a'][1]), e['b'][0] - e['a'][0])  # image y down -> plan y up
        same = [(L, what) for L, a, what in cands
                if L > 0 and abs(math.sin(a - ang)) < math.sin(math.radians(10))]  # parallel either way
        if not same:
            continue
        L, what = min(same, key=lambda c: abs(c[0] - e['m']))
        d = L / e['m'] - 1
        if abs(d) > 0.05:
            warn.append(f'scale check: measurement {n} ({e["m"]:.3f} m): no plan length in that direction is within 5 %; '
                        f'nearest {what} {L:.3f} m ({d * 100:+.1f} %)')
        else:
            info.append(f'scale check: measurement {n} ({e["m"]:.3f} m) matches {what} {L:.3f} m ({d * 100:+.1f} %)')
    return info + ['warning: ' + w for w in warn]


class Manager:
    def __init__(self, root, valid_plan, dump_plan, data_dir=None):
        self.root = root
        self.data = os.path.abspath(data_dir) if data_dir is not None else root
        self.projects_dir = os.path.join(self.data, 'projects')
        self.models_dir = os.path.join(self.data, 'models')
        self.valid_plan, self.dump_plan = valid_plan, dump_plan
        self.dir = os.environ.get('HOMEPLOT_JOBS_DIR') or os.path.join(self.data, 'jobs')
        self.references = os.path.join(self.dir, 'catalog-references')
        self.jobs = {}  # id -> job dict (the public record)
        self.private = {}  # id -> { cancel: Event, input: dict (decoded) }
        self.lock = threading.Lock()
        self.q, self.model_q = queue.Queue(), queue.Queue()
        self.install_lock = threading.Lock()  # two drawings must not pick the same model id or overwrite each other's models.json
        self.mkdir(self.dir)
        self.load()
        for q in (self.q, *[self.model_q] * MODEL_WORKERS):
            threading.Thread(target=self.worker, args=(q,), daemon=True, name='homeplot-jobs').start()

    def projects_path(self, *parts):
        base = getattr(self, 'projects_dir', os.path.join(self.root, 'projects'))
        return os.path.join(base, *parts)

    # ---------- records ----------
    @staticmethod
    def mkdir(d):
        """Job folders are user-only (0700): they hold the user's photos and plans."""
        os.makedirs(d, mode=0o700, exist_ok=True)
        try:
            os.chmod(d, 0o700)
        except OSError:
            pass

    def load(self):
        """Jobs from an earlier run, listed again; one that was queued or running then is marked failed, and what it
        had started to install (its `pending` record: a new project, a model) is removed again, and so is any model
        build folder (jobs/<id>/build) left behind."""
        if not os.path.isdir(self.dir):
            return
        for e in os.scandir(self.dir):
            if not (JOB_ID.match(e.name) and e.is_dir()):
                continue
            try:
                with open(os.path.join(e.path, 'job.json'), encoding='utf-8') as f:
                    j = json.load(f)
            except (OSError, ValueError):
                continue
            if not isinstance(j, dict) or j.get('id') != e.name:
                continue
            # a model build's folder (source copy, log, output) of a job that no longer runs: never needed again
            shutil.rmtree(os.path.join(e.path, 'build'), ignore_errors=True)
            changed = False
            if j.get('state') in ('queued', 'running'):
                j.update(state='failed', error='the server stopped before the job finished', finished=j.get('finished') or now_ms())
                changed = True
            if 'pending' in j:  # a job that ends clears it: a left-over record means it stopped while installing
                if j.get('state') != 'done':
                    self.undo_pending(j)
                j.pop('pending', None)
                changed = True
            if changed:
                self.save_record(j)
            self.jobs[j['id']] = j
        self.prune()

    def save_record(self, j):
        d = os.path.join(self.dir, j['id'])
        self.mkdir(d)
        tmp = os.path.join(d, '.job.json.tmp')
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(j, f, ensure_ascii=False, indent=1)
        os.replace(tmp, os.path.join(d, 'job.json'))

    def prune(self):
        done = sorted((j for j in self.jobs.values() if j['state'] not in ('queued', 'running')), key=lambda j: j['created'])
        while len(self.jobs) > KEEP and done:
            j = done.pop(0)
            self.jobs.pop(j['id'], None)
            self.private.pop(j['id'], None)
            shutil.rmtree(os.path.join(self.dir, j['id']), ignore_errors=True)

    def list(self):
        with self.lock:
            return [dict(j, log=list(j['log'])) for j in sorted(self.jobs.values(), key=lambda j: (-j['created'], j['id']))]

    def get(self, jid):
        with self.lock:
            j = self.jobs.get(jid)
            return dict(j, log=list(j['log'])) if j else None

    def log(self, jid, line):
        with self.lock:
            j = self.jobs[jid]
            j['log'].append(time.strftime('%H:%M:%S ') + str(line)[:2000])
            del j['log'][:-200]
            self.save_record(j)

    def finish(self, jid, **kw):
        """Ends the job; False when it was cancelled meanwhile (then the caller undoes what it installed)."""
        with self.lock:
            j = self.jobs[jid]
            if j['state'] == 'cancelled':
                return False
            j.update(kw, finished=now_ms())
            j.pop('pending', None)
            j.pop('progress', None)
            self.save_record(j)
            return True

    def progress(self, jid, stage=None, step=None, of=None, activity=None, **extra):
        """What the job does now, for the dock: { stage, step, of, round?, rounds?, since, activity? }. A new stage drops
        the activity; an activity alone (a Claude tool call: { tool, target }) keeps the stage. Replaced, never mutated,
        so a reader holding the old dict is safe."""
        with self.lock:
            j = self.jobs.get(jid)
            if not j or j['state'] != 'running':
                return
            old = j.get('progress') or {}
            j['progress'] = dict(old, activity=activity) if stage is None else {'stage': stage, 'step': step, 'of': of, 'since': now_ms(), **extra}
            self.save_record(j)

    def set_pending(self, jid, pending):
        """Records what the job is about to install, so a restart (or a cancel) can remove it again."""
        with self.lock:
            j = self.jobs[jid]
            if pending:
                j['pending'] = pending
            else:  # undone: a restart must not remove an id a later job may have taken
                j.pop('pending', None)
            self.save_record(j)

    def undo_pending(self, j):
        pend = j.get('pending') or {}
        pid = pend.get('project')
        if isinstance(pid, str) and PID.match(pid) and pid != 'ev':
            shutil.rmtree(self.projects_path(pid), ignore_errors=True)
        mid = pend.get('model')
        if isinstance(mid, str) and MODEL_ID.fullmatch(mid):
            self.drop_model(mid)
        j.pop('pending', None)

    # ---------- submit / cancel ----------
    def runners(self):
        c = config.load()
        cc, lim, u = claude_code.status(), claude_code.last_limit(), usage.load()
        return {'claude-code': {**cc, 'limit': lim} if cc['available'] and lim else cc, 'codex': {**codex_cli.status(), **({'usage': u['codex']} if 'codex' in u else {})},
                'gemini': gemini_cli.status(), 'api': {'configured': config.api_configured(c), **({'usage': u['api']} if 'api' in u else {})}}, c

    def submit(self, body):
        """Validates a POST /api/jobs body and queues the job. Returns its id. Raises BadInput / Unavailable."""
        if not isinstance(body, dict):
            raise BadInput('body must be an object')
        kind, project, inp = body.get('kind'), body.get('project'), body.get('input', {})
        if kind not in KINDS:
            raise BadInput('unknown kind')
        if not isinstance(inp, dict):
            raise BadInput('input must be an object')
        if project is not None and (not isinstance(project, str) or not PID.match(project)
                                    or not os.path.isfile(self.projects_path(project, 'plan.json'))):
            raise BadInput('no such project')
        if body.get('runner') not in (None, *config.RUNNERS):
            raise BadInput('runner must be "api", "claude-code", "codex" or "gemini"')
        model = body.get('model')
        if model is not None and (kind != 'model-from-request' or not body.get('runner')
                                  or not isinstance(model, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:/+@-]{0,199}', model)):
            raise BadInput('model requires a drawing runner and a valid model identifier')
        files, clean = getattr(self, 'check_' + kind.replace('-', '_'))(project, inp)
        c = config.load()
        runner = body.get('runner') or c.get('runner')
        if kind == photo.KIND:  # only runners that can make pictures (ai/photo.py capability)
            runner = photo.choose(c, body.get('runner'))
        elif kind == 'fix-notes':
            if body.get('runner') == 'api':
                raise BadInput('fix-notes runs on Claude Code, Codex or Gemini only')
            if runner == 'api':
                runner = None
        elif runner not in config.RUNNERS and config.api_configured(c):
            runner = 'api'
        if runner not in config.RUNNERS:
            probes = {'claude-code': claude_code.status, 'codex': codex_cli.status, 'gemini': gemini_cli.status}
            runner = next((r for r in config.CLI_RUNNERS if probes[r]()['available']), config.CLI_RUNNERS[0])
        if runner == 'api' and not config.api_configured(c):
            raise Unavailable('the model API is not set up (no API key)')
        if runner == 'claude-code' and not claude_code.status()['available']:
            raise Unavailable('Claude Code (the `claude` command) is not installed or does not start')
        if runner == 'codex' and not codex_cli.status()['available']:
            raise Unavailable('Codex CLI is not installed or does not support the required flags')
        if runner == 'gemini' and not gemini_cli.status()['available']:
            raise Unavailable('Gemini CLI is not installed or does not support the required flags')
        jid = time.strftime('%Y%m%d-%H%M%S-') + ''.join(secrets.choice(string.ascii_lowercase + string.digits) for _ in range(6))
        j = {'id': jid, 'kind': kind, 'project': project, 'runner': runner, 'state': 'queued', 'created': now_ms(), 'log': []}
        if kind == 'model-from-request':
            j['reviewRounds'] = config.review_rounds(c) if files else 0
            if model:
                j['model'] = model
            for key in ('request', 'requestKey', 'referenceModel'):
                if key in clean:
                    j[key] = clean[key]
        title = self.title(kind, project, clean)
        if title:
            j['title'] = title  # what the user calls it (the new project's name, the request's first line, the project's name)
        d = os.path.join(self.dir, jid)
        with self.lock:
            for key in ('requestKey' if 'requestKey' in j else 'request', 'referenceModel'):
                if key in j and any(old['kind'] == kind and old['project'] == project
                                    and old.get(key) == j[key] and old['state'] in ('queued', 'running')
                                    for old in self.jobs.values()):
                    raise Unavailable('a drawing is already queued or running for this model or request')
            os.makedirs(d, mode=0o700)
            try:
                for name, b in files:
                    with open(os.path.join(d, name), 'wb') as f:
                        f.write(b)
                with open(os.path.join(d, 'input.json'), 'w', encoding='utf-8') as f:
                    json.dump(clean, f, ensure_ascii=False, indent=1)
                self.save_record(j)
            except BaseException:
                shutil.rmtree(d, ignore_errors=True)
                raise
            self.jobs[jid] = j
            self.private[jid] = {'cancel': threading.Event(), 'input': clean, 'files': [n for n, _ in files]}
            self.prune()
        (self.model_q if kind == 'model-from-request' else self.q).put(jid)
        return jid

    def title(self, kind, project, clean):
        if kind == 'plan-from-image':
            return clean['name']
        if kind == photo.KIND:
            return clean['facts'].get('room')
        if kind == 'model-from-request':
            return re.sub(r'\s+', ' ', (clean.get('text') or clean.get('requestText') or '').split('\n')[0]).strip()[:80] or None
        try:
            with open(self.projects_path(project, 'plan.json'), encoding='utf-8-sig') as f:
                n = json.load(f).get('name')
            return n[:80] if isinstance(n, str) and n.strip() else project
        except (OSError, ValueError, AttributeError):
            return project

    def undo(self, jid):
        """Puts back the plan a done fix-notes job replaced (jobs/<id>/plan-before.json), only while the project's plan is
        still the one the job wrote. Returns an HTTP status: 204, 404 (no such job / nothing to undo), 409 (changed since)."""
        with self.lock:
            j = self.jobs.get(jid)
            if not j or j['kind'] != 'fix-notes' or j['state'] != 'done' or not (j.get('result') or {}).get('plan'):
                return 404, 'this job changed no plan'
            if j.get('undone'):
                return 409, 'already undone'
            d = os.path.join(self.dir, jid)
            plan_path = self.projects_path(j['project'], 'plan.json')
            try:
                with open(os.path.join(d, 'plan-before.json'), encoding='utf-8-sig') as f:
                    before = f.read()
            except (OSError, UnicodeDecodeError):
                return 404, 'the old plan is gone'
            with project_lock(j['project']):  # check and write as one step: no plan PUT can land in between
                if not j['result'].get('afterHash') or file_hash(plan_path) != j['result']['afterHash']:
                    return 409, 'the plan changed after the job (an edit in the app?); not undone'
                write_atomic(plan_path, before)
            j['undone'] = now_ms()
            j['log'].append(time.strftime('%H:%M:%S ') + 'undone: the old plan is back')
            self.save_record(j)
            return 204, None

    def cancel(self, jid):
        with self.lock:
            j = self.jobs.get(jid)
            if not j:
                return False
            if j['state'] in ('queued', 'running'):
                priv = self.private.get(jid, {})
                priv.get('cancel', threading.Event()).set()
                if priv.get('proc'):
                    claude_code.kill(priv['proc'])  # Claude Code stops now, not at the worker's next poll
                j.update(state='cancelled', finished=now_ms())
                j['log'].append(time.strftime('%H:%M:%S ') + 'cancelled')
                self.save_record(j)
            return True

    # ---------- input checks (at submit time: a bad input is a 400, not a failed job) ----------
    def images(self, lst, lo, hi, prefix):
        if not isinstance(lst, list) or not lo <= len(lst) <= hi:
            raise BadInput(f'{lo}-{hi} images needed' if lo else f'at most {hi} photos')
        return [(f'{prefix}-{i + 1}.{EXT[k]}', b) for i, (k, b) in enumerate(map(decode_image, lst))]

    def check_plan_from_image(self, project, inp):
        name, hint = inp.get('name'), inp.get('hint', '')
        if not isinstance(name, str) or not 1 <= sandbox.js_len(name.strip()) <= 80:  # UTF-16 units, as check-plan.mjs counts
            raise BadInput('name must be 1-80 characters')
        if not isinstance(hint, str) or len(hint) > 2000:
            raise BadInput('hint must be at most 2000 characters')
        files = self.images(inp.get('images'), 1, 4, 'image')
        clean = {'name': name.strip(), 'hint': hint.strip()}
        if inp.get('scale') is not None:
            sizes = [image_size(b) for _, b in files]
            clean['scale'], clean['sizes'] = check_scale(inp['scale'], sizes), sizes
        return files, clean

    def reference_dir(self, mid):
        return os.path.join(self.references, mid)

    def read_reference(self, mid):
        if not isinstance(mid, str) or not MODEL_ID.fullmatch(mid):
            raise BadInput('invalid catalog model id')
        folder = self.reference_dir(mid)
        if not os.path.isfile(os.path.join(folder, 'input.json')):
            # Earlier builds can still be redrawn while their original job is retained.
            original = next((j for j in self.list() if j['kind'] == 'model-from-request'
                             and j['state'] == 'done' and j.get('result', {}).get('model') == mid), None)
            if original:
                folder = os.path.join(self.dir, original['id'])
        try:
            with open(os.path.join(folder, 'input.json'), encoding='utf-8') as f:
                inp = json.load(f)
            files = sorted(n for n in os.listdir(folder) if REFERENCE_FILE.fullmatch(n))
        except FileNotFoundError:
            raise BadInput('catalog drawing reference not found') from None
        return folder, inp, files

    def job_input(self, jid):
        """A model-from-request job's own input for the failed-job card: (input dict, image file names, folder)."""
        j = self.get(jid)
        if not j or j['kind'] != 'model-from-request':
            raise BadInput('no such model job')
        folder = os.path.join(self.dir, jid)
        try:
            with open(os.path.join(folder, 'input.json'), encoding='utf-8') as f:
                inp = json.load(f)
            return inp, sorted(n for n in os.listdir(folder) if REFERENCE_FILE.fullmatch(n)), folder
        except (OSError, ValueError):
            raise BadInput('job input not found') from None

    def reference_photo(self, mid, number):
        folder, _, files = self.read_reference(mid)
        if not 1 <= number <= len(files):
            raise BadInput('reference photo not found')
        name = files[number - 1]
        with open(os.path.join(folder, name), 'rb') as f:
            return f.read(), MIME[name.rsplit('.', 1)[1]]

    def archive_reference(self, jid, mid, inp, photos):
        folder = self.reference_dir(mid)
        self.mkdir(folder)
        for name in photos:
            shutil.copyfile(os.path.join(self.dir, jid, name), os.path.join(folder, name))
        write_atomic(os.path.join(folder, 'input.json'), json.dumps(inp, ensure_ascii=False))

    def check_model_from_request(self, project, inp):
        if 'referenceModel' in inp:
            mid = inp['referenceModel']
            folder, original, names = self.read_reference(mid)
            clean = {k: original[k] for k in ('text', 'requestText', 'w', 'd', 'h') if k in original}
            if original.get('category') in sandbox.CATS:
                clean['category'] = original['category']
            clean['referenceModel'] = mid
            files = []
            try:
                for name in names:
                    with open(os.path.join(folder, name), 'rb') as f:
                        files.append((name, f.read()))
            except FileNotFoundError:
                raise BadInput('catalog drawing reference not found') from None
            return files, clean
        req, text = inp.get('request'), inp.get('text', '')
        if req is not None and (not isinstance(req, int) or isinstance(req, bool) or req < 1):
            raise BadInput('request must be a request id')
        if not isinstance(text, str) or len(text) > 4000:
            raise BadInput('text must be at most 4000 characters')
        if req is None and not text.strip():
            raise BadInput('request or text needed')
        size = {}
        for k in ('w', 'd', 'h'):
            v = inp.get(k)
            if v is not None:
                if not isinstance(v, (int, float)) or isinstance(v, bool) or not sandbox.SIZE[0] <= v <= sandbox.SIZE[1]:
                    raise BadInput(f'{k} must be metres ({sandbox.SIZE[0]:g}-{sandbox.SIZE[1]:g})')
                size[k] = v
        clean = {'text': text.strip(), **size}
        if 'category' in inp:
            if inp['category'] not in sandbox.CATS:
                raise BadInput('category must be one of ' + ', '.join(sandbox.CATS))
            clean['category'] = inp['category']
        files = self.images(inp.get('photos', []), 0, 4, 'photo')
        key = inp.get('requestKey')
        if key is not None:
            if not (project and req is not None and text.strip() and isinstance(key, str) and
                    re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}', key)):
                raise BadInput('requestKey requires a UUID, project, request and text')
            # A browser submission already has the current text and photos. A numbered mirror may refer to an older request.
            clean.update(request=req, requestKey=key)
            return files, clean
        block = self.request_block(project, req) if req is not None else None
        if req is not None and block is None:
            # the notes mirror (notlar/…/istekler.md) is only written by a localhost tab: when the browser sent the
            # request's own text, that is enough (its photos come in `photos`)
            if not text.strip():
                raise BadInput(f'request {req} not found in istekler.md')
            clean['request'] = req
        if block is not None:
            clean.update(request=req, requestText=block)
            mirror = [] if files else re.findall(r'(notlar/[A-Za-z0-9_/-]+\.jpg)', block)  # the browser's photos are the same ones
            for i, p in enumerate(mirror[:4]):
                name = p.rsplit('/', 1)[-1]
                if re.fullmatch(r'[A-Za-z0-9_-]{1,80}\.jpg', name):
                    full = os.path.join(self.notes_dir(project), name)
                    if os.path.isfile(full) and not os.path.islink(full):
                        with open(full, 'rb') as f:
                            files.append((f'request-{i + 1}.jpg', f.read()))
            if not size:  # "<w> × <d> × <h> cm" on the request's first line
                m = re.search(r'([\d.]+) × ([\d.]+) × ([\d.]+) cm', block.split('\n')[0])
                if m:
                    clean.update(w=float(m[1]) / 100, d=float(m[2]) / 100, h=float(m[3]) / 100)
        return files, clean

    def check_photo_from_render(self, project, inp):
        return photo.check(self, project, inp)

    def run_photo_from_render(self, j, priv):
        self._current.id = j['id']
        photo.run(self, j, priv)

    def check_fix_notes(self, project, inp):
        if project is None:
            raise BadInput('fix-notes needs a project')
        hint, notes = inp.get('hint', ''), inp.get('notes', '')
        if not isinstance(hint, str) or len(hint) > 2000:
            raise BadInput('hint must be at most 2000 characters')
        # the open notes as the browser has them: used when the notes mirror (written only by a localhost tab) is missing
        if not isinstance(notes, str) or len(notes) > NOTES_MAX:
            raise BadInput(f'notes must be at most {NOTES_MAX} characters')
        photos = inp.get('photos', [])
        if not isinstance(photos, list) or len(photos) > NOTE_PHOTOS:
            raise BadInput(f'at most {NOTE_PHOTOS} note photos')
        files = []
        for p in photos:
            if not isinstance(p, dict) or not isinstance(p.get('name'), str) or not NOTE_PHOTO.match(p['name']):
                raise BadInput('note photos must be { name: "n<id>-….jpg", data }')
            kind, b = decode_image(p.get('data'))
            if kind != 'jpeg':
                raise BadInput('note photos must be JPEG')
            files.append(('note-' + p['name'], b))
        clean = {'hint': hint.strip()}
        if notes.strip():
            clean['notes'] = notes
        return files, clean

    def notes_dir(self, project):
        return self.projects_path(project or 'ev', 'notlar')

    def request_block(self, project, req):
        try:
            with open(os.path.join(self.notes_dir(project), 'istekler.md'), encoding='utf-8') as f:
                lines = f.read().split('\n')
        except OSError:
            return None
        out = None
        for line in lines:
            if re.match(r'^\d+\. ', line):
                if out is not None:
                    break
                if line.startswith(f'{req}. '):
                    out = [line]
            elif out is not None:
                out.append(line)
        return '\n'.join(out).strip() if out else None

    # ---------- the workers ----------
    def worker(self, q):
        while True:
            jid = q.get()
            with self.lock:
                j = self.jobs.get(jid)
                if not j or j['state'] != 'queued':
                    continue
                j.update(state='running', started=now_ms())
                self.save_record(j)
                priv = self.private[jid]
            try:
                getattr(self, 'run_' + j['kind'].replace('-', '_'))(j, priv)
            except Cancelled:
                pass
            except Exception as e:  # any failure ends the job, never the worker
                if not priv['cancel'].is_set():
                    msg = TIMEOUT_ERROR if self.late(priv) else str(e) or type(e).__name__
                    self.log(jid, 'failed: ' + msg)
                    self.finish(jid, state='failed', error=msg)

    def check_cancel(self, priv):
        if priv['cancel'].is_set():
            raise Cancelled()

    @staticmethod
    def late(priv):
        """True once a job with a deadline (model-from-request) is past it."""
        return priv.get('deadline') is not None and time.monotonic() >= priv['deadline']

    def stop(self, priv):
        """What the runners poll as `cancelled()`: a cancel or the job's deadline."""
        return priv['cancel'].is_set() or self.late(priv)

    def prompt(self, kind, values):
        p = os.path.join(self.root, 'ai', 'prompts', kind + '.md')
        try:
            with open(p, encoding='utf-8') as f:
                text = f.read()
        except OSError:
            raise RuntimeError(f'prompt file ai/prompts/{kind}.md is missing')
        text = re.sub(r'\A\s*<!--.*?-->\s*', '', text, flags=re.S)  # a leading comment documents the placeholders
        return re.sub(r'\{\{([A-Z_]+)\}\}', lambda m: str(values[m[1]]) if m[1] in values else m[0], text)

    def ask_api(self, j, priv, prompt, images, fixture, check, tag=''):
        """Model API: one call, validated by `check(text)` -> (value, errors); one retry with the errors sent back."""
        c = config.load()
        if j.get('model'):
            c = {**c, 'model': j['model']}
        jid = j['id']
        msgs = [{'role': 'user', 'text': prompt, 'images': images}]
        for attempt in (1, 2):
            self.log(jid, f'asking {config.provider(c)} model {config.model(c)}' + (' again with the errors' if attempt == 2 else ''))
            text = self.call_abandonable(priv, lambda: providers.complete(c, None, msgs, fixture))
            with open(os.path.join(self.dir, jid, f'answer{tag}-{attempt}.txt'), 'w', encoding='utf-8') as f:
                f.write(text)
            value, errors = check(text)
            if not errors:
                return value
            self.log(jid, 'output rejected: ' + '; '.join(errors[:10]))
            msgs += [{'role': 'assistant', 'text': text},
                     {'role': 'user', 'text': 'Your output was rejected by the validator:\n- ' + '\n- '.join(errors[:30]) +
                      '\nFix every error and send the complete corrected output again, in the same format.'}]
        raise RuntimeError('the model output did not pass validation: ' + '; '.join(errors[:10]))

    def call_abandonable(self, priv, fn):
        """Runs a blocking provider call in its own thread so a cancel can abandon it (its result is discarded)."""
        box = {}

        def go():
            try:
                box['v'] = fn()
            except Exception as e:
                box['e'] = e
        t = threading.Thread(target=go, daemon=True)
        t.start()
        while t.is_alive():
            t.join(0.2)
            self.check_cancel(priv)
            if self.late(priv):
                raise TimeoutError(TIMEOUT_ERROR)  # the call is abandoned like a cancel
        self.check_cancel(priv)
        if 'e' in box:
            raise box['e']
        return box['v']

    # ---------- CLI runners in a throwaway work folder ----------
    def work_dir(self):
        """A fresh folder outside the repository (system temp, 0700) for one CLI run: it gets only copies of the
        job's inputs and read-only references, and the server reads back the one output file it names."""
        return os.path.realpath(tempfile.mkdtemp(prefix='homeplot-job-'))

    def run_claude(self, j, priv, prompt, work):
        def started(p):
            priv['proc'] = p
            if priv['cancel'].is_set():
                claude_code.kill(p)
        try:
            return claude_code.run(prompt, work, lambda: self.stop(priv), lambda s: self.log(j['id'], s), started=started, model=j.get('model'),
                                   activity=lambda tool, target: self.progress(j['id'], activity={'tool': tool, 'target': target}))
        finally:
            priv.pop('proc', None)

    def run_cli(self, j, priv, prompt, work, images=()):
        if j['runner'] == 'codex':
            return codex_cli.run(prompt, work, lambda: self.stop(priv), lambda s: self.log(j['id'], s), images, model=j.get('model'))
        if j['runner'] == 'gemini':
            return gemini_cli.run(prompt, work, lambda: self.stop(priv), lambda s: self.log(j['id'], s), model=j.get('model'))
        return self.run_claude(j, priv, prompt, work)

    def ask_cli(self, j, priv, prompt, inputs, out, kept, limit, what, check):
        """CLI counterpart of ask_api: the runner writes the file `out`, `check(text)` -> (value, errors) validates it; one
        retry with the errors, in a fresh work folder that holds only the inputs and the rejected file."""
        jid, text, ask = j['id'], None, prompt
        for attempt in (1, 2):
            work = self.work_dir()
            try:
                for n in inputs:
                    shutil.copyfile(os.path.join(self.dir, jid, n), os.path.join(work, n))
                if text is not None:
                    write_atomic(os.path.join(work, out), text)
                self.run_cli(j, priv, ask, work, inputs)
                self.check_cancel(priv)
                self.keep(jid, work, out, kept)
                text = self.read_output(work, out, limit)
            finally:
                shutil.rmtree(work, ignore_errors=True)
            if text is None:
                raise RuntimeError(f'The runner did not write {out}')
            value, errors = check(text)
            if not errors:
                return value
            self.log(jid, 'output rejected: ' + '; '.join(errors[:10]))
            ask = (prompt + f'\n\nYour earlier {out} is in the work folder. The validator rejected it:\n- ' + '\n- '.join(errors[:30]) +
                   f'\nEdit {out} so that every error is fixed and keep the rest as it is.')
        raise RuntimeError(f'the {what} did not pass validation: ' + '; '.join(errors[:10]))

    def keep(self, jid, work, name, as_name=None):
        """Copies a work-folder file into the job folder (the record of what the runner wrote)."""
        src = os.path.join(work, name)
        if os.path.isfile(src) and not os.path.islink(src):
            shutil.copyfile(src, os.path.join(self.dir, jid, as_name or name))

    @staticmethod
    def read_output(work, name, limit=4 * 1024 * 1024):
        """The output file Claude left in its work folder: a regular file (no link), at most `limit` bytes; else None."""
        p = os.path.join(work, name)
        if not os.path.isfile(p) or os.path.islink(p) or os.path.getsize(p) > limit:
            return None
        with open(p, encoding='utf-8', errors='replace') as f:
            return f.read()

    # ---------- plan checks ----------
    def plan_errors(self, plan, path):
        if not isinstance(plan, dict):
            return ['the plan must be a JSON object']
        errs = []
        for k, t in (('name', str), ('wallH', (int, float)), ('faceWalls', list), ('openings', list), ('rooms', list), ('defaultItems', list)):
            if not isinstance(plan.get(k), t) or isinstance(plan.get(k), bool):
                errs.append(f'"{k}" missing or of the wrong type')
        if not errs and not self.valid_plan(plan):
            errs.append('name must be 1-80 characters and wallH 1-10 m')
        if errs:
            return errs
        with open(path, 'w', encoding='utf-8') as f:
            f.write(self.dump_plan(plan))
        args = ['tools/check-plan.mjs', path]
        user_models = os.path.join(self.models_dir, 'models.json')
        if os.path.isfile(user_models):
            args += ['--models', user_models]
        return self.node_check(args, 'plan geometry')

    def node_check(self, args, what):
        """Runs one of the repository's own validators (trusted code, never a copy a job could edit) on a file, with a
        minimal environment; under the permission model when node has it (reads the repo and the file, writes nothing)."""
        node = shutil.which('node')
        if not node or not os.path.isfile(os.path.join(self.root, *args[0].split('/'))):
            self.current_log(f'{what} check skipped: ' + ('Node.js not found' if not node else args[0] + ' missing'))
            return []
        flag = sandbox.permission_flag(node)
        # Real paths both in the allow-list and on the command line: the permission model compares paths literally, so a
        # file under a symlinked folder (macOS: /var -> /private/var, the temp dir) is denied by its own real path's grant.
        root = os.path.realpath(self.root)
        cli_args = [a if a.startswith('--') else os.path.realpath(a) for a in args[1:]]
        files = [a for a in cli_args if not a.startswith('--')]
        perm = [flag, f'--allow-fs-read={root}', *(f'--allow-fs-read={a}' for a in files)] if flag else []
        try:
            r = subprocess.run([node, *perm, os.path.join(root, *args[0].split('/')), *cli_args], cwd=root, capture_output=True,
                               text=True, encoding='utf-8', errors='replace', timeout=120, stdin=subprocess.DEVNULL, env=sandbox.env())
        except (OSError, subprocess.SubprocessError) as e:
            return [f'{what} check could not run: {e}']
        try:
            out = json.loads(r.stdout)
        except ValueError:
            out = None
        if not isinstance(out, dict):
            return [] if r.returncode == 0 else [f'{what} check failed: ' + (r.stderr or r.stdout).strip()[-800:]]
        for w in out.get('warnings') or []:
            self.current_log('warning: ' + str(w))
        errs = [str(e) for e in out.get('errors') or []]
        return errs or ([] if out.get('ok', r.returncode == 0) else [f'{what} check failed'])

    def current_log(self, line):
        jid = getattr(self._current, 'id', None)
        if jid:
            self.log(jid, line)

    _current = threading.local()

    def sample_plan(self):
        """The example plan shown to models: a fixed file shipped with the prompts, never the user's own flat."""
        try:
            with open(os.path.join(self.root, 'ai', 'prompts', 'sample-plan.json'), encoding='utf-8') as f:
                return f.read()
        except OSError:
            return ''

    # ---------- plan-from-image ----------
    def run_plan_from_image(self, j, priv):
        jid, inp = j['id'], priv['input']
        self._current.id = jid
        d = os.path.join(self.dir, jid)
        imgs = [n for n in priv['files'] if n.startswith('image-')]
        scale, sizes = inp.get('scale') or [], [tuple(x) if x else None for x in inp.get('sizes') or []]
        for g in scale_groups(scale):
            self.log(jid, f'scale: image {g["image"] + 1} {g["mpp"]:.6f} m/px from {g["n"]} measurement' + ('s' if g['n'] > 1 else ''))
        cli = j['runner'] in config.CLI_RUNNERS
        values = {'SAMPLE_PLAN': self.sample_plan(), 'HINT': inp['hint'] or '(none)', 'NAME': inp['name'], 'SCALE': scale_prompt(scale, sizes),
                  'OUTPUT_PATH': 'plan.json' if cli else '', 'FLOORS': self.floors(), 'IMAGES': ', '.join(imgs)}
        prompt = self.prompt('plan-from-image', values)
        candidate = os.path.join(d, 'candidate.json')

        def check(text):
            raw = extract(text, ('json',))
            try:
                plan = json.loads(raw if raw is not None else text)
            except ValueError as e:
                return None, ['no ```json block with a valid plan JSON found' + (f' ({e})' if raw is not None else '')]
            if isinstance(plan, dict):
                plan['name'] = inp['name']
            return plan, self.plan_errors(plan, candidate)

        if not cli:
            with open(os.path.join(d, 'prompt.txt'), 'w', encoding='utf-8') as f:  # what the model was told (debugging, tests)
                f.write(prompt)
            images = [(MIME[n.rsplit('.', 1)[1]], open(os.path.join(d, n), 'rb').read()) for n in imgs]
            prompt += ('\n\nThe floor plan image(s) are attached. Reply with the complete plan as one ```json fenced block.')
            plan = self.ask_api(j, priv, prompt, images, fake_name(inp.get('hint'), 'plan-from-image'), check)
        else:
            prompt += (f'\n\nYou are in an empty work folder. Use the supplied floor plan images: {values["IMAGES"]}. '
                       'Open them all in one step. Write the complete plan JSON to plan.json in this folder and nothing else. The '
                       'server checks the file with tools/check-plan.mjs after you finish.')
            with open(os.path.join(d, 'prompt.txt'), 'w', encoding='utf-8') as f:
                f.write(prompt)
            plan = self.ask_cli(j, priv, prompt, imgs, 'plan.json', 'answer.json', 4 * 1024 * 1024, 'plan',
                                lambda text: check('```json\n' + text + '\n```'))
        self.check_cancel(priv)
        for line in plan_scale_warnings(plan, scale, sizes):
            self.log(jid, line)
        pid = self.new_project(plan, inp['name'], jid)
        if not self.finish(jid, state='done', result={'project': pid}):  # cancelled meanwhile: take it back
            shutil.rmtree(self.projects_path(pid), ignore_errors=True)
            self.set_pending(jid, None)
            raise Cancelled()
        self.log(jid, f'created project {pid}')

    def floors(self):
        """The floor presets a room may use (FLOORS in tools/check-plan.mjs), as a quoted list for prompts."""
        try:
            with open(os.path.join(self.root, 'tools', 'check-plan.mjs'), encoding='utf-8') as f:
                m = re.search(r'export const FLOORS = \[(.*?)\]', f.read(), re.S)
            names = re.findall(r"'([^']+)'", m[1]) if m else []
        except OSError:
            names = []
        return ', '.join(f'"{n}"' for n in names) or '"Meşe", "Beyaz mermer", "Gri seramik"'

    def new_project(self, plan, name, jid=None):
        base = getattr(self, 'projects_dir', os.path.join(self.root, 'projects'))
        os.makedirs(base, exist_ok=True)
        while True:
            have = {n.lower() for n in os.listdir(base)}  # case-insensitive file system (macOS APFS default): Ev = ev
            have.update(stored_ids())
            pid = slug(name, lambda i: i == 'ev' or i in have or os.path.lexists(os.path.join(base, i)), 'plan')
            try:
                os.mkdir(os.path.join(base, pid))  # claims the id atomically: never an existing project
                break
            except FileExistsError:
                continue
        if jid:
            self.set_pending(jid, {'project': pid})
        try:
            with project_lock(pid):
                write_atomic(os.path.join(base, pid, 'plan.json'), self.dump_plan(plan))
        except BaseException:
            shutil.rmtree(os.path.join(base, pid), ignore_errors=True)
            if jid:
                self.set_pending(jid, None)
            raise
        return pid

    # ---------- model-from-request ----------
    def taken_model_ids(self):
        """Every id in use across built-in and user/AI models, lowercased (case-insensitive file systems)."""
        ids = set()
        for md in dict.fromkeys((os.path.join(self.root, 'models'), self.models_dir)):
            try:
                with open(os.path.join(md, 'models.json'), encoding='utf-8') as f:
                    ids |= set(json.load(f))
            except (OSError, ValueError, TypeError):
                pass
            src_dir = os.path.join(md, 'src')
            if os.path.isdir(src_dir):
                ids |= {n[:-4] for n in os.listdir(src_dir) if n.endswith('.mjs')}
            if os.path.isdir(md):
                ids |= {n[:-4] for n in os.listdir(md) if n.endswith('.glb')}
        try:
            with open(os.path.join(self.root, 'src', 'catalog.js'), encoding='utf-8') as f:
                src = f.read()
            block = src.split('export const CATALOG = {', 1)[1].split('\n};', 1)[0]
            ids |= set(re.findall(r'^  ([A-Za-z0-9_-]+):', block, re.M))
        except (OSError, IndexError):
            pass
        if os.path.isdir(self.references):
            ids |= set(os.listdir(self.references))
        return {str(i).lower() for i in ids}

    def model_errors(self, src):
        """Cheap first filter (see MODEL_DENY): obvious mistakes go back to the model. Not a security check."""
        errs = []
        if not re.search(r'export\s+const\s+meta\b', src):
            errs.append('missing `export const meta = { … }`')
        if not re.search(r'export\s+function\s+build\b', src):
            errs.append('missing `export function build(g, { w, d, h, color })`')
        for mod in MODEL_IMPORTS.findall(src):
            if not (mod == 'three' or mod.startswith('three/addons/') or mod == '../../catalog.js'):
                errs.append(f'import from "{mod}" not allowed (only three, three/addons/… and ../../catalog.js)')
        bad = sorted(set(m.group(0) for m in MODEL_DENY.finditer(src)))
        if bad:
            errs.append('not allowed in a model source: ' + ', '.join(bad))
        if re.search(r'^\s*import\s+[\'"]', src, re.M):
            errs.append('bare imports not allowed')
        return errs

    def meta_errors(self, meta, inp):
        """Validate catalog metadata and the request association."""
        errs = sandbox.meta_rule_errors(meta)
        if errs:
            return errs
        if inp.get('request') is not None and meta.get('req') != inp['request']:
            errs.append(f'meta.req must be {inp["request"]}')
        return errs

    def drop_model(self, mid):
        shutil.rmtree(self.reference_dir(mid), ignore_errors=True)
        with lock_for(('models', 'catalog')):
            for p in (os.path.join(self.models_dir, 'src', mid + '.mjs'), os.path.join(self.models_dir, mid + '.glb')):
                if os.path.isfile(p):
                    os.remove(p)
            mp = os.path.join(self.models_dir, 'models.json')
            try:
                with open(mp, encoding='utf-8') as f:
                    m = json.load(f)
                if mid in m:
                    del m[mid]
                    write_atomic(mp, json.dumps(m, indent=2, ensure_ascii=False) + '\n')
            except (OSError, ValueError, TypeError):
                pass

    def install_model(self, job, mid, built, inp, photos):
        """Moves a validated build into the user models folder: source, GLB, manifest entry (atomic), recorded pending."""
        jid, meta = job['id'], built['meta']
        md = self.models_dir
        if mid in self.taken_model_ids():
            raise RuntimeError(f'model id {mid} was taken meanwhile')
        self.set_pending(jid, {'model': mid})
        try:
            self.archive_reference(jid, mid, inp, photos)
            extra = {'referencePhotos': len(photos)}
            if 'category' in inp:
                # The user's choice takes precedence over the generated model's suggestion.
                extra.update(cat=inp['category'], requestCategory=inp['category'])
            if 'requestKey' in inp:
                extra.update(requestProject=job['project'], requestKey=inp['requestKey'])
            if 'referenceModel' in inp:
                meta = {**meta, 'req': None}
                extra['referenceModel'] = inp['referenceModel']
            with lock_for(('models', 'catalog')):
                self.write_model(md, mid, built['src'], meta, built['glb'], extra)
        except BaseException:
            self.drop_model(mid)
            self.set_pending(jid, None)
            raise

    @staticmethod
    def write_model(md, mid, src, meta, glb, extra):
        os.makedirs(os.path.join(md, 'src'), exist_ok=True)
        write_atomic(os.path.join(md, 'src', mid + '.mjs'), src)
        tmp = os.path.join(md, f'.{mid}.glb.tmp')
        with open(tmp, 'wb') as f:
            f.write(glb)
        os.replace(tmp, os.path.join(md, mid + '.glb'))
        mp = os.path.join(md, 'models.json')
        try:
            with open(mp, encoding='utf-8') as f:
                manifest = json.load(f)
        except FileNotFoundError:
            manifest = {}
        if not isinstance(manifest, dict):
            raise RuntimeError('models/models.json is not an object')
        manifest[mid] = {**{k: meta[k] for k in sandbox.META_KEYS if k in meta}, 'glb': f'models/{mid}.glb', 'ai': True, **extra}
        write_atomic(mp, json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')

    def run_model_from_request(self, j, priv):
        jid, inp = j['id'], priv['input']
        self._current.id = jid
        d = os.path.join(self.dir, jid)
        try:
            limit = float(os.environ.get('HOMEPLOT_MODEL_DEADLINE') or MODEL_DEADLINE)
        except ValueError:
            limit = MODEL_DEADLINE
        priv['limit'], priv['deadline'] = limit, time.monotonic() + limit
        first = (inp.get('requestText') or inp.get('text') or '').split('\n')[0]
        name = re.sub(r'^\d+\.\s*(\[[^\]]*\]\s*)?', '', first).split(' · ')[0]
        taken = self.taken_model_ids()
        mid = slug(name, lambda i: i in taken, 'model')
        size = ' × '.join(f'{inp[k]:g}' for k in ('w', 'd', 'h')) if all(k in inp for k in ('w', 'd', 'h')) else \
            ' × '.join(f'{inp[k]:g}' if k in inp else '?' for k in ('w', 'd', 'h')) + ' (partly missing)' if any(k in inp for k in ('w', 'd', 'h')) else 'unknown'
        photos = [n for n in priv['files'] if n.startswith(('photo-', 'request-'))]
        req = '\n\n'.join(x for x in (inp.get('requestText'), inp.get('text')) if x)
        if 'category' in inp:
            req += f'\n\nSet meta.cat to "{inp["category"]}".'
        if inp.get('request') is not None:
            req = f'istek {inp["request"]} (set meta.req: {inp["request"]})\n\n' + req
        cli = j['runner'] in config.CLI_RUNNERS
        values = {'REQUEST': req, 'REQUEST_ID': inp.get('request') if inp.get('request') is not None else 'none', 'SIZE': size,
                  'MODEL_ID': mid, 'OUTPUT_PATH': f'{mid}.mjs' if cli else '', 'IMAGES': ', '.join(photos) or '(none)'}
        prompt = self.prompt('model-from-request', values)
        # the review rounds get the same rules and kit; the model's own source replaces the examples
        kit = '## File contract' + prompt.split('## File contract', 1)[-1].split('## Examples from', 1)[0]
        self.log(jid, f'model id {mid}')
        if not shutil.which('node'):
            raise RuntimeError('Node.js (`node`) is needed to export a model; install it from nodejs.org')
        built = {}
        steps = 3 + 2 * j['reviewRounds']  # draw, build, (render + review) per round, install
        self.progress(jid, 'draw', 1, steps)

        def build(src):
            """First filter, then the sandboxed build in jobs/<id>/build; the result is kept in `built` until installed."""
            errs = self.model_errors(src)
            if errs:
                return errs
            self.check_cancel(priv)

            def started(p):
                priv['proc'] = p
                if priv['cancel'].is_set():
                    claude_code.kill(p)
            meta, glb, got, out, errs = sandbox.build_model(self.root, src, os.path.join(d, 'build'), started=started,
                                                            timeout=max(5, min(180, priv['deadline'] - time.monotonic())))
            priv.pop('proc', None)
            self.check_cancel(priv)
            if out:
                self.log(jid, out.split('\n')[-1][:500])
            if not errs and glb_external(glb):
                errs = ['the GLB refers to outside files (a uri that is not data:); embed everything']
            if not errs:
                errs = self.meta_errors(meta, inp)
            if not errs:
                built.update(src=src, meta=meta, glb=glb)
            return errs

        def draft(src):
            self.progress(jid, 'build', 2, steps)
            errs = build(src)
            if errs:
                self.progress(jid, 'draw', 1, steps)  # goes back to the model once
            return src, errs

        if not cli:
            images = [(MIME[n.rsplit('.', 1)[1]], open(os.path.join(d, n), 'rb').read()) for n in photos]
            prompt += f'\n\nReply with the complete source of models/src/{mid}.mjs as one ```js fenced block.'

            def check(text):
                src = extract(text, ('js', 'javascript', 'mjs'))
                if src is None:
                    src = text if 'export const meta' in text and '```' not in text else None
                if src is None:
                    return None, ['no ```js block with the model source found']
                with open(os.path.join(d, 'model.mjs'), 'w', encoding='utf-8') as f:
                    f.write(src)
                return draft(src)

            self.ask_api(j, priv, prompt, images, fake_name(inp.get('text'), 'model-from-request'), check)
        else:
            prompt += (f'\n\nYou are in a work folder with photos ({values["IMAGES"]}). Write the '
                       f'model source to {mid}.mjs in this folder and change no other file. The server '
                       'builds the GLB and checks the size after you finish. Open all photos in one step, write the file in one '
                       'go and do not read it back.')
            self.ask_cli(j, priv, prompt, photos, f'{mid}.mjs', 'model.mjs', 1024 * 1024, 'model', draft)
        self.review_model(j, priv, values, kit, photos, built, build, fake_name(inp.get('text'), 'model-from-request'))
        self.check_cancel(priv)
        self.progress(jid, 'install', steps, steps)
        with self.install_lock:
            # the id comes from the model's own name: the request's first line can be any sentence ("Yüksek doğrulukta istiyorum.")
            mid = slug(built['meta'].get('name', ''), lambda i: i in self.taken_model_ids(), mid)
            self.log(jid, f'installing as {mid}')
            self.install_model(j, mid, built, inp, photos)
            if not self.finish(jid, state='done', result={'model': mid}):  # cancelled meanwhile: take it back
                self.drop_model(mid)
                self.set_pending(jid, None)
                raise Cancelled()
        shutil.rmtree(os.path.join(d, 'build'), ignore_errors=True)

    def review_model(self, j, priv, values, kit, photos, built, build, fixture):
        """For each visual review: render the current build (ai/render.py), show it beside the photos, take a corrected
        source. A round that changes nothing, a render that fails or a fix that does not build ends the rounds; the last
        good build stays in `built`. Never fails the job."""
        jid, d, cli = j['id'], os.path.join(self.dir, j['id']), j['runner'] in config.CLI_RUNNERS
        mid = values['MODEL_ID']
        rounds = j['reviewRounds']
        for rnd in range(1, rounds + 1):
            self.check_cancel(priv)
            if priv['deadline'] - time.monotonic() < priv['limit'] / 4:  # a round needs a render and a model call
                self.log(jid, f'review {rnd} skipped: not enough time left, keeping the previous model')
                return
            png, steps = f'render-{rnd}.png', 3 + 2 * rounds
            self.progress(jid, 'render', 1 + 2 * rnd, steps, round=rnd, rounds=rounds)
            why = render.render(built['glb'], os.path.join(d, png), cancelled=lambda: self.stop(priv))
            self.check_cancel(priv)
            if why:
                self.log(jid, f'review skipped: {why}')
                return
            self.log(jid, f'review {rnd}/{rounds}: comparing the render with the photos')
            self.progress(jid, 'review', 2 + 2 * rnd, steps, round=rnd, rounds=rounds)
            rv = {**values, 'ROUND': rnd, 'ROUNDS': rounds, 'RENDER': png,
                  'SOURCE': f'`{mid}.mjs` in the work folder.' if cli else '```js\n' + built['src'] + '\n```'}
            try:
                if cli:
                    rv['OUTPUT'] = (f'The work folder holds the photos, {png} and the current source as {mid}.mjs. If the '
                                    f'model needs fixing, edit {mid}.mjs (change no other file); if it already matches, leave '
                                    'it untouched. Open the photos, the render and the source in one step, make your edits in as few '
                                    'steps as you can and do not read the file back. Answer with one line: what you changed, or "no change". The '
                                    'server builds and renders it again.')
                    prompt = self.prompt('model-review', rv) + '\n\n# Reference: the source rules and the primitive kit\n\n' + kit
                    work = self.work_dir()
                    try:
                        for n in photos + [png]:
                            shutil.copyfile(os.path.join(d, n), os.path.join(work, n))
                        write_atomic(os.path.join(work, f'{mid}.mjs'), built['src'])
                        self.run_cli(j, priv, prompt, work, photos + [png])
                        self.check_cancel(priv)
                        self.keep(jid, work, f'{mid}.mjs', f'model-review-{rnd}.mjs')
                        src = self.read_output(work, f'{mid}.mjs', 1024 * 1024)
                    finally:
                        shutil.rmtree(work, ignore_errors=True)
                    if src is None or src == built['src']:
                        self.log(jid, f'review {rnd}: no change')
                        return
                    errs = build(src)
                    if errs:
                        self.log(jid, f'review {rnd}: the fix did not pass validation, keeping the previous model: ' + '; '.join(errs[:5]))
                        return
                else:
                    rv['OUTPUT'] = ('The photos come first, the render last. Reply with the complete corrected file as one ```js '
                                    'fenced block, or with only the word UNCHANGED if the model already matches.')
                    prompt = self.prompt('model-review', rv) + '\n\n# Reference: the source rules and the primitive kit\n\n' + kit
                    with open(os.path.join(d, png), 'rb') as f:
                        shot = f.read()
                    images = [(MIME[n.rsplit('.', 1)[1]], open(os.path.join(d, n), 'rb').read()) for n in photos] + [('image/png', shot)]

                    def check(text):
                        src = extract(text, ('js', 'javascript', 'mjs'))
                        if src is None and 'UNCHANGED' in text.upper():
                            return None, []
                        if src is None:
                            return None, ['no ```js block with the model source found (or reply UNCHANGED)']
                        if src == built['src']:
                            return None, []
                        return src, build(src)

                    src = self.ask_api(j, priv, prompt, images, fixture, check, f'-review-{rnd}')
                    if src is None:
                        self.log(jid, f'review {rnd}: no change')
                        return
            except Cancelled:
                raise
            except Exception as e:  # a failed review round keeps the model built so far
                self.check_cancel(priv)  # a cancel that killed the run is a cancel, not a failed round
                self.log(jid, f'review {rnd} failed, keeping the previous model: {e}')
                return
            self.log(jid, f'review {rnd}: model updated')

    # ---------- fix-notes (requires a CLI runner) ----------
    def run_fix_notes(self, j, priv):
        """Claude edits a COPY of the project's plan.json beside a copy of its notes (+ photos), in a work folder. The
        edited plan is applied only if it adds no plan error, and only if the project's plan did not change meanwhile
        (the user's tab may have saved Yapı edits); the old plan stays in jobs/<id>/plan-before.json for undo.
        Code changes are out of scope (an interactive `claude` in the Homeplot folder does those)."""
        jid, project = j['id'], j['project']
        self._current.id = jid
        d = os.path.join(self.dir, jid)
        notes_dir = self.notes_dir(project)
        notes = priv['input'].get('notes') or ''
        sent = bool(notes.strip())  # the text the user confirmed in the browser wins over a (possibly stale) notlar.md
        if sent:
            self.log(jid, 'notes from the browser')
        else:
            try:
                with open(os.path.join(notes_dir, 'notlar.md'), encoding='utf-8') as f:
                    notes = f.read()
            except OSError:
                notes = ''
        if not notes.strip():
            raise RuntimeError('this project has no notes (notlar.md is empty or missing)')
        plan_path = self.projects_path(project, 'plan.json')
        with open(plan_path, 'rb') as f:
            raw = f.read()
        start_hash = hashlib.sha256(raw).hexdigest()  # of the bytes on disk (a BOM included), as file_hash() reads them
        before = raw.decode('utf-8-sig')  # -sig: Notepad's BOM, like serve.py
        with open(os.path.join(d, 'plan-before.json'), 'w', encoding='utf-8') as f:
            f.write(before)
        try:
            name = json.loads(before).get('name') or project
        except (ValueError, AttributeError):
            name = project
        values = {'PROJECT': project, 'NAME': name, 'HINT': priv['input'].get('hint') or '(none)', 'NOTES': notes}
        prompt = self.prompt('fix-notes', values)
        work = self.work_dir()
        try:
            with open(os.path.join(work, 'plan.json'), 'w', encoding='utf-8') as f:
                f.write(before)
            with open(os.path.join(work, 'notlar.md'), 'w', encoding='utf-8') as f:
                f.write(notes)
            if sent:
                for n in priv['files']:  # note-<n<id>-….jpg>, checked at submit
                    shutil.copyfile(os.path.join(d, n), os.path.join(work, n[5:]))
            else:
                for n in open_note_photos(notes):
                    p = os.path.join(notes_dir, n)
                    if os.path.isfile(p) and not os.path.islink(p):
                        shutil.copyfile(p, os.path.join(work, n))
            images = sorted(n for n in os.listdir(work) if NOTE_PHOTO.match(n))
            result = self.run_cli(j, priv, prompt, work, images)
            self.check_cancel(priv)
            self.keep(jid, work, 'plan.json', 'plan-after.json')
            after = self.read_output(work, 'plan.json')
        finally:
            shutil.rmtree(work, ignore_errors=True)
        if after is None:
            raise RuntimeError('plan.json was removed or is not a plain file')
        res = {'summary': result[:4000]}
        if after != before:
            try:
                plan = json.loads(after)
            except ValueError as e:
                raise RuntimeError(f'the edited plan is not JSON ({e}); nothing was changed')
            try:
                old = json.loads(before)
            except ValueError:
                old = None
            old_errs = set(self.plan_errors(old, os.path.join(d, 'candidate-before.json')))
            new = [e for e in self.plan_errors(plan, os.path.join(d, 'candidate.json')) if e not in old_errs]
            if new:
                raise RuntimeError('the edited plan adds plan errors, nothing was changed: ' + '; '.join(new[:10]))
            self.check_cancel(priv)
            written = self.dump_plan(plan)
            with project_lock(project):  # check and write as one step: no plan PUT can land in between
                if file_hash(plan_path) != start_hash:
                    raise RuntimeError(f'projects/{project}/plan.json changed while the job ran (an edit in the app?); nothing was '
                                       f'changed. The edited plan is in jobs/{jid}/plan-after.json')
                write_atomic(plan_path, written)
                after_hash = file_hash(plan_path)
            res.update(plan=True, backup=f'jobs/{jid}/plan-before.json', afterHash=after_hash)
            self.log(jid, f'plan.json changed and passed validation; the old plan is kept in jobs/{jid}/plan-before.json')
        if not self.finish(jid, state='done', result=res) and res.get('plan'):  # cancelled meanwhile: put the old plan back
            with project_lock(project):
                if file_hash(plan_path) == res['afterHash']:
                    write_atomic(plan_path, before)
            raise Cancelled()


def glb_external(glb):
    """True when a GLB names a resource outside itself (buffers / images with a uri that is not data:): a loader
    would fetch it (the render page, the app). A file whose JSON chunk cannot be read counts as external."""
    try:
        n = struct.unpack_from('<I', glb, 12)[0]
        if glb[16:20] != b'JSON':
            return True
        doc = json.loads(glb[20:20 + n].decode('utf-8'))
    except (struct.error, ValueError, UnicodeDecodeError):
        return True
    if not isinstance(doc, dict):
        return True
    return any(not isinstance(x, dict) or ('uri' in x and not str(x['uri']).startswith('data:'))
               for k in ('buffers', 'images') for x in (doc.get(k) or []))


def fake_name(text, default):
    """Test mode only: a hint/text "fake:<name>" picks fixture <name>.txt."""
    if os.environ.get('HOMEPLOT_AI_FAKE') and isinstance(text, str) and text.startswith('fake:'):
        return re.sub(r'[^a-z0-9-]', '', text[5:].split()[0] if text[5:].split() else '') or default
    return default
