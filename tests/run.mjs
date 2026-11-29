// Cross-platform `npm test`: runs node --test with EV_PLAN pointing at the frozen sample plan (plan.js reads it in
// Node), so editing projects/ev/plan.json never breaks the tests. Works the same in cmd, PowerShell and sh.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => path.join(dir, f));
const r = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files], {
  stdio: 'inherit',
  cwd: path.join(dir, '..'),
  env: { ...process.env, EV_PLAN: path.join(dir, 'fixtures', 'ev-plan.json') },
});
process.exit(r.status ?? 1);
