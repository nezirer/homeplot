// "AI ile fotoğraf" in the render studio: the dialog, the job's status line, and what the render gallery and viewer
// show for an AI picture (badge, reference ↔ picture comparison, retry). The job itself is ai/photo.py.
import * as THREE from 'three';
import { photoRunners, designFacts, errorText, jobProgress, isActive } from './ai-ui-logic.js';
import { aiInfo, startJob, cancel, photoJobs, openSettings } from './ai-ui.js';
import { ROOMS } from './plan.js';
import { CATALOG } from './catalog.js';
import { SKIES, skyOf } from './skies.js';

const WIDTH = 1536; // the reference is at most this wide
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const button = (text, onclick, props = {}) => el('button', { type: 'button', textContent: text, onclick, ...props });

// ctx: { $, thumb, pose, getState, getMode, hidden() -> scene overlays, variants, project, url, exposure() }
export function initAiPhoto(ctx) {
  const { $, url } = ctx;
  document.head.append(el('style', { textContent: CSS }));
  let all = []; // every gallery file, references included

  const variantId = () => ctx.variants.active().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24) || 'main';

  function facts(pose, aspect) {
    const cam = new THREE.PerspectiveCamera(pose.fov, aspect, 0.05, 200);
    cam.position.fromArray(pose.pos); cam.lookAt(new THREE.Vector3().fromArray(pose.target));
    cam.zoom = pose.zoom || 1; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
    const sky = SKIES.find((s) => s.id === skyOf(ctx.getState()).bg);
    return designFacts({ mode: pose.mode, at: pose.mode === 3 ? pose.pos : pose.target, rooms: ROOMS, catalog: CATALOG,
      state: ctx.getState(), night: document.body.classList.contains('eve'), window: sky?.name,
      visible: (x, y, z) => { const p = new THREE.Vector3(x, y, z).project(cam); return p.z > -1 && p.z < 1 && Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1; } });
  }

  function snapshot() { // the studio framing as the preview shows it, without note pins, selection box and handles
    const off = ctx.hidden().filter((o) => o?.visible);
    off.forEach((o) => (o.visible = false));
    try { return ctx.thumb(Math.min(WIDTH, ctx.canvas.width), ctx.exposure()); } finally { off.forEach((o) => (o.visible = true)); }
  }

  // ---------- the dialog ----------
  const shot = el('img', { alt: 'Gönderilecek referans görüntü' });
  const pick = el('select', { id: 'apRunner' });
  const wish = el('textarea', { id: 'apWishes', rows: 2, maxLength: 300, placeholder: 'Örn. akşam güneşi, sıcak ışık' });
  const note = el('p', { className: 'ap-note' }), status = el('p', { className: 'ap-error' });
  status.setAttribute('role', 'alert');
  const fields = el('div', { className: 'ap-fields' },
    el('label', { htmlFor: 'apRunner', textContent: 'Yapay zekâ' }), pick,
    el('label', { htmlFor: 'apWishes', textContent: 'İstekler (isteğe bağlı)' }), wish);
  const send = button('Gönder ve oluştur', submit, { className: 'ap-go' });
  const settings = button('Ayarları aç', () => { dialog.close(); ctx.closeStudio(); openSettings(); });
  const dialog = el('dialog', { className: 'ask-dialog ai-photo' },
    el('h2', { id: 'apTitle', textContent: 'AI ile fotoğraf' }), shot, fields, note, status,
    el('div', { className: 'row' }, button('Vazgeç', () => dialog.close()), settings, send));
  dialog.setAttribute('aria-labelledby', 'apTitle');
  document.body.append(dialog);
  let request = null, choices = [];

  const describe = () => {
    const r = choices.find((x) => x.id === pick.value);
    note.textContent = r ? `Bu görüntü, oda ve eşya adlarıyla birlikte ${r.company} gönderilir ve planının kotasından ya da API bakiyenden düşer. Üretim 1-3 dakika sürebilir; ayrıntılar tasarımdan farklı olabilir.` : '';
  };
  pick.onchange = describe;

  // source = a gallery file name, or null for the studio's current framing
  async function open(source) {
    const r = source && all.find((x) => x.file === source);
    if (!source && ctx.getMode() === 1) return ctx.flash('Planda fotoğraf yok: 2 · 3D Dekor ya da 3 · Gez görünümüne geç.');
    const pose = source ? r?.cam : ctx.pose();
    const image = source ? null : snapshot();
    const same = !source || r?.variant === variantId();
    const aspect = source ? r.w / r.h : ctx.canvas.width / ctx.canvas.height;
    request = { source, image, pose, variant: source ? r.variant : variantId(), facts: same && pose?.pos ? facts(pose, aspect) : {} };
    shot.src = image || url + source;
    status.textContent = ''; send.disabled = true; settings.hidden = true; fields.hidden = true; note.textContent = 'Kontrol ediliyor…';
    dialog.showModal();
    const info = await aiInfo(true);
    const p = photoRunners(info);
    choices = p.runners;
    pick.replaceChildren(...choices.map((x) => el('option', { value: x.id, textContent: x.label })));
    if (p.preferred) pick.value = p.preferred;
    fields.hidden = send.hidden = !choices.length;
    settings.hidden = !!choices.length;
    send.disabled = false;
    describe();
    status.textContent = p.note;
    status.classList.toggle('info', !!choices.length);
    (choices.length ? send : settings).focus();
  }

  async function submit() {
    send.disabled = true; status.textContent = '';
    const { source, image, pose, variant, facts: f } = request;
    const input = { wishes: wish.value.trim(), variant, facts: f, ...(source ? { source } : { image, pose }) };
    try {
      await startJob('photo-from-render', input, { project: ctx.project, runner: pick.value, showJobs: false });
      dialog.close();
      ctx.flash('AI fotoğraf sıraya alındı. Stüdyoyu kapatabilirsin; bitince galeride görünür.');
    } catch (e) {
      status.classList.remove('info'); status.textContent = e.message; send.disabled = false;
    }
  }

  // ---------- studio: the button and the job's status line ----------
  const start = button('✦ AI ile fotoğraf', () => open(null), { id: 'rpAi', title: 'Bu kadrajdan yapay zekâ ile fotogerçekçi görsel oluştur' });
  $('#rpStart').before(start);
  const line = el('div', { id: 'rpAiStatus', hidden: true });
  line.setAttribute('role', 'status');
  $('.rs-gallery-head').before(line);
  let shownKey = '', dismissed = '';
  function drawStatus() {
    const jobs = photoJobs(ctx.project).sort((a, b) => b.created - a.created);
    const running = jobs.filter(isActive), job = running.at(-1) || jobs[0]; // the oldest running one is the one at work
    const bad = job?.state === 'failed' && job.id !== dismissed && Date.now() - job.created < 3600e3;
    line.hidden = !job || !(isActive(job) || bad);
    if (line.hidden) { shownKey = ''; return; }
    const p = jobProgress(job);
    const words = p ? `AI fotoğraf · ${p.text}${p.elapsed ? ' · ' + p.elapsed : ''}${running.length > 1 ? ` (+${running.length - 1} sırada)` : ''}`
      : `AI fotoğraf oluşturulamadı. ${errorText(job.error).text}`;
    const key = job.id + job.state;
    if (key !== shownKey) { // rebuilt only on a state change, so a focused button survives the polls
      shownKey = key;
      line.className = p ? '' : 'bad';
      line.replaceChildren(el('span'), ...(p ? [button('İptal', (e) => cancel(job, e.target))]
        : [button('Yeniden dene', () => retry(job)), button('✕', () => { dismissed = job.id; drawStatus(); }, { title: 'Kapat', ariaLabel: 'Uyarıyı kapat' })]));
    }
    line.firstChild.textContent = words;
  }
  const retry = (job) => startJob('photo-from-render', { retryOf: job.id }, { project: job.project, runner: job.runner, showJobs: false })
    .catch((e) => ctx.flash(e.message));
  addEventListener('ai-jobs', drawStatus);
  addEventListener('ai-job', (e) => { if (e.detail.kind === 'photo-from-render' && e.detail.state === 'done') ctx.reload(); });

  // ---------- viewer ----------
  const box = $('#rpView .rp-image');
  const ref = el('img', { className: 'ap-ref', alt: 'Referans görüntü (tasarım)', hidden: true });
  const capRef = el('small', { className: 'ap-cap ap-cap-ref', textContent: 'Referans (tasarım)', hidden: true });
  const capAi = el('small', { className: 'ap-cap', textContent: 'AI görseli', hidden: true });
  box.append(ref, capRef, capAi);
  const compare = (on) => {
    box.classList.toggle('cmp', on);
    ref.hidden = capRef.hidden = capAi.hidden = !on;
    cmp.setAttribute('aria-pressed', String(on));
  };
  const cmp = button('Referansla karşılaştır', () => compare(!box.classList.contains('cmp')), { id: 'rpAiCmp' });
  let viewed = null;
  const again = button('', () => { const source = viewed.cam?.ai ? viewed.cam.ai.ref : viewed.file; ctx.closeViewer(); open(source); }, { id: 'rpAiGo' });
  $('#rpDl').before(cmp, again);

  return {
    pictures(list) { all = list; return list.filter((r) => !r.cam?.ref); },
    card(b, r) {
      if (!r.cam?.ai) return;
      b.append(el('em', { className: 'ap-badge', textContent: 'AI' }));
      b.setAttribute('aria-label', 'AI görseli, ' + b.getAttribute('aria-label'));
    },
    view(r, variant) {
      viewed = r;
      const ai = r.cam?.ai, has = ai && all.some((x) => x.file === ai.ref);
      compare(false);
      cmp.hidden = !ai; cmp.disabled = !has;
      cmp.title = ai && !has ? 'Referans görüntü silinmiş' : '';
      again.textContent = ai ? 'Yeniden üret' : '✦ AI ile fotoğraf';
      again.disabled = !!ai && !has;
      if (has) ref.src = url + ai.ref;
      if (!ai) return;
      $('#rpViewInfo').textContent = `AI görseli · ${variant} · ${r.w} × ${r.h} px`;
      $('#rpViewStatus').textContent = 'Yapay zekâ üretti: gerçek render değil, ayrıntılar tasarımdan farklı olabilir.';
      $('#rpDl').download = 'ai-' + r.file;
    },
    async removed(r) { // a reference taken only for this picture goes with it
      const id = r.cam?.ai?.ref, own = all.find((x) => x.file === id);
      if (own?.cam?.ref && !all.some((x) => x !== r && x.file !== r.file && x.cam?.ai?.ref === id)) await fetch(url + id, { method: 'DELETE' }).catch(() => {});
    },
  };
}

