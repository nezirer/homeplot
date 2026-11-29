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
