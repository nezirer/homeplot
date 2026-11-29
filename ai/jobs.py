# AI jobs: a queue run by one background worker thread, one job at a time. Each job keeps its JSON and inputs in
# jobs/<id>/ (env HOMEPLOT_JOBS_DIR overrides the folder, for tests); the last 50 are kept, in memory and on disk.
# Every output is validated by the server before it is written: an AI never overwrites a project or a model.
import base64, binascii, json, math, os, queue, random, re, shutil, string, struct, subprocess, threading, time

from . import claude_code, config, providers

KEEP = 50
JOB_ID = re.compile(r'^[a-z0-9-]{6,40}$')
PID = re.compile(r'^[a-z0-9-]{2,40}$')
KINDS = ('plan-from-image', 'model-from-request', 'fix-notes')
IMAGE_MAX = 8 * 1024 * 1024
DATA_URL = re.compile(r'^data:image/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$')
SIGS = {'jpeg': (b'\xff\xd8\xff',), 'png': (b'\x89PNG',), 'webp': (b'RIFF',)}
EXT = {'jpeg': 'jpg', 'png': 'png', 'webp': 'webp'}
MIME = {'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'png': 'image/png', 'webp': 'image/webp'}
TR = str.maketrans({'ç': 'c', 'ğ': 'g', 'ı': 'i', 'İ': 'i', 'ö': 'o', 'ş': 's', 'ü': 'u', 'Ç': 'c', 'Ğ': 'g', 'Ö': 'o', 'Ş': 's', 'Ü': 'u'})
# Model sources are run by node (export.mjs imports them), so a model-written source may only build geometry.
MODEL_IMPORTS = re.compile(r"""^\s*import\s[^;]*?from\s+['"]([^'"]+)['"]""", re.M)
MODEL_DENY = re.compile(r'\b(process|require|child_process|globalThis|global|eval|Function|fetch|XMLHttpRequest|WebSocket|Deno|Bun|import\s*\(|import\.meta)\b')


class BadInput(Exception):
    pass


class Unavailable(Exception):
    pass


class Cancelled(Exception):
    pass


def now_ms():
    return int(time.time() * 1000)


def slug(name, taken, fallback):
    """Same rule as projects.js slug(): Turkish letters folded, a-z0-9 and -, 2-40 chars, unique with -2, -3…"""
    base = re.sub(r'[^a-z0-9]+', '-', str(name).translate(TR).lower().encode('ascii', 'ignore').decode()).strip('-')[:34].rstrip('-')
    if len(base) < 2:
        base = fallback
    cid, n = base, 2
    while taken(cid):
        cid, n = f'{base}-{n}', n + 1
    return cid


def decode_image(s):
    if not isinstance(s, str):
        raise BadInput('images must be data URLs')
    m = DATA_URL.match(s)
    if not m:
        raise BadInput('images must be JPEG, PNG or WebP data URLs')
    kind = 'jpeg' if m[1] == 'jpg' else m[1]
    if len(m[2]) > IMAGE_MAX * 4 // 3 + 16:
        raise BadInput('image larger than 8 MB')
    try:
        b = base64.b64decode(re.sub(r'\s', '', m[2]), validate=True)
    except (binascii.Error, ValueError):
        raise BadInput('image data is not base64')
    if len(b) > IMAGE_MAX:
        raise BadInput('image larger than 8 MB')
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
    def __init__(self, root, valid_plan, dump_plan):
        self.root = root
        self.valid_plan, self.dump_plan = valid_plan, dump_plan
        self.dir = os.environ.get('HOMEPLOT_JOBS_DIR') or os.path.join(root, 'jobs')
        self.jobs = {}  # id -> job dict (the public record)
        self.private = {}  # id -> { cancel: Event, input: dict (decoded) }
        self.lock = threading.Lock()
        self.q = queue.Queue()
        self.load()
        threading.Thread(target=self.worker, daemon=True, name='homeplot-jobs').start()

    # ---------- records ----------
    def load(self):
        """Jobs from an earlier run, listed again; one that was queued or running then is marked failed."""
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
            if j.get('state') in ('queued', 'running'):
                j.update(state='failed', error='the server stopped before the job finished', finished=j.get('finished') or now_ms())
                self.save_record(j)
            self.jobs[j['id']] = j
        self.prune()

    def save_record(self, j):
        d = os.path.join(self.dir, j['id'])
        os.makedirs(d, exist_ok=True)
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
        with self.lock:
            j = self.jobs[jid]
            if j['state'] == 'cancelled':
                return
            j.update(kw, finished=now_ms())
            self.save_record(j)

    # ---------- submit / cancel ----------
    def runners(self):
        c = config.load()
        return {'claude-code': claude_code.status(), 'api': {'configured': config.api_configured(c)}}, c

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
                                    or not os.path.isfile(os.path.join(self.root, 'projects', project, 'plan.json'))):
            raise BadInput('no such project')
        if body.get('runner') not in (None, 'api', 'claude-code'):
            raise BadInput('runner must be "api" or "claude-code"')
        files, clean = getattr(self, 'check_' + kind.replace('-', '_'))(project, inp)
        status, c = self.runners()
        runner = body.get('runner') or c.get('runner')
        if kind == 'fix-notes':
            if body.get('runner') not in (None, 'claude-code'):  # the configured default runner does not count here
                raise BadInput('fix-notes runs on Claude Code only')
            runner = 'claude-code'
        if runner is None:  # auto: the model API when set up, else Claude Code
            runner = 'api' if status['api']['configured'] else 'claude-code'
        if runner == 'api' and not status['api']['configured']:
            raise Unavailable('the model API is not set up (no API key)')
        if runner == 'claude-code' and not status['claude-code']['available']:
            raise Unavailable('Claude Code (the `claude` command) is not installed or does not start')
        jid = time.strftime('%Y%m%d-%H%M%S-') + ''.join(random.choices(string.ascii_lowercase + string.digits, k=6))
        j = {'id': jid, 'kind': kind, 'project': project, 'runner': runner, 'state': 'queued', 'created': now_ms(), 'log': []}
        d = os.path.join(self.dir, jid)
        os.makedirs(d)
        for name, b in files:
            with open(os.path.join(d, name), 'wb') as f:
                f.write(b)
        with open(os.path.join(d, 'input.json'), 'w', encoding='utf-8') as f:
            json.dump(clean, f, ensure_ascii=False, indent=1)
        with self.lock:
            self.jobs[jid] = j
            self.private[jid] = {'cancel': threading.Event(), 'input': clean, 'files': [n for n, _ in files]}
            self.save_record(j)
            self.prune()
        self.q.put(jid)
        return jid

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
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80:
            raise BadInput('name must be 1-80 characters')
        if not isinstance(hint, str) or len(hint) > 2000:
            raise BadInput('hint must be at most 2000 characters')
        files = self.images(inp.get('images'), 1, 4, 'image')
        clean = {'name': name.strip(), 'hint': hint.strip()}
        if inp.get('scale') is not None:
            sizes = [image_size(b) for _, b in files]
            clean['scale'], clean['sizes'] = check_scale(inp['scale'], sizes), sizes
        return files, clean

    def check_model_from_request(self, project, inp):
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
                if not isinstance(v, (int, float)) or isinstance(v, bool) or not 0.005 <= v <= 10:
                    raise BadInput(f'{k} must be metres (0.005-10)')
                size[k] = v
        clean = {'text': text.strip(), **size}
        files = self.images(inp.get('photos', []), 0, 4, 'photo')
        if req is not None:
            block = self.request_block(project, req)
            if block is None:
                raise BadInput(f'request {req} not found in istekler.md')
            clean.update(request=req, requestText=block)
            for i, p in enumerate(re.findall(r'(notlar/[A-Za-z0-9_/-]+\.jpg)', block)[:4]):
                full = os.path.join(self.root, *p.split('/'))
                if os.path.isfile(full) and len(files) < 8:
                    with open(full, 'rb') as f:
                        files.append((f'request-{i + 1}.jpg', f.read()))
            if not size:  # "<w> × <d> × <h> cm" on the request's first line
                m = re.search(r'([\d.]+) × ([\d.]+) × ([\d.]+) cm', block.split('\n')[0])
                if m:
                    clean.update(w=float(m[1]) / 100, d=float(m[2]) / 100, h=float(m[3]) / 100)
        return files, clean

    def check_fix_notes(self, project, inp):
        if project is None:
            raise BadInput('fix-notes needs a project')
        hint = inp.get('hint', '')
        if not isinstance(hint, str) or len(hint) > 2000:
            raise BadInput('hint must be at most 2000 characters')
        return [], {'hint': hint.strip()}

    def notes_dir(self, project):
        return os.path.join(self.root, 'notlar') if project in (None, 'ev') else os.path.join(self.root, 'notlar', project)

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

    # ---------- the worker ----------
    def worker(self):
        while True:
            jid = self.q.get()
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
                    msg = str(e) or type(e).__name__
                    self.log(jid, 'failed: ' + msg)
                    self.finish(jid, state='failed', error=msg)

    def check_cancel(self, priv):
        if priv['cancel'].is_set():
            raise Cancelled()

    def prompt(self, kind, values):
        p = os.path.join(self.root, 'ai', 'prompts', kind + '.md')
        try:
            with open(p, encoding='utf-8') as f:
                text = f.read()
        except OSError:
            raise RuntimeError(f'prompt file ai/prompts/{kind}.md is missing')
        text = re.sub(r'\A\s*<!--.*?-->\s*', '', text, flags=re.S)  # a leading comment documents the placeholders
        return re.sub(r'\{\{([A-Z_]+)\}\}', lambda m: str(values[m[1]]) if m[1] in values else m[0], text)

    def ask_api(self, j, priv, prompt, images, fixture, check):
        """Model API: one call, validated by `check(text)` -> (value, errors); one retry with the errors sent back."""
        c = config.load()
        jid = j['id']
        msgs = [{'role': 'user', 'text': prompt, 'images': images}]
        for attempt in (1, 2):
            self.log(jid, f'asking {config.provider(c)} model {config.model(c)}' + (' again with the errors' if attempt == 2 else ''))
            text = self.call_abandonable(priv, lambda: providers.complete(c, None, msgs, fixture))
            with open(os.path.join(self.dir, jid, f'answer-{attempt}.txt'), 'w', encoding='utf-8') as f:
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
        self.check_cancel(priv)
        if 'e' in box:
            raise box['e']
        return box['v']

    def run_claude(self, j, priv, prompt, allowed):
        add = [] if os.path.abspath(self.dir).startswith(os.path.abspath(self.root) + os.sep) else [os.path.abspath(self.dir)]
        def started(p):
            priv['proc'] = p
            if priv['cancel'].is_set():
                claude_code.kill(p)
        return claude_code.run(prompt, self.root, allowed, priv['cancel'].is_set, lambda s: self.log(j['id'], s), add, started=started)

    def rel(self, *parts):
        """A path for prompts: relative to the repo root when inside it, forward slashes."""
        p = os.path.join(*parts)
        r = os.path.relpath(p, self.root)
        return (p if r.startswith('..') else r).replace(os.sep, '/')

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
        return self.node_check(['tools/check-plan.mjs', path], 'plan geometry')

    def node_check(self, args, what):
        node = shutil.which('node')
        if not node or not os.path.isfile(os.path.join(self.root, *args[0].split('/'))):
            self.current_log(f'{what} check skipped: ' + ('Node.js not found' if not node else args[0] + ' missing'))
            return []
        try:
            r = subprocess.run([node, *args], cwd=self.root, capture_output=True, text=True, encoding='utf-8', errors='replace',
                               timeout=120, stdin=subprocess.DEVNULL, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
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

    # ---------- plan-from-image ----------
    def run_plan_from_image(self, j, priv):
        jid, inp = j['id'], priv['input']
        self._current.id = jid
        d = os.path.join(self.dir, jid)
        imgs = [n for n in priv['files'] if n.startswith('image-')]
        out = os.path.join(d, 'plan.json')
        try:
            with open(os.path.join(self.root, 'projects', 'ev', 'plan.json'), encoding='utf-8') as f:
                sample = f.read()
        except OSError:
            sample = ''
        scale, sizes = inp.get('scale') or [], [tuple(x) if x else None for x in inp.get('sizes') or []]
        for g in scale_groups(scale):
            self.log(jid, f'scale: image {g["image"] + 1} {g["mpp"]:.6f} m/px from {g["n"]} measurement' + ('s' if g['n'] > 1 else ''))
        values = {'SAMPLE_PLAN': sample, 'HINT': inp['hint'] or '(none)', 'NAME': inp['name'], 'SCALE': scale_prompt(scale, sizes), 'JOB_DIR': self.rel(d),
                  'OUTPUT': self.rel(out), 'OUTPUT_PATH': self.rel(out) if j['runner'] == 'claude-code' else '', 'FLOORS': self.floors(), 'IMAGES': ', '.join(self.rel(d, n) for n in imgs), 'RUNNER': j['runner']}
        prompt = self.prompt('plan-from-image', values)
        with open(os.path.join(d, 'prompt.txt'), 'w', encoding='utf-8') as f:  # what the model was told (debugging, tests)
            f.write(prompt)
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

        if j['runner'] == 'api':
            images = [(MIME[n.rsplit('.', 1)[1]], open(os.path.join(d, n), 'rb').read()) for n in imgs]
            prompt += ('\n\nThe floor plan image(s) are attached. Reply with the complete plan as one ```json fenced block.')
            plan = self.ask_api(j, priv, prompt, images, fake_name(inp.get('hint'), 'plan-from-image'), check)
        else:
            prompt += (f'\n\nThe floor plan image(s): {values["IMAGES"]} (read them with the Read tool). '
                       f'Write the complete plan JSON to {values["OUTPUT"]} and nothing else; do not touch projects/. '
                       'You may check it with `node tools/check-plan.mjs ' + values['OUTPUT'] + '`.')
            self.run_claude(j, priv, prompt, ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash(node tools/check-plan.mjs:*)'])
            self.check_cancel(priv)
            try:
                with open(out, encoding='utf-8') as f:
                    text = f.read()
            except OSError:
                raise RuntimeError(f'Claude Code did not write {values["OUTPUT"]}')
            plan, errs = check('```json\n' + text + '\n```')
            if errs:
                raise RuntimeError('the plan did not pass validation: ' + '; '.join(errs[:10]))
        self.check_cancel(priv)
        for line in plan_scale_warnings(plan, scale, sizes):
            self.log(jid, line)
        pid = self.new_project(plan, inp['name'])
        self.log(jid, f'created project {pid}')
        self.finish(jid, state='done', result={'project': pid})

    def floors(self):
        """The floor presets a room may use (FLOORS in tools/check-plan.mjs), as a quoted list for prompts."""
        try:
            with open(os.path.join(self.root, 'tools', 'check-plan.mjs'), encoding='utf-8') as f:
                m = re.search(r'export const FLOORS = \[(.*?)\]', f.read(), re.S)
            names = re.findall(r"'([^']+)'", m[1]) if m else []
        except OSError:
            names = []
        return ', '.join(f'"{n}"' for n in names) or '"Meşe", "Beyaz mermer", "Gri seramik"'

    def new_project(self, plan, name):
        base = os.path.join(self.root, 'projects')
        os.makedirs(base, exist_ok=True)
        while True:
            pid = slug(name, lambda i: i == 'ev' or os.path.lexists(os.path.join(base, i)), 'plan')
            try:
                os.mkdir(os.path.join(base, pid))  # claims the id atomically: never an existing project
                break
            except FileExistsError:
                continue
        tmp = os.path.join(base, pid, '.plan.json.tmp')
        with open(tmp, 'w', encoding='utf-8') as f:
            f.write(self.dump_plan(plan))
        os.replace(tmp, os.path.join(base, pid, 'plan.json'))
        return pid

    # ---------- model-from-request ----------
    def taken_model_ids(self):
        ids = set()
        try:
            with open(os.path.join(self.root, 'models', 'models.json'), encoding='utf-8') as f:
                ids |= set(json.load(f))
        except (OSError, ValueError, TypeError):
            pass
        try:
            with open(os.path.join(self.root, 'catalog.js'), encoding='utf-8') as f:
                src = f.read()
            block = src.split('export const CATALOG = {', 1)[1].split('\n};', 1)[0]
            ids |= set(re.findall(r'^  ([A-Za-z0-9_-]+):', block, re.M))
        except (OSError, IndexError):
            pass
        src_dir = os.path.join(self.root, 'models', 'src')
        if os.path.isdir(src_dir):
            ids |= {n[:-4] for n in os.listdir(src_dir) if n.endswith('.mjs')}
        return ids

    def model_errors(self, src):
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

    def export_model(self, mid):
        node = shutil.which('node')
        if not node:
            raise RuntimeError('Node.js (`node`) is needed to export a model; install it from nodejs.org')
        r = subprocess.run([node, 'models/export.mjs', mid], cwd=self.root, capture_output=True, text=True, encoding='utf-8',
                           errors='replace', timeout=180, stdin=subprocess.DEVNULL, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        out = (r.stdout + r.stderr).strip()
        if r.returncode:
            return [('export failed: ' + out[-1500:]) if out else 'export failed'], out
        warn = [ln for ln in out.split('\n') if ln.startswith('warning:')]
        return warn, out

    def meta_errors(self, mid, inp):
        """The exported entry must have the asked size (2 cm) and point back at its request."""
        try:
            with open(os.path.join(self.root, 'models', 'models.json'), encoding='utf-8') as f:
                e = json.load(f)[mid]
        except (OSError, ValueError, KeyError, TypeError):
            return ['the export did not record the model in models/models.json']
        errs = [f'meta.{k} is {e.get(k)} m but the request asks for {inp[k]:g} m' for k in ('w', 'd', 'h')
                if k in inp and not (isinstance(e.get(k), (int, float)) and abs(e[k] - inp[k]) <= 0.02)]
        if inp.get('request') is not None and e.get('req') != inp['request']:
            errs.append(f'meta.req must be {inp["request"]}')
        return errs

    def drop_model(self, mid):
        for p in (os.path.join(self.root, 'models', 'src', mid + '.mjs'), os.path.join(self.root, 'models', mid + '.glb')):
            if os.path.isfile(p):
                os.remove(p)
        mp = os.path.join(self.root, 'models', 'models.json')
        try:
            with open(mp, encoding='utf-8') as f:
                m = json.load(f)
            if mid in m:
                del m[mid]
                tmp = mp + '.tmp'
                with open(tmp, 'w', encoding='utf-8') as f:
                    f.write(json.dumps(m, indent=2, ensure_ascii=False) + '\n')
                os.replace(tmp, mp)
        except (OSError, ValueError, TypeError):
            pass

    def run_model_from_request(self, j, priv):
        jid, inp = j['id'], priv['input']
        self._current.id = jid
        d = os.path.join(self.dir, jid)
        first = (inp.get('requestText') or inp.get('text') or '').split('\n')[0]
        name = re.sub(r'^\d+\.\s*(\[[^\]]*\]\s*)?', '', first).split(' · ')[0]
        taken = self.taken_model_ids()
        mid = slug(name, lambda i: i in taken, 'model')
        size = ' × '.join(f'{inp[k]:g}' for k in ('w', 'd', 'h')) if all(k in inp for k in ('w', 'd', 'h')) else \
            ' × '.join(f'{inp[k]:g}' if k in inp else '?' for k in ('w', 'd', 'h')) + ' (partly missing)' if any(k in inp for k in ('w', 'd', 'h')) else 'unknown'
        photos = [n for n in priv['files'] if n.startswith(('photo-', 'request-'))]
        req = '\n\n'.join(x for x in (inp.get('requestText'), inp.get('text')) if x)
        if inp.get('request') is not None:
            req = f'istek {inp["request"]} (set meta.req: {inp["request"]})\n\n' + req
        src_rel = f'models/src/{mid}.mjs'
        values = {'REQUEST': req, 'REQUEST_ID': inp.get('request') if inp.get('request') is not None else 'none', 'SIZE': size,
                  'MODEL_ID': mid, 'OUTPUT': self.rel(d, 'model.mjs') if j['runner'] == 'api' else src_rel, 'JOB_DIR': self.rel(d),
                  'OUTPUT_PATH': src_rel if j['runner'] == 'claude-code' else '',
                  'IMAGES': ', '.join(self.rel(d, n) for n in photos) or '(none)', 'RUNNER': j['runner']}
        prompt = self.prompt('model-from-request', values)
        self.log(jid, f'model id {mid}')
        src_path = os.path.join(self.root, 'models', 'src', mid + '.mjs')
        os.makedirs(os.path.dirname(src_path), exist_ok=True)

        def install_and_export(src):
            errs = self.model_errors(src)
            if errs:
                return errs
            self.check_cancel(priv)
            with open(src_path, 'w', encoding='utf-8') as f:
                f.write(src)
            errs, out = self.export_model(mid)
            if out:
                self.log(jid, out.split('\n')[-1][:500])
            if not errs:
                errs = self.meta_errors(mid, inp)
            if errs:
                self.drop_model(mid)
            return errs

        if j['runner'] == 'api':
            if os.path.lexists(src_path):
                raise RuntimeError(f'{src_rel} already exists')
            images = [(MIME[n.rsplit('.', 1)[1]], open(os.path.join(d, n), 'rb').read()) for n in photos]
            prompt += f'\n\nReply with the complete source of {src_rel} as one ```js fenced block.'

            def check(text):
                src = extract(text, ('js', 'javascript', 'mjs'))
                if src is None:
                    src = text if 'export const meta' in text and '```' not in text else None
                if src is None:
                    return None, ['no ```js block with the model source found']
                with open(os.path.join(d, 'model.mjs'), 'w', encoding='utf-8') as f:
                    f.write(src)
                return src, install_and_export(src)

            try:
                self.ask_api(j, priv, prompt, images, fake_name(inp.get('text'), 'model-from-request'), check)
            except BaseException:
                self.drop_model(mid)
                raise
        else:
            if not shutil.which('node'):
                raise RuntimeError('Node.js (`node`) is needed to export a model; install it from nodejs.org')
            prompt += (f'\n\nReference photos: {values["IMAGES"]} (read them with the Read tool). Write the model source to '
                       f'{src_rel}, then run `node models/export.mjs {mid}`; change no other file.')
            try:
                self.run_claude(j, priv, prompt, ['Read', 'Write', 'Edit', 'Glob', 'Grep', f'Bash(node models/export.mjs {mid})'])
                self.check_cancel(priv)
                try:
                    with open(src_path, encoding='utf-8') as f:
                        src = f.read()
                except OSError:
                    raise RuntimeError(f'Claude Code did not write {src_rel}')
                errs = install_and_export(src)  # the server re-checks and re-exports whatever Claude left
                if errs:
                    raise RuntimeError('the model did not pass validation: ' + '; '.join(errs[:10]))
            except BaseException:
                self.drop_model(mid)
                raise
        if priv['cancel'].is_set():
            self.drop_model(mid)
            raise Cancelled()
        self.finish(jid, state='done', result={'model': mid})

    # ---------- fix-notes (Claude Code only: needs a tool loop) ----------
    def run_fix_notes(self, j, priv):
        jid, project = j['id'], j['project']
        self._current.id = jid
        notes_dir = self.notes_dir(project)
        try:
            with open(os.path.join(notes_dir, 'notlar.md'), encoding='utf-8') as f:
                notes = f.read()
        except OSError:
            notes = ''
        if not notes.strip():
            raise RuntimeError('this project has no notes (notlar.md is empty or missing)')
        plan_path = os.path.join(self.root, 'projects', project, 'plan.json')
        with open(plan_path, encoding='utf-8') as f:
            before = f.read()
        with open(os.path.join(self.dir, jid, 'plan-before.json'), 'w', encoding='utf-8') as f:
            f.write(before)
        try:
            name = json.loads(before).get('name') or project
        except (ValueError, AttributeError):
            name = project
        values = {'PROJECT': project, 'NAME': name, 'HINT': priv['input'].get('hint') or '(none)', 'NOTES': notes, 'NOTES_FILE': self.rel(notes_dir, 'notlar.md'),
                  'PLAN_FILE': self.rel(plan_path), 'JOB_DIR': self.rel(self.dir, jid), 'RUNNER': 'claude-code'}
        prompt = self.prompt('fix-notes', values)
        allowed = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash(npm test)', 'Bash(node tools/check-plan.mjs:*)',
                   'Bash(node models/export.mjs:*)', 'Bash(git log:*)', 'Bash(git diff:*)', 'Bash(git status)']
        result = self.run_claude(j, priv, prompt, allowed)
        with open(plan_path, encoding='utf-8') as f:
            after = f.read()
        if after != before:
            try:
                plan = json.loads(after)
            except ValueError:
                plan = None
            errs = self.plan_errors(plan, os.path.join(self.dir, jid, 'candidate.json'))
            if errs:
                with open(plan_path, 'w', encoding='utf-8') as f:
                    f.write(before)
                raise RuntimeError('the edited plan did not pass validation and was restored: ' + '; '.join(errs[:10]))
            self.log(jid, 'plan.json changed and passed validation')
        self.finish(jid, state='done', result={'summary': result[:4000]})


def fake_name(text, default):
    """Test mode only: a hint/text "fake:<name>" picks fixture <name>.txt."""
    if os.environ.get('HOMEPLOT_AI_FAKE') and isinstance(text, str) and text.startswith('fake:'):
        return re.sub(r'[^a-z0-9-]', '', text[5:].split()[0] if text[5:].split() else '') or default
    return default
