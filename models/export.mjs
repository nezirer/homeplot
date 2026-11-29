// Builds a catalog model source into a GLB. A model source is code (often written by an AI), so it only ever runs in
// a child node under Node's permission model: it may read the three.js package, catalog.js and its own source, write
// only into one temporary output folder, and start no process or worker. This file's own process (trusted) then checks
// the output and writes models/<id>.glb and the models/models.json entry.
//
//   node models/export.mjs <id>                        models/src/<id>.mjs -> models/<id>.glb + models.json entry
//   node models/export.mjs --sandbox <src.mjs> <out>   internal: the sandboxed build (out/model.glb, out/entry.json).
//                                                      Only under the permission flags of sandboxArgs(); ai/jobs.py
//                                                      starts it the same way and installs the result itself.
import { writeFileSync, readFileSync, existsSync, mkdtempSync, rmSync, renameSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { metaErrors } from './meta.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)); // already the real path (node resolves the main module)
const root = path.dirname(here);

// The node flag that turns the permission model on: `--permission` (Node 22.13+ / 23.5+) or `--experimental-permission`
// (Node 20 - 22.12). null = this node has none: then a model is not built at all (never outside the sandbox).
export function permissionFlag(flags = process.allowedNodeEnvironmentFlags) {
  return flags.has('--permission') ? '--permission' : flags.has('--experimental-permission') ? '--experimental-permission' : null;
}

// Node arguments for the sandboxed build of `src` into the folder `out` (ai/jobs.py sandbox_args() builds the same list).
export function sandboxArgs(flag, src, out) {
  const read = [path.join(here, 'export.mjs'), path.join(here, 'meta.mjs'), path.join(root, 'catalog.js'), path.join(root, 'usermodels.js'),
    path.join(root, 'package.json'), path.join(root, 'node_modules', 'three'), src];
  return [flag, ...read.map((p) => `--allow-fs-read=${p}`), `--allow-fs-write=${out}`, '--max-old-space-size=1024',
    path.join(here, 'export.mjs'), '--sandbox', src, out];
}

if (process.argv[2] === '--sandbox') await sandboxBuild(process.argv[3], process.argv[4]);
else if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) exportId(process.argv[2]);

function fail(msg) { console.error('error: ' + msg); process.exit(1); }

function exportId(id) {
  if (!/^[a-z0-9-]{2,40}$/.test(id || '')) { console.error('usage: node models/export.mjs <id>  (a-z, 0-9, -)'); process.exit(1); }
  const flag = permissionFlag();
  if (!flag) fail(`node ${process.version} has no permission model (--permission), and models are only built inside it. Install Node.js 22 or newer.`);
  const src = path.join(here, 'src', `${id}.mjs`);
  if (!existsSync(src)) fail(`models/src/${id}.mjs not found`);
  const out = realpathSync(mkdtempSync(path.join(tmpdir(), 'homeplot-export-'))); // real path: the permission model compares paths literally
  try {
    const env = { PATH: process.env.PATH || '' };
    for (const k of ['SYSTEMROOT', 'SystemRoot', 'TEMP', 'TMP', 'LANG']) if (process.env[k]) env[k] = process.env[k];
    const r = spawnSync(process.execPath, sandboxArgs(flag, src, out), { cwd: out, env, encoding: 'utf8', timeout: 180000, maxBuffer: 4 << 20 });
    process.stderr.write(r.stderr || '');
    if (r.status !== 0) { process.stdout.write(r.stdout || ''); fail('the build failed' + (r.error ? ` (${r.error.message})` : '')); }
    const entry = JSON.parse(readFileSync(path.join(out, 'entry.json'), 'utf8'));
    const errs = metaErrors(entry?.meta);
    const glb = readFileSync(path.join(out, 'model.glb'));
    if (!validGlb(glb)) errs.push('the build did not produce a valid GLB');
    if (errs.length) fail(errs.join('; '));
    writeFileSync(path.join(here, `${id}.glb`), glb);
    const manifestPath = path.join(here, 'models.json');
    const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {};
    manifest[id] = { ...entry.meta, glb: `models/${id}.glb` };
    writeFileSync(manifestPath + '.tmp', JSON.stringify(manifest, null, 2) + '\n');
    renameSync(manifestPath + '.tmp', manifestPath);
    process.stdout.write((r.stdout || '').replace(/^models\/model\.glb/m, `models/${id}.glb`));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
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
  const catalog = pathToFileURL(path.join(root, 'catalog.js')).href;
  const map = (s) => (s === 'three' || s.startsWith('three/addons/') ? import.meta.resolve(s) : s === '../../catalog.js' ? catalog : s);
  const code = readFileSync(src, 'utf8').replace(/(\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"\n]+)\2/g, (m, a, q, s) => a + q + map(s) + q);
  const { meta, build } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
  const errs = metaErrors(meta);
  if (errs.length) fail(errs.join('; '));
  if (typeof build !== 'function') fail('missing `export function build(g, { w, d, h, color })`');
  const g = new Group();
  build(g, { w: meta.w, d: meta.d, h: meta.h, color: meta.color });
  g.traverse((o) => { if (o.isMesh) o.name ||= o.material?.name || 'part'; });
  const size = new Box3().setFromObject(g).getSize(new Vector3());
  const off = ['w', 'd', 'h'].map((k, i) => [k, [size.x, size.z, size.y][i], meta[k]]).filter(([, got, want]) => !(Math.abs(got - want) <= 0.02));
  if (off.length) console.warn('warning: model size differs from meta (m):', off.map(([k, got, want]) => `${k} ${got.toFixed(3)} vs ${want}`).join(', '));
  const glb = await new GLTFExporter().parseAsync(g, { binary: true });
  writeFileSync(path.join(out, 'model.glb'), Buffer.from(glb));
  writeFileSync(path.join(out, 'entry.json'), JSON.stringify({ meta, size: [size.x, size.z, size.y] }));
  console.log(`models/model.glb  ${(glb.byteLength / 1024).toFixed(0)} KB  size ${size.x.toFixed(2)} x ${size.z.toFixed(2)} x ${size.y.toFixed(2)} m (w x d x h)`);
}
