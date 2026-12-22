// Entry point: opens the project in ?p=<id> (app.js reads its plan via plan.js), or shows the start screen
// (project cards, new project). A visit without ?p opens the last opened project; ?projeler always shows the list.
import { ID, HOME, keys, copyData, removeData, markOpened, readList, lastProject, localIds, isHomeHidden, setHomeHidden, slug, blankPlan, drawPlan, cleanName } from './projects.js';
import { initAI, initNewPhoto, openSettings, onRetry } from './ai-ui.js';
import * as aiUi from './ai-ui.js'; // planJobs / openDock: guarded until they exist
import { initNewDxf } from './dxf-ui.js';
import { modals, ask } from './dialogs.js';
import { restoreProject } from './project-backup.js';

const $ = (s) => document.querySelector(s);
// Access token (serve.py): a tab opened without the launcher's ?t= link has no token cookie. Viewing still works; every
// write and the AI API answer 401. Say so once, clearly, instead of failing silently: every same-origin 401 shows it.
const AUTH_MSG = 'Bu sekme Homeplot\'a bağlı değil: Homeplot\'u başlatıcıdan aç ya da terminaldeki bağlantıyı kullan.';
function notConnected() {
  if ($('#authBanner')) return;
  const b = Object.assign(document.createElement('div'), { id: 'authBanner', role: 'alert' });
  const x = Object.assign(document.createElement('button'), { type: 'button', textContent: '✕', title: 'Kapat', ariaLabel: 'Kapat' });
  x.onclick = () => b.remove();
  b.append(Object.assign(document.createElement('span'), { textContent: AUTH_MSG + ' Bu sekmede yalnız görüntüleme var; değişiklikler sunucuya kaydedilmez.' }), x);
  document.body.append(b);
}
{
  const nativeFetch = window.fetch.bind(window);
  const same = (u) => { try { return new URL(u instanceof Request ? u.url : String(u), location.href).origin === location.origin; } catch { return false; } };
  window.fetch = async (u, o) => { const r = await nativeFetch(u, o); if (r.status === 401 && same(u)) notConnected(); return r; };
  fetch('/__auth').catch(() => {});
}
const q = new URLSearchParams(location.search), pid = q.get('p');
const ls = (() => { try { return localStorage; } catch { return null; } })();
const takenIds = (list) => [...list.map((p) => p.id), ...localIds(ls)];
const go = (id) => { location.href = '?p=' + encodeURIComponent(id); };
let photo = null; // the "Kat planı fotoğrafından" fields of #newBox (ai-ui.js), wired by the first showStart
let dxf = null; // the "CAD dosyasından (DXF)" fields (dxf-ui.js)

$('#projBtn').onclick = () => { location.href = '?projeler'; };

