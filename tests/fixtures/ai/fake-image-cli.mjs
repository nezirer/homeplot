#!/usr/bin/env node
// Stand-in for the Codex and Antigravity (agy) image tools in tests/ai-photo.test.mjs (POSIX only): the probes, and one
// run that puts a PNG where the real CLI does (CODEX_HOME/generated_images/<thread>/ or
// ~/.gemini/antigravity-cli/brain/<conversation>/). The wish in the prompt picks the behaviour:
//   fake:none  no picture, says it refuses     fake:limit  fails like a used-up quota
//   fake:link  the output is a symlink         fake:slow   sleeps 30 s first (cancel test)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { randomUUID } from 'node:crypto';

export function png(w = 512, h = 320) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4), crc = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), data]);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((w * 3 + 1) * h, 0x80); for (let y = 0; y < h; y++) rows[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const argv = process.argv.slice(2);
if (process.argv[1]?.endsWith('fake-image-cli.mjs')) {
  const codex = argv.includes('exec') || argv.includes('features');
  if (argv.includes('--version')) { console.log('9.9.9'); process.exit(0); }
  if (argv[0] === 'features') { console.log('image_generation  stable  true'); process.exit(0); }
  if (argv.includes('--help')) {
    console.log('--ignore-user-config --ignore-rules --strict-config --ephemeral --skip-git-repo-check --json --input-format --output-format --mode --sandbox --disable-slash-commands --settings');
    process.exit(0);
  }
  const stdin = fs.readFileSync(0, 'utf8');
  const prompt = codex ? stdin : JSON.parse(stdin).message.content;
  const how = /Wishes: "fake:([a-z]+)/.exec(prompt)?.[1];
  const id = randomUUID(), say = (o) => console.log(JSON.stringify(o));
  if (codex) {
    if (!argv.includes('image_generation') || !argv.includes('reference.jpg') || !argv.includes('permissions.homeplot.network.enabled=false')) process.exit(3);
    say({ type: 'thread.started', thread_id: id });
  } else {
    if (!fs.existsSync('reference.jpg') || !prompt.includes(path.resolve('reference.jpg'))) process.exit(3);
    say({ event: 'init', conversation_id: id });
  }
  const finish = (text, bad) => {
    if (codex) say(bad ? { type: 'turn.failed', error: { message: text } } : { type: 'item.completed', item: { type: 'agent_message', text } });
    else say({ event: 'result', result: bad ? { status: 'ERROR', error: text } : { status: 'SUCCESS', response: text } });
    process.exit(bad ? 1 : 0);
  };
  if (how === 'slow') await new Promise((r) => setTimeout(r, 30000));
  if (how === 'limit') finish('You have hit your usage limit.', true);
  if (how === 'none') finish('I cannot create this image because of the safety policy.');
  const dir = codex ? path.join(process.env.CODEX_HOME, 'generated_images', id) : path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain', id);
  fs.mkdirSync(dir, { recursive: true });
  if (how === 'link') { const real = path.join(dir, '..', id + '.png'); fs.writeFileSync(real, png()); fs.symlinkSync(real, path.join(dir, 'exec-1.png')); }
  else fs.writeFileSync(path.join(dir, 'exec-1.png'), png());
  finish('Done.');
}
