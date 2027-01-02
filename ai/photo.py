"""photo-from-render: a photorealistic picture of one camera angle, made by a runner that can really generate images
(Codex's image tool, the Antigravity CLI's image tool, the OpenAI or Gemini image API). Claude Code cannot.

The result goes into the project's render gallery as a normal render file; what marks it as AI lives in its camera
sidecar (`ai: { runner, model, ref }`), so a project copy and a backup / restore carry it. `ref` names the reference
picture in the same gallery; a reference taken just for this job has `ref: true` in its sidecar and is not listed."""
import json, math, os, re, shutil
from urllib.parse import urlparse

from . import cli, codex_cli, config, gemini_cli, providers
from .files import project_lock, write_atomic

KIND = 'photo-from-render'
NAMES = {'codex': 'Codex', 'gemini': 'Antigravity (agy)'}
OUTPUT_MAX = 15 * 1024 * 1024  # = serve.py's limit for one render
SIDE = (256, 8192)
LIMIT = 600  # seconds for one CLI run
WISHES_MAX = 300
RENDER_NAME = re.compile(r'^\d{10,14}-[a-z0-9]{1,24}-\d{2,5}x\d{2,5}\.(?:jpg|png)$')  # = serve.py RENDER_FILE
UUID = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', re.I)
SIGNATURES = ((b'\xff\xd8\xff', 'jpg'), (b'\x89PNG\r\n\x1a\n', 'png'))


def api_kind(c):
    """'openai' | 'gemini' when the configured model API has an image edit endpoint at its own default address, else None."""
    if config.provider(c) != 'openai' or not config.api_key(c):
        return None
    url = urlparse(config.base_url(c))
    if url.scheme != 'https':
        return None
    return {'api.openai.com': 'openai', 'generativelanguage.googleapis.com': 'gemini'}.get(url.hostname)


def codex_ready():
    return codex_cli.status()['available'] and cli.status(codex_cli.executable(), ('features', 'list'),
                                                         ('image_generation',), codex_cli._ENV)['available']


def capability(c):
    """The one place that says who can make a picture; GET /api/ai serves it and submit() enforces it."""
    kind = api_kind(c)
    return {
        'claude-code': {'available': False},
        'codex': {'available': codex_ready(), 'model': 'image_gen'},
        'gemini': {'available': gemini_cli.status()['available'], 'model': 'generate_image'},
        'api': {'available': bool(kind), 'model': providers.IMAGE_MODEL.get(kind)},
    }


def choose(c, wanted):
    """The runner for a job: the asked one when it can, else the configured default when it can, else the first that can."""
    from .jobs import Unavailable
    cap = capability(c)
    if wanted:
        if not cap.get(wanted, {}).get('available'):
            raise Unavailable(f'{wanted} cannot generate images')
        return wanted
    for runner in (c.get('runner'), 'codex', 'gemini', 'api'):
        if cap.get(runner, {}).get('available'):
            return runner
    raise Unavailable('no runner that can generate images')


# ---------- input ----------
def text(v, limit=80):
    return re.sub(r'[\x00-\x1f\x7f<>]+', ' ', v).strip()[:limit] if isinstance(v, str) else ''


def number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and abs(v) < 1e6


def clean_pose(p):
    """The camera as render.js saves it, rebuilt from known keys only (it goes into the sidecar), else None."""
    if not isinstance(p, dict) or p.get('mode') not in (2, 3):
        return None
    vec = lambda a: isinstance(a, list) and len(a) == 3 and all(map(number, a))
    if not (vec(p.get('pos')) and vec(p.get('target')) and number(p.get('fov')) and number(p.get('zoom'))):
        return None
    return {'mode': p['mode'], 'pos': [round(float(v), 3) for v in p['pos']],
            'target': [round(float(v), 3) for v in p['target']], 'fov': p['fov'], 'zoom': p['zoom']}


def clean_facts(f):
    """Design facts for the prompt: user-typed names, so they are data, bounded and stripped here."""
    if not isinstance(f, dict):
        return {}
    out = {k: text(f[k]) for k in ('view', 'room', 'floor', 'light', 'window') if text(f.get(k))}
    items = []
    for it in (f.get('items') if isinstance(f.get('items'), list) else [])[:40]:
        if not isinstance(it, dict) or not text(it.get('name')):
            continue
        row = {'name': text(it['name'])}
        if isinstance(it.get('color'), str) and re.fullmatch(r'#[0-9a-fA-F]{6}', it['color']):
            row['color'] = it['color']
        if all(number(it.get(k)) for k in ('w', 'd', 'h')):
            row['size_cm'] = [round(it[k]) for k in ('w', 'd', 'h')]
        items.append(row)
    if items:
        out['items'] = items
    return out


def sidecar(manager, project, name):
    return manager.projects_path(project, 'renders', name.rsplit('.', 1)[0] + '.json')


