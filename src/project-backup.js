// Portable project data. Restore always creates a new project.
import { cleanName, keys, removeData } from './projects.js';
import { readModels, storeModel, deleteModel, makeId, checkSize, extraMeta, ID_RE } from './usermodels.js';
import { readCatalogProduct, saveCatalogProduct } from './catalog-products.js';
import { PHOTO_KEY } from './skies.js';
import { validOpeningStyle } from './opening-style.js';
import { isHttpUrl } from './shoplist.js';

const FORMAT = 'homeplot-project-1';
const RENDER = /^\d{10,14}-[a-z0-9]{1,24}-\d{2,5}x\d{2,5}\.(jpg|png)$/;
const saveKey = /^(main|[a-z0-9-]{1,40})$/;
const encode = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});
function decode(data) {
  if (typeof data !== 'string' || !/^data:[\w.+/-]*;base64,/.test(data)) throw new Error('Yedekte geçersiz dosya var.');
  const comma = data.indexOf(',');
  return new Blob([Uint8Array.from(atob(data.slice(comma + 1)), (c) => c.charCodeAt(0))], { type: data.slice(5, comma - 7) });
}
async function response(url, options) {
  const r = await fetch(url, options);
  if (!r.ok) throw new Error(`Proje dosyası işlenemedi (HTTP ${r.status}).`);
  return r;
}
const photoStore = (id) => new Promise((resolve, reject) => {
  const request = indexedDB.open(keys(id).photos, 1);
  request.onupgradeneeded = () => request.result.createObjectStore('p');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function photos(id, entries) {
  const db = await photoStore(id);
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction('p', entries ? 'readwrite' : 'readonly'), store = t.objectStore('p');
      if (entries) {
        for (const [key, blob] of entries) store.put(blob, key);
        t.oncomplete = () => resolve();
      } else {
        const keys = store.getAllKeys(), values = store.getAll();
        t.oncomplete = () => resolve(keys.result.map((key, i) => [key, values.result[i]]));
      }
      t.onabort = () => reject(t.error);
    });
  } finally { db.close(); }
}
function designData(id) {
  const k = keys(id), index = JSON.parse(localStorage.getItem(k.index) || 'null');
  const designs = {};
  for (const key of ['main', ...(index?.list || []).map(({ id }) => id).filter((id) => id !== 'main')]) {
    const data = localStorage.getItem(key === 'main' ? k.store : k.store + ':' + key);
    if (data) designs[key] = JSON.parse(data);
  }
  return { index, designs };
}
export function downloadBlob(name, blob) {
  const a = document.createElement('a'), url = URL.createObjectURL(blob);
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
async function projectRenders(id) {
  const renders = [];
  for (const render of await (await response(`projects/${id}/renders/`)).json()) {
    const image = await (await response(`projects/${id}/renders/${render.file}`)).blob();
    renders.push({ file: render.file, cam: render.cam, data: await encode(image) });
  }
  return renders;
}
export async function exportPresentation(id, name, sheet, rows) {
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const renders = await projectRenders(id);
  const money = (n) => n == null ? '—' : n.toLocaleString('tr-TR', { style: 'currency', currency: 'TRY' });
  const table = rows.map((r) => `<tr><td>${escape(r.room)}</td><td>${escape(r.name)}</td><td>${r.w} × ${r.d} × ${r.h}</td>
    <td>${r.qty}</td><td>${escape(r.brand)}</td><td>${money(r.price)}</td><td>${isHttpUrl(r.link) ? `<a href="${escape(r.link)}">Ürün</a>` : '—'}</td></tr>`).join('');
  const gallery = renders.filter(({ data }) => /^data:image\/(jpeg|png);base64,/.test(data)).map(({ file, data }) =>
    `<figure><img src="${escape(data)}" alt="Ev renderı"><figcaption>${escape(file.split('-').at(-1).split('.')[0])} px</figcaption></figure>`).join('');
  const html = `<!DOCTYPE html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
    <title>${escape(name)} · Ev sunumu</title>
    <style>body{font:16px system-ui,sans-serif;max-width:1050px;margin:2rem auto;padding:0 1rem;color:#202428}
    h1,h2{line-height:1.2} svg,img{display:block;max-width:100%;max-height:720px;margin:auto}
    table{border-collapse:collapse;width:100%} th,td{padding:.5rem;text-align:left;border-bottom:1px solid #ddd}
    section{margin:2rem 0} figure{margin:1rem 0;break-inside:avoid} figcaption{color:#555;font-size:.85rem}
    .table{overflow-x:auto}@media print{body{margin:0} figure,svg,tr{break-inside:avoid}}</style>
    <h1>${escape(name)}</h1><section><h2>Ölçülendirilmiş plan</h2>${sheet}</section>
    <section><h2>Ürün listesi</h2>${rows.length ? `<div class="table"><table><thead><tr><th>Oda</th><th>Ürün</th><th>Ölçü (cm)</th><th>Adet</th><th>Marka / not</th><th>Birim fiyat</th><th>Link</th></tr></thead><tbody>${table}</tbody></table></div>` : '<p>Yerleştirilmiş ürün yok.</p>'}</section>
    ${gallery ? `<section><h2>Renderlar</h2>${gallery}</section>` : ''}</html>`;
  downloadBlob(`${id}-sunum.html`, new Blob([html], { type: 'text/html;charset=utf-8' }));
}

// live = { variant, state }: the tab's design in memory, used over the stored one (a failed save leaves storage behind).
// ask(message) -> boolean: asked before downloading a backup that misses models or photos; false = nothing is
// downloaded and exportProject returns false.
export async function exportProject(id, plan, catalog, live, ask) {
  plan = JSON.parse(JSON.stringify(plan));
  const { index, designs } = designData(id);
  if (live) {
    const s = JSON.parse(JSON.stringify(live.state));
    if (live.variant !== 'main' && designs.main) {
      for (const k of ['notes', 'requests']) if (k in s) { designs.main[k] = s[k]; delete s[k]; } // the house's, kept in main
    }
    designs[live.variant] = s;
  }
  const used = new Set([...plan.defaultItems, ...Object.values(designs).flatMap((state) => state.items)].map(({ type }) => type));
  let local, lost = [];
  try { local = new Map((await readModels()).map((m) => [m.meta.id, m])); }
  catch (err) { console.error('user models', err); local = new Map(); }
  const models = [];
  for (const type of used) {
    const entry = catalog[type];
    if (!local.has(type) && (entry?.user || (!entry && /^u-/.test(type)))) lost.push(entry?.name || type); // a user model this browser cannot give
    if (local.has(type)) {
      const { meta, buf } = local.get(type);
      models.push({ type, meta, data: await encode(new Blob([buf], { type: 'model/gltf-binary' })) });
    } else if (entry?.glb && !entry.user) {
      const { name, cat, w, d, h } = entry;
      models.push({ type, meta: { name, cat, w, d, h, ...extraMeta(entry) }, data: await encode(await (await response(entry.glb)).blob()) });
    }
  }
  const renders = await projectRenders(id);
  const pictureData = [];
  const stored = new Map(await photos(id)), localPhotos = new Map();
  const shared = designs.main;
  // only photos the project still uses: removed notes' pictures stay in this browser (undo) but never leave it
  const referenced = new Set([...(shared?.notes || []), ...(shared?.requests || [])].flatMap((n) => n.photos || []));
  if (Object.values(designs).some((d) => d?.sky?.bg === 'photo')) referenced.add(PHOTO_KEY);
  let gone = 0;
  for (const key of referenced) {
    if (stored.has(key)) { localPhotos.set(key, stored.get(key)); continue; }
    if (typeof key !== 'string' || !/^[a-z0-9-]+$/i.test(key) || key === PHOTO_KEY) { gone++; continue; }
    const root = id === 'ev' ? 'notlar/' : `notlar/${id}/`;
    const r = await fetch(root + key + '.jpg').catch(() => null);
    if (r?.ok) localPhotos.set(key, await r.blob()); else gone++;
  }
  const lacks = [lost.length && `${lost.length} model (${lost.slice(0, 3).join(', ')}${lost.length > 3 ? '…' : ''})`, gone && `${gone} fotoğraf`].filter(Boolean);
  if (lacks.length && ask && !await ask(`Yedekte eksik kalacak: ${lacks.join(' ve ')} bu tarayıcıda bulunamadı. Yine de indirilsin mi?`)) return false;
  for (const [key, blob] of localPhotos) pictureData.push([key, await encode(blob)]);
  const products = Object.fromEntries([...used].map((type) => [type, readCatalogProduct(type)]).filter(([, p]) => p)); // prices and links set in the catalog
  const pack = { format: FORMAT, plan, designs, index, photos: pictureData, renders, models, products };
  downloadBlob(`${id}.homeplot.json`, new Blob([JSON.stringify(pack)], { type: 'application/json' }));
  return true;
}
const coords = (p, n) => Array.isArray(p) && p.length === n && p.every(Number.isFinite);
function restorablePlan(p) {
  // Restoring a saved document accepts unfinished plans and older edits. The AI plan validator handles generated plans.
  return cleanName(p.name) === p.name && !!p.name &&
    Number.isFinite(p.wallH) && p.wallH >= 1 && p.wallH <= 10 &&
    [p.center, p.walk].every((v) => v === undefined || coords(v, 2)) &&
    Array.isArray(p.faceWalls) && p.faceWalls.every((w) =>
      (coords(w, 5) || coords(w, 6)) && w[4] > 0 && Math.hypot(w[2] - w[0], w[3] - w[1]) > 0) &&
    Array.isArray(p.openings) && p.openings.every((o) =>
      Array.isArray(o) && ['D', 'E', 'G', 'P', 'W'].includes(o[0]) && coords(o.slice(1, 7), 6) &&
      o[3] >= 0 && o[4] > 0 && o[5] > 0 && (o.length === 7 || (o.length === 8 && validOpeningStyle(o[7])))) &&
    Array.isArray(p.rooms) && p.rooms.every((r) => {
      if (!Array.isArray(r) || r.length < 3) return false;
      const [name, floor, pts, opts] = r;
      return typeof name === 'string' && !!cleanName(name) && typeof floor === 'string' &&
        Array.isArray(pts) && pts.length >= 6 && pts.length % 2 === 0 && pts.every(Number.isFinite) &&
        (opts == null || (typeof opts === 'object' && !Array.isArray(opts) &&
          ['coffer', 'drop'].every((k) => !opts[k] || coords(opts[k], 4))));
    }) && Array.isArray(p.defaultItems);
}
const sameSize = (a, b) => ['w', 'd', 'h'].every((k) => Math.abs(a[k] - b[k]) < 0.001);
const sameBytes = (a, b) => a.byteLength === b.byteLength && new Uint8Array(a).every(((v) => (x, i) => x === v[i])(new Uint8Array(b)));
// Which of a backup's models ([{ type, meta, buf }]) this browser still needs. local = its user models, repo =
// models.json. Returns { install: [{ meta, buf }], replaced: Map(old type -> new id) }; a model that is already here is
// used as it is, a missing user model keeps its id, any other one gets a new id.
export function placeModels(models, local, repo) {
  const taken = local.map(({ meta }) => meta.id), install = [], replaced = new Map();
  for (const { type, meta, buf } of models) {
    const own = local.find((m) => m.meta.id === type), shipped = Object.hasOwn(repo, type) && repo[type];
    if (own ? sameBytes(own.buf, buf) : shipped && shipped.name === meta.name && sameSize(shipped, meta)) continue;
    const id = ID_RE.test(type) && !taken.includes(type) ? type : makeId(taken);
    taken.push(id);
    if (id !== type) replaced.set(type, id);
    const { name, cat, w, d, h } = meta;
    install.push({ meta: { id, name, cat, w, d, h, ...extraMeta(meta) }, buf });
  }
  return { install, replaced };
}
export async function restoreProject(pack, id, name, putPlan) {
  const invalid = () => new Error('Bu dosya geçerli bir Homeplot proje yedeği değil.');
  if (pack?.format !== FORMAT || !pack.plan || !pack.designs ||
      !['models', 'photos', 'renders'].every((k) => Array.isArray(pack[k]))) throw invalid();
  const plan = { ...pack.plan, name };
  if (!restorablePlan(plan)) throw invalid();
  const entries = Object.entries(pack.designs);
  for (const [, state] of entries) {
    if (state?.dimensions != null && (!Array.isArray(state.dimensions) || !state.dimensions.every((d) =>
      Array.isArray(d) && d.length === 2 && d.every((p) => coords(p, 2))))) throw invalid();
  }
  if (entries.some(([key, state]) => !saveKey.test(key) || !Array.isArray(state?.items))) throw invalid();
  const ids = new Set(['main']);
  if (pack.index) {
    const list = pack.index.list;
    if (!Array.isArray(list) || list.some((r) => !r || typeof r.id !== 'string' || !saveKey.test(r.id) || typeof r.name !== 'string')) throw invalid();
    for (const r of list) ids.add(r.id);
    if (!list.some(({ id }) => id === 'main') || !ids.has(pack.index.active) || list.length !== ids.size) throw invalid();
  }
  if (entries.some(([key]) => !ids.has(key))) throw invalid();
  const rendered = pack.renders.map(({ file, cam, data }) => {
    if (!RENDER.test(file)) throw invalid();
    return { file, cam, image: decode(data) };
  });
  const images = pack.photos.map(([key, data]) => {
    if (typeof key !== 'string' || key.length > 128) throw invalid();
    return [key, decode(data)];
  });
  const k = keys(id);
  if (localStorage.getItem(k.store) != null || localStorage.getItem(k.index) != null) throw new Error('Bu adın tarayıcıda tasarımı var. Yedek için farklı bir ad kullan.');
  const found = [], seen = new Set();
  for (const { type, meta, data } of pack.models) {
    if (typeof type !== 'string' || seen.has(type) || typeof meta?.name !== 'string' || typeof meta.cat !== 'string' ||
        !['w', 'd', 'h'].every((k) => Number.isFinite(meta[k]) && meta[k] >= 0.01 && meta[k] <= 10)) throw invalid();
    const buf = await decode(data).arrayBuffer();
    if (checkSize(buf.byteLength) || buf.byteLength < 12 || new DataView(buf).getUint32(0, true) !== 0x46546c67) throw invalid();
    seen.add(type); found.push({ type, meta, buf });
  }
  const repo = await fetch('models/models.json').then((r) => (r.ok ? r.json() : {}), () => ({}));
  const { install: models, replaced: replacements } = placeModels(found, await readModels(), repo);
  for (const item of [...plan.defaultItems, ...entries.flatMap(([, state]) => state.items)]) {
    if (!item || typeof item.type !== 'string' || !Number.isFinite(item.x) || !Number.isFinite(item.z)) throw invalid();
    if (replacements.has(item.type)) item.type = replacements.get(item.type);
  }
  const installed = [];
  await putPlan(id, plan, { create: true });
  try {
    for (const { meta, buf } of models) {
      await storeModel(meta.id, meta, buf); installed.push(meta.id);
    }
    for (const [key, state] of entries) localStorage.setItem(key === 'main' ? k.store : k.store + ':' + key, JSON.stringify(state));
    if (pack.index) localStorage.setItem(k.index, JSON.stringify(pack.index));
    for (const [type, p] of Object.entries(pack.products || {})) { // never over what this browser already has
      const to = replacements.get(type) || type, { link, price, brand } = extraMeta(p);
      if (p && !readCatalogProduct(to)) saveCatalogProduct(to, { link, brand, price: price ?? null });
    }
    await photos(id, images);
    for (const { file, cam, image } of rendered) {
      await response(`projects/${id}/renders/${file}`, { method: 'PUT', body: image, headers: cam ? { 'X-Cam': JSON.stringify(cam) } : {} });
    }
  } catch (err) {
    const cleanup = await Promise.allSettled([
      ...installed.map(deleteModel), Promise.resolve().then(() => removeData(localStorage, id)),
      new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(k.photos);
        request.onsuccess = resolve; request.onerror = request.onblocked = reject;
      }),
      response(`projects/${id}`, { method: 'DELETE' })
    ]);
    if (cleanup.some((r) => r.status === 'rejected')) throw new Error(`Geri yükleme yarıda kaldı. "${name}" projesini projeler ekranında kontrol et.`);
    throw err;
  }
}
