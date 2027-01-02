// Pure helpers for the AI UI (ai-ui.js): runner choice, job texts, image fit. No DOM, so it runs in Node (tests/ai-ui.test.mjs).
import { pointInPoly as inPoly } from './measure-geo.js';

export const KINDS = { 'plan-from-image': 'Kat planından proje', 'model-from-request': 'Model çizimi', 'fix-notes': 'Notları uygula', 'photo-from-render': 'AI görseli' };
export const STATES = { queued: 'Sırada', running: 'Çalışıyor', done: 'Bitti', failed: 'Başarısız', cancelled: 'İptal edildi' };
export const RUNNERS = { 'claude-code': 'Claude Code (abonelik)', codex: 'Codex (abonelik)', gemini: 'Gemini (abonelik)', api: 'API anahtarı' };
// Address placeholders per provider (empty field = the provider's default address on the server).
export const BASE_HINT = { anthropic: 'https://api.anthropic.com', openai: 'https://api.openai.com/v1' };
export const MAX_IMAGES = 4, MAX_SIDE = 2400;
export const MODEL_SIDE = 1200; // furniture photos: about 1400 image tokens each instead of up to 4800 (plans keep MAX_SIDE for their small print)

export const isActive = (job) => job?.state === 'queued' || job?.state === 'running';

// Keep the automatic runner order in sync with the jobs API.
export function runnerStatus(info, kind, runner) {
  if (!info?.runners) return { usable: false, runner: null, reason: 'Yapay zekâ için sunucuyu yeniden başlat.' };
  const cc = !!info.runners['claude-code']?.available, codex = !!info.runners.codex?.available, gemini = !!info.runners.gemini?.available, api = !!info.runners.api?.configured;
  const cli = cc ? 'claude-code' : codex ? 'codex' : gemini ? 'gemini' : 'claude-code';
  const preferred = runner ?? info.config?.runner;
  const want = kind === 'fix-notes' ? (preferred && preferred !== 'api' ? preferred : cli)
    : preferred || (api ? 'api' : cli);
  if (want === 'codex') return codex ? { usable: true, runner: want }
    : { usable: false, runner: want, reason: 'Codex CLI kullanılamıyor. Ayarlar → Yapay zekâ.' };
  if (want === 'gemini') return gemini ? { usable: true, runner: want }
    : { usable: false, runner: want, reason: 'Gemini CLI (agy) kullanılamıyor. Ayarlar → Yapay zekâ.' };
  if (want === 'claude-code') return cc ? { usable: true, runner: want }
    : { usable: false, runner: want, reason: preferred === want ? 'Claude Code bulunamadı: claude CLI kurulu değil. Ayarlar → Yapay zekâ.'
      : kind === 'fix-notes' ? 'Notları uygulamak için Claude Code, Codex veya Gemini CLI gerekli.'
      : 'Çalıştırıcı yok: Claude Code, Codex veya Gemini CLI kur ya da Ayarlar → Yapay zekâ bölümünden API anahtarı ekle.' };
  return api ? { usable: true, runner: want } : { usable: false, runner: want, reason: 'API anahtarı yok. Ayarlar → Yapay zekâ bölümünden ekle.' };
}