def read_render(manager, project, name):
    """(bytes, camera or None) of a picture already in the project's gallery."""
    from .jobs import BadInput
    if not isinstance(name, str) or not RENDER_NAME.fullmatch(name):
        raise BadInput('no such render')
    path = manager.projects_path(project, 'renders', name)
    with project_lock(project):
        if not os.path.isfile(path) or os.path.islink(path) or os.path.getsize(path) > OUTPUT_MAX:
            raise BadInput('no such render')
        with open(path, 'rb') as f:
            data = f.read()
        try:
            with open(sidecar(manager, project, name), encoding='utf-8-sig') as f:
                cam = json.load(f)
        except (OSError, ValueError):
            cam = None
    return data, cam


def check(manager, project, inp):
    """Validates the job input at submit time. Returns (files for the job folder, clean input)."""
    from .jobs import BadInput, IMAGE_MAX, decode_image, image_size
    if project is None:
        raise BadInput('photo-from-render needs a project')
    if 'retryOf' in inp:  # the same reference and wishes again, from an earlier job's folder
        old = manager.get(inp['retryOf']) if isinstance(inp['retryOf'], str) else None
        if not old or old['kind'] != KIND or old['project'] != project:
            raise BadInput('no such photo job')
        folder = os.path.join(manager.dir, old['id'])
        try:
            with open(os.path.join(folder, 'input.json'), encoding='utf-8') as f:
                clean = json.load(f)
            name = next(n for n in ('reference.jpg', 'reference.png') if os.path.isfile(os.path.join(folder, n)))
            with open(os.path.join(folder, name), 'rb') as f:
                return [(name, f.read())], clean
        except (OSError, ValueError, StopIteration):
            raise BadInput('job input not found') from None
    wishes, variant = inp.get('wishes', ''), inp.get('variant', 'main')
    if not isinstance(wishes, str) or len(wishes) > WISHES_MAX:
        raise BadInput(f'wishes must be at most {WISHES_MAX} characters')
    if not isinstance(variant, str) or not re.fullmatch(r'[a-z0-9]{1,24}', variant):
        raise BadInput('variant must be a variant id')
    source = inp.get('source')
    if source is not None:
        data, cam = read_render(manager, project, source)
        pose = clean_pose(cam)
        variant = source.split('-')[1]
    else:
        kind, data = decode_image(inp.get('image'))
        if kind == 'webp':
            raise BadInput('the reference must be JPEG or PNG')
        pose = clean_pose(inp.get('pose'))
    size = image_size(data)
    ext = next((e for sig, e in SIGNATURES if data.startswith(sig)), None)
    if not ext or not size or not all(SIDE[0] <= s <= SIDE[1] for s in size) or len(data) > IMAGE_MAX:
        raise BadInput(f'the reference must be a JPEG or PNG of {SIDE[0]}-{SIDE[1]} px and at most 7 MB')
    clean = {'variant': variant, 'wishes': text(wishes, WISHES_MAX), 'facts': clean_facts(inp.get('facts')),
             'pose': pose, 'source': source}
    return [('reference.' + ext, data)], clean


# ---------- run ----------
def newest(folder):
    """The newest regular picture file directly in `folder` (no links, dot files ignored), else None."""
    if not os.path.isdir(folder) or os.path.islink(folder):
        return None
    found = [e for e in os.scandir(folder) if not e.name.startswith('.') and e.name.lower().endswith(('.png', '.jpg', '.jpeg'))
             and e.is_file(follow_symlinks=False)]
    return max(found, key=lambda e: e.stat().st_mtime_ns).path if found else None


def read_picture(path):
    if not path or os.path.getsize(path) > OUTPUT_MAX:
        return None
    with open(path, 'rb') as f:
        return f.read()


def find_id(event, key):
    """event[key] or event[<child>][key] when it is a UUID (it becomes part of a path), else None."""
    for v in (event, *[x for x in event.values() if isinstance(x, dict)]):
        if isinstance(v.get(key), str) and UUID.match(v[key]):
            return v[key]
    return None


def codex_home():
    return os.environ.get('CODEX_HOME') or os.path.join(os.path.expanduser('~'), '.codex')


def gemini_brain():
    return os.path.join(os.path.expanduser('~'), '.gemini', 'antigravity-cli', 'brain')


