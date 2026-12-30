# Usage limits the providers report for free, kept in ~/.homeplot/usage.json (numbers only, never a key or text):
#   api   = the rate-limit response headers of the last model-API call (Anthropic `anthropic-ratelimit-*`, OpenAI-style `x-ratelimit-*`)
#   codex = a `rate_limits` object in the Codex CLI's --json event stream, when it sends one
# Nothing here ever makes a request of its own. Claude Code keeps its own file (claude_code.save_limit); agy (Gemini) reports nothing.
# shortcut: the Codex field names are the ones its rollout / app-server events use (used_percent, window_minutes,
# resets_at | resets_in_seconds, camelCase too); `codex exec --json` is not confirmed to send them, so nothing shows until it does.
import json, os, re, threading, time
from datetime import datetime

from . import config
from .files import write_atomic

_lock = threading.Lock()


def path():
    return os.path.join(config.home(), 'usage.json')


def load():
    try:
        with open(path(), encoding='utf-8') as f:
            r = json.load(f)
        return r if isinstance(r, dict) else {}
    except (OSError, ValueError):
        return {}


def save(key, rec):
    with _lock:
        data = load()
        data[key] = rec
        try:
            config.make_home(config.home())
            write_atomic(path(), json.dumps(data))
        except OSError:
            pass


def tokens(total_in, cached, out):
    """The job log's line about one CLI run (all its turns together)."""
    return f'tokens: {total_in:,} in ({cached:,} from cache), {out:,} out'


def _num(v):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    return v if v == v and abs(v) < 1e15 else None


def _reset(v, now):
    """Epoch seconds from an RFC 3339 time (Anthropic) or a duration like 1s / 6m0s / 20ms (OpenAI-style)."""
    if not v:
        return None
    v = str(v).strip()
    try:
        return int(datetime.fromisoformat(v.replace('Z', '+00:00')).timestamp())
    except ValueError:
        pass
    parts = re.findall(r'([\d.]+)(ms|h|m|s)', v)
    if not parts or ''.join(a + b for a, b in parts) != v:
        return None
    return int(now + sum(float(a) * {'h': 3600, 'm': 60, 's': 1, 'ms': 0.001}[b] for a, b in parts))


def from_headers(host, headers, now=None):
    """{ at, host, requests?, tokens? } each { limit, remaining, resetsAt } from the response headers, or None."""
    now = now or time.time()
    get = lambda k: headers.get(k)
    rec = {}
    for kind, anthropic, openai in (('requests', ('requests',), 'requests'), ('tokens', ('tokens', 'input-tokens'), 'tokens')):
        for a in anthropic:
            lim, rem = _num(get(f'anthropic-ratelimit-{a}-limit')), _num(get(f'anthropic-ratelimit-{a}-remaining'))
            reset = get(f'anthropic-ratelimit-{a}-reset')
            if lim is None and rem is None:
                continue
            rec[kind] = {'limit': lim, 'remaining': rem, 'resetsAt': _reset(reset, now)}
            break
        else:
            lim, rem = _num(get(f'x-ratelimit-limit-{openai}')), _num(get(f'x-ratelimit-remaining-{openai}'))
            if lim is not None or rem is not None:
                rec[kind] = {'limit': lim, 'remaining': rem, 'resetsAt': _reset(get(f'x-ratelimit-reset-{openai}'), now)}
    return {'at': int(now * 1000), 'host': str(host)[:100], **rec} if rec else None


def note_api(host, headers):
    rec = from_headers(host, headers)
    if rec:
        save('api', rec)


def codex_limits(event, now=None, depth=0):
    """{ at, windows: { primary|secondary: { used (0-1), resetsAt (epoch s), minutes } } } from a `rate_limits` object
    anywhere in a Codex JSON event, or None."""
    if depth > 4:
        return None
    now = now or time.time()
    if isinstance(event, dict):
        rl = event.get('rate_limits', event.get('rateLimits'))
        if isinstance(rl, dict):
            wins = {}
            for k in ('primary', 'secondary'):
                w = rl.get(k)
                if not isinstance(w, dict):
                    continue
                used = _num(w.get('used_percent', w.get('usedPercent')))
                at, rel = _num(w.get('resets_at', w.get('resetsAt'))), _num(w.get('resets_in_seconds', w.get('resetsInSeconds')))
                mins = _num(w.get('window_minutes', w.get('windowDurationMins', w.get('window_duration_mins'))))
                if used is not None:
                    wins[k] = {'used': used / 100, 'resetsAt': int(at if at is not None else now + rel) if at is not None or rel is not None else None,
                               'minutes': int(mins) if mins is not None else None}
            if wins:
                return {'at': int(now * 1000), 'windows': wins}
        for v in event.values():
            r = codex_limits(v, now, depth + 1)
            if r:
                return r
    elif isinstance(event, list):
        for v in event:
            r = codex_limits(v, now, depth + 1)
            if r:
                return r
    return None