const CSS = `
.ai-photo { width: min(520px, calc(100vw - 32px)); max-width: none; max-height: calc(100dvh - 32px); overflow: auto; box-sizing: border-box; }
.ai-photo h2 { margin: 0 0 12px; font-size: 18px; }
.ai-photo img { display: block; width: 100%; max-height: 34vh; object-fit: contain; background: var(--render-surface); border-radius: 10px; margin-bottom: 12px; }
.ap-fields { display: grid; gap: 4px; }
.ap-fields[hidden], .ai-photo button[hidden] { display: none; }
.ap-fields label { font-weight: 600; margin-top: 8px; }
.ap-fields :is(select, textarea) { font: inherit; color: var(--ink); border: 1px solid var(--line); border-radius: 8px; padding: 8px; width: 100%; box-sizing: border-box; background-color: var(--panel); }
.ap-fields textarea { resize: vertical; }
.ai-photo .ap-note { margin: 12px 0 0; font-size: 13px; color: var(--mute); }
.ai-photo .ap-error { margin: 8px 0 0; font-size: 13px; color: var(--danger, #b3261e); }
.ai-photo .ap-error.info { color: var(--ink); }
.ai-photo .ap-error:empty { display: none; }
.ai-photo .row { margin-top: 16px; flex-wrap: wrap; }
.ai-photo .ap-go { background: var(--studio-accent); border-color: var(--studio-accent); color: var(--panel); font-weight: 600; }
#rpAi { border-color: var(--studio-accent); color: var(--studio-selected-ink); font-weight: 600; padding: 8px 16px; }
#rpAiStatus { display: flex; align-items: center; gap: 12px; margin-top: 16px; padding: 8px 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--studio-selected-bg); }
#rpAiStatus[hidden] { display: none; }
#rpAiStatus span { flex: 1; min-width: 0; font-variant-numeric: tabular-nums; }
#rpAiStatus.bad { background: var(--panel); border-color: var(--danger, #b3261e); }
#rpGallery .ap-badge { position: absolute; top: 8px; left: 8px; padding: 2px 8px; border-radius: 6px; background: var(--studio-accent); color: var(--panel); font: 700 12px/1.4 system-ui, sans-serif; font-style: normal; }
.rp-image [hidden] { display: none !important; }
.rp-image.cmp { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) auto; grid-auto-flow: column; gap: 4px 8px; }
.rp-image.cmp .ap-ref { grid-column: 1; grid-row: 1; }
.rp-image.cmp img:not(.ap-ref) { grid-column: 2; grid-row: 1; }
.rp-image.cmp .ap-cap { grid-column: 2; grid-row: 2; padding-bottom: 8px; }
.rp-image.cmp .ap-cap-ref { grid-column: 1; }
@media (max-width: 760px) {
  .rp-image.cmp { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr) auto minmax(0, 1fr); grid-auto-flow: row; }
  .rp-image.cmp .ap-cap-ref { grid-column: 1; grid-row: 1; padding: 4px 0 0; }
  .rp-image.cmp .ap-ref { grid-column: 1; grid-row: 2; }
  .rp-image.cmp .ap-cap:not(.ap-cap-ref) { grid-column: 1; grid-row: 3; padding: 0; }
  .rp-image.cmp img:not(.ap-ref) { grid-column: 1; grid-row: 4; }
}`;
