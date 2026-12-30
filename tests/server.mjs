// Starts serve.py for a test: a free port, a temp HOMEPLOT_HOME (config + token never touch ~/.homeplot) and a fixed
// access token (HOMEPLOT_TOKEN). Every /api/*, PUT/POST/DELETE and notlar/ request needs the token: send `authed(opts)`
// or use the returned `fetch`, which adds the X-Homeplot-Token header.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const TOKEN = 'test-' + randomBytes(16).toString('hex');
export const PYTHON = process.env.PYTHON || 'python3';
export const authed = (o = {}) => ({ ...o, headers: { 'X-Homeplot-Token': TOKEN, ...o.headers } });
export const freePort = () => new Promise((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

// env: extra environment (a key set to undefined is removed). Returns { base, port, proc, home, fetch, stop }.
export async function startServer({ env = {}, wait = '/__projects', root = ROOT } = {}) {
  const port = await freePort(), home = fs.mkdtempSync(path.join(os.tmpdir(), 'homeplot-home-'));
  // jobs in the temp home too: the repo's jobs/ belongs to a real server, whose running jobs a test server would mark failed
  const e = { ...process.env, HOMEPLOT_HOME: home, HOMEPLOT_TOKEN: TOKEN, HOMEPLOT_JOBS_DIR: path.join(home, 'jobs'), ...env };
  for (const [k, v] of Object.entries(e)) if (v === undefined) delete e[k];
  const proc = spawn(PYTHON, ['serve.py', String(port)], { cwd: root, stdio: 'ignore', env: e });
  const base = `http://127.0.0.1:${port}`;
  const stop = () => { proc.kill(); fs.rmSync(home, { recursive: true, force: true }); };
  for (let i = 0; i < 100; i++) {
    try { await fetch(base + wait); return { base, port, proc, home, stop, fetch: (u, o) => fetch(u, authed(o)) }; } catch { await new Promise((r) => setTimeout(r, 50)); }
  }
  stop();
  throw new Error('serve.py did not start');
}
