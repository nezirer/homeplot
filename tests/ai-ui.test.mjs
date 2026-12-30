import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runnerStatus, jobLine, jobResult, visibleJobs, dockJobs, dockLabel, jobTitle, canRetry, errorText, fitSize, requestInput, requestStatus, postError, isActive, ms } from '../src/ai-ui-logic.js';

const info = (cc, api, runner = null) => ({ runners: { 'claude-code': { available: cc, version: '2.1.0' }, api: { configured: api } }, config: { runner, provider: 'anthropic', baseUrl: '', model: 'm', keySet: api } });

test('runner choice follows the server order: config, else api when configured, else claude-code', () => {
  assert.equal(runnerStatus(null).usable, false);
  assert.match(runnerStatus(null).reason, /sunucuyu yeniden başlat/);
  assert.deepEqual(runnerStatus(info(true, false)), { usable: true, runner: 'claude-code' });
  assert.deepEqual(runnerStatus(info(true, true)), { usable: true, runner: 'api' });
  assert.deepEqual(runnerStatus(info(true, true, 'claude-code')), { usable: true, runner: 'claude-code' });
  assert.equal(runnerStatus(info(false, false)).usable, false);
  assert.equal(runnerStatus(info(true, false, 'api')).usable, false);
  assert.equal(runnerStatus(info(false, true, 'claude-code')).usable, false);
});

test('fix-notes needs Claude Code whatever the config says', () => {
  assert.deepEqual(runnerStatus(info(true, true, 'api'), 'fix-notes'), { usable: true, runner: 'claude-code' });
  assert.equal(runnerStatus(info(false, true), 'fix-notes').usable, false);
});

test('Codex is honored for notes and is the fallback CLI when Claude Code is unavailable', () => {
  const configured = info(true, true, 'codex');
  configured.runners.codex = { available: true };
  assert.deepEqual(runnerStatus(configured, 'fix-notes'), { usable: true, runner: 'codex' });
  assert.deepEqual(runnerStatus(configured, 'model-from-request'), { usable: true, runner: 'codex' });
  const fallback = info(false, false);
  fallback.runners.codex = { available: true };
  assert.deepEqual(runnerStatus(fallback, 'plan-from-image'), { usable: true, runner: 'codex' });
});

test('Gemini is honored for notes and is the fallback CLI when Claude Code and Codex are unavailable', () => {
  const configured = info(true, true, 'gemini');
  configured.runners.gemini = { available: true };
  assert.deepEqual(runnerStatus(configured, 'fix-notes'), { usable: true, runner: 'gemini' });
  assert.deepEqual(runnerStatus(configured, 'model-from-request'), { usable: true, runner: 'gemini' });
  const fallback = info(false, false);
  fallback.runners.gemini = { available: true };
  assert.deepEqual(runnerStatus(fallback, 'plan-from-image'), { usable: true, runner: 'gemini' });
  assert.deepEqual(runnerStatus(fallback, 'fix-notes'), { usable: true, runner: 'gemini' });
  assert.match(errorText('model time limit exceeded').text, /2 dakika/);
  assert.match(errorText('Gemini CLI failed; check its installation and run agy login').text, /agy login/);
  assert.match(errorText('Gemini CLI is not installed or does not support the required flags').text, /Gemini CLI/);
});

test('job lines and results', () => {
  assert.equal(jobLine({ state: 'running', log: ['a', 'b', ' '] }), 'b');
  assert.equal(jobLine({ state: 'queued', log: [] }), 'Sırada bekliyor…');
  assert.equal(jobLine({ state: 'failed', log: ['a'], error: 'boom' }), 'İş başarısız oldu.');
  assert.match(jobLine({ state: 'failed', error: 'the plan did not pass validation: walls[0] …' }), /denetimden geçmedi/);
  assert.deepEqual(jobResult({ kind: 'plan-from-image', state: 'done', result: { project: 'yazlik' } }).open, 'yazlik');
  assert.match(jobResult({ kind: 'model-from-request', state: 'done', result: { model: 'tv' } }).text, /tv/);
  assert.equal(jobResult({ kind: 'fix-notes', state: 'done', result: { summary: 'ok' } }).text, 'ok');
  assert.equal(jobResult({ kind: 'plan-from-image', state: 'done', title: 'Yazlık ev', result: { project: 'yazlik-ev' } }).text, 'Proje hazır: Yazlık ev');
  assert.equal(jobResult({ kind: 'fix-notes', state: 'done', result: { plan: true } }).undo, true);
  assert.deepEqual(jobResult({ kind: 'fix-notes', state: 'done', undone: 1, result: { plan: true } }), { text: 'Önceki plana dönüldü.', undo: false });
  assert.equal(jobTitle({ kind: 'model-from-request', title: 'Sehpa' }), 'Model çizimi · Sehpa');
  assert.equal(jobTitle({ kind: 'fix-notes' }), 'Notları uygula');
  assert.ok(canRetry({ kind: 'plan-from-image', state: 'cancelled' }) && !canRetry({ kind: 'plan-from-image', state: 'done' }) && !canRetry({ kind: 'fix-notes', state: 'failed' }));
  assert.equal(jobResult({ kind: 'plan-from-image', state: 'failed' }), null);
  assert.ok(isActive({ state: 'queued' }) && isActive({ state: 'running' }) && !isActive({ state: 'done' }));
});

