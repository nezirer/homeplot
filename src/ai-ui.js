// AI side of the page (start screen and app): ⚙ Ayarlar → Yapay zekâ, the "Yapay zekâ işleri" dock, the new-project-from-photo
// fields and the small app hooks (catalog request → model, notes → fix). Talks to serve.py's /api/ai and /api/jobs
// (docs/API.md); the AI settings live on the server (~/.homeplot/config.json), not in this browser.
// Without /api/ai (older server, static file) everything here stays off and says so.
import { jobHistory, historySummary, quotaWindows, otherUsage, KINDS, STATES, RUNNERS, BASE_HINT, MAX_IMAGES, isActive, runnerStatus, jobLine, jobProgress, limitText, jobResult, dockJobs, dockLabel, jobTitle, canRetry, errorText,
  fitSize, requestInput, postError,
  SCALE_MAX, SCALE_MIN_PX, segPx, mpp, toImage, toScreen, fitView, zoomAt, pinchView, clampPt, parseLength, trNum, mppText, pctText,
  scaleReport, scaleWarning, scaleInput, dropImage } from './ai-ui-logic.js';
import { cleanName } from './projects.js';
import { ask } from './dialogs.js';

const $ = (s) => document.querySelector(s);
const ls = (() => { try { return localStorage; } catch { return null; } })();
const HIDDEN = 'ev-ai-hidden'; // finished jobs this viewer dismissed from the dock (ids, last 50)
const SEEN = 'ev-ai-seen'; // finished jobs this viewer saw in the open dock: { id: ms } (last 100); an earlier page's are not listed again
const DOCK = 'ev-ai-dock'; // '1' = the dock's list was left open
const readIds = (k) => { try { const x = JSON.parse(ls.getItem(k)); return Array.isArray(x) ? x : []; } catch { return []; } };
const addIds = (k, ids, max) => { try { ls.setItem(k, JSON.stringify([...new Set([...readIds(k), ...ids])].slice(-max))); } catch {} };
const hidden = () => readIds(HIDDEN);
const readSeen = () => { try { const x = JSON.parse(ls.getItem(SEEN)); return x && typeof x === 'object' && !Array.isArray(x) ? x : {}; } catch { return {}; } };
const markSeen = (ids) => {
  const x = readSeen(), t = Date.now(); let n = 0;
  for (const id of ids) if (!x[id]) { x[id] = t; n++; }
  if (n) try { ls.setItem(SEEN, JSON.stringify(Object.fromEntries(Object.entries(x).sort((a, b) => a[1] - b[1]).slice(-100)))); } catch {}
};
// seen more than 30 s before this page loaded (a live reload right after a job finished keeps it listed)
const seenBefore = Object.entries(readSeen()).filter(([, t]) => Date.now() - t > 30e3).map(([id]) => id);
const retries = new Map(); // job id -> the plan-from-image inputs (images, hint, scale) this page sent, for "Yeniden dene"
let retryHook = null; // start.js: (inputs) => reopens the new-project dialog with them
const DEFAULTS = { runner: null, model: null }; // "Varsayılanlara dön" (null = server default); provider and address stay: changing them drops the stored key

let info = null, infoP = null, page = 'app', project = null, flash = () => {};
let runnerChange = null;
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

let notesInput = null; // app.js: () => Promise<{ notes, photos, open }> (the open notes as this browser has them)
export function initAI(opts = {}) {
  ({ page = 'app', project = null } = opts); if (opts.flash) flash = opts.flash; if (opts.notesInput) notesInput = opts.notesInput;
  if (inited) return; inited = true;
  initSettings();
  if (page === 'app') initHistory(); else initDock();
  if (page === 'app') initAppHooks();
  aiInfo().then((i) => { if (i || page === 'app') loadJobs(); });
}

