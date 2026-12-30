// Synchronous variantStore facade. Only complete snapshots leave the tab.
import { keys } from './projects.js';

export function snapshot(storage, id) {
  const k = keys(id), index = JSON.parse(storage.getItem(k.index));
  const designs = {};
  for (const v of index?.list || [{ id: 'main' }]) {
    const raw = storage.getItem(v.id === 'main' ? k.store : k.store + ':' + v.id);
    if (raw != null) designs[v.id] = JSON.parse(raw);
  }
  return { index, designs };
}

export function memoryStore(id, data, changed) {
  const k = keys(id), map = new Map();
  if (data.index) map.set(k.index, JSON.stringify(data.index));
  for (const [v, state] of Object.entries(data.designs)) map.set(v === 'main' ? k.store : k.store + ':' + v, JSON.stringify(state));
  let scheduled = false;
  // A promotion or a shared-note edit changes multiple keys in the same turn.
  function notify() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; changed(snapshot(store, id)); });
  }
  const store = {
    getItem: (key) => map.get(key) ?? null,
    setItem(key, value) { if (map.get(key) !== value) { map.set(key, value); notify(); } },
    removeItem(key) { if (map.delete(key)) notify(); },
  };
  return store;
}

export function saveQueue(url, etag, journal, status, saved) {
  let pending, running = false, conflict = false, timer;
  const record = () => journal({ etag, data: pending, time: Date.now() });
  async function flush() {
    if (!pending || running || conflict) return;
    clearTimeout(timer);
    const data = pending;
    running = true;
    try {
      const body = JSON.stringify(data);
      const r = await fetch(url, { method: 'PUT', headers: { 'If-Match': etag }, body, keepalive: new Blob([body]).size < 60000 });
      if (r.status === 412) { conflict = true; status('Başka bir sekmede değiştirildi', true); return; }
      if (!r.ok || !r.headers.get('etag')) { status('Kaydedilemedi', true); return; }
      etag = r.headers.get('etag');
      if (data === pending) {
        pending = null; journal(null); status('Kaydedildi'); saved?.();
      } else {
        record();
        clearTimeout(timer); timer = setTimeout(flush, 400);
      }
    } catch { status('Bağlantı kesildi', true); }
    finally { running = false; }
  }
  function change(data) {
    pending = data;
    const recorded = record();
    if (conflict) return;
    status(recorded ? 'Kaydediliyor…' : 'Yerel kurtarma kaydı oluşturulamadı', !recorded);
    clearTimeout(timer); timer = setTimeout(flush, 400);
  }
  return { change, flush, current: () => pending };
}

export async function openDesign(id, ask, download, saved) {
  const url = '/api/projects/' + id + '/design', r = await fetch(url);
  if (r.status === 401) return memoryStore(id, { designs: {} }, () => {});
  if (!r.ok) throw new Error('Tasarım yüklenemedi.');
  let data = await r.json(), etag = r.headers.get('etag');
  const prefix = 'ev-recovery:' + data.scope + ':' + id + ':', key = prefix + crypto.randomUUID();
  let protectedCopy = false, recovered;
  const journal = (entry) => {
    try {
      protectedCopy = false;
      if (entry) {
        localStorage.setItem(key, JSON.stringify(entry));
        protectedCopy = true;
      } else {
        localStorage.removeItem(key);
        if (recovered && localStorage.getItem(recovered.key) === recovered.raw) localStorage.removeItem(recovered.key);
        recovered = null;
      }
      return true;
    } catch { return false; }
  };
  const bar = document.querySelector('#designStatus');
  function status(label, error = false) {
    window.evSaving = !!queue.current();
    bar.replaceChildren(label); bar.classList.toggle('failed', error);
    if (!error) return;
    function button(textContent, onclick) { bar.append(Object.assign(document.createElement('button'), { textContent, onclick })); }
    if (label === 'Başka bir sekmede değiştirildi') button('Yeniden yükle', () => location.reload());
    else button('Tekrar dene', queue.flush);
    button('Değişiklikleri indir', () => download(queue.current()));
  }
  const queue = saveQueue(url, etag, journal, status, saved);
  let recoveries = [];
  try { recoveries = Object.keys(localStorage).filter((k) => k.startsWith(prefix)); } catch {}
  for (const k of recoveries) {
    const raw = localStorage.getItem(k);
    if (!raw) continue;
    let entry;
    try { entry = JSON.parse(raw); } catch { continue; }
    if (!entry?.data?.designs?.main) continue;
    const date = new Date(entry.time).toLocaleString('tr-TR');
    if (entry.etag !== etag) {
      if (await ask(date + ' tarihli değişiklikler sunucu kaydından farklı. Kopyası indirilsin mi?', { confirmLabel: 'İndir' })) download(entry.data);
      continue;
    }
    if (await ask(date + ' tarihli kaydedilmemiş değişiklikler kurtarılsın mı?', { confirmLabel: 'Kurtar' })) {
      data = entry.data;
      recovered = { key: k, raw };
      queue.change(data);
      break;
    }
  }
  addEventListener('online', queue.flush);
  addEventListener('pagehide', queue.flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) queue.flush(); });
  addEventListener('beforeunload', (e) => { if (queue.current() && !protectedCopy) e.preventDefault(); });
  return memoryStore(id, data, queue.change);
}