test('visible jobs: active always, finished ones recent and not dismissed, newest first (epoch ms or ISO)', () => {
  const now = 1e12, h = 3600e3;
  const jobs = [
    { id: 'a', state: 'running', created: now - 100 * h },
    { id: 'b', state: 'done', created: now - 2 * h, finished: now - h },
    { id: 'c', state: 'failed', created: now - 30 * h, finished: now - 20 * h },
    { id: 'd', state: 'done', created: new Date(now - h / 2).toISOString() },
    { id: 'e', state: 'done', created: now - h },
  ];
  assert.deepEqual(visibleJobs(jobs, ['e'], now).map((j) => j.id), ['d', 'b', 'a']);
  assert.equal(ms('2020-01-01T00:00:00Z'), 1577836800000);
});

test('dock: other projects\' finished jobs and jobs seen before this page are left out; the pill says what is new', () => {
  const now = 1e12, h = 3600e3;
  const jobs = [
    { id: 'a', kind: 'fix-notes', project: 'other', state: 'running', created: now - h },
    { id: 'b', kind: 'fix-notes', project: 'other', state: 'done', created: now - h },
    { id: 'c', kind: 'fix-notes', project: 'mine', state: 'failed', created: now - 2 * h },
    { id: 'd', kind: 'plan-from-image', project: null, state: 'done', result: { project: 'mine' }, created: now - 3 * h },
    { id: 'e', kind: 'fix-notes', project: 'mine', state: 'done', created: now - 4 * h },
  ];
  assert.deepEqual(dockJobs(jobs, { seen: ['e'], now }).map((j) => j.id), ['a', 'b', 'c', 'd']); // start screen: every project
  assert.equal(dockLabel(dockJobs(jobs, { now })), 'Yapay zekâ · 1 çalışıyor');
  assert.equal(dockLabel(jobs.slice(2), ['d']), 'Yapay zekâ · 2 yeni (1 başarısız)');
  assert.equal(dockLabel([]), 'Yapay zekâ');
});

test('AI errors: known server texts become Turkish sentences, the raw text is kept for Ayrıntı', () => {
  const cases = {
    'the model did not pass validation: meta.w is 2': /denetimden geçmedi/, cancelled: /iptal/,
    'this project has no notes (notlar.md is empty or missing)': /açık not yok/, 'request 4 not found in istekler.md': /bulunamadı/,
    'Claude Code (the `claude` command) is not installed or does not start': /Claude Code bulunamadı/,
    'api.anthropic.com: API key rejected (401). Check the key in Settings.': /anahtarı reddedildi/,
    'api.openai.com: rate limited or out of quota (429). Wait and try again.': /sınırı aşıldı/,
    'api.anthropic.com: provider error (503), try again later.': /ulaşılamadı/,
    'Node.js (`node`) is needed to export a model; install it from nodejs.org': /Node\.js 22/,
    'this Node.js has no permission model (`--permission`), and a model source only runs inside it': /Node\.js 22/,
    'the server stopped before the job finished': /kapandı/,
  };
  for (const [raw, re] of Object.entries(cases)) { const e = errorText(raw); assert.match(e.text, re, raw); assert.ok(raw === 'cancelled' ? !e.raw : e.raw === raw); }
  assert.deepEqual(errorText('Sunucuya ulaşılamadı: bağlantı yok'), { text: 'Sunucuya ulaşılamadı: bağlantı yok', raw: '' });
  assert.deepEqual(errorText(''), { text: 'Bilinmeyen hata.', raw: '' });
});

test('image fit never upscales', () => {
  assert.deepEqual(fitSize(4800, 1200), { w: 2400, h: 600 });
  assert.deepEqual(fitSize(1200, 4800, 2400), { w: 600, h: 2400 });
  assert.deepEqual(fitSize(800, 600), { w: 800, h: 600 });
});

