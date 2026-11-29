// AI side of the page (start screen and app): ⚙ Ayarlar → Yapay zekâ, the "Yapay zekâ işleri" dock, the new-project-from-photo
// fields and the small app hooks (catalog request → model, notes → fix). Talks to serve.py's /api/ai and /api/jobs
// (docs/API.md); the AI settings live on the server (~/.homeplot/config.json), not in this browser.
// Without /api/ai (older server, static file) everything here stays off and says so.
import { KINDS, STATES, RUNNERS, BASE_HINT, MAX_IMAGES, isActive, runnerStatus, jobLine, jobResult, visibleJobs, fitSize, requestInput, postError } from './ai-ui-logic.js';

const $ = (s) => document.querySelector(s);
const ls = (() => { try { return localStorage; } catch { return null; } })();
const HIDDEN = 'ev-ai-hidden'; // finished jobs this viewer dismissed from the dock (ids, last 50)
const hidden = () => { try { return JSON.parse(ls.getItem(HIDDEN)) || []; } catch { return []; } };
const DEFAULTS = { runner: null, provider: null, baseUrl: null, model: null }; // "Varsayılanlara dön" (null = server default); never the key

let info = null, infoP = null, page = 'app', project = null, flash = () => {};
const subs = new Set(); // called with info after every load / PUT
const jobs = new Map();
let pollTimer = null, inited = false;

const json = async (r) => { try { return await r.json(); } catch { return null; } };
// GET /api/ai; null when the server has no AI API.
export function aiInfo(fresh = false) {
  if (!fresh && infoP) return infoP;
  infoP = fetch('/api/ai').then((r) => (r.ok ? json(r) : null), () => null).then((x) => {
    info = x?.runners && x.config ? x : null; subs.forEach((f) => f(info)); return info;
  });
  return infoP;
}
const onInfo = (f) => { subs.add(f); if (infoP) f(info); };

export function initAI(opts = {}) {
  ({ page = 'app', project = null } = opts); if (opts.flash) flash = opts.flash;
  if (inited) return; inited = true;
  initSettings(); initDock();
  if (page === 'app') initAppHooks();
  aiInfo().then((i) => { if (i) loadJobs(); });
}

// ---------- ⚙ Ayarlar → Yapay zekâ ----------
function initSettings() {
  const pane = $('#setp-ai'), modal = $('#setModal');
  if (!pane) return;
  const msg = (t, bad) => { const m = $('#aiMsg'); m.textContent = t || ''; m.classList.toggle('bad', !!bad); };
  async function put(body, done = 'Kaydedildi.') {
    msg('Kaydediliyor…');
    const r = await fetch('/api/ai/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    if (!r?.ok) { msg(r?.status === 404 ? 'Yapay zekâ için sunucuyu yeniden başlat.' : 'Kaydedilemedi' + (r ? ` (HTTP ${r.status}).` : ': sunucuya ulaşılamadı.'), true); return false; }
    const x = await json(r);
    if (x?.runners) { info = x; infoP = Promise.resolve(x); subs.forEach((f) => f(x)); } else await aiInfo(true);
    msg(done); return true;
  }
  const runBtns = [...pane.querySelectorAll('[data-runner]')];
  runBtns.forEach((b, i) => {
    b.onclick = () => { if (b.getAttribute('aria-checked') !== 'true') put({ runner: b.dataset.runner }); };
    b.onkeydown = (e) => { // radiogroup: arrows move the choice
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return;
      e.preventDefault(); const n = runBtns[(i + d + runBtns.length) % runBtns.length]; if (!n.disabled) { n.focus(); n.click(); }
    };
  });
  $('#aiProvider').onchange = (e) => put({ provider: e.target.value });
  $('#aiBase').onchange = (e) => put({ baseUrl: e.target.value.trim() });
  $('#aiModel').onchange = (e) => put({ model: e.target.value.trim() });
  const key = $('#aiKey');
  key.onchange = async () => { const v = key.value.trim(); if (!v) return; if (await put({ apiKey: v }, 'Anahtar kaydedildi.')) key.value = ''; };
  key.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); key.dispatchEvent(new Event('change')); } };
  $('#aiKeyDel').onclick = () => { if (confirm('Kayıtlı API anahtarı bu bilgisayardan silinsin mi?')) put({ apiKey: '' }, 'Anahtar silindi.'); };
  // own reset (capture: runs before app.js's generic data-def reset, which would not know the server); keeps the key
  pane.addEventListener('click', (e) => {
    if (e.target.id !== 'aiReset') return;
    e.stopPropagation();
    if (info) put(DEFAULTS, 'Varsayılanlara dönüldü (anahtar korundu).');
  }, true);
  onInfo(renderSettings);
  // reload the state whenever the window opens (another tab or a restarted server may have changed it)
  new MutationObserver(() => { if (!modal.hidden) { msg(''); aiInfo(true); } }).observe(modal, { attributes: true, attributeFilter: ['hidden'] });
  if (page === 'start') { // app.js is not loaded on the start screen: open/close the window here, AI pane only
    let back = null;
    const close = () => { modal.hidden = true; back?.focus(); };
    modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('.x')) close(); });
    modal.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    openSettings = () => {
      back = document.activeElement;
      document.querySelectorAll('.setpane').forEach((p) => { p.hidden = p !== pane; });
      modal.hidden = false; (pane.querySelector('button:not(:disabled), input:not(:disabled)') || pane).focus();
    };
  }
}
// Opens ⚙ Ayarlar on the Yapay zekâ tab (the app's tab logic lives in app.js).
export let openSettings = () => { $('#setModal').hidden = false; $('#sett-ai')?.click(); $('#sett-ai')?.focus(); };

