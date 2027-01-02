"""Run the signed-in Gemini (Antigravity) CLI with permissions scoped to one job."""
import json

from . import cli, sandbox

_FLAGS = ('--input-format', '--output-format', '--mode', '--sandbox',
          '--disable-slash-commands', '--settings')
_ENV = sandbox.BASE_ENV + ('HOME', 'USER', 'LOGNAME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME',
                           'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'HTTPS_PROXY', 'HTTP_PROXY',
                           'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy',
                           'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS')
_SETTINGS = json.dumps({
    'agentMode': 'accept-edits',
    'allowNonWorkspaceAccess': False,
    'enableTerminalSandbox': True,
    'disableSlashCommands': True,
    'toolPermission': 'request-review',
    'permissions': {
        'deny': ['command(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)', 'mcp(*)'],
    },
}, separators=(',', ':'))


def executable():
    return cli.executable('HOMEPLOT_GEMINI', 'agy')


def status():
    return cli.status(executable(), ('--help',), _FLAGS, _ENV)


def args(exe, model=None):
    return [exe, '--input-format', 'stream-json', '--output-format', 'stream-json',
            '--mode', 'accept-edits', '--sandbox', '--disable-slash-commands',
            '--settings', _SETTINGS] + (['--model', model] if model else [])


def run(prompt, cwd, cancelled, log, limit=1800, model=None, event=None):
    on_event = event
    if not status()['available']:
        raise RuntimeError('Gemini CLI is not installed or does not support the required flags')
    log('agy headless in an isolated work folder (file tools only; no shell, web or MCP)')
    payload = json.dumps({'event': 'user', 'message': {'content': prompt}}, ensure_ascii=False) + '\n'
    code, out, err = cli.run('Gemini', args(executable(), model), payload, cwd, _ENV, cancelled, limit)
    summary, reason = '', None
    for line in out.splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if on_event and isinstance(event, dict):
            on_event(event)
        if isinstance(event, dict) and event.get('event') == 'result' and isinstance(event.get('result'), dict):
            res = event['result']
            if res.get('status') and res.get('status') != 'SUCCESS':
                reason = res.get('error') or 'no reason given'
            elif isinstance(res.get('response'), str):
                summary = res['response']
    if code or reason:
        raise cli.failure('Gemini', 'agy login', reason or err)
    return summary
