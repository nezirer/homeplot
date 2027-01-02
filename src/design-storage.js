// Synchronous variantStore facade. Only complete snapshots leave the tab.
import { keys } from './projects.js';
import { describeSave, retryDelay } from './save-status.js';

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

const pickedDesign = (raw) => (raw.designs[raw.index?.active] ? raw.index.active : raw.designs.main ? 'main' : Object.keys(raw.designs)[0]);

// A recovery file's other variants that differ from the stored ones: İçe aktar adds them, so nothing in the file is lost.
export function changedDesigns(raw, read) {
  if (!raw?.designs || raw.format || Array.isArray(raw.items)) return []; // format = a project backup, not a recovery file
  const picked = pickedDesign(raw);
  const own = (s) => { const { notes, requests, ...d } = s || {}; return { designs: { main: d } }; }; // notes belong to the house
  return Object.entries(raw.designs).filter(([id, s]) => {
    if (id === picked || !Array.isArray(s?.items)) return false;
    let stored = null;
    try { stored = read(id); } catch {}
    return !stored || !sameSnapshot(own(s), own(stored));
  }).map(([id, state]) => ({ name: raw.index?.list?.find((v) => v.id === id)?.name || id, state }));
}

// Accepts either a single design export ({ items }) or a recovery snapshot ({ index, designs }).
export function unpackDesignImport(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (Array.isArray(raw.items)) return { state: raw, variantName: null };
  if (!raw.designs || typeof raw.designs !== 'object') return null;
  const pickedId = pickedDesign(raw);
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

// status(state, httpCode): 'saving' | 'saved' | 'offline' | 'conflict' | 'full' | 'auth' | 'server' | 'nocopy'.
// A failed save is retried by itself (backoff) until it lands; a conflict (412) never is.
export function saveQueue(url, etag, journal, status, saved) {
  let pending, inflight = null, conflict = false, timer, fails = 0;
  const record = () => journal({ etag, data: pending, time: Date.now() });
  const later = (ms) => { clearTimeout(timer); timer = setTimeout(flush, ms); };
  function failed(state, code) { status(state, code); later(retryDelay(++fails)); }
  async function flush() {
    if (!pending || inflight || conflict) return;
    clearTimeout(timer);
    const data = pending;
    const run = (async () => {
      try {
        const body = JSON.stringify(data);
        let r = await fetch(url, { method: 'PUT', headers: { 'If-Match': etag }, body, keepalive: new Blob([body]).size < 60000 });
        if (r.status === 412) {
          // Our own write whose answer was lost (server stopped, or another tab recovered this copy) is not a conflict.
          const now = await fetch(url);
          if (!now.ok || !sameSnapshot(await now.json(), data)) { conflict = true; status('conflict'); return; }
          r = now;
        }
        if (!r.ok || !r.headers.get('etag')) {
          failed(r.status === 507 ? 'full' : r.status === 401 ? 'auth' : 'server', r.status);
          return;
        }
        etag = r.headers.get('etag');
        fails = 0;
        if (data === pending) {
          pending = null; journal(null); status('saved'); saved?.();
        } else {
          record();
          later(400);
        }
      } catch { failed('offline'); }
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
    status(recorded ? 'saving' : 'nocopy');
    if (!conflict) later(400);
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
  const el = (tag, props) => Object.assign(document.createElement(tag), props);
  const pill = (textContent) => bar.replaceChildren(el('span', { className: 'pill', textContent }));
  let problem = null, shown = '', retry = null; // problem: { state, code } while the design cannot be saved
  function status(state, code) {
    window.evSaving = !!queue.current();
    clearTimeout(hideTimer);
    if (state === 'saved') {
      const was = problem;
      problem = null; shown = ''; bar.classList.remove('failed'); delete bar.dataset.state;
      pill(!was ? 'Kaydedildi' : was.state === 'offline' ? 'Bağlantı geri geldi: değişikliklerin kaydedildi' : 'Değişikliklerin kaydedildi');
      hideTimer = setTimeout(() => { if (!problem && !queue.current()) bar.replaceChildren(); }, was ? 6000 : 2500);
      return;
    }
    if (state === 'saving') { if (!problem) return pill('Kaydediliyor…'); }
    else if (state !== 'nocopy' || !problem) problem = { state, code };
    if (problem.state === 'auth') document.querySelector('#authBanner')?.remove(); // this bar says the same, better
    const text = describeSave(problem.state, protectedCopy, problem.code), key = JSON.stringify(text);
    if (retry) { retry.textContent = 'Tekrar dene'; retry.disabled = false; }
    if (key === shown) return; // every automatic retry lands here: don't rebuild (screen readers would repeat it)
    shown = key; retry = null;
    bar.classList.add('failed'); bar.dataset.state = problem.state;
    const actions = el('div', { className: 'btns' });
    if (text.action === 'reload') actions.append(el('button', { textContent: 'Yeniden yükle', onclick: () => location.reload() }));
    if (text.action === 'retry') {
      retry = el('button', { textContent: 'Tekrar dene', onclick: () => { retry.textContent = 'Deneniyor…'; retry.disabled = true; queue.flush(); } });
      actions.append(retry);
    }
    if (text.action) actions.append(el('button', { textContent: 'Değişiklikleri indir', onclick: () => download(queue.current()) }));
    bar.replaceChildren(el('strong', { textContent: text.title }), ...text.lines.map((textContent) => el('p', { textContent })), actions);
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
      if (await ask(date + ' tarihli, kaydedilememiş değişiklikler bu tarayıcıda duruyor. Tasarım sonradan başka yerde kaydedildiği için üstüne yazılmadı. Kopyası dosya olarak indirilsin mi? (⋯ → İçe aktar ile geri yüklenir.)', { confirmLabel: 'İndir' })) {
        download(entry.data);
        try { localStorage.removeItem(k); } catch {}
      } else if (await ask('Bu yedek indirilmeden tarayıcıdan silinsin mi? Geri gelmez. (Vazgeç: sonraki açılışta yine sorulur.)', { confirmLabel: 'Sil' })) {
        try { localStorage.removeItem(k); } catch {}
      }
      continue;
    }
    if (await ask(date + ' tarihli değişiklikler sunucuya kaydedilememişti; bu tarayıcıda yedekli. Geri yüklenip kaydedilsin mi?', { confirmLabel: 'Kurtar' })) {
      data = entry.data;
      recovered = { key: k, raw };
      queue.change(data);
      break;
    } else if (await ask('Bu kaydedilmemiş değişiklikler kalıcı olarak silinsin mi? (Vazgeç: sonraki açılışta yine sorulur.)', { confirmLabel: 'Sil' })) {
      try { localStorage.removeItem(k); } catch {}
    }
  }
  addEventListener('online', queue.flush);
  addEventListener('focus', queue.flush); // back from restarting Homeplot
  addEventListener('pagehide', queue.flush);
  document.addEventListener('visibilitychange', queue.flush);
  addEventListener('beforeunload', (e) => { if (queue.current() && !protectedCopy) e.preventDefault(); });
  const store = memoryStore(id, data, queue.change);
  store.flush = queue.drain;
  return store;
}