function renderSettings(i) {
  $('#aiOff').hidden = !!i; $('#aiFields').disabled = !i; $('#aiReset').disabled = !i;
  const cc = i?.runners['claude-code'], api = i?.runners.api, c = i?.config || {};
  const run = runnerStatus(i).runner;
  document.querySelectorAll('#aiRunner [data-runner]').forEach((b) => {
    b.setAttribute('aria-checked', String(b.dataset.runner === run)); b.tabIndex = b.dataset.runner === (run || 'claude-code') ? 0 : -1;
  });
  const ccb = $('#aiRunner [data-runner="claude-code"]');
  ccb.disabled = !!i && !cc?.available && run !== 'claude-code';
  const cci = $('#aiCcInfo');
  cci.textContent = !i ? '' : cc?.available ? `Claude Code bulundu: ${cc.version || 'sürüm bilinmiyor'}` : 'Claude Code bulunamadı: claude CLI kurulu değil. Kur (claude.com/claude-code), bir kez "claude" ile giriş yap, Homeplot\'u yeniden başlat.';
  cci.className = cc?.available ? 'ok' : i ? 'bad' : '';
  $('#aiApiInfo').textContent = !i ? 'Claude Code aboneliğinle ya da bir model sağlayıcısının API anahtarıyla çalışır.'
    : api?.configured ? `API hazır${c.model ? ': ' + c.model : ''}.` : 'API için anahtar gerekli (aşağıda).';
  const prov = $('#aiProvider'); prov.value = c.provider || 'anthropic';
  const base = $('#aiBase'), model = $('#aiModel');
  base.placeholder = BASE_HINT[prov.value] || '';
  if (document.activeElement !== base) base.value = c.baseUrl || '';
  if (document.activeElement !== model) model.value = c.model || '';
  $('#aiKeySet').hidden = !c.keySet; $('#aiKeyDel').hidden = !c.keySet;
  $('#aiKey').placeholder = c.keySet ? 'değiştirmek için yeni anahtar' : 'yapıştır, Enter';
}

