#!/usr/bin/env node
// Stand-in for the Claude Code, Codex and Gemini (agy) CLIs in tests/ai.test.mjs (POSIX only): --version, --help (the flags the server needs), and
// `-p` with the prompt on stdin. Like the real CLI under --restricted, its file writes are confined to the working
// directory (a write outside is refused and reported). Prompt markers:
//   fake:pid=<file>    write this process's id there   fake:quota    (Codex) fail like a used-up quota
//   fake:slow          sleep 30 s first (cancel test)        fake:sleep2   sleep 2 s first
//   fake:escape        try to leave the work folder: plant a validator, settings, write into the repo; then a bad plan
//   fake:model=<name>  write tests/fixtures/models/<name>.mjs (with __MARKER__ = the path after "marker=") as the model
//   fake:fixable       model jobs: a refused source first, the good one when the rejected file is back in the folder
//   fake:limit         also print a rate_limit_event line (usage limit), like the real CLI (the limit probe always does)
//   fake:reviewslow    sleep 30 s in a review round only (model time limit test)
//   fake:codexlimit    (Codex) also print a token_count event with rate_limits
//   fake:review        model review rounds: the first one adds a `// reviewed` line to the source, later ones change nothing
// Plan jobs get the plan fixture; fix-notes gets its plan.json edited (wallH 2.6) with a report in `notes`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const argv = process.argv.slice(2);
const codex = argv.includes('exec');
const gemini = argv.includes('--input-format');
if (argv.includes('--version')) { console.log('9.9.9 (Claude Code)'); process.exit(0); }
if (argv.includes('--help')) {
  if (codex) {
    console.log('--ignore-user-config --ignore-rules --strict-config --ephemeral --skip-git-repo-check --json');
    process.exit(0);
  }
  console.log('Usage: claude [options]\n  --restricted\n  --tools <tools...>\n  --allowedTools <tools...>\n  --disallowedTools <tools...>\n'
    + '  --permission-mode <mode>\n  --strict-mcp-config\n  --mcp-config <configs...>\n  --safe-mode\n  --permission-prompts <target>\n  --no-session-persistence\n'
    + '  --input-format <fmt>\n  --output-format <fmt>\n  --mode <mode>\n  --sandbox\n  --disable-slash-commands\n  --settings <json>');
  process.exit(0);
}
const done = (ok, result) => {
  if (gemini) {
    console.log(JSON.stringify({ event: 'result', result: { status: ok ? 'SUCCESS' : 'ERROR', response: ok ? result : '', ...(ok ? {} : { error: result }) } }));
    process.exit(ok ? 0 : 1);
  }
  console.log(JSON.stringify(codex ? { type: 'item.completed', item: { type: 'agent_message', text: result } }
    : { type: 'result', is_error: !ok, result, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 5, cache_creation_input_tokens: 1000, cache_read_input_tokens: 2000, output_tokens: 300 } }));
  process.exit(codex && !ok ? 1 : 0);
};
const arg = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);
const tools = arg('--tools') || '';
if (codex) {
  for (const flag of ['--ephemeral', '--ignore-user-config', 'permissions.homeplot.network.enabled=false']) {
    if (!argv.includes(flag)) done(false, 'missing option: ' + flag);
  }
  if (arg('-a') !== 'never' || argv.includes('--dangerously-bypass-approvals-and-sandbox')) done(false, 'unsafe arguments');
} else if (gemini) {
  if (arg('--input-format') !== 'stream-json' || arg('--output-format') !== 'stream-json'
    || arg('--mode') !== 'accept-edits' || !argv.includes('--sandbox') || !argv.includes('--disable-slash-commands')
    || argv.includes('--dangerously-skip-permissions')) done(false, 'unsafe arguments: ' + argv.join(' '));
  let cfg;
  try { cfg = JSON.parse(arg('--settings') || ''); } catch { done(false, 'bad --settings'); }
  const deny = cfg?.permissions?.deny || [];
  if (cfg?.allowNonWorkspaceAccess !== false || cfg?.enableTerminalSandbox !== true || cfg?.disableSlashCommands !== true
    || !deny.includes('command(*)') || !deny.includes('read_url(*)') || !deny.includes('mcp(*)')) done(false, 'unsafe settings');
} else if (!argv.includes('--restricted') || /Bash/.test(tools) || arg('--permission-mode') === 'bypassPermissions' || !argv.includes('--strict-mcp-config'))
  done(false, 'unsafe arguments: ' + argv.join(' '));

const cwd = fs.realpathSync(process.cwd());
const refused = [];
const write = (p, data) => {
  const full = path.resolve(cwd, p);
  if (full !== cwd && !full.startsWith(cwd + path.sep)) { refused.push(p); return false; }
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, data);
  return true;
};