// ---------- ⚙ Ayarlar → Yapay zekâ ----------
function initSettings() {
  const pane = $('#setp-ai'), modal = $('#setModal');
  if (!pane) return;
  const msg = (t, bad) => { const m = $('#aiMsg'); m.textContent = t || ''; m.classList.toggle('bad', !!bad); };
  async function put(body, done = 'Kaydedildi.') {
    msg('Kaydediliyor…');
    const r = await fetch('/api/ai/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    if (!r?.ok) {
      const why = r && (await json(r))?.error;
      msg(r?.status === 404 ? 'Yapay zekâ için sunucuyu yeniden başlat.' : r?.status === 401 ? 'Kaydedilemedi: bu sekme Homeplot\'a bağlı değil.'
        : 'Kaydedilemedi' + (r ? ` (HTTP ${r.status})${why ? ': ' + why : '.'}` : ': sunucuya ulaşılamadı.'), true);
      return false;
    }
    const x = await json(r);
    if (x?.runners) { info = x; infoP = Promise.resolve(x); subs.forEach((f) => f(x)); } else await aiInfo(true);
    // the server drops the stored key when the provider or address changes (a key only goes to the host it was entered for)
    if (x?.keyCleared) { msg('Adres değişti, anahtarı yeniden gir: kayıtlı anahtar yeni adrese gönderilmesin diye silindi.', true); $('#aiKey').focus(); return true; }
    msg(done); return true;
  }
  const runBtns = [...pane.querySelectorAll('[data-runner]')];
  runBtns.forEach((b) => {
    b.onclick = () => { if (b.getAttribute('aria-checked') !== 'true') put({ runner: b.dataset.runner }); };
    b.onkeydown = (e) => { // radiogroup: arrows move the choice
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return;
      e.preventDefault();
      const enabled = runBtns.filter((button) => !button.disabled);
      const n = enabled[(enabled.indexOf(b) + d + enabled.length) % enabled.length];
      n.focus(); n.click();
    };
  });
  $('#aiProvider').onchange = (e) => put({ provider: e.target.value });
  $('#aiBase').onchange = (e) => put({ baseUrl: e.target.value.trim() });
  $('#aiModel').onchange = (e) => put({ model: e.target.value.trim() });
  const key = $('#aiKey');
  key.onchange = async () => { const v = key.value.trim(); if (!v) return; if (await put({ apiKey: v }, 'Anahtar kaydedildi.')) key.value = ''; };
  key.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); key.dispatchEvent(new Event('change')); } };
  $('#aiKeyDel').onclick = async () => { if (await ask('Kayıtlı API anahtarı bu bilgisayardan silinsin mi?')) put({ apiKey: '' }, 'Anahtar silindi.'); };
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
  const cc = i?.runners['claude-code'], codex = i?.runners.codex, gemini = i?.runners.gemini, api = i?.runners.api, c = i?.config || {};
  const run = runnerStatus(i).runner;
  document.querySelectorAll('#aiRunner [data-runner]').forEach((b) => {
    b.setAttribute('aria-checked', String(b.dataset.runner === run)); b.tabIndex = b.dataset.runner === (run || 'claude-code') ? 0 : -1;
  });
  const ccb = $('#aiRunner [data-runner="claude-code"]');
  ccb.disabled = !!i && !cc?.available && run !== 'claude-code';
  const cci = $('#aiCcInfo');
  cci.textContent = !i ? '' : cc?.available ? `Claude Code bulundu: ${cc.version || 'sürüm bilinmiyor'}` : 'Claude Code bulunamadı: claude CLI kurulu değil. Kur (claude.com/claude-code), bir kez "claude" ile giriş yap, Homeplot\'u yeniden başlat.';
  cci.className = cc?.available ? 'ok' : i ? 'bad' : '';
  const cdb = $('#aiRunner [data-runner="codex"]');
  cdb.disabled = !!i && !codex?.available && run !== 'codex';
  const cdi = $('#aiCodexInfo');
  cdi.textContent = !i ? '' : codex?.available ? `Codex bulundu: ${codex.version}` : 'Codex CLI kullanılamıyor. Kur ya da güncelle, ardından codex login ile giriş yap.';
  cdi.className = codex?.available ? 'ok' : i ? 'bad' : '';
  const gmb = $('#aiRunner [data-runner="gemini"]');
  gmb.disabled = !!i && !gemini?.available && run !== 'gemini';
  const gmi = $('#aiGeminiInfo');
  gmi.textContent = !i ? '' : gemini?.available ? `Gemini bulundu: ${gemini.version}` : 'Gemini CLI (agy) kullanılamıyor. Kur ya da güncelle, ardından agy login ile giriş yap.';
  gmi.className = gemini?.available ? 'ok' : i ? 'bad' : '';
  $('#aiApiInfo').textContent = !i ? 'Claude Code, Codex, Gemini veya bir sağlayıcının API anahtarıyla çalışır.'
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
export async function startJob(kind, input, { project: p = project, runner, model, showJobs = true } = {}) {
  const i = await aiInfo(), st = runnerStatus(i, kind, runner);
  if (!st.usable) throw new Error(st.reason);
  const body = { kind, input, runner: st.runner };
  if (p) body.project = p;
  if (model) body.model = model;
  const r = await fetch('/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  if (!r?.ok) throw new Error(postError(r?.status, r && await r.text().catch(() => '')));
  const { id } = (await json(r)) || {};
  if (!id) throw new Error('İş başlatılamadı: sunucu iş numarası vermedi.');
  const title = kind === 'plan-from-image' ? input.name : kind === 'model-from-request' ? String(input.text || '').split('\n')[0].slice(0, 80) : null;
  jobs.set(id, { id, kind, project: body.project || null, runner: body.runner, state: 'queued', created: Date.now(), log: [], ...(title ? { title } : {}), ...(input.requestKey ? { requestKey: input.requestKey } : {}) });
  if (kind === 'plan-from-image') retries.set(id, input);
  if (showJobs && page === 'app') {
    $('#aiState').value = ''; $('#aiScope').value = 'all';
    if ($('#aiToggle').getAttribute('aria-expanded') !== 'true') $('#aiToggle').click();
    $('#side').scrollTop = 0;
  } else if (showJobs) setDockOpen(true, false);
  renderDock(); poll();
  return id;
}

let historyFailed = false, loading = false;
async function loadJobs() {
  if (loading) return;
  loading = true;
  const previous = new Map(jobs);
  const r = await fetch('/api/jobs').catch(() => null);
  const x = r?.ok ? await json(r) : null, list = Array.isArray(x) ? x : x?.jobs || [];
  loading = false;
  historyFailed = !x;
  if (x) {
    const ids = new Set(list.map((j) => j.id));
    for (const [id, old] of previous) if (!ids.has(id) && jobs.get(id) === old && !isActive(old)) jobs.delete(id);
    for (const j of list) if (j?.id && jobs.get(j.id) === previous.get(j.id)) {
      jobs.set(j.id, j);
      if (isActive(previous.get(j.id)) && !isActive(j)) finished(j);
    }
  }
  renderDock(); poll();
}
function poll() {
  clearTimeout(pollTimer);
  const act = [...jobs.values()].filter(isActive);
  if (!act.length) return;
  pollTimer = setTimeout(async () => {
    await Promise.all(act.map(async (j) => {
      const r = await fetch(`/api/jobs/${encodeURIComponent(j.id)}`).catch(() => null);
      if (jobs.get(j.id) !== j) return;
      if (r?.status === 404) { jobs.set(j.id, { ...j, state: 'failed', error: 'Sunucu bu işi artık bilmiyor (yeniden başlatılmış olabilir).' }); return; }
      const n = r?.ok ? await json(r) : null;
      if (n?.id && jobs.get(j.id) === j) { jobs.set(n.id, n); if (!isActive(n)) finished(n); }
    }));
    renderDock(); poll();
  }, 1500);
}
function finished(j) {
  const res = jobResult(j);
  if (j.state === 'done') flash(`${KINDS[j.kind] || j.kind} bitti.${res?.text ? ' ' + res.text : ''}`);
  else if (j.state === 'failed') flash(`${KINDS[j.kind] || j.kind} başarısız: ${jobLine(j)}`);
  dispatchEvent(new CustomEvent('ai-job', { detail: j }));
  if (j.runner === 'claude-code') aiInfo(true); // the run updated the usage limit
}
async function cancel(j, btn) {
  btn.disabled = true;
  const r = await fetch(`/api/jobs/${encodeURIComponent(j.id)}/cancel`, { method: 'POST' }).catch(() => null);
  if (!r?.ok) { btn.disabled = false; flash('İptal edilemedi' + (r ? ` (HTTP ${r.status}).` : '.')); return; }
  poll(); // the next poll picks up 'cancelled'
}

// The dock: a small pill ("Yapay zekâ · 1 çalışıyor") at the bottom left; its list opens above it only when asked
// (the pill, or a job started from this page). It never covers the view otherwise, and nothing but its visible box takes clicks.
let dockPref = false, openNow = null, dockShown = false; // pref: remembered (ev-ai-dock); openNow: this page's choice (null = none yet)
function setDockOpen(on, remember = true) {
  openNow = on; try { sessionStorage.setItem(DOCK, on ? '1' : '0'); } catch {} // this tab's choice survives a live reload (a new plan)
  if (remember) { dockPref = on; try { ls.setItem(DOCK, on ? '1' : '0'); } catch {} }
}
function showDock(on) {
  const dock = $('#aiJobs'); dockShown = on;
  dock.classList.toggle('open', on); dock.querySelector('.ai-pill').setAttribute('aria-expanded', String(on));
  dock.querySelector('#aiJobPanel').hidden = !on;
}
function initDock() {
  const dock = $('#aiJobs'); if (!dock) return;
  dock.setAttribute('role', 'region'); dock.setAttribute('aria-label', 'Yapay zekâ işleri');
  dock.innerHTML = '<div id="aiJobPanel" hidden><div class="ai-head"><b>Yapay zekâ işleri</b><button type="button" class="ai-x" aria-label="Listeyi kapat" title="Kapat">✕</button></div>'
    + '<ul id="aiJobList" aria-live="polite"></ul></div><button type="button" class="ai-pill" aria-expanded="false" aria-controls="aiJobPanel"></button>';
  const close = () => { setDockOpen(false); renderDock(); dock.querySelector('.ai-pill').focus(); };
  dock.querySelector('.ai-pill').onclick = () => { setDockOpen(!dockShown); renderDock(); };
  dock.querySelector('.ai-x').onclick = close;
  dock.addEventListener('keydown', (e) => { if (e.key === 'Escape' && dockShown) { e.stopPropagation(); close(); } });
  dockPref = (() => { try { return ls.getItem(DOCK) === '1'; } catch { return false; } })();
  try { const t = sessionStorage.getItem(DOCK); if (t) openNow = t === '1'; } catch {}
}
const stamp = (t) => new Date(t).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'medium' });
function showQuota(i) {
  const cc = i?.runners['claude-code'], st = runnerStatus(i);
  $('#aiCurrent').textContent = !i ? 'Bağlantı yok. Homeplot bağlantısını kontrol edip yenile.' :
    [RUNNERS[st.runner], st.runner === 'api' && i.config.model, st.usable ? 'Hazır' : st.reason].filter(Boolean).join(' · ');
  $('#aiProbe').hidden = $('#aiProbeHint').hidden = !cc?.available;
  const windows = quotaWindows(cc?.limit);
  const brief = $('#aiBrief');
  brief.classList.toggle('warn', windows.some((w) => w.full || w.used >= 80));
  brief.textContent = !cc?.available ? 'Kota bilgisi yok' : 'Claude · ' + windows.map((w) =>
    w.name + ' ' + (w.full ? 'dolu' : w.used != null ? '%' + w.used : '—')).join(' · ');
  const box = $('#aiQuota');
  box.replaceChildren();
  const add = (tag, text) => {
    const el = document.createElement(tag); el.textContent = text; box.append(el); return el;
  };
  if (!i) return;
  if (cc?.available) {
    add('p', 'Claude Code' + (cc.limit?.at ? ' · ' + stamp(cc.limit.at) : ''));
    for (const w of windows) {
      const label = w.full ? 'Limit doldu' : w.used != null ? '%' + w.used + ' kullanıldı' : w.expired ? 'Veri eskidi' : 'Bilinmiyor';
      const row = add('div', w.name + ' · ' + label);
      if (w.full || w.used >= 80) row.className = 'warn';
      if (w.used != null) {
        const bar = document.createElement('progress');
        bar.max = 100; bar.value = w.used; bar.setAttribute('aria-label', w.name); row.append(bar);
      }
      if (w.reset) add('small', 'Sıfırlanma · ' + stamp(w.reset));
    }
  } else add('p', 'Claude Code kullanılamıyor.');
  for (const u of otherUsage(i.runners)) {
    const row = add('div', u.name + ' · ' + u.text);
    if (u.warn) row.className = 'warn';
    if (u.used != null) { const bar = document.createElement('progress'); bar.max = 100; bar.value = u.used; bar.setAttribute('aria-label', u.name); row.append(bar); }
  }
}

