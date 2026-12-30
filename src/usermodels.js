// User-added GLB models: pure helpers (tested in Node) + the browser-local IndexedDB store 'ev-models' (shared by all projects).
export const MAX_BYTES = 30 * 1024 * 1024;
const PREFIX = 'u-';

// Form values (cm) -> catalog meta (m), or { error } in Turkish.
export function validateMeta({ name, cat, w, d, h }, cats) {
  name = String(name ?? '').trim();
  if (!name) return { error: 'Ad boş olamaz.' };
  if (name.length > 60) return { error: 'Ad en fazla 60 karakter olabilir.' };
  if (!cats.includes(cat)) return { error: 'Geçerli bir oda seç.' };
  const m = [w, d, h].map((v) => Number(v) / 100);
  if (m.some((v) => !(v >= 0.01 && v <= 10))) return { error: 'Ölçüler 1 ile 1000 cm arasında olmalı.' };
  return { meta: { name, cat, w: m[0], d: m[1], h: m[2] } };
}
// The optional fields of a stored or imported model's meta that are valid; anything else is dropped.
// No imports in this file: the model sandbox (models/export.mjs) reads it and little else.
export function extraMeta({ color, wall, light, link, price, brand } = {}) {
  const lamp = typeof light === 'boolean' || (['hang', 'stand'].includes(light?.kind) && Number.isFinite(light.y) && light.y >= 0 && light.y <= 10);
  return {
    ...(/^#[\da-f]{6}$/i.test(color || '') && { color }), ...(wall === true && { wall }), ...(lamp && { light }),
    ...(/^https?:\/\//i.test(link || '') && { link }), ...(Number.isFinite(price) && { price }), ...(typeof brand === 'string' && { brand }),
  };
}
export const checkSize = (n) => (n > MAX_BYTES ? `Dosya çok büyük (${(n / 1048576).toFixed(1)} MB). En fazla 30 MB.` : n === 0 ? 'Dosya boş.' : null);
export function makeId(existing, rnd = Math.random) {
  let id; do id = PREFIX + Math.floor(rnd() * 36 ** 6).toString(36).padStart(6, '0'); while (existing.includes(id));
  return id;
}
// Floor-centre convention: bbox min y -> 0, x/z centred; scale stretches the box to the target w (x), d (z), h (y).
// Apply as wrapper.scale = scale, inner.position = offset (the wrapper scales the offset too).
export function fitBox(min, max, { w, d, h }) {
  const s = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const k = (t, v) => (v > 1e-6 ? t / v : 1);
  return { offset: [-(min[0] + max[0]) / 2, -min[1], -(min[2] + max[2]) / 2], scale: [k(w, s[0]), k(h, s[1]), k(d, s[2])], size: s };
}

// Export file ("Modelleri dışa aktar"): { format: PACK, models: [{ meta, glb: base64 }] }. Ids are kept so exported
// designs that place these models find them again. Returns the valid entries; bad ones are counted, never thrown.
export const PACK = 'ev-models-1', ID_RE = /^u-[a-z0-9]{6}$/;
export function readPack(x, cats) {
  if (x?.format !== PACK || !Array.isArray(x.models)) return { error: 'Bu bir model yedeği değil.' };
  const ok = [];
  for (const m of x.models) {
    const r = validateMeta({ ...m?.meta, w: m?.meta?.w * 100, d: m?.meta?.d * 100, h: m?.meta?.h * 100 }, cats);
    if (r.error || !ID_RE.test(m.meta.id) || typeof m.glb !== 'string' || checkSize(m.glb.length * 0.75)) continue;
    ok.push({ meta: { id: m.meta.id, ...r.meta, ...extraMeta(m.meta) }, glb: m.glb });
  }
  return { ok, bad: x.models.length - ok.length };
}

// ---- IndexedDB (browser only) ----
const db = () => new Promise((ok, fail) => {
  const r = indexedDB.open('ev-models', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('m');
  r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error);
});
async function tx(fn, rw = 'readonly') {
  const d = await db();
  try {
    return await new Promise((ok, fail) => {
      const t = d.transaction('m', rw), q = fn(t.objectStore('m'));
      t.oncomplete = () => ok(q?.result);
      t.onerror = t.onabort = () => fail(t.error || new Error('IndexedDB işlemi iptal edildi')); // quota aborts at commit
    });
  } finally { d.close(); }
}
export const storeModel = (id, meta, buf) => tx((s) => s.put({ meta, buf }, id), 'readwrite');
export const deleteModel = (id) => tx((s) => s.delete(id), 'readwrite');
export const readModels = () => tx((s) => s.getAll()).then((rows) => rows ?? []); // throws when the store cannot be read
export const allModels = () => readModels().catch(() => []); // no IndexedDB: no user models

export const readModel = (id) => tx((store) => store.get(id));

// Keep the v1 store readable by older editors. Release each buffer before fetching the next row.
export async function modelMetadata() {
  const models = [];
  await tx((store) => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (cursor.value.meta) models.push(cursor.value.meta);
      cursor.continue();
    };
  });
  return models;
}
