// fix-notes apply and its undo (ai/jobs.py) check projects/<id>/plan.json and then write it; a plan PUT (serve.py) must
// never land between the two and be overwritten silently. Both take the one per-project lock in ai/files.py. The
// Python script below widens the window (file_hash sleeps after reading) and PUTs, from several threads, exactly
// while the job is between its check and its write: every PUT's plan must survive (or the job must refuse with 409).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'homeplot-lock-')));
const PY = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const SCRIPT = String.raw`
import json, os, sys, threading, time
sys.path.insert(0, os.getcwd())
tmp = sys.argv[1]
os.environ['HOMEPLOT_JOBS_DIR'] = os.path.join(tmp, 'jobs')
import serve
from ai import files, jobs
out = {'shared': serve.lock_for is files.lock_for and serve.write_atomic is files.write_atomic, 'rounds': []}
root, pid = os.path.join(tmp, 'root'), 'race'
os.makedirs(os.path.join(root, 'projects', pid))
os.makedirs(os.path.join(root, 'notlar', pid))
with open(os.path.join(root, 'notlar', pid, 'notlar.md'), 'w', encoding='utf-8') as f:
    f.write('1. [Yapılacak] tavan 2.6 m\n')
plan_path = os.path.join(root, 'projects', pid, 'plan.json')
m = jobs.Manager(root, serve.valid_plan, serve.dump_plan)
real_hash, checking = jobs.file_hash, threading.Event()

def slow_hash(p):  # the job's check: read, then wait, so a PUT arrives before the job writes
    h = real_hash(p)
    if p == plan_path:
        checking.set()
        time.sleep(0.3)
    return h
jobs.file_hash = slow_hash

def plan(wall_h, name='race'):
    return serve.dump_plan({'name': name, 'wallH': wall_h, 'faceWalls': [], 'openings': [], 'rooms': [], 'defaultItems': []})

def put(text):  # what serve.py PUT /projects/<id>/plan.json does
    with serve.lock_for(('project', pid)):
        serve.write_atomic(plan_path, text.encode('utf-8'))

def hammer(job):
    checking.clear()
    res = {}
    t = threading.Thread(target=lambda: res.update(r=job()))
    t.start()
    checking.wait(10)
    puts = [plan(3.0 + i / 10, f'put {i}') for i in range(5)]
    ws = [threading.Thread(target=put, args=(p,)) for p in puts]
    for w in ws:
        w.start()
    for w in ws:
        w.join()
    t.join()
    with open(plan_path, encoding='utf-8') as f:
        final = f.read()
    leftovers = [n for n in os.listdir(os.path.dirname(plan_path)) if n.endswith('.tmp')]
    return res.get('r'), final in puts, leftovers

for bom in (False, True):
    # undo of a done fix-notes job (plan-before.json saved with a BOM in the second round)
    before, written = plan(2.5, 'before'), plan(2.6, 'job')
    with open(plan_path, 'w', encoding='utf-8') as f:
        f.write(written)
    jid = f'zzrace-undo-{int(bom)}'
    os.makedirs(os.path.join(m.dir, jid), exist_ok=True)
    with open(os.path.join(m.dir, jid, 'plan-before.json'), 'w', encoding='utf-8-sig' if bom else 'utf-8') as f:
        f.write(before)
    m.jobs[jid] = {'id': jid, 'kind': 'fix-notes', 'project': pid, 'state': 'done', 'created': 1, 'log': [],
                   'result': {'plan': True, 'afterHash': real_hash(plan_path)}}
    r, put_kept, left = hammer(lambda: m.undo(jid)[0])
    out['rounds'].append({'what': 'undo', 'bom': bom, 'status': r, 'putKept': put_kept, 'tmp': left})

    # the apply at the end of run_fix_notes (plan.json with a BOM in the second round)
    with open(plan_path, 'w', encoding='utf-8-sig' if bom else 'utf-8') as f:
        f.write(plan(2.5, 'before'))
    jid = f'zzrace-apply-{int(bom)}'
    os.makedirs(os.path.join(m.dir, jid), exist_ok=True)
    j = {'id': jid, 'kind': 'fix-notes', 'project': pid, 'state': 'running', 'created': 1, 'log': []}
    m.jobs[jid] = j
    priv = {'input': {}, 'files': [], 'cancel': threading.Event()}

    def fake_claude(j, priv, prompt, work):
        with open(os.path.join(work, 'plan.json'), 'w', encoding='utf-8') as f:
            f.write(plan(2.6, 'job'))
        return 'done'
    m.run_claude, m.plan_errors, m.prompt = fake_claude, lambda plan, path: [], lambda kind, values: ''

    def apply():
        try:
            m.run_fix_notes(j, priv)
            return m.jobs[jid].get('state') or 'done'
        except RuntimeError as e:
            return 'refused: ' + str(e)[:80]
    r, put_kept, left = hammer(apply)
    out['rounds'].append({'what': 'apply', 'bom': bom, 'status': r, 'putKept': put_kept, 'tmp': left})
print(json.dumps(out))
`;

test('plan lock: fix-notes apply and undo never overwrite a plan PUT that lands between their check and write', () => {
  const r = spawnSync(PY, ['-c', SCRIPT, TMP], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(out.shared, true, 'serve.py and ai/jobs.py share one lock registry and writer');
  assert.equal(out.rounds.length, 4);
  for (const x of out.rounds) {
    assert.ok(x.putKept, `${x.what} (bom ${x.bom}) overwrote a PUT: ${JSON.stringify(x)}`);
    assert.deepEqual(x.tmp, [], 'no temp file left');
    // the job either finished before the PUTs (they win afterwards) or saw them and refused
    if (x.what === 'undo') assert.ok([204, 409].includes(x.status), JSON.stringify(x));
    else assert.ok(x.status === 'done' || /changed while the job ran/.test(x.status), JSON.stringify(x));
  }
});