function initHistory() {
  $('#aiLimits').open = !matchMedia('(max-width: 760px), (max-height: 700px)').matches;
  $('#aiJump').onclick = () => {
    $('#aiScope').value = 'all';
    $('#aiState').value = '';
    renderDock();
    const first = $('#aiHistory .job');
    first?.querySelector('summary')?.focus({ preventScroll: true });
    first?.scrollIntoView({ block: 'start' });
  };
  $('#aiSetup').onclick = () => openSettings();
  $('#aiScope').onchange = $('#aiState').onchange = renderDock;
  $('#aiRefresh').onclick = async () => {
    $('#aiRefresh').disabled = true;
    await Promise.all([aiInfo(true), loadJobs()]);
    $('#aiRefresh').disabled = false;
  };
  onInfo(showQuota);
  setInterval(() => showQuota(info), 60000);
  $('#aiToggle').addEventListener('click', () => {
    if ($('#aiToggle').getAttribute('aria-expanded') === 'true') $('#aiRefresh').click();
  });
}

function renderDock() {
  if (page === 'app') {
    const all = [...jobs.values()], active = all.filter(isActive).length;
    const list = jobHistory(all, $('#aiScope').value === 'mine' ? project : null, $('#aiState').value);
    const current = all.find((j) => j.state === 'running') || all.find(isActive);
    $('#aiJump').hidden = !current;
    if (current) $('#aiJump').textContent = '↓ ' + jobProgress(current).text + ' · ' + (current.title || KINDS[current.kind]);
    $('#aiToggle').classList.toggle('has-jobs', !!active);
    $('#aiToggle span').textContent = active || '✦';
    $('#aiToggle').setAttribute('aria-label', active ? 'Yapay zekâ · ' + active + ' etkin iş' : 'Yapay zekâ');
    $('#aiToggle').title = active ? active + ' etkin iş' : 'Yapay zekâ işleri ve limitler';
    const summary = historySummary(list, all.length, historyFailed);
    if ($('#aiCount').textContent !== summary) $('#aiCount').textContent = summary;
    renderCards($('#aiHistory'), list);
    return;
  }
  const dock = $('#aiJobs'); if (!dock) { dispatchEvent(new CustomEvent('ai-jobs')); return; }
  const list = dockJobs([...jobs.values()], { project: page === 'app' ? project : null, hidden: hidden(), seen: seenBefore });
  dock.hidden = !list.length;
  // left open last time: open again only while something runs or is new (else a finished list would cover the view on every load)
  const fresh = list.filter((j) => isActive(j) || !seenBefore.includes(j.id));
  showDock(!!list.length && (openNow ?? (dockPref && !!fresh.length)));
  const dockOpen = dockShown;
  if (dockOpen) markSeen(list.filter((j) => !isActive(j)).map((j) => j.id)); // shown = seen: hidden on a later page
  const seen = Object.keys(readSeen()), pill = dock.querySelector('.ai-pill'), label = dockLabel(list, seen);
  pill.textContent = label; pill.classList.toggle('run', list.some(isActive)); pill.classList.toggle('bad', !dockOpen && list.some((j) => j.state === 'failed' && !seen.includes(j.id)));
  pill.title = dockOpen ? 'Yapay zekâ işlerini gizle' : 'Yapay zekâ işlerini göster';
  renderCards(dock.querySelector('ul'), list);
}

// A failed or cancelled model job's own request: its text and reference photos (GET /api/jobs/<id>/input), cached per job.
const inputs = new Map();
function showInput(box, id, data) {
  const text = String(data.text || data.requestText || '').trim();
  if (text) { const p = document.createElement('p'); p.className = 'jreq'; p.textContent = text.slice(0, 400); p.title = 'Çizim isteği'; box.append(p); }
  if (data.photos) {
    const row = document.createElement('div'); row.className = 'jphotos';
    for (let i = 1; i <= data.photos; i++) {
      const href = `/api/jobs/${encodeURIComponent(id)}/input/${i}`, a = document.createElement('a'), img = document.createElement('img');
      Object.assign(a, { href, target: '_blank', rel: 'noopener noreferrer' }); Object.assign(img, { src: href, alt: `İstek fotoğrafı ${i}`, loading: 'lazy' });
      a.append(img); row.append(a);
    }
    box.append(row);
  }
}
function modelInput(j, li) {
  const box = document.createElement('div'); box.className = 'jin'; li.append(box);
  if (inputs.has(j.id)) { if (inputs.get(j.id)) showInput(box, j.id, inputs.get(j.id)); return; }
  inputs.set(j.id, null);
  fetch(`/api/jobs/${encodeURIComponent(j.id)}/input`).then((r) => (r.ok ? json(r) : null), () => null).then((d) => {
    if (d) { inputs.set(j.id, d); showInput(box, j.id, d); } else inputs.delete(j.id);
  });
}

// A finished model job: the catalog thumbnail of what it drew; a click opens that catalog entry's detail window.
// Dynamic imports: catalog-studio.js imports this file, and the editor does not need three.js here until a card shows it.
async function modelPreview(id, box) {
  const [{ CATALOG, loadGlb }, { thumb }, { openCatalogDetail }] = await Promise.all([import('./catalog.js'), import('./catalog-thumbs.js'), import('./catalog-studio.js')]);
  const m = CATALOG[id]; if (!m) return;
  const b = document.createElement('button'), img = document.createElement('img');
  b.type = 'button'; b.className = 'jthumb'; b.dataset.a = 'catalog'; b.title = `${m.name}: katalogda aç`; b.setAttribute('aria-label', `${m.name} modelini katalogda aç`);
  img.alt = ''; b.append(img, Object.assign(document.createElement('span'), { textContent: m.name })); b.onclick = () => openCatalogDetail(id);
  box.append(b);
  try { if (m.glb) await loadGlb(m.glb); img.src = await thumb(id); } catch { img.remove(); }
}

