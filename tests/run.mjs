// Cross-platform `npm test`: runs node --test with EV_PLAN pointing at the frozen sample plan (plan.js reads it in
// Node), so editing projects/ev/plan.json never breaks the tests.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => path.join(dir, f));
// AI integration tests install models in the checkout. Run the server tests separately so their
// live-reload assertions observe only the writes they perform.
const server = path.join(dir, 'serve.test.mjs');
const options = {
  stdio: 'inherit',
  cwd: path.join(dir, '..'),
  env: { ...process.env, EV_PLAN: path.join(dir, 'fixtures', 'ev-plan.json') },
};
for (const group of [files.filter((file) => file !== server), [server]]) {
  const result = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...group], options);
  if (result.status !== 0) process.exit(result.status ?? 1);
}
