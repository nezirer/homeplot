import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runnerStatus, jobLine, jobResult, visibleJobs, fitSize, requestInput, postError, isActive, ms } from '../ai-ui-logic.js';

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

test('job lines and results', () => {
  assert.equal(jobLine({ state: 'running', log: ['a', 'b', ' '] }), 'b');
  assert.equal(jobLine({ state: 'queued', log: [] }), 'Sırada bekliyor…');
  assert.equal(jobLine({ state: 'failed', log: ['a'], error: 'boom' }), 'boom');
  assert.deepEqual(jobResult({ kind: 'plan-from-image', state: 'done', result: { project: 'yazlik' } }).open, 'yazlik');
  assert.match(jobResult({ kind: 'model-from-request', state: 'done', result: { model: 'tv' } }).text, /tv/);
  assert.equal(jobResult({ kind: 'fix-notes', state: 'done', result: { summary: 'ok' } }).text, 'ok');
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

test('image fit never upscales', () => {
  assert.deepEqual(fitSize(4800, 1200), { w: 2400, h: 600 });
  assert.deepEqual(fitSize(1200, 4800, 2400), { w: 600, h: 2400 });
  assert.deepEqual(fitSize(800, 600), { w: 800, h: 600 });
});

test('request input: cm to metres, unknown sizes left out, photos capped', () => {
  const r = { id: 3, name: 'TV ünitesi', text: 'beyaz', w: 180, d: 40, h: null };
  assert.deepEqual(requestInput(r), { request: 3, text: 'TV ünitesi\nbeyaz', w: 1.8, d: 0.4 });
  assert.equal(requestInput(r, ['a', null, 'b', 'c', 'd', 'e']).photos.length, 4);
});

test('POST errors read plain text or JSON, never an HTML page', () => {
  assert.match(postError(409, 'claude not found'), /kullanılamıyor: claude not found/);
  assert.match(postError(400, '{"error":"images: 1-4"}'), /images: 1-4/);
  assert.equal(postError(500, '<html>x</html>'), 'İş başlatılamadı (HTTP 500)');
  assert.match(postError(0), /ulaşılamadı/);
});
