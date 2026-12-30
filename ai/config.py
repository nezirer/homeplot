# AI settings: which runner, which provider/base URL/model, and the API key. Stored in ~/.homeplot/config.json
# (env HOMEPLOT_CONFIG overrides the path, env HOMEPLOT_HOME the folder), written atomically, user-only permissions
# where the OS allows. The key never leaves this module except into a provider request: public() reports only whether
# one is set. A change of provider or base URL drops the stored key (it must never go to a host it was not entered for).
import ipaddress, json, os, threading
from urllib.parse import urlparse

PROVIDERS = ('anthropic', 'openai')
CLI_RUNNERS = ('claude-code', 'codex', 'gemini')
RUNNERS = ('api', *CLI_RUNNERS)
DEFAULT_MODEL = {'anthropic': 'claude-sonnet-5-5', 'openai': 'gpt-4o'}
DEFAULT_BASE = {'anthropic': 'https://api.anthropic.com', 'openai': 'https://api.openai.com/v1'}
ENV_KEYS = {'anthropic': 'ANTHROPIC_API_KEY', 'openai': 'OPENAI_API_KEY'}
_lock = threading.Lock()


def home():
    """Homeplot's per-user folder (config, access token): env HOMEPLOT_HOME, else the folder of HOMEPLOT_CONFIG, else ~/.homeplot."""
    if os.environ.get('HOMEPLOT_HOME'):
        return os.environ['HOMEPLOT_HOME']
    if os.environ.get('HOMEPLOT_CONFIG'):
        return os.path.dirname(os.path.abspath(os.environ['HOMEPLOT_CONFIG']))
    return os.path.join(os.path.expanduser('~'), '.homeplot')


def make_home(d):
    """Creates the folder user-only (0700)."""
    if not os.path.isdir(d):
        os.makedirs(d, mode=0o700, exist_ok=True)
        try:
            os.chmod(d, 0o700)
        except OSError:
            pass


def path():
    return os.environ.get('HOMEPLOT_CONFIG') or os.path.join(home(), 'config.json')


class ConfigError(Exception):
    """The config file exists but cannot be read or parsed: never saved over (the key in it would be lost)."""


def load(strict=False):
    """The config ({} when there is none). A file that cannot be read/parsed is {} too, or ConfigError when strict."""
    p = path()
    try:
        with open(p, encoding='utf-8-sig') as f:  # -sig: a file saved by Notepad starts with a BOM
            c = json.load(f)
        if not isinstance(c, dict):
            raise ValueError('not an object')
        return c
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as e:
        if strict:
            raise ConfigError(f'{p} cannot be read ({e}); fix or remove the file, Homeplot does not overwrite it')
        return {}


def save(c):
    p = path()
    make_home(os.path.dirname(os.path.abspath(p)))
    tmp = p + '.tmp'
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)  # created user-only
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
    """The file's key, else HOMEPLOT_API_KEY, else the provider's usual env var. '' when none.
    Env keys only go to the provider's default address: a changed base URL needs its own key in the config."""
    if c.get('apiKey'):
        return c['apiKey']
    if base_url(c) != DEFAULT_BASE[provider(c)]:
        return ''
    return os.environ.get('HOMEPLOT_API_KEY') or os.environ.get(ENV_KEYS[provider(c)]) or ''


def is_loopback(url):
    """True for http(s)://localhost or a loopback IP literal (127.0.0.0/8, ::1). A name like 127.evil.example is not."""
    try:
        host = (urlparse(url or '').hostname or '').lower().rstrip('.')
    except ValueError:
        return False
    if host == 'localhost':
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def is_local(c):
    """A local OpenAI-compatible server (Ollama, LM Studio) needs no key."""
    return provider(c) == 'openai' and is_loopback(c.get('baseUrl'))


def api_configured(c):
    return bool(api_key(c)) or is_local(c)


def review_rounds(c):
    value = c.get('reviewRounds')
    return value if type(value) is int and 0 <= value <= 2 else 1


def public(c):
    r = c.get('runner')
    return {'runner': r if r in RUNNERS else None, 'provider': provider(c), 'baseUrl': c.get('baseUrl') or '',
            'model': model(c), 'reviewRounds': review_rounds(c), 'keySet': bool(api_key(c))}


def update(body):
    """Applies a PUT /api/ai/config body. Returns (config, error message or None, key cleared?).
    Raises ConfigError when the existing file cannot be parsed (it is left as it is)."""
    if not isinstance(body, dict):
        return None, 'body must be an object', False
    extra = set(body) - {'runner', 'provider', 'baseUrl', 'model', 'reviewRounds', 'apiKey'}
    if extra:
        return None, 'unknown field: ' + ', '.join(sorted(extra)), False
    rounds = body.get('reviewRounds')
    if rounds not in (None, '') and (type(rounds) is not int or not 0 <= rounds <= 2):
        return None, 'reviewRounds must be 0, 1 or 2', False
    if 'runner' in body and body['runner'] is not None and body['runner'] not in RUNNERS:
        return None, 'runner must be "api", "claude-code", "codex", "gemini" or null', False
    if body.get('provider') is not None and body['provider'] not in PROVIDERS:
        return None, 'provider must be "anthropic" or "openai"', False
    if body.get('baseUrl') is not None:
        u = body['baseUrl']
        if not isinstance(u, str) or len(u) > 500:
            return None, 'baseUrl must be a string', False
        if u:
            p = urlparse(u)
            if p.scheme not in ('http', 'https') or not p.hostname or any(ch.isspace() for ch in u):
                return None, 'baseUrl must be an http(s) URL', False
            if p.scheme == 'http' and not is_loopback(u):
                return None, 'baseUrl must use https (http only for localhost / 127.0.0.1)', False
    if body.get('model') is not None and (not isinstance(body['model'], str) or len(body['model']) > 200 or any(ch.isspace() for ch in body['model'])):
        return None, 'model must be a string of at most 200 characters, no spaces', False
    if body.get('apiKey') is not None and (not isinstance(body['apiKey'], str) or len(body['apiKey']) > 500 or any(ch.isspace() for ch in body['apiKey'])):
        return None, 'apiKey must be a string without spaces', False
    with _lock:
        c = load(strict=True)
        before = (provider(c), base_url(c))
        for k in ('runner', 'provider', 'baseUrl', 'model', 'reviewRounds', 'apiKey'):
            if k in body:
                if body[k] in (None, ''):
                    c.pop(k, None)  # "" / null = back to the default (apiKey "" removes the key)
                else:
                    c[k] = body[k]
        # the stored key belongs to the host it was entered for: a new provider or address drops it unless this
        # same request brings a new key (otherwise PUT { baseUrl: <any host> } + a job would send the key there)
        cleared = (provider(c), base_url(c)) != before and 'apiKey' in c and not body.get('apiKey')
        if cleared:
            del c['apiKey']
        save(c)
    return c, None, cleared
