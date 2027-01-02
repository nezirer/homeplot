# Model API calls (urllib only): Anthropic Messages API and any OpenAI-compatible Chat Completions endpoint
# (OpenAI, OpenRouter, Gemini's OpenAI endpoint, Ollama, LM Studio). One call = one reply text; no tools, no shell.
# Messages are provider-neutral: [{ 'role': 'user'|'assistant', 'text': str, 'images': [(mime, bytes)] }].
# HOMEPLOT_AI_FAKE=<dir> (tests): no network; the reply is <dir>/<fixture>.txt (a first line "#delay <ms>" waits).
import base64, json, os, time, urllib.error, urllib.request
from urllib.parse import urlparse

from . import config, usage

MAX_TOKENS = 16000


class ProviderError(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """urllib would follow a redirect and send x-api-key / Authorization to the new host: refuse every redirect."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ProviderError(f'provider redirected to {urlparse(newurl).scheme}://{urlparse(newurl).netloc}{urlparse(newurl).path} '
                            f'({code}); refusing to send the key. Check the base URL in Settings.')


OPENER = urllib.request.build_opener(NoRedirect)


def timeout():
    try:
        return max(10, float(os.environ.get('HOMEPLOT_AI_TIMEOUT') or 300))
    except ValueError:
        return 300


def fake_reply(fixture):
    d = os.environ.get('HOMEPLOT_AI_FAKE')
    p = os.path.join(d, os.path.basename(fixture) + '.txt')
    try:
        with open(p, encoding='utf-8') as f:
            text = f.read()
    except OSError:
        raise ProviderError(f'fake provider: no fixture {fixture}.txt')
    if text.startswith('#delay '):
        first, _, text = text.partition('\n')
        time.sleep(float(first.split()[1]) / 1000)
    return text


def post(url, headers, body):
    """`body`: a dict (sent as JSON) or bytes (the caller sets Content-Type)."""
    req = urllib.request.Request(url, data=body if isinstance(body, bytes) else json.dumps(body).encode(), method='POST',
                                 headers={'Content-Type': 'application/json', 'User-Agent': 'homeplot', **headers})
    host = urlparse(url).hostname
    try:
        with OPENER.open(req, timeout=timeout()) as r:
            usage.note_api(host, r.headers)  # the provider's rate-limit headers: free usage info
            return json.loads(r.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        usage.note_api(host, e.headers)
        try:
            detail = json.loads(e.read().decode('utf-8', 'replace'))
            err = detail.get('error', detail) if isinstance(detail, dict) else detail
            msg = err.get('message') if isinstance(err, dict) else str(err)
        except (ValueError, OSError):
            msg = ''
        msg = (msg or e.reason or '')[:500]
        if e.code in (401, 403):
            raise ProviderError(f'{host}: API key rejected ({e.code}). Check the key in Settings. {msg}'.strip())
        if e.code == 429:
            raise ProviderError(f'{host}: rate limited or out of quota (429). Wait and try again. {msg}'.strip())
        if e.code >= 500:
            raise ProviderError(f'{host}: provider error ({e.code}), try again later. {msg}'.strip())
        raise ProviderError(f'{host}: request refused ({e.code}). {msg}'.strip())
    except urllib.error.URLError as e:
        raise ProviderError(f'could not reach {host}: {e.reason}')
    except TimeoutError:
        raise ProviderError(f'{host}: no answer within {timeout():.0f} s')
    except ValueError:
        raise ProviderError(f'{host}: the answer is not JSON')


def anthropic(c, system, messages):
    key, model = config.api_key(c), config.model(c)
    msgs = []
    for m in messages:
        content = [{'type': 'image', 'source': {'type': 'base64', 'media_type': mime, 'data': base64.b64encode(b).decode()}}
                   for mime, b in m.get('images') or []]
        content.append({'type': 'text', 'text': m['text']})
        msgs.append({'role': m['role'], 'content': content})
    body = {'model': model, 'max_tokens': MAX_TOKENS, 'messages': msgs}
    if system:
        body['system'] = system
    headers = {'x-api-key': key, 'anthropic-version': '2023-06-01'}
    r = post(config.base_url(c) + '/v1/messages', headers, body)
    stop = r.get('stop_reason')
    if stop == 'refusal':
        why = (r.get('stop_details') or {}).get('explanation') or ''
        raise ProviderError(f'the model declined the request. {why}'.strip())
    text = ''.join(b.get('text', '') for b in r.get('content') or [] if isinstance(b, dict) and b.get('type') == 'text')
    if stop == 'max_tokens':
        raise ProviderError(f'the answer was cut off at {MAX_TOKENS} tokens')
    if not text.strip():
        raise ProviderError('the model returned no text')
    return text


def openai(c, system, messages):
    key, model = config.api_key(c), config.model(c)
    msgs = [{'role': 'system', 'content': system}] if system else []
    for m in messages:
        if m.get('images'):
            content = [{'type': 'text', 'text': m['text']}] + [
                {'type': 'image_url', 'image_url': {'url': f'data:{mime};base64,' + base64.b64encode(b).decode()}}
                for mime, b in m['images']]
        else:
            content = m['text']
        msgs.append({'role': m['role'], 'content': content})
    headers = {'Authorization': 'Bearer ' + key} if key else {}
    url = config.base_url(c) + '/chat/completions'
    body = {'model': model, 'messages': msgs, 'max_tokens': MAX_TOKENS}
    try:
        r = post(url, headers, body)
    except ProviderError as e:
        if 'max_completion_tokens' not in str(e):
            raise
        body['max_completion_tokens'] = body.pop('max_tokens')  # newer OpenAI models refuse max_tokens
        r = post(url, headers, body)
    try:
        choice = r['choices'][0]
        content = choice['message'].get('content') or ''
    except (KeyError, IndexError, TypeError, AttributeError):
        raise ProviderError('unexpected answer shape (no choices[0].message)')
    if isinstance(content, list):
        content = ''.join(p.get('text', '') for p in content if isinstance(p, dict))
    if choice.get('finish_reason') == 'length':
        raise ProviderError(f'the answer was cut off at {MAX_TOKENS} tokens')
    if not content.strip():
        raise ProviderError('the model returned no text')
    return content


# Image editing (photo-from-render): one reference picture in, one picture out. Model ids and shapes from the providers'
# docs (developers.openai.com/api/reference/resources/images/methods/edit, ai.google.dev image generation).
IMAGE_MODEL = {'openai': 'gpt-image-2.6-sunburst', 'gemini': 'gemini-nano-banana-3'}
GEMINI_RATIOS = ((1, 1), (2, 3), (3, 2), (3, 4), (4, 3), (4, 5), (5, 4), (9, 16), (16, 9), (21, 9))


def openai_size(w, h, long_side=1536):
    """WIDTHxHEIGHT near the reference's shape: multiples of 16, ratio within 1:3..3:1, at least 655 360 pixels."""
    r = min(3, max(1 / 3, w / h))
    sw, sh = (long_side, long_side / r) if r >= 1 else (long_side * r, long_side)
    k = max(1, (655360 / (sw * sh)) ** 0.5)
    sw, sh = (-int(-v * k // 16) * 16 for v in (sw, sh))  # rounded up, so the pixel minimum still holds
    return f'{min(sw, sh * 3)}x{min(sh, sw * 3)}'


def openai_image(c, prompt, image, mime, size):
    boundary = 'homeplot-' + os.urandom(16).hex()
    fields = {'model': IMAGE_MODEL['openai'], 'prompt': prompt, 'size': openai_size(*size), 'output_format': 'jpeg'}
    body = b''.join(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items())
    body += (f'--{boundary}\r\nContent-Disposition: form-data; name="image"; filename="reference.{mime.split("/")[1]}"\r\n'
             f'Content-Type: {mime}\r\n\r\n').encode() + image + f'\r\n--{boundary}--\r\n'.encode()
    r = post(config.base_url(c) + '/images/edits', {'Authorization': 'Bearer ' + config.api_key(c),
                                                   'Content-Type': 'multipart/form-data; boundary=' + boundary}, body)
    try:
        return r['data'][0]['b64_json']
    except (KeyError, IndexError, TypeError):
        raise ProviderError('no image in the answer')


def gemini_image(c, prompt, image, mime, size):
    ratio = min(GEMINI_RATIOS, key=lambda a: abs(a[0] / a[1] - size[0] / size[1]))
    body = {'model': IMAGE_MODEL['gemini'],
            'input': [{'type': 'text', 'text': prompt}, {'type': 'image', 'mime_type': mime, 'data': base64.b64encode(image).decode()}],
            'response_format': {'type': 'image', 'mime_type': 'image/jpeg', 'aspect_ratio': f'{ratio[0]}:{ratio[1]}', 'image_size': '2K'}}
    # the native endpoint, on the same host as the configured (OpenAI-compatible) base URL
    r = post('https://' + urlparse(config.base_url(c)).netloc + '/v1beta/interactions',
             {'x-goog-api-key': config.api_key(c), 'Api-Revision': '2026-05-20'}, body)
    said = []
    for step in r.get('steps') or []:
        for part in (step.get('content') or [] if isinstance(step, dict) and step.get('type') == 'model_output' else []):
            if part.get('type') == 'image' and part.get('data'):
                return part['data']
            said.append(str(part.get('text') or ''))
    raise ProviderError(('no image in the answer. ' + ' '.join(said).strip()[:300]).strip())


def image(c, kind, prompt, reference, mime, size, fixture):
    """One image edit through the configured API (kind 'openai' | 'gemini'). Returns the picture's bytes.
    In test mode the fixture file holds the picture as base64."""
    if os.environ.get('HOMEPLOT_AI_FAKE'):
        data = fake_reply(fixture)
    else:
        data = (openai_image if kind == 'openai' else gemini_image)(c, prompt, reference, mime, size)
    try:
        return base64.b64decode(''.join(data.split()), validate=True)
    except (ValueError, TypeError, AttributeError):
        raise ProviderError('no image in the answer')


def complete(c, system, messages, fixture):
    """One model call. `fixture` names the fake reply file in test mode."""
    if os.environ.get('HOMEPLOT_AI_FAKE'):
        return fake_reply(fixture)
    return (anthropic if config.provider(c) == 'anthropic' else openai)(c, system, messages)