function renderCards(ul, list) {
  const expanded = new Map([...ul.querySelectorAll('details[open]')].map((d) => [d.closest('.job').dataset.id, d.querySelector('pre').scrollTop]));
  const focusId = document.activeElement?.closest?.('.job')?.dataset.id, focusA = document.activeElement?.dataset?.a;
  const btn = (text, a, fn, cls) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = text; x.dataset.a = a; if (cls) x.className = cls; x.onclick = () => fn(x); return x; };
  // Keep unchanged history cards in place during polling so text selection and focus survive.
  const previous = new Map([...ul.children].map((li) => [li.dataset.id, li]));
  const cards = list.map((j) => {
    const old = previous.get(j.id);
    if (page === 'app' && old?.job === j && !isActive(j)) return old;
    const li = document.createElement('li'), res = jobResult(j);
    li.job = j;
    li.className = 'job ' + j.state; li.dataset.id = j.id;
    const t = document.createElement('div'), b = document.createElement('b'), st = document.createElement('div');
    b.textContent = jobTitle(j);
    st.className = 'st'; st.textContent = [STATES[j.state] || j.state, RUNNERS[j.runner], j.project && j.project !== project && j.kind !== 'plan-from-image' ? j.project : ''].filter(Boolean).join(' · ');
    t.append(b, st); li.append(t);
    if (page === 'app') {
      const time = document.createElement('div');
      time.className = 'st-time';
      const seconds = Math.max(0, Math.round(((j.finished || Date.now()) - (j.started || j.created)) / 1000));
      time.textContent = stamp(j.created) + ' · ' + (seconds >= 60 ? Math.floor(seconds / 60) + ' dk ' : '') + seconds % 60 + ' sn';
      t.append(time);
    } else if (!isActive(j)) {
      const x = btn('✕', 'hide', () => { addIds(HIDDEN, [j.id], 50); renderDock(); });
      x.title = 'Listeden kaldır'; x.setAttribute('aria-label', `${b.textContent} işini listeden kaldır`);
      li.append(x);
    } else li.append(document.createElement('span'));
    const prog = jobProgress(j);
    if (prog) { // running: the step, what Claude is doing, the elapsed time and a bar (never the raw log line)
      const box = document.createElement('div'), line = document.createElement('div'), what = document.createElement('span'), time = document.createElement('span');
      box.className = 'prog'; line.className = 'pl'; what.textContent = prog.text; time.textContent = prog.elapsed; time.className = 'pt';
      line.append(what, time); box.append(line);
      const bar = document.createElement('div'), done = document.createElement('i'), cur = document.createElement('i');
      bar.className = 'pbar'; bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', prog.text);
      bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100'); bar.setAttribute('aria-valuenow', String(Math.round(prog.done)));
      done.style.width = prog.done + '%'; cur.className = 'cur'; cur.style.width = prog.cur + '%';
      bar.append(done, cur); box.append(bar);
      if (prog.detail) { const d = document.createElement('small'); d.textContent = prog.detail; box.append(d); }
      li.append(box);
    } else {
      const p = document.createElement('p');
      p.textContent = page === 'app' && j.state === 'done' && j.result?.model
        ? 'Kataloğa eklendi · ' + j.result.model : res?.text || jobLine(j);
      if (p.textContent) li.append(p);
    }
    const raw = j.state === 'failed' ? errorText(j.error).raw : '';
    if (page === 'app' && raw) {
      const cause = document.createElement('small');
      cause.textContent = raw.replace(/^.*?did not pass validation: /i, '').slice(0, 240);
      li.append(cause);
    }
    if (j.kind === 'model-from-request' && j.state === 'done' && j.result?.model) { const box = document.createElement('div'); box.className = 'jin'; li.append(box); modelPreview(j.result.model, box).catch(() => {}); }
    if (j.kind === 'model-from-request' && (j.state === 'failed' || j.state === 'cancelled')) modelInput(j, li);
    const detail = () => page === 'app' ? [
      'İş · ' + j.id, 'Proje · ' + (j.project || j.result?.project || 'Yeni proje'),
      j.started && 'Başlangıç · ' + stamp(j.started), j.finished && 'Bitiş · ' + stamp(j.finished),
      j.model && 'Yapay zekâ modeli · ' + j.model,
      j.result?.model && 'Model · ' + j.result.model, j.undone && 'Geri alındı · ' + stamp(j.undone),
      raw || j.error, ...(j.log || [])
    ].filter(Boolean).join('\n') : raw;
    if (page === 'app' || raw) {
      const d = document.createElement('details'), sm = document.createElement('summary'), pre = document.createElement('pre');
      sm.textContent = page === 'app' ? 'Ayrıntılar ve günlük' : 'Ayrıntı'; sm.dataset.a = 'details';
      d.open = expanded.has(j.id);
      if (d.open || page === 'start') pre.textContent = detail();
      d.ontoggle = () => { if (d.open && !pre.textContent) pre.textContent = detail(); };
      d.append(sm, pre); li.append(d);
    }
    const acts = document.createElement('div'); acts.className = 'acts';
    if (isActive(j)) acts.append(btn('İptal', 'cancel', (c) => cancel(j, c)));
    if (res?.open) acts.append(btn('Projeyi aç', 'open', () => { location.href = '?p=' + encodeURIComponent(res.open); }, 'on'));
    if (res?.undo) acts.append(btn('Önceki plana dön', 'undo', (c) => undoJob(j, c)));
    if (canRetry(j) && retries.has(j.id) && retryHook) acts.append(btn('Yeniden dene', 'retry', () => { setDockOpen(false, false); renderDock(); retryHook(retries.get(j.id)); }, 'on'));
    li.append(acts);
    return li;
  });
  const keep = new Set(cards);
  for (const old of previous.values()) if (!keep.has(old)) old.remove();
  cards.forEach((card, i) => {
    if (ul.children[i] !== card) ul.insertBefore(card, ul.children[i] || null);
  });
  for (const d of ul.querySelectorAll('details[open]')) d.querySelector('pre').scrollTop = expanded.get(d.closest('.job').dataset.id);
  if (focusId) ul.querySelector(`.job[data-id="${CSS.escape(focusId)}"] [data-a="${focusA}"]`)?.focus({ preventScroll: true }); // re-render keeps focus
  dispatchEvent(new CustomEvent('ai-jobs')); // start.js redraws its ghost cards
}
export function modelRequestJobs() {
  const byRequest = new Map();
  for (const job of jobs.values()) {
    if (job.kind !== 'model-from-request' || job.project !== project || !job.requestKey) continue;
    const previous = byRequest.get(job.requestKey);
    if (!previous || job.created >= previous.created) byRequest.set(job.requestKey, job);
  }
  return byRequest;
}

// Running or queued plan-from-image jobs, for the start screen's ghost cards.
export const planJobs = () => [...jobs.values()].filter((j) => j.kind === 'plan-from-image' && isActive(j)).map((j) => ({ id: j.id, title: jobTitle(j), state: j.state }));
export const openDock = () => { setDockOpen(true); renderDock(); };
// start.js: "Yeniden dene" on a failed plan job reopens the dialog with what was sent.
export const onRetry = (f) => { retryHook = f; renderDock(); };
// fix-notes: POST /api/jobs/<id>/undo puts the plan before the job back (only while the plan is still the job's result).
async function undoJob(j, btn) {
  if (!await ask(`"${j.title || j.project}" planı, notlar işinden önceki haline dönsün mü? İşin plana yaptığı değişiklikler geri alınır.`)) return;
  btn.disabled = true;
  const r = await fetch(`/api/jobs/${encodeURIComponent(j.id)}/undo`, { method: 'POST' }).catch(() => null);
  if (!r?.ok) {
    btn.disabled = false;
    const why = r && (await json(r))?.error;
    flash('Önceki plana dönülemedi: ' + (why ? errorText(why).text : r ? `HTTP ${r.status}` : 'sunucuya ulaşılamadı'));
    return;
  }
  const n = await fetch(`/api/jobs/${encodeURIComponent(j.id)}`).then((x) => (x.ok ? json(x) : null), () => null);
  jobs.set(j.id, n?.id ? n : { ...j, undone: Date.now() });
  flash('Önceki plana dönüldü.'); renderDock(); // the page reloads itself with the plan (live reload)
}

