# AI settings: which runner, which provider/base URL/model, and the API key. Stored in ~/.homeplot/config.json
# (env HOMEPLOT_CONFIG overrides the path), written atomically, user-only permissions where the OS allows.
# The key never leaves this module except into a provider request: public() reports only whether one is set.
import json, os, threading
from urllib.parse import urlparse

PROVIDERS = ('anthropic', 'openai')
RUNNERS = ('api', 'claude-code')
DEFAULT_MODEL = {'anthropic': 'claude-sonnet-5-5', 'openai': 'gpt-4o'}
DEFAULT_BASE = {'anthropic': 'https://api.anthropic.com', 'openai': 'https://api.openai.com/v1'}
ENV_KEYS = {'anthropic': 'ANTHROPIC_API_KEY', 'openai': 'OPENAI_API_KEY'}
_lock = threading.Lock()


def path():
    return os.environ.get('HOMEPLOT_CONFIG') or os.path.join(os.path.expanduser('~'), '.homeplot', 'config.json')


def load():
    try:
        with open(path(), encoding='utf-8') as f:
            c = json.load(f)
        return c if isinstance(c, dict) else {}
    except (OSError, ValueError):
        return {}


def save(c):
    p = path()
    os.makedirs(os.path.dirname(p) or '.', exist_ok=True)
    tmp = p + '.tmp'
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)  # created user-only (POSIX); Windows ignores the mode
    with os.fdopen(fd, 'w', encoding='utf-8') as f:
        json.dump(c, f, indent=2)
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, p)


def provider(c):
    return c.get('provider') if c.get('provider') in PROVIDERS else 'anthropic'


def model(c):
    return c.get('model') or DEFAULT_MODEL[provider(c)]


def base_url(c):
    return (c.get('baseUrl') or DEFAULT_BASE[provider(c)]).rstrip('/')


def api_key(c):
    """The file's key, else HOMEPLOT_API_KEY, else the provider's usual env var. '' when none."""
    return c.get('apiKey') or os.environ.get('HOMEPLOT_API_KEY') or os.environ.get(ENV_KEYS[provider(c)]) or ''


def is_local(c):
    """A local OpenAI-compatible server (Ollama, LM Studio) needs no key."""
    host = urlparse(c.get('baseUrl') or '').hostname or ''
    return provider(c) == 'openai' and host in ('localhost', '127.0.0.1', '::1')


def api_configured(c):
    return bool(api_key(c)) or is_local(c)


def public(c):
    r = c.get('runner')
    return {'runner': r if r in RUNNERS else None, 'provider': provider(c), 'baseUrl': c.get('baseUrl') or '',
            'model': model(c), 'keySet': bool(api_key(c))}


def update(body):
    """Applies a PUT /api/ai/config body. Returns (config, error message or None)."""
    if not isinstance(body, dict):
        return None, 'body must be an object'
    extra = set(body) - {'runner', 'provider', 'baseUrl', 'model', 'apiKey'}
    if extra:
        return None, 'unknown field: ' + ', '.join(sorted(extra))
    if 'runner' in body and body['runner'] is not None and body['runner'] not in RUNNERS:
        return None, 'runner must be "api", "claude-code" or null'
    if 'provider' in body and body['provider'] not in PROVIDERS:
        return None, 'provider must be "anthropic" or "openai"'
    if 'baseUrl' in body:
        u = body['baseUrl']
        if not isinstance(u, str) or len(u) > 500:
            return None, 'baseUrl must be a string'
        if u:
            p = urlparse(u)
            if p.scheme not in ('http', 'https') or not p.hostname or any(ch.isspace() for ch in u):
                return None, 'baseUrl must be an http(s) URL'
    if 'model' in body and (not isinstance(body['model'], str) or len(body['model']) > 200 or any(ch.isspace() for ch in body['model'])):
        return None, 'model must be a string of at most 200 characters, no spaces'
    if 'apiKey' in body and (not isinstance(body['apiKey'], str) or len(body['apiKey']) > 500 or any(ch.isspace() for ch in body['apiKey'])):
        return None, 'apiKey must be a string without spaces'
    with _lock:
        c = load()
        for k in ('runner', 'provider', 'baseUrl', 'model', 'apiKey'):
            if k in body:
                if body[k] in (None, ''):
                    c.pop(k, None)  # "" / null = back to the default (apiKey "" removes the key)
                else:
                    c[k] = body[k]
        save(c)
    return c, None