// Known server errors (ai/jobs.py, ai/providers.py, ai/claude_code.py: English) → a Turkish sentence for the user; the raw
// text stays available behind "Ayrıntı". Order matters: the first match wins.
const ERRORS = [
  [/drawing is already queued or running/i, 'Bu model için sırada veya çalışan bir çizim var.'],
  [/catalog drawing reference not found/i, 'Bu modelin çizim kaydı bulunamadı.'],
  [/^cancelled$/i, 'İş iptal edildi.'],
  [/model time limit exceeded/i, '2 dakika sınırı aşıldı: model bu sürede çizilemedi. Yeniden dene ya da isteği sadeleştir.'],
  [/changed while the job ran/i, 'Plan iş sürerken değişti (uygulamada bir düzenleme?); hiçbir şey değiştirilmedi.'],
  [/did not pass validation|adds plan errors|is not JSON|did not write|output did not/i, 'Yapay zekânın sonucu denetimden geçmedi; hiçbir şey değiştirilmedi. Yeniden dene ya da ipucunu netleştir.'],
  [/has no notes/i, 'Bu projede açık not yok (ya da notlar sunucuya ulaşmadı).'],
  [/request \d+ not found|request or text needed/i, 'İstek sunucuda bulunamadı.'],
  [/server stopped before|sunucu bu işi artık bilmiyor/i, 'Sunucu iş bitmeden kapandı; yeniden dene.'],
  [/API key rejected|\((401|403)\)/i, 'API anahtarı reddedildi: Ayarlar → Yapay zekâ bölümünden anahtarı kontrol et.'],
  [/rate limited|out of quota|\(429\)/i, 'Sağlayıcının sınırı aşıldı ya da kota bitti; biraz bekleyip yeniden dene.'],
  [/provider error \(5\d\d\)|no answer within|could not reach|not JSON$/i, 'Sağlayıcıya ulaşılamadı ya da sağlayıcı hata verdi; biraz sonra yeniden dene.'],
  [/not set up \(no API key\)/i, 'API anahtarı yok: Ayarlar → Yapay zekâ bölümünden ekle.'],
  [/claude.*(not installed|not found|does not start)|too old to run jobs/i, 'Claude Code bulunamadı ya da çok eski: kur ya da güncelle (claude update), sonra Homeplot\'u yeniden başlat.'],
  [/cannot generate images|no runner that can generate/i, 'Seçili yapay zekâ görsel üretemiyor (Claude Code görsel üretemez). Ayarlar → Yapay zekâ bölümünden Codex, Gemini ya da OpenAI / Gemini API anahtarı seç.'],
  [/usage limit|resource.?exhausted|quota|rate.?limit/i, 'Kullanım sınırı doldu; sınır sıfırlanınca yeniden dene ya da başka bir yapay zekâ seç.'],
  [/moderation|safety system|content.?policy|no (usable )?image.*(can.?t|cannot|unable|won.?t|policy|safety)/i, 'Sağlayıcı bu görseli üretmeyi reddetti. İsteklerini sadeleştir ya da başka bir açı dene.'],
  [/no (usable )?image/i, 'Görsel gelmedi. Yeniden dene; sürerse oturumunu ve kotanı kontrol et ya da başka bir yapay zekâ seç.'],
  [/Codex CLI failed/i, 'Codex işi başlatamadı ya da tamamlayamadı. Terminalde codex login ile oturumunu kontrol et.'],
  [/Codex CLI is not installed/i, 'Codex CLI kullanılamıyor. Codex CLI’yi kur ya da güncelle.'],
  [/Gemini CLI failed/i, 'Gemini işi başlatamadı ya da tamamlayamadı. Terminalde agy login ile oturumunu kontrol et.'],
  [/Gemini CLI is not installed/i, 'Gemini CLI (agy) kullanılamıyor. Kur ya da güncelle.'],
  [/did not finish within/i, 'İş zamanında bitmedi; yeniden dene.'],
  [/Node\.js|permission model/i, 'Model çizmek için Node.js 22 ya da yenisi gerekli (nodejs.org); kurup Homeplot\'u yeniden başlat.'],
  [/declined the request/i, 'Model isteği reddetti.'],
  [/cut off at \d+ tokens|returned no text/i, 'Modelin cevabı eksik geldi; yeniden dene.'],
  [/taken meanwhile/i, 'Model adı bu arada başka bir modelce alındı; yeniden dene.'],
];
// { text: Turkish sentence, raw: the server's text when it says more than the sentence (else '') }.
export function errorText(raw) {
  raw = String(raw ?? '').trim();
  if (!raw) return { text: 'Bilinmeyen hata.', raw: '' };
  const hit = ERRORS.find(([re]) => re.test(raw));
  if (hit) return { text: hit[1], raw: hit[0].source === '^cancelled$' ? '' : raw };
  return /[çğıöşüÇĞİÖŞÜ]/.test(raw) ? { text: raw, raw: '' } : { text: 'İş başarısız oldu.', raw }; // already Turkish (the UI's own)
}

// One line under a job: the error for a failed job (Turkish, errorText), else the last log line.
export function jobLine(job) {
  if (job.state === 'failed') return errorText(job.error).text;
  if (job.state === 'cancelled') return ''; // the state line says it
  const l = (job.log || []).filter((s) => String(s).trim());
  return l.length ? String(l[l.length - 1]).trim().replace(/^\d\d:\d\d:\d\d /, '') : job.state === 'queued' ? 'Sırada bekliyor…' : '';
}