// ---------- app hooks (app.js) ----------
// The drawing dialog can override the runner and model without changing settings.
const DRAW_MODELS = {
  'claude-code': [['opus', 'Opus'], ['sonnet', 'Sonnet'], ['fable', 'Fable']],
  codex: [['gpt-6.3-astra', 'GPT-6.3 Astra'], ['gpt-6.2-sol', 'GPT-6.2 Sol'], ['gpt-6.2-astra', 'GPT-6.2 Astra'], ['gpt-6.1-terra', 'GPT-6.1 Terra']],
  gemini: ['Neon', 'Carbon', 'Hydrogen'].flatMap((name) =>
    (name === 'Carbon' ? ['Medium', 'High', 'Low'] : ['High', 'XHigh', 'Medium', 'Low'])
      .map((effort) => [`gemini-4-${name}-${effort}`.toLowerCase(), `Gemini 4 ${name} · ${effort}`])),
};
let drawingRunner = null;
const invalidModel = 'Geçerli bir model kimliği gir.';
function clearModelError() {
  const error = $('#reqErr');
  if (error.textContent === invalidModel) { error.textContent = ''; error.hidden = true; }
}
export function drawingOptions() {
  if ($('#reqModelRow').hidden) return {};
  const select = $('#reqModel');
  const model = select.value === 'custom' ? $('#reqModelCustom').value.trim() : select.value;
  if (select.value === 'custom' && !/^[A-Za-z0-9][A-Za-z0-9._:/+@-]{0,199}$/.test(model)) {
    $('#reqModelCustom').focus();
    throw new Error(invalidModel);
  }
  return model || drawingRunner ? { aiRunner: select.dataset.runner, ...(model ? { aiModel: model } : {}) } : {};
}
function initAppHooks() {
  const fix = $('#noteFix');
  if (fix) fix.onclick = async () => {
    let inp = null;
    if (notesInput) { try { inp = await notesInput(); } catch (e) { flash('Notlar hazırlanamadı: ' + (e?.message || e)); return; } }
    if (inp && !inp.open) { flash('Açık not yok: önce Not aracıyla plana not bırak.'); return; }
    const st = runnerStatus(await aiInfo(), 'fix-notes');
    if (!st.usable) { flash(st.reason); return; }
    const name = { codex: 'Codex’e', gemini: 'Gemini’ye' }[st.runner] || 'Claude Code’a';
    const warn = [];
    if (inp?.omittedNotes) warn.push(`Boyut sınırı yüzünden son ${inp.omittedNotes} açık not gönderilmeyecek.`);
    if (inp?.omittedPhotos) warn.push(`${inp.omittedPhotos} fotoğraf gönderilmeyecek (en çok 12).`);
    if (inp?.stale) warn.push('notlar.md bu tarayıcıdaki notlardan farklı; bu tarayıcıdaki açık notlar kullanılacak.');
    if (!await ask(`${inp ? `${inp.open} açık not` : 'Açık notlar'} ${name} verilsin mi? ${warn.join(' ')} Notlara göre planı değiştirebilir. Sonucu beğenmezsen işin kartındaki "Önceki plana dön" eski planı geri getirir.`)) return;
    fix.disabled = true; const label = fix.textContent; fix.textContent = 'Gönderiliyor…';
    try { await startJob('fix-notes', inp ? { notes: inp.notes, ...(inp.photos?.length ? { photos: inp.photos } : {}) } : {}, { runner: st.runner }); flash('Notları uygulama işi başladı (Yapay zekâ işleri).'); }
    catch (e) { flash(e.message); }
    fix.disabled = false; fix.textContent = label;
  };
  const lim = $('#claudeLimit');
  if (lim) {
    lim.innerHTML = '<span class="lt"></span><span class="lbar"><i></i></span><small class="la"></small><button type="button" class="btnlike">Yenile</button>';
    const b = lim.querySelector('button');
    $('#aiProbe').onclick = () => b.click();
    b.title = 'Claude Code\'a tek kelimelik bir soru sorup aboneliğin kullanım limitini okur';
    b.onclick = async () => {
      const probe = $('#aiProbe');
      b.disabled = probe.disabled = true; probe.textContent = b.textContent = 'Okunuyor…';
      const r = await fetch('/api/ai/claude-limit', { method: 'POST' }).catch(() => null);
      const message = r?.ok ? 'Sorgu tamamlandı.' : 'Claude limiti okunamadı' + (r ? `: ${errorText((await json(r))?.error).text}` : '.');
      $('#aiProbeMsg').textContent = message;
      if (!r?.ok) flash(message);
      probe.disabled = false; probe.textContent = 'Claude limitini sorgula';
      b.disabled = false; b.textContent = 'Yenile';
      await aiInfo(true);
    };
  }
  const showLimit = (i) => {
    const cc = i?.runners?.['claude-code'];
    if (!lim) return;
    lim.hidden = !cc?.available;
    if (lim.hidden) return;
    const t = limitText(cc.limit);
    lim.querySelector('.lt').textContent = t.text;
    lim.querySelector('.la').textContent = t.age ? `(${t.age})` : '';
    lim.querySelector('.lbar').hidden = t.used == null;
    lim.querySelector('.lbar i').style.width = Math.min(100, t.used ?? 0) + '%';
    lim.classList.toggle('warn', t.warn);
  };
  setInterval(() => showLimit(info), 60e3); // "5 dk önce" keeps up
  const saveRunner = async (runner) => {
    const r = await fetch('/api/ai/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runner }) }).catch(() => null);
    if (!r?.ok) {
      flash(r?.status === 401 ? 'Değiştirilemedi: bu sekme Homeplot\'a bağlı değil.' : 'Çalıştırıcı değiştirilemedi.');
      return false;
    }
    const x = await json(r);
    if (x?.runners) { info = x; infoP = Promise.resolve(x); subs.forEach((f) => f(x)); } else await aiInfo(true);
    flash(`Çalıştırıcı: ${RUNNERS[runner] || runner}`);
    return true;
  };
  const model = $('#reqModel'), custom = $('#reqModelCustom');
  custom.oninput = clearModelError;
  model.onchange = () => {
    clearModelError();
    custom.hidden = model.value !== 'custom';
    if (!custom.hidden) custom.focus();
  };
  const syncPicks = (i) => {
    const run = runnerStatus(i, 'model-from-request').runner;
    const bar = $('#reqBarRunner'), row = $('#reqRunRow'), draw = $('#reqDraw');
    if (bar) bar.hidden = !i;
    if ($('#reqBatch')) $('#reqBatch').hidden = !i;
    if (row) row.hidden = !i;
    if (draw) draw.hidden = !i;
    const picked = drawingRunner || run;
    $('#reqModelRow').hidden = !i;
    if (i && model.dataset.runner !== picked) {
      clearModelError();
      model.dataset.runner = picked;
      model.replaceChildren(new Option('Varsayılan', ''),
        ...(DRAW_MODELS[picked] || []).map(([id, label]) => new Option(label, id)), new Option('Özel model…', 'custom'));
      custom.value = '';
    }
    custom.hidden = !i || model.value !== 'custom';
    if (i && picked === 'api') model.options[0].textContent = 'Varsayılan · ' + i.config.model;
    document.querySelectorAll('.ai-pick').forEach((g) => {
      const selected = g.id === 'reqRunner' ? picked : run;
      g.querySelectorAll('[data-runner]').forEach((b) => {
        const id = b.dataset.runner;
        const ok = id === 'api' ? !!i?.runners?.api?.configured : !!i?.runners?.[id]?.available;
        b.setAttribute('aria-checked', String(id === selected));
        b.tabIndex = id === (selected || 'claude-code') ? 0 : -1;
        b.disabled = !!runnerChange || (!!i && !ok && id !== selected);
      });
    });
  };
  // Keep unfinished drafts when dismissed, reset overrides after a saved request.
  $('#reqOpen').addEventListener('click', () => {
    if (!$('#reqText').value && info) {
      drawingRunner = null;
      model.value = ''; custom.value = '';
      syncPicks(info);
    }
  });
  document.querySelectorAll('.ai-pick').forEach((g) => {
    const btns = [...g.querySelectorAll('[data-runner]')];
    btns.forEach((b) => {
      b.onclick = async () => {
        if (runnerChange || b.getAttribute('aria-checked') === 'true') return;
        if (g.id === 'reqRunner') {
          drawingRunner = b.dataset.runner;
          syncPicks(info);
          return;
        }
        runnerChange = saveRunner(b.dataset.runner);
        syncPicks(info);
        try { await runnerChange; }
        finally { runnerChange = null; syncPicks(info); }
      };
      b.onkeydown = (e) => {
        const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return;
        e.preventDefault();
        const enabled = btns.filter((x) => !x.disabled);
        const n = enabled[(enabled.indexOf(b) + d + enabled.length) % enabled.length];
        n.focus(); n.click();
      };
    });
  });
  onInfo((i) => {
    showLimit(i);
    syncPicks(i);
    if (fix) fix.hidden = !runnerStatus(i, 'fix-notes').usable;
    document.querySelectorAll('.req .ai').forEach((b) => { b.hidden = !i; });
  });
}
export async function requestRunner(preferred) {
  if (runnerChange && !await runnerChange) throw new Error('Çalıştırıcı değiştirilemedi. Çizimi yeniden başlat.');
  const st = runnerStatus(await aiInfo(), 'model-from-request', preferred);
  if (!st.usable) throw new Error(st.reason);
  return st.runner;
}
export async function drawRequest(r, photos, runner, showJobs = true) {
  const pics = await photos().catch(() => []);
  await startJob('model-from-request', requestInput(r, await Promise.all(pics.filter(Boolean).slice(0, MAX_IMAGES).map(shrinkData))), { runner, model: r.aiRunner === runner ? r.aiModel : undefined, showJobs });
  if (showJobs) flash(`Model çizimi başladı (${RUNNERS[runner] || runner}): ${r.name}`);
}
// "Yapay zekâ ile çiz" / "Yeniden çiz" for one catalog request row; photos() resolves to the request's photos as data URLs.
export function reqButton(r, photos, ensureKey, isDrawn = false) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'ai'; b.textContent = isDrawn ? 'Yeniden çiz' : 'Yapay zekâ ile çiz'; b.hidden = !info;
  b.title = isDrawn ? 'Bu isteği seçili yapay zekâyla yeniden çiz: yeni model kataloğa eklenir' : 'Bu isteği yapay zekâya çizdir: model kataloğa eklenir';
  b.onclick = async () => {
    b.disabled = true;
    try {
      const runner = await requestRunner(r.aiRunner);
      ensureKey();
      await drawRequest(r, photos, runner);
    }
    catch (e) { flash(e.message); }
    b.disabled = isActive(modelRequestJobs().get(r.requestKey));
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
export async function shrinkFile(file) {
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { const u = URL.createObjectURL(file); try { src = await loadImg(u); } finally { URL.revokeObjectURL(u); } }
  try { return toJpeg(src); } finally { src.close?.(); }
}
const shrinkData = async (url) => (url ? toJpeg(await loadImg(url)) : null);

// ---------- start screen: new project from a floor-plan photo (#newBox kind "photo") ----------
let pics = []; // [{ name, data }] picked for the open dialog
let marks = []; // scale measurements on them: [{ image, a, b, m }] (ai-ui-logic.js)
let photoCss = false;
function addPhotoCss() {
  if (photoCss) return; photoCss = true;
  const st = document.createElement('style'); st.id = 'photoCss';
  st.textContent = `#photoFields { display: flex; flex-direction: column; gap: 8px; } #photoFields[hidden] { display: none; }
  #planRunLine.bad { order: -1; background: #fdf0e6; border-radius: 8px; padding: 8px 10px; }`;
  document.head.append(st);
}
export function initNewPhoto(form) {
  addPhotoCss();
  const radio = form.querySelector('#kindPhoto'), fields = $('#photoFields'), file = $('#planFiles'), drop = $('#planDrop'), err = (t) => { $('#planErr').textContent = t || ''; };
  let adding = 0;
  const sync = () => {
    const photo = form.elements.kind.value === 'photo', st = runnerStatus(info, 'plan-from-image');
    fields.hidden = !photo;
    const go = $('#newGo'), bad = photo && scaleReport(marks).bad; // start.js owns the button text
    if (form.elements.kind.value !== 'dxf') { // dxf-ui.js owns the button for DXF
      go.disabled = photo && (!st.usable || bad || adding > 0); // adding = images still being shrunk
      go.title = photo && !st.usable ? st.reason : bad ? 'Ölçüler tutarsız: Ölçek listesinde yanlış olanı sil' : '';
    }
    const rl = $('#planRunner'), line = $('#planRunLine');
    line?.classList.toggle('bad', !st.usable);
    rl.textContent = st.usable ? (st.runner === 'api' ? 'API anahtarınla çalışır.' : `${RUNNERS[st.runner]} ile çalışır.`) : st.reason;
    $('#planSet').textContent = st.usable ? 'Değiştir' : 'Ayarları aç';
    radio.disabled = !info; $('#photoWhy').textContent = info ? 'Fotoğraf ya da ekran görüntüsü yükle; yapay zekâ duvarları, kapıları ve odaları çıkarır.' : 'Yapay zekâ için sunucuyu yeniden başlat';
    if (!info && photo) { form.elements.kind.value = 'rect'; sync(); }
  };
  const thumbs = () => {
    $('#planThumbs').replaceChildren(...pics.map((p, i) => {
      const fig = document.createElement('div'), img = new Image(), x = document.createElement('button');
      fig.className = 'thumb'; img.src = p.data; img.alt = p.name; x.type = 'button'; x.textContent = '✕';
      x.title = 'Görseli çıkar'; x.setAttribute('aria-label', `${p.name} görselini çıkar`);
      x.onclick = () => { pics.splice(i, 1); marks = dropImage(marks, i); thumbs(); drop.focus(); };
      const m = document.createElement('button'); m.type = 'button'; m.className = 'meas'; m.textContent = 'Ölçek koy';
      m.title = 'Bu görselde bilinen bir uzunluğu işaretle (ölçek)'; m.setAttribute('aria-label', `${p.name} görselinde ölç`);
      m.onclick = () => calib.open(i);
      img.onclick = () => calib.open(i);
      fig.append(img, x, m); return fig;
    }));
    renderScale();
  };
  // ----- Ölçek (optional): measurements list under the thumbnails -----
  const sc = document.createElement('div'); sc.id = 'planScale'; sc.hidden = true;
  sc.innerHTML = '<div class="sc-head"><b>Ölçek</b> <small>(isteğe bağlı, sonucu iyileştirir)</small><button type="button" class="linkb" id="planScaleAdd">Bir uzunluk işaretle</button></div>'
    + '<small class="sc-why">Görselde bilinen bir uzunluğu işaretle (kapı 90 cm, ölçü çizgisi 412 cm); yapay zekâ ölçeği buradan alır.</small>'
    + '<ul id="planScaleList" aria-label="Ölçüler"></ul><p class="sc-warn" role="alert"></p>';
  $('#planThumbs').after(sc);
  sc.querySelector('#planScaleAdd').onclick = () => calib.open(Math.max(0, marks.length ? marks[marks.length - 1].image : 0));
  let scaleErr = false;
  const calib = calibrator(() => pics, () => marks, (m) => { marks = m; renderScale(); });
  function renderScale() {
    sc.hidden = !pics.length;
    if (scaleErr && !scaleReport(marks).bad) { err(''); scaleErr = false; } // the measurement error from submit() is fixed
    fillScaleList(sc.querySelector('ul'), sc.querySelector('.sc-warn'), marks, null, (i) => { marks = marks.filter((_, j) => j !== i); renderScale(); calib.refresh(); });
    sync(); // Oluştur stays off while the measurements disagree (the reason is under the list)
  }
  async function add(files) {
    files = [...files].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    err('');
    const room = MAX_IMAGES - pics.length - adding; // images already being shrunk hold their slots
    if (files.length > room) err(`En çok ${MAX_IMAGES} görsel; fazlası alınmadı.`);
    const take = files.slice(0, Math.max(0, room));
    adding += take.length;
    drop.classList.add('busy'); drop.setAttribute('aria-busy', 'true'); sync(); // a big photo takes a moment to shrink
    for (const f of take) {
      try { pics.push({ name: f.name || 'yapıştırılan görsel', data: await shrinkFile(f) }); }
      catch { err(`Görsel okunamadı: ${f.name || 'yapıştırılan görsel'}`); }
      finally { adding--; }
    }
    if (!adding) { drop.classList.remove('busy'); drop.setAttribute('aria-busy', 'false'); }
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
    e.preventDefault();
    if (form.elements.kind.value !== 'photo') { radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); form.dispatchEvent(new CustomEvent('newproj:goto', { bubbles: true })); }
    add(fs);
  });
  $('#planSet').onclick = () => openSettings();
  onInfo(sync);
  return {
    reset() { pics = []; marks = []; thumbs(); err(''); sync(); aiInfo(true); },
    // "Yeniden dene": the dialog again with the images, hint, name and scale measurements of a failed job
    restore(inp) {
      radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); // the dialog's own kind switch (DXF fields off…)
      form.elements.name.value = inp.name || ''; form.elements.hint.value = inp.hint || '';
      if (inp.hint) $('#planMore')?.setAttribute('open', '');
      pics = (inp.images || []).map((data, i) => ({ name: `Görsel ${i + 1}`, data }));
      marks = (inp.scale || []).map((e) => ({ image: e.image, a: [...e.a], b: [...e.b], m: e.m }));
      thumbs(); err(''); sync();
    },
    // Starts the plan-from-image job; resolves with the job id or rejects with a message for the dialog.
    async submit() {
      if (!pics.length) { err('En az bir kat planı görseli ekle.'); drop.focus(); throw null; }
      const name = cleanName(form.elements.name.value), hint = form.elements.hint.value.trim();
      const rep = scaleReport(marks);
      if (rep.bad) { scaleErr = true; err('Ölçüler tutarsız: yanlış olanı Ölçek listesinden sil, sonra yeniden dene.'); sc.querySelector('button')?.focus(); throw null; }
      const scale = scaleInput(marks);
      $('#newGo').disabled = true;
      try { return await startJob('plan-from-image', { name, images: pics.map((p) => p.data), ...(hint ? { hint } : {}), ...(scale ? { scale } : {}) }, { project: null }); }
      catch (e) { err(e.message); throw null; }
      finally { $('#newGo').disabled = false; sync(); }
    },
  };
}

