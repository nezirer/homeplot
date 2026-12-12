#!/usr/bin/env node
// Stand-in for headless Chrome in tests/ai.test.mjs (ai/render.py): checks it got the render page with the GLB inlined
// and writes a "screenshot" big enough to pass the blank-render check.
import fs from 'node:fs';
const shot = process.argv.find((a) => a.startsWith('--screenshot='))?.slice(13);
const page = process.argv.find((a) => a.startsWith('file://'))?.slice(7);
const html = page ? fs.readFileSync(page, 'utf8') : '';
if (shot && html.includes("atob('Z2xURg")) fs.writeFileSync(shot, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20000)]));