// The progress of a running job for the dock (the server's job.progress, docs/API.md): a step line, the current Claude
// tool call, the elapsed time and the bar ({ done, cur } in %: the finished steps and the step running now).
const STAGES = { draw: 'Model çiziliyor', build: 'Derleniyor, ölçüler kontrol ediliyor', render: 'Kıyas {r}/{n}: render alınıyor',
  review: 'Kıyas {r}/{n}: fotoğrafla karşılaştırılıyor', install: 'Kataloğa ekleniyor', generate: 'Görsel üretiliyor', save: 'Galeriye kaydediliyor' };
const TOOLS = { Read: 'okuyor', Write: 'yazıyor', Edit: 'düzenliyor', Glob: 'dosya arıyor', Grep: 'dosyada arıyor' };
const clock = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export function jobProgress(job, now = Date.now()) {
  if (!isActive(job)) return null;
  if (job.state === 'queued') return { text: 'Sırada bekliyor…', detail: '', elapsed: '', done: 0, cur: 0 };
  const p = job.progress && typeof job.progress === 'object' ? job.progress : {};
  const of = Number.isInteger(p.of) && p.of > 0 ? p.of : 0, step = of && Number.isInteger(p.step) ? Math.min(Math.max(p.step, 1), of) : 0;
  let text = STAGES[p.stage] ? STAGES[p.stage].replace('{r}', p.round ?? '?').replace('{n}', p.rounds ?? '?') : 'Çalışıyor';
  if (step) text = `Adım ${step}/${of} · ${text}`;
  const a = p.activity && typeof p.activity === 'object' ? p.activity : null, verb = a && TOOLS[a.tool];
  const detail = verb ? `Claude ${a.target ? `${a.target} ` : ''}${verb}` : a?.tool ? `Claude: ${a.tool}` : '';
  return { text, detail, elapsed: job.started ? clock(now - job.started) : '', done: step ? ((step - 1) / of) * 100 : 0, cur: step ? 100 / of : 0 };
}

// What a finished job offers: open the new project (by its name), say where the model went, undo a fix-notes plan.
export function jobResult(job) {
  if (job.state !== 'done' || !job.result) return null;
  if (job.kind === 'plan-from-image' && job.result.project) return { open: job.result.project, text: `Proje hazır: ${job.title || job.result.project}` };
  if (job.kind === 'model-from-request' && job.result.model) return { text: `Model kataloğa eklendi: ${job.title || job.result.model} (sayfa kendini yeniler)` };
  if (job.kind === 'photo-from-render') return { text: 'AI görseli render galerisine eklendi.' };
  if (job.kind === 'fix-notes') {
    const text = job.result.summary ? String(job.result.summary) : 'Notlar uygulandı; değişiklikler sayfaya yansır.';
    return { text: job.undone ? 'Önceki plana dönüldü.' : text, undo: !!job.result.plan && !job.undone };
  }
  return null;
}
// The title line of a job card: its kind, plus what the user called it (new project's name, request, project name).
export const jobTitle = (job) => (KINDS[job.kind] || job.kind) + (job.title ? ` · ${job.title}` : '');
// A failed or cancelled plan-from-image job can be tried again (with the inputs this page kept).
export const canRetry = (job) => job.kind === 'plan-from-image' && (job.state === 'failed' || job.state === 'cancelled');

// Jobs worth listing: active ones, and finished ones of the last `hours` that the viewer has not dismissed; newest first.
// Job time in ms: the server sends epoch ms; an ISO string is read too.
export const ms = (t) => (typeof t === 'number' ? t : Date.parse(t) || 0);
export function visibleJobs(jobs, hidden = [], now = Date.now(), hours = 12) {
  const t = (j) => ms(j.finished || j.created);
  return jobs.filter((j) => isActive(j) || (!hidden.includes(j.id) && now - t(j) < hours * 3600e3))
    .sort((a, b) => ms(b.created) - ms(a.created));
}
// The dock's list: active jobs of any project; finished ones only of this project (in the app; the start screen shows
// every project's) that were not yet seen when this page loaded (`seen` = ids seen in an earlier page: a finished job
// stays until the page that showed it is left, then hides itself). A plan-from-image job belongs to the project it made.
export function dockJobs(jobs, { hidden = [], seen = [], now = Date.now(), hours = 12 } = {}) {
  return visibleJobs(jobs, hidden, now, hours).filter((j) => isActive(j) || !seen.includes(j.id));
}
// The pill's text: what runs, else how many finished jobs are new (not seen yet), else just the name.
export function dockLabel(list, seen = []) {
  const act = list.filter(isActive).length, fresh = list.filter((j) => !isActive(j) && !seen.includes(j.id));
  const bad = fresh.filter((j) => j.state === 'failed').length;
  return 'Yapay zekâ' + (act ? ` · ${act} çalışıyor` : fresh.length ? ` · ${fresh.length} yeni${bad ? ` (${bad} başarısız)` : ''}` : '');
}

