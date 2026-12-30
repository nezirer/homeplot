// Synchronous variantStore facade. Only complete snapshots leave the tab.
import { keys } from './projects.js';

function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) if (v[k] !== undefined) out[k] = canonical(v[k]);
    return out;
  }
  return v;
}

export function sameSnapshot(a, b) {
  const norm = (x) => ({
    index: x?.index || (x?.designs && Object.keys(x.designs).length === 1 && x.designs.main
      ? { active: 'main', list: [{ id: 'main', name: 'Tasarım 1' }] } : null),
    designs: x?.designs || {},
  });
  return JSON.stringify(canonical(norm(a))) === JSON.stringify(canonical(norm(b)));
}

// Accepts either a single design export ({ items }) or a recovery snapshot ({ index, designs }).
export function unpackDesignImport(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (Array.isArray(raw.items)) return { state: raw, variantName: null };
  if (!raw.designs || typeof raw.designs !== 'object') return null;
  const activeId = raw.index?.active;
  const pickedId = (activeId && raw.designs[activeId] ? activeId : raw.designs.main ? 'main' : Object.keys(raw.designs)[0]);
  const base = pickedId && raw.designs[pickedId];
  if (!base || !Array.isArray(base.items)) return null;
  const state = { ...base };
  const main = raw.designs.main;
  if (pickedId !== 'main' && main) {
    if (Array.isArray(main.notes) && !Array.isArray(state.notes)) state.notes = main.notes;
    if (Array.isArray(main.requests) && !Array.isArray(state.requests)) state.requests = main.requests;
  }
  const list = raw.index?.list;
  const variantName = Array.isArray(list) && list.length > 1 ? list.find((v) => v.id === pickedId)?.name || pickedId : null;
  return { state, variantName };
}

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
  let pending, inflight = null, conflict = false, timer;
  const record = () => journal({ etag, data: pending, time: Date.now() });
  async function flush() {
    if (!pending || inflight || conflict) return;
    clearTimeout(timer);
    const data = pending;
    const run = (async () => {
      try {
        const body = JSON.stringify(data);
        const r = await fetch(url, { method: 'PUT', headers: { 'If-Match': etag }, body, keepalive: new Blob([body]).size < 60000 });
        if (r.status === 412) { conflict = true; status('Başka bir sekmede değiştirildi', true); return; }
        if (!r.ok || !r.headers.get('etag')) {
          status(r.status === 507 ? 'Diskte yeterli alan yok' : r.status === 401 ? 'Oturum bağlı değil' : 'Kaydedilemedi', true);
          return;
        }
        etag = r.headers.get('etag');
        if (data === pending) {
          pending = null; journal(null); status('Kaydedildi'); saved?.();
        } else {
          record();
          clearTimeout(timer); timer = setTimeout(flush, 400);
        }
      } catch { status('Bağlantı kesildi', true); }
      finally { inflight = null; }
    })();
    inflight = run;
    await run;
  }
  async function drain() {
    await Promise.resolve();
    while (!conflict && (inflight || pending)) {
      if (inflight) await inflight;
      else {
        const before = pending;
        await flush();
        if (pending === before) break; // failed: don't spin
      }
    }
  }
  function change(data) {
    pending = data;
    const recorded = record();
    if (conflict) return;
    status(recorded ? 'Kaydediliyor…' : 'Yerel kurtarma kaydı oluşturulamadı', !recorded);
    clearTimeout(timer); timer = setTimeout(flush, 400);
  }
  return { change, flush, drain, current: () => pending };
}

export async function openDesign(id, ask, download, saved) {
  const url = '/api/projects/' + id + '/design', r = await fetch(url);
  if (r.status === 401) return memoryStore(id, { designs: {} }, () => {});
  if (!r.ok) throw new Error('Tasarım yüklenemedi.');
  let data = await r.json(), etag = r.headers.get('etag');
  const prefix = 'ev-recovery:' + data.scope + ':' + id + ':', key = prefix + crypto.randomUUID();
  let protectedCopy = false, recovered, hideTimer = 0;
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
    clearTimeout(hideTimer);
    bar.replaceChildren(label); bar.classList.toggle('failed', error);
    if (!error) {
      if (label === 'Kaydedildi') hideTimer = setTimeout(() => { if (!bar.classList.contains('failed') && !queue.current()) bar.replaceChildren(); }, 2500);
      return;
    }
    function button(textContent, onclick) { bar.append(Object.assign(document.createElement('button'), { textContent, onclick })); }
    if (label === 'Başka bir sekmede değiştirildi') button('Yeniden yükle', () => location.reload());
    else button('Tekrar dene', () => { status('Kaydediliyor…'); queue.flush(); });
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
    if (sameSnapshot(entry.data, data)) {
      try { localStorage.removeItem(k); } catch {}
      continue;
    }
    const date = new Date(entry.time).toLocaleString('tr-TR');
    if (entry.etag !== etag) {
      if (await ask(date + ' tarihli değişiklikler sunucu kaydından farklı. Kopyası indirilsin mi?', { confirmLabel: 'İndir' })) {
        download(entry.data);
        try { localStorage.removeItem(k); } catch {}
      } else if (await ask('İndirmeden bu yerel kurtarma kaydı silinsin mi?', { confirmLabel: 'Sil' })) {
        try { localStorage.removeItem(k); } catch {}
      }
      continue;
    }
    if (await ask(date + ' tarihli kaydedilmemiş değişiklikler kurtarılsın mı?', { confirmLabel: 'Kurtar' })) {
      data = entry.data;
      recovered = { key: k, raw };
      queue.change(data);
      break;
    } else if (await ask('Bu kaydedilmemiş değişiklikler kalıcı olarak silinsin mi?', { confirmLabel: 'Sil' })) {
      try { localStorage.removeItem(k); } catch {}
    }
  }
  addEventListener('online', queue.flush);
  addEventListener('pagehide', queue.flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) queue.flush(); });
  addEventListener('beforeunload', (e) => { if (queue.current() && !protectedCopy) e.preventDefault(); });
  const store = memoryStore(id, data, queue.change);
  store.flush = queue.drain;
  return store;
}
