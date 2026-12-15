// Builds a catalog model source into a GLB. A model source is code (often written by an AI), so it only ever runs in
// a child node under Node's permission model: it may read the three.js package, catalog.js and its own source, write
// only into one temporary output folder, and start no process or worker. This file's own process (trusted) then checks
// the output and writes models/<id>.glb and the models/models.json entry.
//
// The permission model does not cover signals, process priorities, host information or the network. So before the
// source is imported, the child's trusted code (lockdown() below) also: blocks every Node builtin but a short list of
// harmless ones (BUILTINS_OK: no net, http(s), http2, tls, dgram, dns, os, child_process, worker_threads, cluster,
// inspector, vm, v8, module, repl, …) in a module.registerHooks resolve hook (import, import(), data: modules,
// require, import.meta.resolve all go through it) and in a wrapped process.getBuiltinModule; replaces process.kill /
// _kill / _debugProcess / setuid … / dlopen / binding / _linkedBinding / abort / chdir / report / execve with
// throwing functions (non-writable, non-configurable); removes fetch, WebSocket, EventSource, XMLHttpRequest and
// navigator; and refuses to run when stdin/stdout/stderr is a pipe or socket (its handle could open another one), so
// both parents hand it files. Not covered: CPU and memory use (the parent's timeout and --max-old-space-size), disk
// use of the output folder (the parent's size check), process.exit, and reading the few allowed files.
//
//   node models/export.mjs <id> [--ai]                 models/src/<id>.mjs -> models/<id>.glb + models.json entry (--ai: AI-drawn)
//   node models/export.mjs --sandbox <src.mjs> <out>   internal: the sandboxed build (out/model.glb, out/entry.json).
//                                                      Only under the permission flags of sandboxArgs(); ai/jobs.py
//                                                      starts it the same way and installs the result itself.
import { writeFileSync, readFileSync, existsSync, mkdtempSync, mkdirSync, rmSync, renameSync, realpathSync, readdirSync, lstatSync } from 'node:fs';
import { closeSync, openSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CATS, metaErrors } from './meta.mjs';
import * as nodeModule from 'node:module'; // the sandboxed child needs registerHooks before any source runs (lockdown)

const here = path.dirname(fileURLToPath(import.meta.url)); // already the real path (node resolves the main module)
const root = path.dirname(here);

// The node flag that turns the permission model on: `--permission` (Node 22.13+ / 23.5+) or `--experimental-permission`
// (Node 20 - 22.12). null = this node has none: then a model is not built at all (never outside the sandbox).
export function permissionFlag(flags = process.allowedNodeEnvironmentFlags) {
  return flags.has('--permission') ? '--permission' : flags.has('--experimental-permission') ? '--experimental-permission' : null;
}

// Node arguments for the sandboxed build of `src` into the folder `out` (ai/jobs.py sandbox_args() builds the same list).
export function sandboxArgs(flag, src, out) {
  const read = [path.join(here, 'export.mjs'), path.join(here, 'meta.mjs'), path.join(root, 'src', 'catalog.js'), path.join(root, 'src', 'usermodels.js'),
    path.join(root, 'package.json'), path.join(root, 'node_modules', 'three'), src];
  return [flag, ...read.map((p) => `--allow-fs-read=${p}`), `--allow-fs-write=${out}`, '--max-old-space-size=1024',
    path.join(here, 'export.mjs'), '--sandbox', src, out];
}

const OUT_MAX = 64 << 20; // same as ai/sandbox.py BUILD_MAX

// Node builtins a model source may still import (everything else is blocked: see the header comment). fs is here
// because the permission model limits it to the allowed files and the output folder.
export const BUILTINS_OK = new Set(['assert', 'assert/strict', 'buffer', 'crypto', 'events', 'fs', 'fs/promises', 'path', 'path/posix',
  'path/win32', 'process', 'querystring', 'stream', 'stream/promises', 'stream/web', 'string_decoder', 'timers', 'timers/promises',
  'url', 'util', 'util/types', 'zlib']);

if (process.argv[2] === '--sandbox') await sandboxBuild(process.argv[3], process.argv[4]);
else if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await exportId(process.argv[2]);

function fail(msg) { console.error('error: ' + msg); process.exit(1); }