// ---------- scale step: measurement list and the calibration window ----------
const cm = (m) => trNum(m * 100, Math.round(m * 1000) % 10 ? 1 : 0);
// Fills `ul` with the measurements (all of them, or only image `only`) and `warn` with the consistency check.
// remove(i) drops measurement i (index into list).
function fillScaleList(ul, warn, list, only, remove) {
  const rep = scaleReport(list), multi = only == null && new Set(list.map((e) => e.image)).size > 1;
  ul.replaceChildren(...rep.entries.filter((e) => only == null || e.image === only).map((r) => {
    const e = list[r.i], g = rep.images.find((x) => x.image === e.image), li = document.createElement('li');
    li.className = g.bad ? 'bad' + (g.suspect === r.i ? ' sus' : '') : '';
    const t = document.createElement('span');
    t.textContent = `${multi ? `Görsel ${e.image + 1} · ` : ''}${g.n > 1 ? `Ölçü ${r.no}: ` : ''}${cm(e.m)} cm · ${trNum(segPx(e.a, e.b), 0)} px → ${mppText(r.mpp)}`
      + (g.n > 1 && r.rel >= 0.0005 ? ` (+%${pctText(r.rel)})` : ''); // against the image's smallest m/px: the largest is the warning's %
    const x = document.createElement('button'); x.type = 'button'; x.textContent = 'Sil';
    x.setAttribute('aria-label', `${cm(e.m)} cm ölçüsünü sil`); x.onclick = () => remove(r.i);
    li.append(t, x); return li;
  }));
  const gs = rep.images.filter((g) => only == null || g.image === only);
  warn.textContent = gs.map((g) => (g.bad ? (multi ? `Görsel ${g.image + 1}: ` : '') + scaleWarning(g) + (g.suspect != null ? ' İşaretli olan en çok sapan.' : g.n === 2 ? '' : ' Yanlışı sil.')
    : g.n > 1 ? `${multi ? `Görsel ${g.image + 1}: ` : ''}${g.n} ölçü uyumlu (%${pctText(g.spread)} fark).` : '')).filter(Boolean).join(' ');
  warn.classList.toggle('bad', rep.bad && gs.some((g) => g.bad));
}

