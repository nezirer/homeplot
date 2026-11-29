#!/usr/bin/env node
// Stand-in for the `claude` CLI in tests/ai.test.mjs (POSIX only): --version, and `-p` with the prompt on stdin.
// It writes the plan fixture to the path the prompt names; a prompt containing "fake:slow" sleeps first (cancel test).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv.includes('--version')) { console.log('9.9.9 (Claude Code)'); process.exit(0); }
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
if (prompt.includes('fake:slow')) await new Promise((r) => setTimeout(r, 30000));
const out = prompt.match(/Write the complete plan JSON to (\S+) and/)?.[1];
const fixture = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'plan-from-image.txt'), 'utf8');
if (out) fs.writeFileSync(path.resolve(out), fixture.split('```json')[1].split('```')[0]);
const tools = process.argv[process.argv.indexOf('--allowedTools') + 1];
console.log(JSON.stringify({ type: 'result', is_error: !out, result: out ? `wrote ${out}; tools ${tools}` : 'no output path', num_turns: 1, total_cost_usd: 0 }));