if (pid && ID.test(pid)) {
  // a new "Duvarları kendin çiz" project: clicks on the view before Duvar çiz is ready (the app still loading its
  // models) are kept and replayed once it is, instead of being lost
  const early = [], keep = (e) => { if (e.isTrusted && e.target.closest?.('#view') && !e.target.closest('button, input, select, a')) { e.stopPropagation(); e.preventDefault(); if (e.type === 'pointerdown') early.push([e.clientX, e.clientY]); } };
  if (q.has('ciz')) for (const t of ['pointerdown', 'pointerup', 'click']) addEventListener(t, keep, true);
  try {
    await import('./app.js');
    try { markOpened(ls, pid); } catch {}
    if (!q.has('ciz')) import('./tour.js').then((m) => m.offerTour());
    document.title = `${(await import('./plan.js')).PLAN.name} · Homeplot`;
    if (q.has('yapi')) {
      history.replaceState(null, '', '?p=' + encodeURIComponent(pid));
      if (matchMedia('(min-width: 761px)').matches) (await import('./app.js')).beginLayout();
    }
    if (q.has('ciz')) { // new "Duvarları kendin çiz" project: straight into Yapı → Duvar çiz (outer walls)
      history.replaceState(null, '', '?p=' + encodeURIComponent(pid));
      (await import('./app.js')).beginLayout();
      (await import('./structure.js')).drawOutline();
      for (const t of ['pointerdown', 'pointerup', 'click']) removeEventListener(t, keep, true);
      const cv = document.querySelector('#view canvas');
      for (const [clientX, clientY] of early) for (const t of ['pointermove', 'pointerdown', 'pointerup'])
        cv?.dispatchEvent(new PointerEvent(t, { clientX, clientY, bubbles: true, button: 0, buttons: t === 'pointerdown' ? 1 : 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    }
  } catch (err) {
    for (const t of ['pointerdown', 'pointerup', 'click']) removeEventListener(t, keep, true);
    console.error(err);
    try { const x = readList(ls); if (x.last === pid) { delete x.last; ls.setItem('ev-projects', JSON.stringify(x)); } } catch {}
    showStart(`"${pid}" projesi açılamadı (plan bulunamadı ya da okunamadı).`);
  }
} else {
  let last = null;
  try { last = !q.has('projeler') && lastProject(ls); } catch {}
  if (last) location.replace('?p=' + encodeURIComponent(last)); else showStart(pid ? `Geçersiz proje adı: "${pid}"` : '');
}

async function planOf(id) {
  const r = await fetch(`projects/${id}/plan.json`);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return { plan: await r.json(), etag: r.headers.get('ETag') };
}
async function serverList() {
  const r = await fetch('/__projects').catch(() => null);
  if (!r?.ok) throw new Error('Proje listesi alınamadı: sunucu (python3 serve.py) çalışıyor mu?');
  return r.json();
}
// create: If-None-Match * = the server refuses (412) instead of replacing a project that appeared meanwhile
async function putPlan(id, plan, { create = false, etag } = {}) {
  if (!create && !etag) throw new Error('Plan sürümü alınamadı. Homeplot sunucusunu yeniden başlat.');
  const r = await fetch(`projects/${id}/plan.json`, { method: 'PUT', body: JSON.stringify(plan), headers: create ? { 'If-None-Match': '*' } : { 'If-Match': etag } }).catch(() => null);
  if (r?.status === 412 && !create) throw new Error('Plan başka bir yerde değişti. Yeniden adlandırmayı tekrar dene.');
  if (r?.status === 412) throw new Error(`"${id}" adında bir proje zaten var (başka bir sekmede yeni oluşturulmuş olabilir): yeniden dene.`);
  if (r?.status === 401) throw new Error('Plan kaydedilemedi: bu sekme Homeplot\'a bağlı değil.');
  if (!r?.ok) throw new Error('Plan kaydedilemedi' + (r ? ` (HTTP ${r.status})` : ': sunucuya ulaşılamadı'));
}

// Small plan drawing: walls (face lines, stroke = thickness) over the room floors, plan +y up.
function thumb(plan) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), w = plan.faceWalls || [];
  const xs = w.flatMap((r) => [r[0], r[2]]), ys = w.flatMap((r) => [-r[1], -r[3]]);
  if (!xs.length) return svg;
  const pad = 0.5, x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
  svg.setAttribute('viewBox', `${x0} ${y0} ${Math.max(...xs) + pad - x0} ${Math.max(...ys) + pad - y0}`);
  svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `${plan.name} planı`);
  for (const [, , p] of plan.rooms || []) {
    const e = document.createElementNS(NS, 'polygon');
    e.setAttribute('points', p.map((v, i) => (i % 2 ? -v : v)).join(' ')); e.setAttribute('class', 'room'); svg.append(e);
  }
  for (const [x1, y1, x2, y2, t] of w) {
    const e = document.createElementNS(NS, 'line');
    Object.entries({ x1, y1: -y1, x2, y2: -y2, 'stroke-width': t, class: 'wall' }).forEach(([k, v]) => e.setAttribute(k, v));
    svg.append(e);
  }
  return svg;
}