test('request input: cm to metres, unknown sizes left out, photos capped', () => {
  const r = { id: 3, name: 'TV ünitesi', text: 'beyaz', w: 180, d: 40, h: null };
  assert.deepEqual(requestInput(r), { request: 3, text: 'TV ünitesi\nbeyaz', w: 1.8, d: 0.4 });
  assert.equal(requestInput({ ...r, cat: 'Salon' }).category, undefined);
  assert.equal(requestInput({ ...r, cat: 'Salon', category: 'Hol' }).category, 'Hol');
  assert.equal(requestInput(r, ['a', null, 'b', 'c', 'd', 'e']).photos.length, 4);
});

test('POST errors read plain text or JSON, never an HTML page', () => {
  assert.match(postError(409, '{"error":"Claude Code (the `claude` command) is not installed or does not start"}'), /Claude Code bulunamadı/);
  assert.match(postError(409, ''), /kullanılamıyor/);
  assert.match(postError(400, '{"error":"images: 1-4"}'), /images: 1-4/);
  assert.equal(postError(500, '<html>x</html>'), 'İş başlatılamadı (HTTP 500)');
  assert.match(postError(0), /ulaşılamadı/);
});

import { segPx, mpp, toImage, toScreen, fitView, zoomAt, pinchView, clampPt, parseLength, mppText, pctText, scaleReport, scaleWarning, scaleInput, dropImage } from '../src/ai-ui-logic.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('scale view maths: fit, screen <-> image, zoom keeps the point under the cursor, pinch', () => {
  const v = fitView(2400, 1200, 1000, 600, 0);
  assert.deepEqual(v, { k: 1000 / 2400, x: 0, y: (600 - 500) / 2 });
  const [px, py] = toImage(v, 500, 300);
  near(px, 1200); near(py, 600);
  const s = toScreen(v, px, py); near(s[0], 500); near(s[1], 300);
  const z = zoomAt(v, 123, 456, 3);
  near(z.k, v.k * 3);
  const before = toImage(v, 123, 456), after = toImage(z, 123, 456);
  near(before[0], after[0]); near(before[1], after[1]);
  assert.equal(zoomAt(v, 0, 0, 1e6, 0.02, 40).k, 40);
  // pinch: fingers spread 2x around a fixed midpoint = zoom 2x there; moving both = pan
  const p = pinchView(v, [400, 300], [600, 300], [300, 300], [700, 300]);
  near(p.k, v.k * 2);
  const m0 = toImage(v, 500, 300), m1 = toImage(p, 500, 300); near(m0[0], m1[0]); near(m0[1], m1[1]);
  const q = pinchView(v, [400, 300], [600, 300], [450, 350], [650, 350]);
  near(q.k, v.k); near(q.x, v.x + 50); near(q.y, v.y + 50);
  assert.deepEqual(clampPt([-5, 2000], 2400, 1200), [0, 1200]);
  // never upscales a tiny image more than 4x
  assert.equal(fitView(10, 10, 1000, 1000).k, 4);
});

test('lengths: cm by default, m / mm suffixes, Turkish commas, range 5 cm - 100 m', () => {
  assert.equal(parseLength('90'), 0.9);
  assert.equal(parseLength(' 412,5 '), 4.125);
  assert.equal(parseLength('412 cm'), 4.12);
  assert.equal(parseLength('4.12 m'), 4.12);
  assert.equal(parseLength('900mm'), 0.9);
  for (const bad of ['', 'abc', '4', '-90', '10001', '1e3', '90 inch']) assert.equal(parseLength(bad), null, bad);
  assert.equal(parseLength('10000'), 100);
});

