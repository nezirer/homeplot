// Pure helpers for the AI UI (ai-ui.js): runner choice, job texts, image fit. No DOM, so it runs in Node (tests/ai-ui.test.mjs).

export const KINDS = { 'plan-from-image': 'Kat planından proje', 'model-from-request': 'Model çizimi', 'fix-notes': 'Notları düzelt' };
export const STATES = { queued: 'Sırada', running: 'Çalışıyor', done: 'Bitti', failed: 'Başarısız', cancelled: 'İptal edildi' };
export const RUNNERS = { 'claude-code': 'Claude Code (abonelik)', api: 'API anahtarı' };
// Address placeholders per provider (empty field = the provider's default address on the server).
export const BASE_HINT = { anthropic: 'https://api.anthropic.com', openai: 'https://api.openai.com/v1' };
export const MAX_IMAGES = 4, MAX_SIDE = 2400;

export const isActive = (job) => job?.state === 'queued' || job?.state === 'running';

// The runner a new job would use, and whether it can run: the configured one, else Claude Code if found, else the API.
// info = GET /api/ai body, or null when the server has no AI API.
export function runnerStatus(info, kind) {
  if (!info?.runners) return { usable: false, runner: null, reason: 'Yapay zekâ için sunucuyu yeniden başlat.' };
  const cc = !!info.runners['claude-code']?.available, api = !!info.runners.api?.configured;
  if (kind === 'fix-notes') return cc ? { usable: true, runner: 'claude-code' } : { usable: false, runner: null, reason: 'Notları düzeltmek için Claude Code gerekli (claude CLI bulunamadı).' };
  const want = info.config?.runner || (api ? 'api' : 'claude-code'); // the server's own order (docs/API.md)
  if (want === 'claude-code') return cc ? { usable: true, runner: want }
    : { usable: false, runner: want, reason: info.config?.runner ? 'Claude Code bulunamadı: claude CLI kurulu değil. Ayarlar → Yapay zekâ.' : 'Çalıştırıcı yok: Claude Code kur ya da Ayarlar → Yapay zekâ bölümünden API anahtarı ekle.' };
  return api ? { usable: true, runner: want } : { usable: false, runner: want, reason: 'API anahtarı yok. Ayarlar → Yapay zekâ bölümünden ekle.' };
}

// One line under a job: the error for a failed job, else the last log line.
export function jobLine(job) {
  if (job.state === 'failed') return job.error || 'Bilinmeyen hata';
  const l = (job.log || []).filter((s) => String(s).trim());
  return l.length ? String(l[l.length - 1]).trim() : job.state === 'queued' ? 'Sırada bekliyor…' : '';
}

// What a finished job offers: open the new project, or say where the model went.
export function jobResult(job) {
  if (job.state !== 'done' || !job.result) return null;
  if (job.kind === 'plan-from-image' && job.result.project) return { open: job.result.project, text: `Proje hazır: ${job.result.project}` };
  if (job.kind === 'model-from-request' && job.result.model) return { text: `Model kataloğa eklendi: ${job.result.model} (sayfa kendini yeniler)` };
  if (job.kind === 'fix-notes') return { text: job.result.summary ? String(job.result.summary) : 'Notlar düzeltildi; değişiklikler sayfaya yansır.' };
  return null;
}

// Jobs worth listing: active ones, and finished ones of the last `hours` that the viewer has not dismissed; newest first.
// Job time in ms: the server sends epoch ms; an ISO string is read too.
export const ms = (t) => (typeof t === 'number' ? t : Date.parse(t) || 0);
export function visibleJobs(jobs, hidden = [], now = Date.now(), hours = 12) {
  const t = (j) => ms(j.finished || j.created);
  return jobs.filter((j) => isActive(j) || (!hidden.includes(j.id) && now - t(j) < hours * 3600e3))
    .sort((a, b) => ms(b.created) - ms(a.created));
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
  for (const k of ['w', 'd', 'h']) if (r[k] > 0) input[k] = Math.round(r[k]) / 100;
  photos = photos.filter(Boolean);
  if (photos.length) input.photos = photos.slice(0, MAX_IMAGES);
  return input;
}

// Readable error for a failed POST /api/jobs.
export function postError(status, body) {
  let why = String(body || '').trim();
  try { const j = JSON.parse(why); why = typeof j === 'string' ? j : j?.error || j?.message || ''; } catch {}
  why = /^</.test(why) ? '' : String(why).slice(0, 200); // an HTML error page says nothing useful
  if (status === 409) return 'Çalıştırıcı şu an kullanılamıyor' + (why ? `: ${why}` : '.');
  if (status === 400) return 'İstek geçersiz' + (why ? `: ${why}` : '.');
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
export function scaleReport(list) {
  const entries = list.map((e, i) => ({ i, image: e.image, mpp: mpp(e), dev: 0 }));
  const images = [];
  for (const img of [...new Set(entries.map((e) => e.image))].sort((a, b) => a - b)) {
    const es = entries.filter((e) => e.image === img), v = es.map((e) => e.mpp).sort((a, b) => a - b);
    const med = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
    for (const e of es) e.dev = e.mpp / med - 1;
    const spread = v[v.length - 1] / v[0] - 1;
    images.push({ image: img, n: es.length, mpp: v.reduce((s, x) => s + x, 0) / v.length, spread, bad: spread > SCALE_TOL,
      suspect: es.length > 2 ? es.reduce((w, e) => (Math.abs(e.dev) > Math.abs(w.dev) ? e : w)).i : null });
  }
  return { entries, images, bad: images.some((g) => g.bad) };
}
// The warning line for one inconsistent image (null when it is fine).
export const pctText = (f) => { const s = Math.abs(f) * 100; return s >= 5 ? String(Math.round(s)) : trNum(s, 1); };
export const scaleWarning = (g) => (g?.bad ? `Ölçüler tutarsız: %${pctText(g.spread)} fark. Hangisi doğru?` : null);

// The `scale` field of the plan-from-image input (docs/API.md), or undefined without measurements.
export function scaleInput(list) {
  if (!list.length) return undefined;
  const r = (x) => Math.round(x * 10) / 10;
  return list.slice(0, SCALE_MAX).map((e) => ({ image: e.image, a: [r(e.a[0]), r(e.a[1])], b: [r(e.b[0]), r(e.b[1])], m: e.m }));
}
// After removing image `idx`: its measurements go, later images' indices shift down.
export const dropImage = (list, idx) => list.filter((e) => e.image !== idx).map((e) => (e.image > idx ? { ...e, image: e.image - 1 } : e));
