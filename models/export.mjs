// Builds models/src/<id>.mjs into models/<id>.glb and records it in models/models.json.
// Run: node models/export.mjs <id>
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { Group, Box3, Vector3 } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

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

const id = process.argv[2];
if (!/^[a-z0-9-]{2,40}$/.test(id || '')) { console.error('usage: node models/export.mjs <id>  (a-z, 0-9, -)'); process.exit(1); }
const here = new URL('.', import.meta.url);
const { meta, build } = await import(new URL(`src/${id}.mjs`, here));
for (const k of ['name', 'cat', 'w', 'd', 'h', 'color']) if (meta?.[k] == null) throw new Error(`meta.${k} missing in src/${id}.mjs`);

const g = new Group();
build(g, { w: meta.w, d: meta.d, h: meta.h, color: meta.color });
g.traverse((o) => { if (o.isMesh) o.name ||= o.material?.name || 'part'; });
const size = new Box3().setFromObject(g).getSize(new Vector3());
const off = ['w', 'd', 'h'].map((k, i) => [k, [size.x, size.z, size.y][i], meta[k]]).filter(([, got, want]) => Math.abs(got - want) > 0.02);
if (off.length) console.warn('warning: model size differs from meta (m):', off.map(([k, got, want]) => `${k} ${got.toFixed(3)} vs ${want}`).join(', '));

const glb = await new GLTFExporter().parseAsync(g, { binary: true });
writeFileSync(new URL(`${id}.glb`, here), Buffer.from(glb));
const manifestUrl = new URL('models.json', here);
const manifest = existsSync(manifestUrl) ? JSON.parse(readFileSync(manifestUrl, 'utf8')) : {};
manifest[id] = { ...meta, glb: `models/${id}.glb` };
writeFileSync(manifestUrl, JSON.stringify(manifest, null, 2) + '\n');
console.log(`models/${id}.glb  ${(glb.byteLength / 1024).toFixed(0)} KB  size ${size.x.toFixed(2)} x ${size.z.toFixed(2)} x ${size.y.toFixed(2)} m (w x d x h)`);