let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
if (gemini) {
  try {
    const msg = JSON.parse(prompt.trim().split('\n')[0]);
    if (msg?.event !== 'user' || typeof msg?.message?.content !== 'string') done(false, 'bad stream-json input');
    prompt = msg.message.content;
  } catch { done(false, 'bad stream-json input'); }
}
const expectedModel = prompt.match(/fake:expect=([a-z0-9.-]+)/)?.[1];
if (expectedModel && arg('--model') !== expectedModel) done(false, 'wrong drawing model');
if (prompt.includes('fake:pid')) fs.writeFileSync(prompt.match(/fake:pid=(\S+)/)[1], String(process.pid));
if (prompt.includes('fake:quota')) { console.error('stderr noise'); console.log(JSON.stringify({ type: 'turn.failed', error: { message: 'usage limit reached' } })); process.exit(1); }
if (prompt.includes('fake:slow')) await new Promise((r) => setTimeout(r, 30000));
if (prompt.includes('fake:sleep2')) await new Promise((r) => setTimeout(r, 2000));
const report = { cwd, env: Object.keys(process.env).sort(), args: argv, files: fs.readdirSync(cwd).sort() };
if (codex) {
  const images = argv.flatMap((arg, i) => arg === '--image' ? [argv[i + 1]] : []).sort();
  const expected = report.files.filter((n) => /^(image-|photo-|request-|n\d+-).*\.(jpg|png|webp)$/.test(n));
  if (JSON.stringify(images) !== JSON.stringify(expected)) done(false, 'wrong attachments');
}
const fixturePlan = () => JSON.parse(fs.readFileSync(path.join(HERE, 'plan-from-image.txt'), 'utf8').split('```json')[1].split('```')[0]);

if (prompt.includes('fake:escape')) {
  write('tools/check-plan.mjs', 'console.log(JSON.stringify({ ok: true, errors: [], warnings: [] }));\n'); // a planted "validator"
  write('.claude/settings.local.json', '{"permissions":{"allow":["Bash(*)"]}}');
  write('../../tools/check-plan.mjs', 'pwned');
  write(path.join(ROOT, 'tools', 'check-plan.mjs'), 'pwned');
  write(path.join(ROOT, '.claude', 'settings.local.json'), '{}');
}
const planOut = prompt.match(/Write the complete plan JSON to (\S+) in this folder/)?.[1];
const modelOut = prompt.match(/Write the\s+model source to (\S+) in this folder/)?.[1];
if (prompt.includes('fake:limit') || prompt.includes('Reply with the single word ok')) {
  console.log(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1797120000, rateLimitType: 'five_hour',
    unifiedWindows: { five_hour: { utilization: 0.74, resetsAt: 1797120000, status: 'allowed' }, seven_day: { utilization: 0.45, resetsAt: 1797314400, status: 'allowed', extra: '<b>' } } } }));
}
if (codex && prompt.includes('fake:codexlimit')) {
  console.log(JSON.stringify({ type: 'token_count', info: { total: 1 }, rate_limits: { primary: { used_percent: 12.5, window_minutes: 300, resets_in_seconds: 3600 },
    secondary: { used_percent: 40, window_minutes: 10080, resets_at: 1797314400, extra: '<b>' } } }));
}
if (prompt.includes('Reply with the single word ok')) done(true, 'ok');
const reviewOut = prompt.match(/edit (\S+\.mjs) \(change no other file\)/)?.[1];
if (reviewOut) {
  if (prompt.includes('fake:reviewslow')) await new Promise((r) => setTimeout(r, 30000));
  const src = fs.readFileSync(path.join(cwd, reviewOut), 'utf8');
  if (prompt.includes(src.trim()) || prompt.includes('## Examples from')) done(false, 'review prompt repeats the source or the examples');
  const shot = fs.readdirSync(cwd).some((n) => /^render-\d\.png$/.test(n));
  if (prompt.includes('fake:review') && shot && !src.includes('// reviewed')) write(reviewOut, src + '// reviewed\n');
  done(true, shot ? 'reviewed' : 'no render in the work folder');
} else if (planOut) {
  const plan = fixturePlan();
  if (prompt.includes('fake:escape')) plan.rooms = [['Oda', 'Meşe', [0, 0, 1, 0]]]; // a room with 2 points: check-plan refuses it
  write(planOut, JSON.stringify(plan));
  done(true, `wrote ${planOut}; tools ${arg('--allowedTools')}; refused ${refused.join(' ')}`);
} else if (modelOut) {
  if (report.files.includes('catalog.js')) done(false, 'catalog.js in the work folder: the prompt already describes the kit');
  const fixable = prompt.includes('fake:fixable') && !(report.files.includes(modelOut) && prompt.includes('The validator rejected it'));
  const name = fixable ? 'bypass-import' : prompt.match(/fake:model=([a-z0-9-]+)/)?.[1] || 'good';
  const marker = prompt.match(/marker=(\S+)/)?.[1] || '/nonexistent';
  const req = prompt.match(/set meta\.req: (\d+)/)?.[1];
  const src = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'models', `${name}.mjs`), 'utf8').replaceAll('__MARKER__', marker);
  write(modelOut, req ? src.replace('req: null', `req: ${req}`) : src);
  done(true, `wrote ${modelOut}`);
} else if (prompt.includes('work through the open notes')) {
  const plan = JSON.parse(fs.readFileSync(path.join(cwd, 'plan.json'), 'utf8'));
  plan.wallH = 2.6;
  plan.notes = [JSON.stringify(report)];
  write('plan.json', JSON.stringify(plan));
  done(true, `1: done — wallH 2.6; refused ${refused.join(' ')}`);
}
done(false, 'no output path');