// Keep plan access independent of the render list. The card shows the latest 4 thumbnails; each opens the viewer at that render.
async function projectRenders(card, project) {
  const base = `projects/${encodeURIComponent(project.id)}/renders/`;
  let list;
  try {
    const response = await fetch(base);
    if (!response.ok) throw new Error(response.status);
    list = await response.json();
    if (!Array.isArray(list)) throw new Error('Invalid render list');
  } catch {
    const retry = document.createElement('button');
    retry.textContent = 'Renderlar yüklenemedi · Tekrar dene';
    retry.onclick = () => { retry.remove(); projectRenders(card, project); };
    card.querySelector('.row').before(retry);
    return;
  }
  if (!list.length || !card.isConnected) return;
  const url = (r) => base + encodeURIComponent(r.file);
  const strip = document.createElement('div');
  strip.className = 'proj-renders';
  const open = (start) => {
    const dialog = $('#projectGallery'), image = dialog.querySelector('img');
    const close = $('#projectGalleryClose'), prev = $('#projectPrev'), next = $('#projectNext');
    $('#projectGalleryTitle').textContent = `${project.name} · Renderlar`;
    let index = 0;
    function show(i) {
      const r = list[i];
      if (!r) return;
      index = i;
      image.alt = `${project.name} · Render ${i + 1}`;
      image.src = url(r);
      $('#projectGalleryInfo').textContent = `${i + 1} / ${list.length} · ${r.w} × ${r.h} px`;
      prev.disabled = i === 0; next.disabled = i === list.length - 1;
      if (document.activeElement?.disabled) close.focus();
    }
    image.onerror = () => { image.alt = 'Render görüntülenemedi.'; };
    prev.onclick = () => show(index - 1);
    next.onclick = () => show(index + 1);
    close.onclick = () => dialog.close();
    dialog.onkeydown = (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault(); show(index + (e.key === 'ArrowLeft' ? -1 : 1));
    };
    dialog.onclose = () => { image.removeAttribute('src'); strip.children[Math.min(start, strip.children.length - 1)]?.focus({ preventScroll: true }); };
    show(start);
    dialog.showModal();
  };
  // the latest 4 as small thumbnails (list is newest first); a click opens the viewer at that render
  list.slice(0, 4).forEach((r, i) => {
    const b = document.createElement('button'), img = document.createElement('img');
    b.type = 'button'; b.setAttribute('aria-haspopup', 'dialog');
    b.setAttribute('aria-label', `${project.name} · render ${i + 1} / ${list.length} görüntüle`);
    img.alt = ''; img.loading = 'lazy'; img.onerror = () => b.remove(); img.src = url(r);
    b.append(img); b.onclick = () => open(i); strip.append(b);
  });
  const all = Object.assign(document.createElement('button'), { type: 'button', textContent: `${list.length} render ›` });
  all.onclick = () => open(0);
  strip.append(all);
  card.querySelector('.row').before(strip);
}