test('scale report: m/px per measurement, consistency per image (3 %), the outlier flagged with 3+', () => {
  const door = { image: 0, a: [100, 100], b: [100, 207], m: 0.9 }; // 107 px
  const wall = { image: 0, a: [10, 500], b: [498, 500], m: 4.12 }; // 488 px
  near(segPx(wall.a, wall.b), 488);
  near(mpp(door), 0.9 / 107);
  let r = scaleReport([door, wall]);
  assert.equal(r.bad, false);
  assert.equal(r.images.length, 1);
  assert.ok(r.images[0].spread < 0.03);
  assert.equal(scaleWarning(r.images[0]), null);
  // 7 % off: a 90 cm door measured over 100 px instead of ~107
  const off = { image: 0, a: [300, 300], b: [400, 300], m: 0.9 };
  r = scaleReport([door, wall, off]);
  assert.equal(r.bad, true);
  assert.equal(r.images[0].suspect, 2);
  assert.equal(scaleWarning(r.images[0]), 'Ölçüler tutarsız: %7 fark. Hangisi doğru?');
  assert.ok(r.entries[2].dev > 0.06 && Math.abs(r.entries[0].dev) < 0.01);
  // two disagreeing ones: no suspect, just the warning
  // the row numbers and the warning use one definition: the largest row % is the warning's %
  assert.equal(pctText(Math.max(...r.entries.map((e) => e.rel))), pctText(r.images[0].spread));
  assert.deepEqual(r.entries.map((e) => e.no), [1, 2, 3]);
  r = scaleReport([wall, off]);
  assert.equal(r.bad, true); assert.equal(r.images[0].suspect, null);
  assert.equal(scaleWarning(r.images[0]), `Ölçü 1 ile Ölçü 2 tutmuyor: %${pctText(r.images[0].spread)} fark. Hangisi doğru? Yanlışı sil.`);
  assert.equal(r.entries[0].rel, 0); assert.equal(pctText(r.entries[1].rel), pctText(r.images[0].spread));
  // different images never compare
  r = scaleReport([wall, { ...off, image: 1 }]);
  assert.equal(r.bad, false); assert.equal(r.images.length, 2);
  assert.equal(pctText(0.0321), '3,2'); assert.equal(pctText(0.071), '7');
  assert.equal(mppText(0.9 / 107), '0,008411 m/piksel');
  assert.equal(mppText(0.02), '0,02000 m/piksel');
});

test('scale input follows the API contract; removing an image drops and re-indexes its measurements', () => {
  assert.equal(scaleInput([]), undefined);
  const list = [{ image: 0, a: [1.234, 2.25], b: [100.06, 2], m: 0.9 }, { image: 2, a: [0, 0], b: [50, 0], m: 1 }];
  assert.deepEqual(scaleInput(list), [{ image: 0, a: [1.2, 2.3], b: [100.1, 2], m: 0.9 }, { image: 2, a: [0, 0], b: [50, 0], m: 1 }]);
  assert.equal(scaleInput(Array(12).fill(list[1])).length, 10);
  assert.deepEqual(dropImage(list, 1).map((e) => e.image), [0, 1]);
  assert.deepEqual(dropImage(list, 0).map((e) => e.image), [1]);
});

test('jobProgress: step line, Claude activity, elapsed time and bar; nothing for finished jobs', async () => {
  const { jobProgress } = await import('../src/ai-ui-logic.js');
  assert.equal(jobProgress({ state: 'done' }), null);
  assert.equal(jobProgress({ state: 'queued' }).text, 'Sırada bekliyor…');
  const p = jobProgress({ state: 'running', started: 1000, progress: { stage: 'review', step: 4, of: 7, round: 1, rounds: 2, activity: { tool: 'Read', target: 'render-1.png' } } }, 76000);
  assert.equal(p.text, 'Adım 4/7 · Kıyas 1/2: fotoğrafla karşılaştırılıyor');
  assert.equal(p.detail, 'Claude render-1.png okuyor');
  assert.equal(p.elapsed, '1:15');
  assert.ok(Math.abs(p.done - 300 / 7) < 1e-9 && Math.abs(p.cur - 100 / 7) < 1e-9);
  const q = jobProgress({ state: 'running', progress: { stage: '<x>', step: 99, of: 3, activity: { tool: 'Bash' } } });
  assert.equal(q.text, 'Adım 3/3 · Çalışıyor'); assert.equal(q.detail, 'Claude: Bash'); assert.equal(q.elapsed, '');
  assert.equal(jobProgress({ state: 'running' }).text, 'Çalışıyor');
});

test('explicit model runner and request key survive submission preparation', () => {
  const info = { config: { runner: 'gemini' }, runners: { codex: { available: true }, gemini: { available: false } } };
  assert.equal(runnerStatus(info, 'model-from-request').usable, false);
  assert.deepEqual(runnerStatus(info, 'model-from-request', 'codex'), { runner: 'codex', usable: true });
  const requestKey = 'c6a639a8-a39e-4330-832f-270da1f12a88';
  assert.equal(requestInput({ id: 1, name: 'Masa', requestKey }).requestKey, requestKey);
});

test('history includes old records, orders the queue and filters by project and state', async () => {
  const { jobHistory } = await import('../src/ai-ui-logic.js');
  const jobs = ['done', 'queued', 'failed', 'running', 'queued'].map((state, created) => ({ state, created, project: 'ab' }));
  jobs[0].result = { project: 'cd' };
  assert.deepEqual(jobHistory(jobs).map(j => j.created), [3, 1, 4, 2, 0]);
  assert.deepEqual(jobHistory(jobs, 'cd'), [jobs[0]]);
  assert.deepEqual(jobHistory(jobs, 'ab', 'failed'), [jobs[2]]);
});