// ---------- jobs ----------
// POST /api/jobs; resolves with the job id, rejects with a readable Turkish message.
export async function startJob(kind, input, { project: p = project, runner } = {}) {
  const i = await aiInfo(), st = runnerStatus(i, kind);
  if (!st.usable) throw new Error(st.reason);
  const body = { kind, input, runner: runner || st.runner };
  if (p) body.project = p;
  const r = await fetch('/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  if (!r?.ok) throw new Error(postError(r?.status, r && await r.text().catch(() => '')));
  const { id } = (await json(r)) || {};
  if (!id) throw new Error('İş başlatılamadı: sunucu iş numarası vermedi.');
  jobs.set(id, { id, kind, project: body.project || null, runner: body.runner, state: 'queued', created: Date.now(), log: [] });
  $('#aiJobs').classList.remove('min'); renderDock(); poll();
  return id;
}

async function loadJobs() {
  const r = await fetch('/api/jobs').catch(() => null);
  const x = r?.ok ? await json(r) : null, list = Array.isArray(x) ? x : x?.jobs || [];
  for (const j of list) if (j?.id) jobs.set(j.id, j);
  renderDock(); poll();
}
function poll() {
  clearTimeout(pollTimer);
  const act = [...jobs.values()].filter(isActive);
  if (!act.length) return;
  pollTimer = setTimeout(async () => {
    await Promise.all(act.map(async (j) => {
      const r = await fetch(`/api/jobs/${encodeURIComponent(j.id)}`).catch(() => null);
      if (r?.status === 404) { jobs.set(j.id, { ...j, state: 'failed', error: 'Sunucu bu işi artık bilmiyor (yeniden başlatılmış olabilir).' }); return; }
      const n = r?.ok ? await json(r) : null;
      if (n?.id) { jobs.set(n.id, n); if (!isActive(n)) finished(n); }
    }));
    renderDock(); poll();
  }, 1500);
}
function finished(j) {
  const res = jobResult(j);
  if (j.state === 'done') flash(`${KINDS[j.kind] || j.kind} bitti.${res?.text ? ' ' + res.text : ''}`);
  else if (j.state === 'failed') flash(`${KINDS[j.kind] || j.kind} başarısız: ${jobLine(j)}`);
  dispatchEvent(new CustomEvent('ai-job', { detail: j }));
}
async function cancel(j, btn) {
  btn.disabled = true;
  const r = await fetch(`/api/jobs/${encodeURIComponent(j.id)}/cancel`, { method: 'POST' }).catch(() => null);
  if (!r?.ok) { btn.disabled = false; flash('İptal edilemedi' + (r ? ` (HTTP ${r.status}).` : '.')); return; }
  poll(); // the next poll picks up 'cancelled'
}

function initDock() {
  const dock = $('#aiJobs'); if (!dock) return;
  if (matchMedia('(max-width: 760px)').matches) dock.classList.add('min'); // phone: folded until a job starts here
  dock.setAttribute('role', 'region'); dock.setAttribute('aria-label', 'Yapay zekâ işleri');
  dock.innerHTML = '<h2><button type="button" aria-expanded="true" aria-controls="aiJobList"></button></h2><ul id="aiJobList" aria-live="polite"></ul>';
  dock.querySelector('h2 button').onclick = (e) => { const min = dock.classList.toggle('min'); e.currentTarget.setAttribute('aria-expanded', String(!min)); };
}
function renderDock() {
  const dock = $('#aiJobs'); if (!dock) return;
  const list = visibleJobs([...jobs.values()], hidden());
  dock.hidden = !list.length;
  const act = list.filter(isActive).length;
  const hb = dock.querySelector('h2 button');
  hb.textContent = `Yapay zekâ işleri${act ? ` · ${act} çalışıyor` : ''}`;
  hb.setAttribute('aria-expanded', String(!dock.classList.contains('min')));
  const ul = dock.querySelector('ul'), focusId = document.activeElement?.closest?.('.job')?.dataset.id, focusA = document.activeElement?.dataset?.a;
  ul.replaceChildren(...list.map((j) => {
    const li = document.createElement('li'), res = jobResult(j);
    li.className = 'job ' + j.state; li.dataset.id = j.id;
    const t = document.createElement('div'), b = document.createElement('b'), st = document.createElement('div');
    b.textContent = KINDS[j.kind] || j.kind;
    st.className = 'st'; st.textContent = [STATES[j.state] || j.state, RUNNERS[j.runner], j.project && j.kind !== 'plan-from-image' ? j.project : ''].filter(Boolean).join(' · ');
    t.append(b, st); li.append(t);
    if (!isActive(j)) {
      const x = document.createElement('button'); x.type = 'button'; x.textContent = '✕'; x.dataset.a = 'hide';
      x.title = 'Listeden kaldır'; x.setAttribute('aria-label', `${b.textContent} işini listeden kaldır`);
      x.onclick = () => { try { ls.setItem(HIDDEN, JSON.stringify([...hidden(), j.id].slice(-50))); } catch {} renderDock(); };
      li.append(x);
    } else li.append(document.createElement('span'));
    const p = document.createElement('p'); p.textContent = res?.text || jobLine(j); if (p.textContent) li.append(p);
    const acts = document.createElement('div'); acts.className = 'acts';
    if (isActive(j)) {
      const c = document.createElement('button'); c.type = 'button'; c.textContent = 'İptal'; c.dataset.a = 'cancel'; c.onclick = () => cancel(j, c); acts.append(c);
    }
    if (res?.open) {
      const o = document.createElement('button'); o.type = 'button'; o.className = 'on'; o.textContent = 'Projeyi aç'; o.dataset.a = 'open';
      o.onclick = () => { location.href = '?p=' + encodeURIComponent(res.open); }; acts.append(o);
    }
    li.append(acts);
    return li;
  }));
  if (focusId) ul.querySelector(`.job[data-id="${CSS.escape(focusId)}"] [data-a="${focusA}"]`)?.focus(); // re-render keeps focus
}

// ---------- app hooks (app.js) ----------
function initAppHooks() {
  const fix = $('#noteFix');
  if (fix) fix.onclick = async () => {
    if (!confirm('Açık notlar Claude Code\'a verilsin mi? Notlara göre planı ve tasarımı değiştirebilir; sonucu Geri al ile değil, git ile geri alırsın.')) return;
    fix.disabled = true;
    try { await startJob('fix-notes', {}, { runner: 'claude-code' }); flash('Notları düzeltme işi başladı (Yapay zekâ işleri).'); }
    catch (e) { flash(e.message); }
    fix.disabled = false;
  };
  onInfo((i) => {
    if (fix) fix.hidden = !i?.runners['claude-code']?.available;
    document.querySelectorAll('.req .ai').forEach((b) => { b.hidden = !i; });
  });
}
// "Yapay zekâ ile çiz" for one catalog request row; photos() resolves to the request's photos as data URLs.
export function reqButton(r, photos) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'ai'; b.textContent = 'Yapay zekâ ile çiz'; b.hidden = !info;
  b.title = 'Bu isteği yapay zekâya çizdir: model kataloğa eklenir';
  b.onclick = async () => {
    b.disabled = true;
    try {
      const st = runnerStatus(await aiInfo(), 'model-from-request');
      if (!st.usable) throw new Error(st.reason);
      const pics = await photos().catch(() => []);
      await startJob('model-from-request', requestInput(r, await Promise.all(pics.map(shrinkData))));
      flash(`Model çizimi başladı: ${r.name}`);
    } catch (e) { flash(e.message); }
    b.disabled = false;
  };
  return b;
}