async function showStart(msg = '') {
  if (!photo) {
    initAI({ page: 'start' });
    modals('#setModal', '#newModal'); // focus trap + focus back to the opener (Esc, ✕)
    photo = initNewPhoto($('#newBox'));
    dxf = initNewDxf($('#newBox'), { taken: async () => takenIds(await serverList()), put: putPlan, go });
    $('#startSet').onclick = () => openSettings();
    wireNew();
    import('./catalog-studio.js').then(({ initCatalogStudio }) => initCatalogStudio());
    addEventListener('ai-job', (e) => { if (e.detail.kind === 'plan-from-image' && e.detail.state === 'done') showStart(); });
    addEventListener('ai-jobs', ghosts);
    onRetry((inp) => { openNew(); photo.restore(inp); showStep(2); }); // a failed plan job: the same images, hint and scale
  }
  document.body.classList.add('start');
  $('#start').hidden = false;
  document.title = 'Projeler · Homeplot';
  $('#startMsg').textContent = msg;
  $('#newProj').onclick = openNew;
  $('#restoreProject').onclick = () => $('#restoreFile').click();
  $('#restoreFile').onchange = async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    $('#restoreProject').disabled = true;
    try {
      const pack = JSON.parse(await file.text());
      const name = cleanName(await ask('Geri yüklenecek projenin adı', { value: cleanName(pack?.plan?.name) }));
      if (!name) return;
      const id = slug(name, takenIds(await serverList()));
      await restoreProject(pack, id, name, putPlan);
      go(id);
    } catch (err) { await showStart(err.message); }
    finally { $('#restoreProject').disabled = false; }
  };
  let list = [];
  try { list = await serverList(); } catch (e) { $('#startMsg').textContent = e.message; }
  const opened = (() => { try { return readList(ls).opened; } catch { return {}; } })();
  list.sort((a, b) => (opened[b.id] || 0) - (opened[a.id] || 0) || a.name.localeCompare(b.name, 'tr'));
  const grid = $('#projGrid'); grid.replaceChildren();
  const hid = (() => { try { return isHomeHidden(ls); } catch { return false; } })(), hasHome = list.some((p) => p.id === HOME);
  const back = $('#showHome'); back.hidden = !(hid && hasHome);
  back.onclick = () => { try { setHomeHidden(ls, false); } catch {} showStart(); };
  for (const p of list) {
    if (p.id === HOME && hid) continue;
    const card = document.createElement('div'), when = opened[p.id];
    card.className = 'proj';
    card.innerHTML = `<b></b><small>${when ? 'Son açılış: ' + new Date(when).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' }) : 'Henüz açılmadı'}</small>
      <div class="row"><button class="on" data-a="open">Aç</button><button data-a="rename">Yeniden adlandır</button><button data-a="copy">Kopyala</button><button class="danger" data-a="del">Sil</button></div>`;
    card.querySelector('b').textContent = p.name;
    const del = card.querySelector('[data-a=del]');
    if (p.id === HOME) { // never deleted (its browser design may be the user's own home): only hidden from this list
      del.textContent = 'Listeden kaldır'; del.classList.remove('danger'); del.title = 'Örnek daire silinmez, yalnızca bu listeden gizlenir';
    }
    planOf(p.id).then(({ plan }) => { const s = thumb(plan); s.onclick = () => go(p.id); card.prepend(s); }, () => {});
    card.querySelector('[data-a=open]').onclick = () => go(p.id);
    card.querySelector('[data-a=rename]').onclick = () => act(async () => {
      const name = cleanName(await ask('Projenin yeni adı', { value: p.name }));
      if (!name || name === p.name) return null;
      const { plan, etag } = await planOf(p.id);
      await putPlan(p.id, { ...plan, name }, { etag });
    });
    card.querySelector('[data-a=copy]').onclick = () => act(async () => {
      const name = cleanName(await ask('Kopyanın adı (proje kimliği bu addan oluşur)', { value: cleanName(`${p.name} (kopya)`) }));
      if (!name) return null; // cancelled
      const id = slug(name, takenIds(list));
      await putPlan(id, { ...(await planOf(p.id)).plan, name }, { create: true });
      // every step runs even when one fails, so the message lists exactly what the copy is missing
      const missing = [];
      try { copyData(ls, p.id, id); } catch { missing.push('tasarım (tarayıcı depolaması dolu)'); }
      try { await copyPhotos(keys(p.id).photos, keys(id).photos); } catch (e) { console.error(e); missing.push('not fotoğrafları'); }
      const r = await fetch(`projects/${id}/copy-from/${p.id}`, { method: 'POST' }).catch(() => null); // renders are copied on the server
      if (!r?.ok) missing.push('renderlar' + (r ? ` (HTTP ${r.status})` : ''));
      if (missing.length) return `"${name}" kopyası oluşturuldu ama eksik: ${missing.join(', ')}. Yeniden denemeden önce bu eksik kopyayı silebilirsin.`;
    });
    del.onclick = () => p.id === HOME ? act(async () => {
      if (!await ask('"Örnek daire" bu listeden kaldırılsın mı? Hiçbir şey silinmez: planı ve bu tarayıcıdaki tasarımı yerinde kalır. Listenin üstündeki "Örnek daireyi geri getir" ile geri gelir.')) return null;
      setHomeHidden(ls, true);
    }) : act(async () => {
      if (!await ask(`"${p.name}" projesi silinsin mi? Planı, renderları ve bu tarayıcıdaki tasarımı, varyantları, notları silinir. Bu geri alınamaz.`)) return null;
      const r = await fetch(`projects/${p.id}`, { method: 'DELETE' }).catch(() => null);
      if (!r?.ok) throw new Error('Proje klasörü silinemedi' + (r ? ` (HTTP ${r.status})` : ''));
      try { removeData(ls, p.id); } catch {}
      indexedDB.deleteDatabase(keys(p.id).photos);
    });
    grid.append(card);
    projectRenders(card, p);
  }
  ghosts();
}
// A running "Kat planı fotoğrafından" job shows as a placeholder card (textContent only) until its project exists.
function ghosts() {
  const grid = $('#projGrid');
  grid.querySelectorAll('.proj.ghost').forEach((c) => c.remove());
  for (const j of [...(aiUi.planJobs?.() ?? [])].reverse()) {
    const c = document.createElement('div'), btn = Object.assign(document.createElement('button'), { type: 'button', textContent: 'İlerlemeyi göster' });
    c.className = 'proj ghost';
    c.innerHTML = '<div class="np-wait"><svg viewBox="0 0 40 30" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="34" height="24"/><path d="M3 15h14v12M17 10h20"/></svg></div><b></b><small>Yapay zekâ planı çiziyor… Birkaç dakika sürebilir; bu sayfayı kapatabilirsin.</small>';
    c.querySelector('b').textContent = j.title || 'Yeni proje';
    btn.onclick = () => aiUi.openDock?.();
    c.append(btn);
    grid.prepend(c);
  }
}
// Note/request photos live in one IndexedDB per project (store 'p', same schema as app.js photoDB).
const openPhotos = (name) => new Promise((ok, fail) => {
  const r = indexedDB.open(name, 1);
  r.onupgradeneeded = () => r.result.createObjectStore('p');
  r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error);
});
async function copyPhotos(from, to) {
  const aborted = (t) => t.error || new Error('IndexedDB işlemi iptal edildi');
  const src = await openPhotos(from);
  let all;
  try {
    all = await new Promise((ok, fail) => {
      const t = src.transaction('p'), st = t.objectStore('p'), ks = st.getAllKeys(), vs = st.getAll();
      t.oncomplete = () => ok(ks.result.map((k, i) => [k, vs.result[i]])); t.onerror = t.onabort = () => fail(aborted(t));
    });
  } finally { src.close(); }
  if (!all.length) return;
  const dst = await openPhotos(to);
  try {
    await new Promise((ok, fail) => {
      const t = dst.transaction('p', 'readwrite'), st = t.objectStore('p');
      for (const [k, v] of all) st.put(v, k);
      t.oncomplete = ok; t.onerror = t.onabort = () => fail(aborted(t)); // a quota abort at commit fires only abort
    });
  } finally { dst.close(); }
}
// Runs a card action, then redraws the list; a returned string or thrown error is shown above the cards.
async function act(fn) {
  let msg = '';
  try { msg = await fn(); } catch (e) { msg = e.message; }
  if (msg !== null) await showStart(msg || '');
}