let calibCss = false;
function addCalibCss() {
  if (calibCss) return; calibCss = true;
  const st = document.createElement('style'); st.id = 'calibCss';
  st.textContent = `
  .thumb .meas { top: auto; right: auto; bottom: 2px; left: 2px; padding: 1px 6px; font-size: 11px; }
  #planScale { margin-top: 8px; } #planScale[hidden] { display: none; }
  #planScale .sc-head { display: flex; align-items: baseline; gap: 6px; } #planScale .sc-head small { color: var(--mute); } #planScale .sc-head .linkb { margin-left: auto; }
  #planScale .sc-why { display: block; color: var(--mute); }
  #planScaleList, #calib .cb-list { list-style: none; margin: 4px 0 0; padding: 0; display: grid; gap: 3px; }
  #planScaleList:empty, #calib .cb-list:empty { display: none; }
  #planScaleList li, #calib .cb-list li { display: flex; align-items: center; gap: 6px; font-size: 13px; padding: 2px 6px; border-radius: 6px; background: var(--soft); }
  #planScaleList li span, #calib .cb-list li span { flex: 1; font-variant-numeric: tabular-nums; }
  #planScaleList li button, #calib .cb-list li button { padding: 0 6px; font-size: 12px; }
  #planScaleList li.bad, #calib .cb-list li.bad { background: #fdecea; } #planScaleList li.sus, #calib .cb-list li.sus { outline: 2px solid #b3261e; }
  .sc-warn, .cb-warn { margin: 4px 0 0; font-size: 13px; color: #2f6b3e; } .sc-warn:empty, .cb-warn:empty { display: none; } .sc-warn.bad, .cb-warn.bad { color: #b3261e; font-weight: 600; }
  #calib { position: fixed; inset: 0; z-index: 23; background: rgba(15,17,20,.7); display: flex; padding: 16px; }
  #calib[hidden] { display: none; }
  #calib .cb-box { flex: 1; min-width: 0; display: flex; flex-direction: column; background: var(--panel); border-radius: 12px; overflow: hidden; }
  #calib header { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
  #calib h2 { margin: 0; font-size: 16px; flex: 1; min-width: 120px; }
  #calib .cb-imgs { display: flex; gap: 4px; } #calib .cb-imgs:empty { display: none; }
  #calib .cb-imgs button[aria-pressed=true] { background: var(--ink); color: #fff; border-color: var(--ink); }
  #calib .cb-stage { position: relative; flex: 1; min-height: 160px; overflow: hidden; background: #2a2d31; touch-action: none; cursor: crosshair; outline-offset: -3px; }
  #calib .cb-stage.pan { cursor: grabbing; }
  #calib .cb-stage img { position: absolute; left: 0; top: 0; transform-origin: 0 0; max-width: none; user-select: none; -webkit-user-drag: none; pointer-events: none; }
  #calib .cb-stage svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
  #calib .cb-zoom { position: absolute; right: 8px; top: 8px; display: flex; flex-direction: column; gap: 4px; }
  #calib .cb-zoom button { min-width: 36px; padding: 4px 8px; background: rgba(255,255,255,.92); }
  #calib footer { padding: 8px 12px 10px; border-top: 1px solid var(--line); display: flex; flex-direction: column; gap: 6px; height: 196px; flex: none; overflow-y: auto; } /* fixed: the stage never resizes under a tap */
  #calib .cb-step { min-height: 2.6em; }
  #calib .cb-step { margin: 0; color: var(--mute); }
  #calib .cb-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  #calib .cb-row label { display: flex; gap: 6px; align-items: center; }
  #calib .cb-row input { font: inherit; width: 90px; padding: 4px 8px; border: 1px solid var(--line); border-radius: 8px; background: var(--soft); }
  #calib .cb-row .sp { flex: 1; }
  #calib .cb-msg { color: #b3261e; } #calib .cb-msg:empty { display: none; }
  @media (max-width: 760px) { #calib { padding: 0; } #calib .cb-box { border-radius: 0; } #calib .cb-row input { width: 80px; } #calib footer { height: 236px; } }
  `;
  document.head.append(st);
}