test('history distinguishes an empty server, unmatched filters and refresh errors', async () => {
  const { jobHistory, historySummary } = await import('../src/ai-ui-logic.js');
  const jobs = [{ project: 'ev', state: 'done' }, { project: 'ab', state: 'cancelled' }];
  assert.match(historySummary([], 0), /Henüz iş yok/);
  assert.equal(historySummary(jobHistory(jobs, 'ev', 'running'), jobs.length), 'Bu filtrelere uyan iş yok.');
  assert.equal(historySummary(jobHistory(jobs, 'ab'), jobs.length), '1 iptal edildi');
  assert.equal(historySummary([], 0, true), 'İş geçmişi alınamadı.');
  assert.equal(historySummary(jobs, jobs.length, true), 'İş geçmişi alınamadı. 1 bitti · 1 iptal edildi');
});

test('quota windows distinguish zero, missing, rejected and expired usage', async () => {
  const { quotaWindows } = await import('../src/ai-ui-logic.js');
  assert.deepEqual(quotaWindows(null).map(w => w.used), [null, null]);
  const limit = { windows: { five_hour: { used: 0 }, seven_day: { used: 1, status: 'rejected', resetsAt: 10 } } };
  assert.equal(quotaWindows(limit, 1)[0].used, 0);
  assert.equal(quotaWindows(limit, 1)[1].reset, 10000);
  assert.equal(quotaWindows(limit, 1)[1].full, true);
  assert.equal(quotaWindows(limit, 10000)[1].used, null);
  assert.equal(quotaWindows(limit, 10000)[1].full, false);
});

test('otherUsage: Codex windows, Gemini and API lines, each gap said in one sentence', async () => {
  const { otherUsage } = await import('../src/ai-ui-logic.js');
  const now = 1_000_000_000_000;
  assert.deepEqual(otherUsage({ codex: { available: false }, gemini: { available: false }, api: { configured: false } }, now), []);
  const none = otherUsage({ codex: { available: true }, gemini: { available: true }, api: { configured: true } }, now);
  assert.deepEqual(none.map((u) => u.name), ['Codex', 'Gemini', 'API']);
  assert.match(none[0].text, /bilgisi vermiyor/); assert.match(none[1].text, /paylaşmıyor/); assert.match(none[2].text, /ilk istekten sonra/);
  const some = otherUsage({ codex: { available: true, usage: { windows: { primary: { used: 0.85, minutes: 300, resetsAt: now / 1000 + 600 }, secondary: { used: 0.4, minutes: 10080, resetsAt: now / 1000 - 5 } } } },
    api: { configured: true, usage: { host: 'api.x.com', requests: { limit: 50, remaining: 5 }, tokens: { remaining: 1000 } } } }, now);
  assert.equal(some[0].used, 85); assert.equal(some[0].warn, true); assert.match(some[0].text, /^5 saat %85 kullanıldı · \d\d:\d\d'da sıfırlanır$/);
  assert.equal(some[1].used, null); assert.match(some[1].text, /^Hafta veri eskidi/);
  assert.match(some[2].text, /^istek 5\/50 kaldı · token 1\.000 kaldı \(api\.x\.com\)$/); assert.equal(some[2].warn, true);
});

test('requestStatus: one state and one action per catalog request', () => {
  const act = (job, drawn) => { const s = requestStatus(job, drawn, 10_000); return [s.state, s.act]; };
  assert.deepEqual(act(undefined, false), ['wait', 'draw']);
  assert.deepEqual(act({ state: 'queued' }, false), ['run', 'cancel']);
  assert.deepEqual(act({ state: 'running' }, true), ['run', 'cancel']); // a redraw
  assert.deepEqual(act({ state: 'failed', error: 'model time limit exceeded' }, false), ['bad', 'retry']);
  assert.deepEqual(act({ state: 'cancelled' }, false), ['wait', 'retry']);
  assert.deepEqual(act({ state: 'done' }, false), ['wait', 'retry']); // not in the catalog (yet)
  assert.deepEqual(act({ state: 'done' }, true), ['done', 'place']);
  assert.deepEqual(act({ state: 'failed' }, true), ['done', 'place']); // the earlier model is still there
  assert.match(requestStatus({ state: 'failed' }, true).text, /başarısız/);
  const run = requestStatus({ state: 'running', started: 4000, progress: { step: 2, of: 4, stage: 'draw' } }, false, 10_000);
  assert.deepEqual(run.bar, [25, 25]); assert.match(run.text, /0:06$/);
});