const GO = { rect: 'Oluştur ve aç', draw: 'Oluştur ve çizmeye başla', photo: 'Yapay zekâyla oluştur', dxf: 'Oluştur ve aç' };
// kind-dependent parts of step 2 (after ai-ui.js's and dxf-ui.js's own kind handlers, which register first)
function syncKind() {
  const f = $('#newBox'), k = f.elements.kind.value;
  f.dataset.kind = k;
  $('#rectFields').hidden = f.elements.w.disabled = f.elements.d.disabled = k !== 'rect';
  $('#drawFields').hidden = k !== 'draw';
  $('#newGo').textContent = GO[k];
  if (f.dataset.step === '2') $('#newTitle').textContent = f.querySelector('.np-kind:has(input:checked) .np-t').textContent;
  rectArea();
}
function rectArea() {
  const f = $('#newBox'), w = +f.elements.w.value / 100, d = +f.elements.d.value / 100, n = (x, k) => x.toLocaleString('tr-TR', { minimumFractionDigits: k, maximumFractionDigits: k });
  $('#rectArea').textContent = w > 0 && d > 0 ? `${n(w, 2)} × ${n(d, 2)} m · ${n(w * d, 1)} m²` : '';
}
function showStep(n) {
  const f = $('#newBox'), k = f.elements.kind.value;
  f.dataset.step = n;
  $('#newStep1').hidden = n !== 1; $('#newStep2').hidden = n !== 2; $('#newBack').hidden = n !== 2;
  $('#newErr').textContent = '';
  if (n === 1) { $('#newTitle').textContent = 'Yeni proje'; f.querySelector('input[name=kind]:checked').focus(); syncKind(); return; }
  syncKind();
  const first = { rect: f.elements.w, photo: $('#planDrop'), dxf: $('#dxfDrop'), draw: $('#newGo') }[k];
  (f.elements.name.value ? first || f.elements.name : f.elements.name).focus();
}
function wireNew() {
  const f = $('#newBox');
  f.addEventListener('change', (e) => { if (e.target.name === 'kind') syncKind(); });
  f.addEventListener('input', (e) => { if (e.target.name === 'w' || e.target.name === 'd') rectArea(); });
  f.addEventListener('newproj:goto', () => showStep(2));
  $('#newBack').onclick = () => showStep(1);
  // a card picked with the pointer goes on to step 2; arrow keys only move the selection (Enter / Space on the focused radio go on)
  const pick = (inp) => { if (inp.disabled || f.dataset.step !== '1') return; if (!inp.checked) { inp.checked = true; inp.dispatchEvent(new Event('change', { bubbles: true })); } showStep(2); };
  f.addEventListener('click', (e) => { const c = e.target.closest('.np-kind'); if (c && e.detail > 0) pick(c.querySelector('input')); });
  f.addEventListener('keydown', (e) => {
    if (e.target.name === 'kind' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(e.target); }
  });
}