// The calibration window: the image large (wheel / pinch zoom, drag to pan), two clicks = one segment, the real length
// in cm. pics() = the dialog's images, get() / set(list) = the measurements. Points are stored in pixels of the
// uploaded image: the window shows exactly that data URL, so its naturalWidth/Height are the uploaded size.
function calibrator(pics, get, set) {
  addCalibCss();
  const el = document.createElement('div'); el.id = 'calib'; el.hidden = true;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'cbTitle');
  el.innerHTML = `<div class="cb-box"><header><h2 id="cbTitle">Ölçek</h2><div class="cb-imgs" role="group" aria-label="Görsel"></div><button type="button" class="cb-x" aria-label="Kapat">✕</button></header>
    <div class="cb-stage" tabindex="0" aria-label="Görsel: tıkla = nokta koy, sürükle = kaydır, tekerlek ya da iki parmak = yakınlaştır; klavyede + − 0 ve oklar">
      <img alt="" draggable="false"><svg aria-hidden="true"></svg>
      <div class="cb-zoom"><button type="button" data-z="in" aria-label="Yakınlaştır">+</button><button type="button" data-z="out" aria-label="Uzaklaştır">−</button><button type="button" data-z="fit" aria-label="Sığdır" title="Sığdır">⤢</button></div>
    </div>
    <footer><p class="cb-step" aria-live="polite"></p>
      <div class="cb-row"><label>Gerçek uzunluk <input id="cbLen" inputmode="decimal" autocomplete="off" placeholder="örn. 90"> cm</label>
        <button type="button" class="on" id="cbAdd">Ölçüyü ekle</button><span class="sp"></span><button type="button" id="cbDone">Bitti</button></div>
      <small class="cb-msg" role="alert"></small>
      <ul class="cb-list" aria-label="Bu görseldeki ölçüler"></ul><p class="cb-warn" role="status"></p></footer></div>`;
  ($('#newModal') || document.body).append(el); // inside the dialog: the start screen hides other body children, and its Esc stays ours
  const stage = el.querySelector('.cb-stage'), img = el.querySelector('img'), svg = el.querySelector('svg'), len = el.querySelector('#cbLen');
  const step = el.querySelector('.cb-step'), msg = (t) => { el.querySelector('.cb-msg').textContent = t || ''; };
  let cur = 0, v = { k: 1, x: 0, y: 0 }, last = null, pend = { a: null, b: null }, back = null;
  const W = () => img.naturalWidth || 1, H = () => img.naturalHeight || 1;
  const box = () => { const r = stage.getBoundingClientRect(); return { w: r.width, h: r.height, l: r.left, t: r.top }; };
  const fit = () => { const b = box(); v = fitView(W(), H(), b.w, b.h, 24); last = { w: b.w, h: b.h }; draw(); };
  const setView = (n) => { v = n; draw(); };
  const local = (e) => { const b = box(); return [e.clientX - b.l, e.clientY - b.t]; };

  function draw() {
    img.style.width = W() + 'px'; img.style.height = H() + 'px';
    img.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.k})`;
    img.style.imageRendering = v.k > 2.5 ? 'pixelated' : 'auto';
    const ns = 'http://www.w3.org/2000/svg', mk = (t, a) => { const n = document.createElementNS(ns, t); for (const k in a) n.setAttribute(k, a[k]); return n; };
    const seg = (a, b, col, label) => {
      const [ax, ay] = toScreen(v, ...a), out = [];
      out.push(mk('circle', { cx: ax, cy: ay, r: 6, fill: 'none', stroke: '#fff', 'stroke-width': 3 }), mk('circle', { cx: ax, cy: ay, r: 6, fill: 'none', stroke: col, 'stroke-width': 1.5 }));
      if (b) {
        const [bx, by] = toScreen(v, ...b);
        out.unshift(mk('line', { x1: ax, y1: ay, x2: bx, y2: by, stroke: '#fff', 'stroke-width': 5, 'stroke-linecap': 'round' }), mk('line', { x1: ax, y1: ay, x2: bx, y2: by, stroke: col, 'stroke-width': 2.5 }));
        out.push(mk('circle', { cx: bx, cy: by, r: 6, fill: 'none', stroke: '#fff', 'stroke-width': 3 }), mk('circle', { cx: bx, cy: by, r: 6, fill: 'none', stroke: col, 'stroke-width': 1.5 }));
        if (label) {
          const t = mk('text', { x: (ax + bx) / 2, y: (ay + by) / 2 - 10, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 600, fill: col, stroke: '#fff', 'stroke-width': 4, 'paint-order': 'stroke' });
          t.textContent = label; out.push(t);
        }
      }
      return out;
    };
    const rep = scaleReport(get());
    svg.replaceChildren(...get().flatMap((e, i) => (e.image !== cur ? [] : seg(e.a, e.b, rep.images.find((g) => g.image === cur)?.bad ? '#b3261e' : '#2f6b3e', `${cm(e.m)} cm`))),
      ...(pend.a ? seg(pend.a, pend.b, '#b0551a', pend.b ? `${trNum(segPx(pend.a, pend.b), 0)} px` : '') : []));
  }
  function texts() {
    step.textContent = get().length >= SCALE_MAX ? `En çok ${SCALE_MAX} ölçü; yenisi için birini sil.`
      : !pend.a ? '1. Bilinen bir uzunluğun başına tıkla (yakınlaştırıp tam köşeye koy).'
      : !pend.b ? '2. Uzunluğun sonuna tıkla.'
      : '3. Gerçek uzunluğu cm olarak yaz ve "Ölçüyü ekle"ye bas. Noktaları sürükleyip düzeltebilirsin.';
    el.querySelector('#cbAdd').disabled = !pend.b || get().length >= SCALE_MAX;
    el.querySelector('#cbTitle').textContent = `Ölçek · ${pics()[cur]?.name || 'Görsel ' + (cur + 1)}`;
    const imgs = el.querySelector('.cb-imgs');
    imgs.replaceChildren(...(pics().length > 1 ? pics().map((p, i) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = `Görsel ${i + 1}`; b.setAttribute('aria-pressed', String(i === cur));
      const n = get().filter((e) => e.image === i).length; if (n) b.textContent += ` (${n})`;
      b.onclick = () => show(i); return b;
    }) : []));
    fillScaleList(el.querySelector('.cb-list'), el.querySelector('.cb-warn'), get(), cur, (i) => { set(get().filter((_, j) => j !== i)); refresh(); });
  }
  function refresh() { if (!el.hidden) { texts(); draw(); } }
  function show(i) {
    cur = i; pend = { a: null, b: null }; msg('');
    img.onload = () => { fit(); texts(); };
    img.src = pics()[i].data; img.alt = pics()[i].name;
    if (img.complete && img.naturalWidth) { fit(); }
    texts();
  }
  function close() { el.hidden = true; set(get()); back?.focus?.(); }

  // pointers: one = click (point) / drag a point / pan; two = pinch
  const pts = new Map(); let mode = null, start = null;
  const near = (s, p, r) => p && segPx(s, toScreen(v, ...p)) <= r;
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.cb-zoom') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, local(e));
    if (pts.size === 2) { const [a, b] = [...pts.values()]; mode = 'pinch'; start = { v, a, b }; stage.classList.remove('pan'); return; }
    if (pts.size > 2) return;
    const s = local(e), r = e.pointerType === 'mouse' ? 12 : 24;
    const hit = near(s, pend.b, r) ? 'b' : near(s, pend.a, r) ? 'a' : null;
    mode = hit ? 'pt:' + hit : 'click'; start = { v, s, type: e.pointerType };
    stage.focus({ preventScroll: true });
  });
  stage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    const s = local(e); pts.set(e.pointerId, s);
    if (mode === 'pinch' && pts.size >= 2) { const [a, b] = [...pts.values()]; setView(pinchView(start.v, start.a, start.b, a, b)); return; }
    if (mode?.startsWith('pt:')) { pend[mode[3]] = clampPt(toImage(v, ...s), W(), H()); draw(); texts(); return; }
    if (mode === 'click' && segPx(s, start.s) > 5) { mode = 'pan'; stage.classList.add('pan'); }
    if (mode === 'pan') setView({ k: start.v.k, x: start.v.x + s[0] - start.s[0], y: start.v.y + s[1] - start.s[1] });
  });
  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    const s = pts.get(e.pointerId); pts.delete(e.pointerId);
    if (mode === 'click' && e.type === 'pointerup') place(clampPt(toImage(v, ...s), W(), H()), start.type);
    if (!pts.size || mode === 'pinch') { mode = pts.size ? 'done' : null; stage.classList.remove('pan'); }
  };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  stage.addEventListener('wheel', (e) => { e.preventDefault(); const [x, y] = local(e); setView(zoomAt(v, x, y, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)))); }, { passive: false });
  function place(p, type) {
    msg('');
    if (get().length >= SCALE_MAX) return;
    if (!pend.a || pend.b) pend = { a: p, b: null };
    else { pend.b = p; if (type === 'mouse') len.focus(); }
    draw(); texts();
  }
  const zoomC = (f) => { const b = box(); setView(zoomAt(v, b.w / 2, b.h / 2, f)); };
  el.querySelector('.cb-zoom').onclick = (e) => { const z = e.target.closest('button')?.dataset.z; if (z === 'in') zoomC(1.5); else if (z === 'out') zoomC(1 / 1.5); else if (z === 'fit') fit(); };
  stage.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[e.key];
    if (d) { e.preventDefault(); setView({ ...v, x: v.x + d[0], y: v.y + d[1] }); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomC(1.5); }
    else if (e.key === '-') { e.preventDefault(); zoomC(1 / 1.5); }
    else if (e.key === '0') { e.preventDefault(); fit(); }
  });
  function add() {
    if (!pend.a || !pend.b) { msg('Önce görselde iki nokta işaretle.'); return; }
    if (segPx(pend.a, pend.b) < SCALE_MIN_PX) { msg(`İki nokta çok yakın (en az ${SCALE_MIN_PX} piksel): yakınlaştırıp daha uzun bir ölçü seç.`); return; }
    const m = parseLength(len.value);
    if (m == null) { msg('Gerçek uzunluğu cm olarak yaz (5–10000), örn. 90 ya da 412.'); len.focus(); return; }
    set([...get(), { image: cur, a: pend.a, b: pend.b, m }]);
    pend = { a: null, b: null }; len.value = ''; msg(''); texts(); draw(); stage.focus({ preventScroll: true });
  }
  el.querySelector('#cbAdd').onclick = add;
  len.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  el.querySelector('#cbDone').onclick = close; el.querySelector('.cb-x').onclick = close;
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); if (pend.a) { pend = { a: null, b: null }; draw(); texts(); } else close(); }
    if (e.key === 'Tab') { // keep focus inside the window
      const f = [...el.querySelectorAll('button:not(:disabled), input, [tabindex="0"]')].filter((n) => n.offsetParent);
      const i = f.indexOf(document.activeElement), n = f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length];
      if (n) { e.preventDefault(); n.focus(); }
    }
  });
  // a resize (window, the list below growing) keeps the image point at the stage centre where it was
  new ResizeObserver(() => {
    if (el.hidden) return;
    const b = box();
    if (last && (last.w !== b.w || last.h !== b.h)) { v = { ...v, x: v.x + (b.w - last.w) / 2, y: v.y + (b.h - last.h) / 2 }; draw(); }
    last = { w: b.w, h: b.h };
  }).observe(stage);
  return {
    open(i) {
      if (!pics().length) return;
      back = document.activeElement; el.hidden = false; show(Math.min(i, pics().length - 1)); stage.focus({ preventScroll: true });
    },
    refresh,
  };
}