// Size that fits w × h into max px on the longer side (never upscales).
export function fitSize(w, h, max = MAX_SIDE) {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

// model-from-request input from a stored catalog request ({ id, name, text, w, d, h } in cm); photos = data URLs.
// The API takes the size in metres.
export function requestInput(r, photos = []) {
  const input = { request: r.id, text: [r.name, r.text].filter((s) => s && s.trim()).join('\n').slice(0, 4000) };
  if (r.requestKey) input.requestKey = r.requestKey;
  // Legacy r.cat identifies the selected item's room, not a catalog choice.
  if (r.category) input.category = r.category;
  for (const k of ['w', 'd', 'h']) if (r[k] > 0) input[k] = Math.round(r[k]) / 100;
  photos = photos.filter(Boolean);
  if (photos.length) input.photos = photos.slice(0, MAX_IMAGES);
  return input;
}

// One catalog request row: what its latest job (or none) and the catalog say → { state, text, act, bar? }.
// act = the row's single button: draw | cancel | retry | place.
export function requestStatus(job, isDrawn, now = Date.now()) {
  const p = jobProgress(job, now);
  if (p) return { state: 'run', text: [p.text, p.elapsed].filter(Boolean).join(' · '), act: 'cancel', bar: [p.done, p.cur] };
  const failed = job?.state === 'failed';
  if (isDrawn) return { state: 'done', text: failed ? 'Katalogda · son çizim başarısız' : 'Katalogda', act: 'place' };
  if (failed) return { state: 'bad', text: errorText(job.error).text, act: 'retry' };
  if (job?.state === 'cancelled') return { state: 'wait', text: 'Çizim iptal edildi', act: 'retry' };
  if (job?.state === 'done') return { state: 'wait', text: 'Çizildi. Katalogda görmek için sayfayı yenile', act: 'retry' };
  return { state: 'wait', text: 'Çizilmeyi bekliyor', act: 'draw' };
}

// Readable error for a failed POST /api/jobs.
export function postError(status, body) {
  let why = String(body || '').trim();
  try { const j = JSON.parse(why); why = typeof j === 'string' ? j : j?.error || j?.message || ''; } catch {}
  why = /^</.test(why) ? '' : String(why).slice(0, 200); // an HTML error page says nothing useful
  if (status === 409) return why ? errorText(why).text : 'Çalıştırıcı şu an kullanılamıyor.';
  if (status === 400) { const e = errorText(why); return why && e.raw !== why ? e.text : 'İstek geçersiz' + (why ? `: ${why}` : '.'); }
  if (status === 404) return 'Yapay zekâ için sunucuyu yeniden başlat.';
  return status ? `İş başlatılamadı (HTTP ${status})${why ? ': ' + why : ''}` : 'İş başlatılamadı: sunucuya ulaşılamadı.';
}

// ---------- scale step of "Kat planı fotoğrafından" (calibration on the uploaded images) ----------
// A measurement = { image: index into images, a: [x, y], b: [x, y], m: real length in metres }, points in pixels of the
// UPLOADED image (after the MAX_SIDE downscale), x right and y down from its top-left corner. The server checks the
// same rules (ai/jobs.py check_scale): 1-10 entries, |ab| >= 10 px, 0.05 <= m <= 100, same-image spread <= 3 %.
export const SCALE_MAX = 10, SCALE_MIN_PX = 10, SCALE_TOL = 0.03;

export const segPx = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const mpp = (e) => e.m / segPx(e.a, e.b); // metres per pixel of one measurement

// A view maps image pixels to screen (box) pixels: s = p * k + t.
export const toImage = (v, sx, sy) => [(sx - v.x) / v.k, (sy - v.y) / v.k];
export const toScreen = (v, px, py) => [px * v.k + v.x, py * v.k + v.y];
// Whole image centred in a bw × bh box, `pad` px free around it (may upscale a small image up to 4×).
export function fitView(iw, ih, bw, bh, pad = 16) {
  const k = Math.min(4, Math.max(1e-3, Math.min((bw - 2 * pad) / iw, (bh - 2 * pad) / ih)));
  return { k, x: (bw - iw * k) / 2, y: (bh - ih * k) / 2 };
}
// Zoom by factor f keeping the image point under screen point (sx, sy) in place; k clamped to [kMin, kMax].
export function zoomAt(v, sx, sy, f, kMin = 0.02, kMax = 40) {
  const k = Math.min(kMax, Math.max(kMin, v.k * f)), [px, py] = toImage(v, sx, sy);
  return { k, x: sx - px * k, y: sy - py * k };
}
// Two-finger pinch: from view v0 with fingers at a0, b0 to fingers at a1, b1 (screen points). The image point under
// the fingers' midpoint follows it, and the zoom follows their distance.
export function pinchView(v0, a0, b0, a1, b1, kMin = 0.02, kMax = 40) {
  const d0 = segPx(a0, b0), d1 = segPx(a1, b1);
  const k = Math.min(kMax, Math.max(kMin, v0.k * (d0 > 0 ? d1 / d0 : 1)));
  const m0 = [(a0[0] + b0[0]) / 2, (a0[1] + b0[1]) / 2], m1 = [(a1[0] + b1[0]) / 2, (a1[1] + b1[1]) / 2];
  const [px, py] = toImage(v0, m0[0], m0[1]);
  return { k, x: m1[0] - px * k, y: m1[1] - py * k };
}
// A point clamped into the w × h image.
export const clampPt = ([x, y], w, h) => [Math.min(w, Math.max(0, x)), Math.min(h, Math.max(0, y))];

// The real length typed by the user, in metres, or null. Plain numbers are cm ("90", "412,5"); "4.12 m" / "412 cm" too.
export function parseLength(text) {
  const t = String(text ?? '').trim().toLowerCase().replace(/\s+/g, '').replace(',', '.');
  const m = t.match(/^(\d+(?:\.\d+)?|\.\d+)(cm|m|mm)?$/);
  if (!m) return null;
  const v = +m[1] * ({ m: 1, mm: 0.001 }[m[2]] ?? 0.01);
  return v >= 0.05 && v <= 100 ? Math.round(v * 1e4) / 1e4 : null;
}

// Turkish number: comma decimals, `d` digits after it.
export const trNum = (x, d = 0) => x.toFixed(d).replace('.', ',');
// "0,008441 m/piksel" with 4 significant digits (scientific notation never).
export function mppText(v) {
  const d = Math.max(0, Math.min(9, 3 - Math.floor(Math.log10(Math.abs(v) || 1))));
  return `${trNum(v, d)} m/piksel`;
}

// Consistency per image (a scale only holds within one image): for each image with measurements, the mean m/px,
// the spread (largest / smallest - 1) and bad = spread > SCALE_TOL; per entry its m/px and deviation from its image's
// median (the one to suspect first when they disagree).
// Shown numbers share one definition: rel = an entry's m/px against its image's smallest, so the largest rel IS the
// image's spread (the "%7 fark" of the warning). no = the entry's number within its image (Ölçü 1, 2…).
export function scaleReport(list) {
  const entries = list.map((e, i) => ({ i, image: e.image, mpp: mpp(e), dev: 0, rel: 0, no: 0 }));
  const images = [];
  for (const img of [...new Set(entries.map((e) => e.image))].sort((a, b) => a - b)) {
    const es = entries.filter((e) => e.image === img), v = es.map((e) => e.mpp).sort((a, b) => a - b);
    const med = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
    es.forEach((e, k) => { e.dev = e.mpp / med - 1; e.rel = e.mpp / v[0] - 1; e.no = k + 1; });
    const spread = v[v.length - 1] / v[0] - 1;
    images.push({ image: img, n: es.length, mpp: v.reduce((s, x) => s + x, 0) / v.length, spread, bad: spread > SCALE_TOL,
      suspect: es.length > 2 ? es.reduce((w, e) => (Math.abs(e.dev) > Math.abs(w.dev) ? e : w)).i : null });
  }
  return { entries, images, bad: images.some((g) => g.bad) };
}
// The warning line for one inconsistent image (null when it is fine).
export const pctText = (f) => { const s = Math.abs(f) * 100; return s >= 5 ? String(Math.round(s)) : trNum(s, 1); };
export const scaleWarning = (g) => (!g?.bad ? null : g.n === 2 ? `Ölçü 1 ile Ölçü 2 tutmuyor: %${pctText(g.spread)} fark. Hangisi doğru? Yanlışı sil.`
  : `Ölçüler tutarsız: %${pctText(g.spread)} fark. Hangisi doğru?`);

// The `scale` field of the plan-from-image input (docs/API.md), or undefined without measurements.
export function scaleInput(list) {
  if (!list.length) return undefined;
  const r = (x) => Math.round(x * 10) / 10;
  return list.slice(0, SCALE_MAX).map((e) => ({ image: e.image, a: [r(e.a[0]), r(e.a[1])], b: [r(e.b[0]), r(e.b[1])], m: e.m }));
}
// After removing image `idx`: its measurements go, later images' indices shift down.
export const dropImage = (list, idx) => list.filter((e) => e.image !== idx).map((e) => (e.image > idx ? { ...e, image: e.image - 1 } : e));

// Unlike notifications, history includes seen and dismissed jobs. Show the queue in execution order.
export function jobHistory(jobs, project, state) {
  const rank = (j) => j.state === 'running' ? 0 : j.state === 'queued' ? 1 : 2;
  return jobs.filter((j) => (!project || j.project === project || j.result?.project === project) && (!state || j.state === state))
    .sort((a, b) => rank(a) - rank(b) || (a.state === 'queued' ? a.created - b.created : b.created - a.created));
}

export function historySummary(list, total, failed = false) {
  const error = failed ? 'İş geçmişi alınamadı.' : '';
  if (!list.length) return error || (total ? 'Bu filtrelere uyan iş yok.' : 'Henüz iş yok. Başlattığın yapay zekâ işleri burada görünür.');
  const counts = Object.entries(STATES).map(([state, name]) => {
    const n = list.filter((j) => j.state === state).length;
    return n ? n + ' ' + name.toLocaleLowerCase('tr') : '';
  }).filter(Boolean);
  return [error, counts.join(' · ')].filter(Boolean).join(' ');
}

const WIN = { five_hour: '5 saat', seven_day: 'Hafta' };
export function quotaWindows(limit, now = Date.now()) {
  return Object.entries(WIN).map(([key, name]) => {
    const w = limit?.windows?.[key], reset = w?.resetsAt * 1000;
    const expired = reset <= now;
    const used = !expired && Number.isFinite(w?.used) ? Math.round(w.used * 100) : null;
    return { name, used, reset: reset > now ? reset : null, expired, full: !expired && w?.status === 'rejected' };
  });
}

// Codex, Gemini and model-API usage for the usage panel (GET /api/ai → runners[..].usage, ai/usage.py): lines of
// { name, text, used? (0-100), warn }. Only for runners that are set up; a provider that reports nothing says so in one line.
const hm = (sec) => new Date(sec * 1000).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
const span = (min) => (!min ? 'Pencere' : min % 10080 === 0 ? 'Hafta' : min % 60 === 0 ? `${min / 60} saat` : `${min} dk`);
const fmt = (n) => Math.round(n).toLocaleString('tr-TR');
export function otherUsage(runners, now = Date.now()) {
  const out = [], live = (t) => typeof t === 'number' && t * 1000 > now;
  const codex = runners?.codex;
  if (codex?.available) {
    const wins = Object.values(codex.usage?.windows || {}).filter((w) => w && Number.isFinite(w.used));
    if (!wins.length) out.push({ name: 'Codex', text: 'Codex CLI limit bilgisi vermiyor; kota için Codex uygulamasına bak.', used: null, warn: false });
    for (const w of wins) {
      const expired = typeof w.resetsAt === 'number' && !live(w.resetsAt), used = expired ? null : Math.round(w.used * 100);
      out.push({ name: 'Codex', text: `${span(w.minutes)} ${used == null ? 'veri eskidi' : '%' + used + ' kullanıldı'}${live(w.resetsAt) ? ` · ${hm(w.resetsAt)}'da sıfırlanır` : ''}`, used, warn: (used ?? 0) >= 80 });
    }
  }
  if (runners?.gemini?.available) out.push({ name: 'Gemini', text: 'Gemini CLI (agy) kullanım limitini paylaşmıyor.', used: null, warn: false });
  if (runners?.api?.configured) {
    const u = runners.api.usage, parts = [];
    for (const [k, label] of [['requests', 'istek'], ['tokens', 'token']]) {
      const w = u?.[k]; if (!w || !Number.isFinite(w.remaining)) continue;
      parts.push(`${label} ${fmt(w.remaining)}${Number.isFinite(w.limit) ? '/' + fmt(w.limit) : ''} kaldı`);
    }
    const low = ['requests', 'tokens'].some((k) => { const w = u?.[k]; return w && Number.isFinite(w.limit) && w.limit > 0 && w.remaining / w.limit <= 0.2; });
    out.push({ name: 'API', text: parts.length ? `${parts.join(' · ')}${u.host ? ` (${u.host})` : ''}` : 'Sağlayıcı sınırı, ilk istekten sonra görünür (bazı sağlayıcılar vermez).', used: null, warn: low });
  }
  return out;
}

// ---------- AI picture of a camera angle (ai-photo.js) ----------
// Who can make one comes from the server (GET /api/ai `photo`, ai/photo.py capability).
export function photoRunners(info) {
  if (!info?.photo) return { runners: [], preferred: null, note: 'Yapay zekâ için sunucuyu yeniden başlat.' };
  const name = (id, model) => id === 'codex' ? ['Codex (abonelik) · yerleşik görsel aracı', 'OpenAI’ye (Codex)']
    : id === 'gemini' ? ['Gemini / Antigravity (abonelik) · görsel aracı', 'Google’a (Antigravity)']
    : [`API anahtarı · ${model}`, String(model).startsWith('gemini') ? 'Google’a (Gemini API)' : 'OpenAI’ye (API)'];
  const runners = ['codex', 'gemini', 'api'].filter((id) => info.photo[id]?.available)
    .map((id) => { const [label, company] = name(id, info.photo[id].model); return { id, label, company }; });
  const chosen = info.config?.runner, preferred = runners.find((r) => r.id === chosen)?.id || runners[0]?.id || null;
  const why = !chosen || chosen === 'claude-code' ? 'Claude Code görsel üretemez' : `${RUNNERS[chosen]} şu an görsel üretemiyor`;
  const note = !runners.length ? `${why}: Codex CLI ya da Antigravity (agy) kurup giriş yap ya da Ayarlar → Yapay zekâ bölümüne OpenAI veya Gemini API anahtarı ekle.`
    : chosen && chosen !== preferred ? `${why}; görsel için yukarıda seçili olan kullanılacak.` : '';
  return { runners, preferred, note };
}

// What the camera sees, told to the model so a blocky shape is read as the right thing. `at` = where the camera stands
// (walk) or looks (3D), in world coordinates (plan y = -z); visible(x, y, z) = inside the camera's view.
export function designFacts({ mode, at, rooms, catalog, state, night, window, visible }) {
  const index = rooms.findIndex(([, , pts]) => inPoly(at[0], -at[2], pts));
  const items = (state.items || []).flatMap((it) => {
    const def = catalog[it.type];
    if (!def) return [];
    const [w, d, h] = ['w', 'd', 'h'].map((k) => it[k] ?? def[k]);
    if (!visible(it.x, (it.y ?? def.y ?? 0) + h / 2, it.z)) return [];
    return [{ name: def.name, color: it.color ?? def.color, w: Math.round(w * 100), d: Math.round(d * 100), h: Math.round(h * 100), far: Math.hypot(it.x - at[0], it.z - at[2]) }];
  }).sort((a, b) => a.far - b.far).slice(0, 40).map(({ far, ...it }) => it);
  return {
    view: mode === 3 ? 'eye-level interior view' : 'cutaway view from above (ceilings hidden)',
    light: night ? 'evening, indoor lamps' : 'daylight',
    ...(window ? { window } : {}),
    ...(index >= 0 ? { room: rooms[index][0], floor: state.floors?.[index] || rooms[index][1] } : {}),
    items,
  };
}