function openNew() {
  const m = $('#newModal'), f = $('#newBox');
  m.hidden = false; f.reset(); photo.reset(); dxf.reset(); showStep(1);
  m.querySelectorAll('.x').forEach((b) => { b.onclick = () => { m.hidden = true; }; });
  m.onkeydown = (e) => { if (e.key === 'Escape') m.hidden = true; };
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (f.dataset.step === '1') return showStep(2);
    const name = cleanName(f.elements.name.value), err = $('#newErr');
    if (!name) { err.textContent = 'Projeye bir ad ver (< ve > olmadan).'; f.elements.name.focus(); return; } // blanks or <> only: cleanName leaves nothing
    err.textContent = '';
    if (f.elements.kind.value === 'photo') { // AI job: the project appears when it is done (Yapay zekâ işleri)
      try { await photo.submit(); m.hidden = true; ghosts(); } catch (er) { if (er) $('#planErr').textContent = er.message; }
      return;
    }
    if (f.elements.kind.value === 'dxf') return dxf.submit(name); // shows its own errors in the dialog
    const go_ = $('#newGo'); go_.disabled = true;
    try {
      const id = slug(name, takenIds(await serverList()));
      if (f.elements.kind.value === 'draw') { await putPlan(id, drawPlan(name), { create: true }); location.href = `?p=${encodeURIComponent(id)}&ciz`; return; }
      await putPlan(id, blankPlan(name, +f.elements.w.value / 100, +f.elements.d.value / 100), { create: true }); // kind 'rect'
      location.href = `?p=${encodeURIComponent(id)}&yapi`;
    } catch (er) { err.textContent = er.message; go_.disabled = false; }
  };
}