// ---------- images ----------
const loadImg = (src) => new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error('decode')); i.src = src; });
function toJpeg(img) {
  const { w, h } = fitSize(img.naturalWidth || img.width, img.naturalHeight || img.height);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h); // white under transparent PNGs
  return c.toDataURL('image/jpeg', 0.88);
}
// File → JPEG data URL at most MAX_SIDE px on the longer side.
async function shrinkFile(file) {
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { const u = URL.createObjectURL(file); try { src = await loadImg(u); } finally { URL.revokeObjectURL(u); } }
  try { return toJpeg(src); } finally { src.close?.(); }
}
const shrinkData = async (url) => (url ? toJpeg(await loadImg(url)) : null);

// ---------- start screen: new project from a floor-plan photo (#newBox kind "photo") ----------
let pics = []; // [{ name, data }] picked for the open dialog
export function initNewPhoto(form) {
  const radio = form.querySelector('#kindPhoto'), fields = $('#photoFields'), file = $('#planFiles'), drop = $('#planDrop'), err = (t) => { $('#planErr').textContent = t || ''; };
  const rect = ['w', 'd'].map((n) => form.elements[n]);
  const sync = () => {
    const photo = form.elements.kind.value === 'photo', st = runnerStatus(info, 'plan-from-image');
    fields.hidden = !photo;
    rect.forEach((el) => { el.disabled = photo; el.closest('label').hidden = photo; });
    const go = $('#newGo'); go.textContent = photo ? 'Oluştur' : 'Oluştur ve aç'; go.disabled = photo && !st.usable;
    go.title = photo && !st.usable ? st.reason : '';
    const rl = $('#planRunner');
    rl.className = st.usable ? '' : 'bad';
    rl.textContent = st.usable ? `Çalıştırıcı: ${RUNNERS[st.runner]}.` : st.reason;
    radio.disabled = !info; $('#photoWhy').textContent = info ? 'Yapay zekâ duvarları, kapıları ve odaları fotoğraftan çıkarır' : 'Yapay zekâ için sunucuyu yeniden başlat';
    if (!info && photo) { form.elements.kind.value = 'rect'; sync(); }
  };
  const thumbs = () => {
    $('#planThumbs').replaceChildren(...pics.map((p, i) => {
      const fig = document.createElement('div'), img = new Image(), x = document.createElement('button');
      fig.className = 'thumb'; img.src = p.data; img.alt = p.name; x.type = 'button'; x.textContent = '✕';
      x.title = 'Görseli çıkar'; x.setAttribute('aria-label', `${p.name} görselini çıkar`);
      x.onclick = () => { pics.splice(i, 1); thumbs(); drop.focus(); };
      fig.append(img, x); return fig;
    }));
  };
  async function add(files) {
    files = [...files].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    err('');
    const room = MAX_IMAGES - pics.length;
    if (files.length > room) err(`En çok ${MAX_IMAGES} görsel; fazlası alınmadı.`);
    for (const f of files.slice(0, Math.max(0, room))) {
      try { pics.push({ name: f.name || 'yapıştırılan görsel', data: await shrinkFile(f) }); }
      catch { err(`Görsel okunamadı: ${f.name || 'yapıştırılan görsel'}`); }
    }
    thumbs();
  }
  form.addEventListener('change', (e) => { if (e.target.name === 'kind') { sync(); if (e.target.value === 'photo') aiInfo(true); } });
  file.onchange = () => { add(file.files); file.value = ''; };
  drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click(); } };
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); add(e.dataTransfer.files); };
  $('#newModal').addEventListener('paste', (e) => {
    const fs = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (!fs.length || radio.disabled) return;
    e.preventDefault(); if (form.elements.kind.value !== 'photo') { radio.checked = true; sync(); }
    add(fs);
  });
  $('#planSet').onclick = () => openSettings();
  onInfo(sync);
  return {
    reset() { pics = []; thumbs(); err(''); sync(); aiInfo(true); },
    // Starts the plan-from-image job; resolves with the job id or rejects with a message for the dialog.
    async submit() {
      if (!pics.length) { err('En az bir kat planı görseli ekle.'); drop.focus(); throw null; }
      const name = form.elements.name.value.trim().slice(0, 80), hint = form.elements.hint.value.trim();
      $('#newGo').disabled = true;
      try { return await startJob('plan-from-image', { name, images: pics.map((p) => p.data), ...(hint ? { hint } : {}) }, { project: null }); }
      catch (e) { err(e.message); throw null; }
      finally { $('#newGo').disabled = false; sync(); }
    },
  };
}