def generate_cli(manager, j, priv, prompt, reference):
    """One CLI run in a throwaway folder. The CLI's own image tool saves the picture in the CLI's data folder, under
    the id of this run; the server reads that one file. Returns (bytes or None, the CLI's last words)."""
    jid, runner, ids = j['id'], j['runner'], {}
    work = manager.work_dir()
    log, stop = lambda s: manager.log(jid, s), lambda: manager.stop(priv)
    key = 'thread_id' if runner == 'codex' else 'conversation_id'

    def seen(event):
        ids.setdefault(key, find_id(event, key))
        if not ids[key]:
            del ids[key]
    try:
        name = os.path.basename(reference)
        shutil.copyfile(reference, os.path.join(work, name))
        if runner == 'codex':
            prompt += ('\n\nThe reference picture is attached. Use your built-in image generation tool exactly once, with the '
                       'attached picture as the image to edit. Run no commands and write no files; reply with one short sentence '
                       '(say why if you could not make the picture).')
            said = codex_cli.run(prompt, work, stop, log, (name,), limit=LIMIT, extra=('--enable', 'image_generation'), event=seen)
            where = [os.path.join(codex_home(), 'generated_images', ids[key])] if key in ids else []
            where.append(os.path.join(work, 'generated_images'))
        else:
            prompt += (f'\n\nThe reference picture is {os.path.join(work, name)}. Use your image generation tool exactly once, '
                       'passing that file as the input image to edit. Do not write or edit any file; reply with one short sentence '
                       '(say why if you could not make the picture).')
            said = gemini_cli.run(prompt, work, stop, log, limit=LIMIT, event=seen)
            where = [os.path.join(gemini_brain(), ids[key])] if key in ids else []
        path = next(filter(None, map(newest, where)), None)
        return read_picture(path), said
    finally:
        shutil.rmtree(work, ignore_errors=True)


def run(manager, j, priv):
    from .jobs import Cancelled, MIME, image_size, now_ms
    from .jobs import fake_name
    jid, inp, project = j['id'], priv['input'], j['project']
    folder = os.path.join(manager.dir, jid)
    reference = os.path.join(folder, priv['files'][0])
    with open(reference, 'rb') as f:
        ref_data = f.read()
    rw, rh = image_size(ref_data)
    prompt = manager.prompt(KIND, {'FACTS': json.dumps(inp['facts'], ensure_ascii=False, indent=1) if inp['facts'] else '(none)',
                                   'WISHES': json.dumps(inp['wishes'], ensure_ascii=False) if inp['wishes'] else '(none)',
                                   'SIZE': f'{rw} x {rh}'})
    with open(os.path.join(folder, 'prompt.txt'), 'w', encoding='utf-8') as f:
        f.write(prompt)
    manager.progress(jid, 'generate', 1, 2)
    c = config.load()
    if j['runner'] == 'api':
        kind = api_kind(c)
        model = providers.IMAGE_MODEL.get(kind)
        if not kind:
            raise RuntimeError('the model API cannot generate images (settings changed?)')
        manager.log(jid, f'asking {kind} image model {model}')
        mime = MIME[reference.rsplit('.', 1)[1]]
        data = manager.call_abandonable(priv, lambda: providers.image(c, kind, prompt, ref_data, mime, (rw, rh),
                                                                      fake_name(inp['wishes'], KIND)))
        said = ''
    else:
        model = capability(c)[j['runner']]['model']
        data, said = generate_cli(manager, j, priv, prompt, reference)
    manager.check_cancel(priv)
    if said:
        manager.log(jid, str(said)[:500])
    ext = next((e for sig, e in SIGNATURES if data and data.startswith(sig)), None)
    size = image_size(data) if ext else None
    if not size or len(data) > OUTPUT_MAX or not all(SIDE[0] <= s <= SIDE[1] for s in size):
        raise RuntimeError('no usable image came back' + (f': {str(said).strip()[:300]}' if said else ''))
    manager.progress(jid, 'save', 2, 2)
    meta = {'runner': j['runner'], 'model': model}
    name, written = save(manager, project, inp, (ref_data, reference.rsplit('.', 1)[1], (rw, rh)), (data, ext, size), meta, now_ms())
    if not manager.finish(jid, state='done', result={'project': project, 'render': name}):  # cancelled meanwhile
        with project_lock(project):
            for p in written:
                if os.path.isfile(p):
                    os.remove(p)
        raise Cancelled()
    manager.log(jid, f'saved {name} to the render gallery')


def save(manager, project, inp, reference, picture, meta, ts):
    """Writes the picture (and the reference, when it is not a gallery picture already) under the project's lock.
    Returns (picture file name, every file written)."""
    folder = manager.projects_path(project, 'renders')
    written = []

    def put(at, data, ext, size, extra):
        name = f'{at}-{inp["variant"]}-{size[0]}x{size[1]}.{ext}'
        cam = sidecar(manager, project, name)
        write_atomic(cam, json.dumps({**(inp['pose'] or {}), **extra}))  # sidecar first, as serve.py does
        written.append(cam)
        write_atomic(os.path.join(folder, name), data)
        written.append(os.path.join(folder, name))
        return name

    with project_lock(project):
        if not os.path.isfile(manager.projects_path(project, 'plan.json')):
            raise RuntimeError('the project was deleted while the picture was made')
        os.makedirs(folder, exist_ok=True)
        taken = {n.split('-')[0] for n in os.listdir(folder)}
        while str(ts) in taken or str(ts + 1) in taken:
            ts += 2
        try:
            ref = inp['source']
            if not ref or not os.path.isfile(os.path.join(folder, ref)):
                ref = put(ts, *reference, {'ref': True})
            name = put(ts + 1, *picture, {'ai': {**meta, 'ref': ref}})
        except BaseException:
            for p in written:
                if os.path.isfile(p):
                    os.remove(p)
            raise
    return name, written
