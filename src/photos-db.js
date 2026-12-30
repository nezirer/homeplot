// The project's photo store: one IndexedDB per project (projects.js keys().photos), object store 'p', id -> JPEG blob.
// Holds note and request photos and the window view photo (skies.js PHOTO_KEY).
const open = (name) => new Promise((ok, fail) => {
  const r = indexedDB.open(name, 1);
  r.onupgradeneeded = () => r.result.createObjectStore('p');
  r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error);
});
// fn(store) -> request (its result is returned) or nothing. Resolves once the data is committed.
export async function photoTx(name, fn, rw = 'readonly') {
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
  let ids;
  const blobs = await photoTx(name, (s) => { ids = s.getAllKeys(); return s.getAll(); });
  return blobs.map((b, i) => [ids.result[i], b]);
}
export const allPhotos = legacyPhotos;
export const putPhotos = (name, entries) => photoTx(name, (s) => { for (const [id, blob] of entries) s.put(blob, id); }, 'readwrite');