async function exportId(id) {
  if (!/^[a-z0-9-]{2,40}$/.test(id || '')) { console.error('usage: node models/export.mjs <id>  (a-z, 0-9, -)'); process.exit(1); }
  const flag = permissionFlag();
  if (!flag) fail(`node ${process.version} has no permission model (--permission), and models are only built inside it. Install Node.js 22 or newer.`);
  const src = path.join(here, 'src', `${id}.mjs`);
  if (!existsSync(src)) fail(`models/src/${id}.mjs not found`);
  // loaded here, not at the top: the sandboxed child (same file) never loads them
  const { spawn } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), 'homeplot-export-'))); // real path: the permission model compares paths literally
  const out = path.join(tmp, 'out'), logs = path.join(tmp, 'log');
  process.on('exit', () => rmSync(tmp, { recursive: true, force: true })); // fail() exits without running `finally`
  try {
    mkdirSync(out); mkdirSync(logs);
    const env = { PATH: process.env.PATH || '' };
    for (const k of ['TMPDIR', 'LANG']) if (process.env[k]) env[k] = process.env[k];
    // stdout / stderr are files outside `out` (the child refuses pipes); the child writes them through its fds only
    const fo = openSync(path.join(logs, 'stdout'), 'w'), fe = openSync(path.join(logs, 'stderr'), 'w');
    let r;
    try {
      // like ai/sandbox.py build_model: stopped after 180 s, or as soon as its folders pass OUT_MAX (a full disk)
      const child = spawn(process.execPath, sandboxArgs(flag, src, out), { cwd: out, env, stdio: ['ignore', fo, fe] });
      r = await new Promise((resolve) => {
        let why = null;
        const stop = (w) => { why ??= w; child.kill('SIGKILL'); };
        const timer = setTimeout(() => stop('timed out after 180 s'), 180000);
        const poll = setInterval(() => { if (dirSize(tmp) > OUT_MAX) stop(`wrote more than ${OUT_MAX >> 20} MB`); }, 200);
        child.on('error', (e) => { why ??= e.message; });
        child.on('close', (status) => { clearTimeout(timer); clearInterval(poll); resolve({ status: why ? null : status, error: why && { message: why } }); });
      });
    } finally { closeSync(fo); closeSync(fe); }
    const tail = (n) => { const b = readFileSync(path.join(logs, n)); return b.subarray(Math.max(0, b.length - (1 << 20))).toString('utf8'); };
    r.stdout = tail('stdout'); r.stderr = tail('stderr');
    process.stderr.write(r.stderr || '');
    if (r.status !== 0) { process.stdout.write(r.stdout || ''); fail('the build failed' + (r.error ? ` (${r.error.message})` : '')); }
    if (dirSize(out) > OUT_MAX) fail(`the build wrote more than ${OUT_MAX >> 20} MB`);
    const entry = JSON.parse(readFileSync(path.join(out, 'entry.json'), 'utf8'));
    const errs = metaErrors(entry?.meta);
    const glb = readFileSync(path.join(out, 'model.glb'));
    if (!validGlb(glb)) errs.push('the build did not produce a valid GLB');
    if (errs.length) fail(errs.join('; '));
    writeFileSync(path.join(here, `${id}.glb`), glb);
    const manifestPath = path.join(here, 'models.json');
    const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {};
    // --ai (the glb workflow) marks an AI-drawn model for the catalog card; a re-export keeps the mark
    const provenance = Object.fromEntries(['referencePhotos', 'requestProject', 'requestKey', 'referenceModel']
      .filter((key) => Object.hasOwn(manifest[id] || {}, key)).map((key) => [key, manifest[id][key]]));
    const category = manifest[id]?.requestCategory;
    if (CATS.includes(category)) provenance.cat = provenance.requestCategory = category;
    manifest[id] = { ...entry.meta, ...provenance, glb: `models/${id}.glb`, ...(process.argv.includes('--ai') || manifest[id]?.ai ? { ai: true } : {}) };
    writeFileSync(manifestPath + '.tmp', JSON.stringify(manifest, null, 2) + '\n');
    renameSync(manifestPath + '.tmp', manifestPath);
    process.stdout.write((r.stdout || '').replace(/^models\/model\.glb/m, `models/${id}.glb`));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function dirSize(d) {
  let n = 0;
  for (const e of readdirSync(d, { withFileTypes: true })) n += e.isDirectory() ? dirSize(path.join(d, e.name)) : lstatSync(path.join(d, e.name)).size;
  return n;
}

export function validGlb(b) {
  return b.length >= 12 && b.length <= 30 << 20 && b.toString('latin1', 0, 4) === 'glTF' && b.readUInt32LE(4) === 2 && b.readUInt32LE(8) === b.length;
}

// Inside the sandbox: import the source with its `three`, `three/addons/…` and `../../catalog.js` imports pointed at the
// real files (any other import stays as written and meets the sandbox), build it, write out/model.glb and
// out/entry.json = { meta, size: [w, d, h] }. Whatever the source does, the parent re-checks both files.
async function sandboxBuild(src, out) {
  if (!process.permission) fail('--sandbox only runs under the permission model');
  const { Group, Box3, Vector3 } = await import('three');
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  lockdown();
  // GLTFExporter reads Blobs with FileReader, which Node lacks.
  globalThis.FileReader ??= class {
    async #read(blob, dataUrl) {
      const buf = await blob.arrayBuffer();
      this.result = dataUrl ? `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buf).toString('base64')}` : buf;
      this.onload?.({ target: this }); this.onloadend?.({ target: this });
    }
    readAsArrayBuffer(b) { this.#read(b, false); }
    readAsDataURL(b) { this.#read(b, true); }
  };
  const catalog = pathToFileURL(path.join(root, 'src', 'catalog.js')).href;
  const map = (s) => (s === 'three' || s.startsWith('three/addons/') ? import.meta.resolve(s) : s === '../../catalog.js' ? catalog : s);
  const code = readFileSync(src, 'utf8').replace(/(\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"\n]+)\2/g, (m, a, q, s) => a + q + map(s) + q);
  const { meta, build } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
  const errs = metaErrors(meta);
  if (errs.length) fail(errs.join('; '));
  if (typeof build !== 'function') fail('missing `export function build(g, { w, d, h, color })`');
  const g = new Group();
  build(g, { w: meta.w, d: meta.d, h: meta.h, color: meta.color });
  g.traverse((o) => { if (o.isMesh) o.name ||= o.material?.name || 'part'; });
  const bounds = new Box3().setFromObject(g), size = bounds.getSize(new Vector3());
  const fitted = new Group();
  const dimensions = [size.x, size.z, size.y];
  if (dimensions.every((v) => Number.isFinite(v) && v > 0)) {
    const centre = bounds.getCenter(new Vector3());
    g.position.set(-centre.x, -bounds.min.y, -centre.z);
    fitted.scale.set(meta.w / size.x, meta.h / size.y, meta.d / size.z);
    dimensions.splice(0, 3, meta.w, meta.d, meta.h);
  }
  fitted.add(g);
  const glb = await new GLTFExporter().parseAsync(fitted, { binary: true });
  writeFileSync(path.join(out, 'model.glb'), Buffer.from(glb));
  writeFileSync(path.join(out, 'entry.json'), JSON.stringify({ meta, size: dimensions }));
  console.log(`models/model.glb  ${(glb.byteLength / 1024).toFixed(0)} KB  size ${size.x.toFixed(2)} x ${size.z.toFixed(2)} x ${size.y.toFixed(2)} m (w x d x h)`);
}

function denied(what) {
  return Object.assign(new Error(`ERR_ACCESS_DENIED: ${what} is not available inside the model sandbox`), { code: 'ERR_ACCESS_DENIED' });
}

// The trusted part of the sandboxed child, run once before the model source (and catalog.js) is imported. Fails
// closed: without module.registerHooks (Node 22.15+ / 23.5+) nothing is built.
function lockdown() {
  const { registerHooks, isBuiltin } = nodeModule;
  if (typeof registerHooks !== 'function' || typeof isBuiltin !== 'function')
    fail(`node ${process.version} has no module.registerHooks, which the model sandbox needs: install Node.js 22.15 or newer`);
  // stdio: a pipe or socket handle (Pipe / TCP wrap) could be used to make another connection; the parents give files
  for (const s of [process.stdin, process.stdout, process.stderr]) {
    const h = s?._handle?.constructor?.name;
    if (h === 'Pipe' || h === 'TCP') fail('--sandbox needs stdin, stdout and stderr to be files or a terminal, not pipes');
  }
  const bare = (s) => (typeof s === 'string' && s.startsWith('node:') ? s.slice(5) : s);
  const blocked = (s) => typeof s === 'string' && (s.startsWith('node:') || isBuiltin(s)) && !BUILTINS_OK.has(bare(s));
  registerHooks({
    resolve(specifier, context, next) {
      if (blocked(specifier)) throw denied(`the module ${specifier}`);
      const r = next(specifier, context);
      if (r && blocked(r.url)) throw denied(`the module ${r.url}`);
      return r;
    },
  });
  const lock = (obj, key, value) => {
    try { Object.defineProperty(obj, key, { value, writable: false, configurable: false, enumerable: false }); }
    catch (e) { fail(`sandbox: cannot lock ${String(key)}: ${e.message}`); }
  };
  // globals first: replacing a lazily loaded global runs Node's own setup code, which may still touch process
  for (const k of ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest', 'navigator']) lock(globalThis, k, undefined);
  lock(globalThis, Symbol.for('undici.globalDispatcher.1'), undefined);
  const getBuiltin = process.getBuiltinModule;
  lock(process, 'getBuiltinModule', Object.freeze(function getBuiltinModule(id) {
    if (blocked(id)) throw denied(`the module ${id}`);
    return typeof getBuiltin === 'function' ? getBuiltin.call(process, id) : undefined;
  }));
  for (const k of ['kill', '_kill', '_debugProcess', '_debugEnd', '_startProfilerIdleNotifier', '_stopProfilerIdleNotifier', 'setuid',
    'setgid', 'seteuid', 'setegid', 'setgroups', 'initgroups', 'dlopen', 'binding', '_linkedBinding', 'abort', 'chdir', 'execve']) {
    lock(process, k, Object.freeze(function () { throw denied(`process.${k}`); }));
  }
  // process.report (host name, network interfaces, user limits) and the CommonJS entry (a require)
  try { Object.defineProperty(process, 'report', { get() { throw denied('process.report'); }, set() {}, configurable: false, enumerable: false }); }
  catch { fail('sandbox: cannot lock process.report'); }
  lock(process, 'mainModule', undefined);
}
