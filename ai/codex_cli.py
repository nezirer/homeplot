"""Run the signed-in Codex CLI with a permission profile scoped to one job."""
import json

from . import cli, sandbox, usage

_FLAGS = ('--ignore-user-config', '--ignore-rules', '--strict-config', '--ephemeral',
          '--skip-git-repo-check', '--json')
_ENV = sandbox.BASE_ENV + ('HOME', 'USER', 'LOGNAME', 'CODEX_HOME',
                          'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy',
                          'SSL_CERT_FILE')


def executable():
    return cli.executable('HOMEPLOT_CODEX', 'codex')


def status():
    return cli.status(executable(), ('exec', '--help'), _FLAGS, _ENV)


def args(exe, images, model=None):
    # The Codex filesystem helper executes the CLI binary from within the profile.
    fs = '{":minimal"="read",":workspace_roots"="write",' + json.dumps(exe, ensure_ascii=False) + '="read"}'
    command = [exe, '-a', 'never', 'exec', *_FLAGS, '--disable', 'hooks',
               '-c', 'approval_policy="never"', '-c', 'web_search="disabled"', '-c', 'mcp_servers={}',
               '-c', 'default_permissions="homeplot"', '-c', 'permissions.homeplot.filesystem=' + fs,
               '-c', 'permissions.homeplot.network.enabled=false']
    if model:
        command.extend(('--model', model))
    for name in images:
        command.extend(('--image', name))
    return [*command, '-']


def run(prompt, cwd, cancelled, log, images=(), limit=1800, model=None, chat=False):
    if not status()['available']:
        raise RuntimeError('Codex CLI is not installed or does not support the required flags')
    log('codex exec in an isolated work folder')
    command = args(executable(), images, model)
    if chat:
        for feature in ('shell_tool', 'unified_exec', 'js_repl', 'apps', 'multi_agent'):
            command[-1:-1] = ['--disable', feature]
    code, out, err = cli.run('Codex', command, prompt, cwd, _ENV, cancelled, limit)
    summary, reason = '', ''
    for line in out.splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        limits = usage.codex_limits(event)
        if limits:
            usage.save('codex', limits)
        item = event.get('item') or {}
        if event.get('type') == 'item.completed' and item.get('type') == 'agent_message':
            summary = item.get('text', '')
        elif event.get('type') == 'turn.completed' and isinstance(event.get('usage'), dict):
            u = event['usage']
            log(usage.tokens(u.get('input_tokens') or 0, u.get('cached_input_tokens') or 0, u.get('output_tokens') or 0))
        elif event.get('type') == 'error':
            reason = event.get('message')
        elif event.get('type') == 'turn.failed':
            reason = (event.get('error') or {}).get('message') or reason
    if code:
        raise cli.failure('Codex', 'codex login', reason or err)
    return summary
