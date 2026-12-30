// Legacy photo import: one IndexedDB per project (projects.js keys().photos), object store 'p', id -> JPEG blob.
// Holds note and request photos and the window view photo (skies.js PHOTO_KEY).
const open = (name) => new Promise((ok, fail) => {
  const r = indexedDB.open(name, 1);
  r.onupgradeneeded = () => r.result.createObjectStore('p');
  r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error);
});
// fn(store) -> request (its result is returned) or nothing. Resolves once the data is committed.
async function legacyTx(name, fn, rw = 'readonly') {
  const db = await open(name);
  try {
    return await new Promise((ok, fail) => {
      const t = db.transaction('p', rw), q = fn(t.objectStore('p'));
      t.oncomplete = () => ok(q?.result);
      t.onerror = t.onabort = () => fail(t.error || new Error('IndexedDB işlemi iptal edildi')); // a full disk only aborts, at commit
    });
  } finally { db.close(); }
}
export async function legacyPhotos(name) { // [[id, blob]…]
  if (typeof indexedDB === 'undefined') return [];
  if (typeof indexedDB.databases === 'function') {
    const dbs = await indexedDB.databases().catch(() => null);
    if (dbs && !dbs.some((d) => d.name === name)) return [];
  }
  let ids;
  const blobs = await legacyTx(name, (s) => { ids = s.getAllKeys(); return s.getAll(); });
  return blobs.map((b, i) => [ids.result[i], b]);
}

async function request(name, key, options) {
  const id = name.split(':')[1] || 'ev';
  const r = await fetch('/api/projects/' + id + '/photos' + (key ? '/' + encodeURIComponent(key) : ''), options);
  if (r.status === 404 && key && !options) return null;
  if (!r.ok) throw new Error('Fotoğraf işlemi başarısız (HTTP ' + r.status + ').');
  return r;
}
export async function getPhoto(name, key) { return (await request(name, key))?.blob(); }
export const putPhoto = (name, key, body) => request(name, key, { method: 'PUT', body });
export async function allPhotos(name) {
  const keys = await (await request(name)).json();
  return Promise.all(keys.map(async (key) => [key, await getPhoto(name, key)]));
}
