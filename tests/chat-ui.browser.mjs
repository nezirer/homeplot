// Standalone UI check: PLAYWRIGHT_MODULE=/path/to/playwright-core/index.mjs node tests/chat-ui.browser.mjs
import assert from 'node:assert/strict';
import { startServer, TOKEN } from './server.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const server = await startServer();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const errors = [], requests = [];
  page.on('pageerror', err => errors.push(err.message));
  // Keep editor data and provider calls synthetic until the host wires in its tools.
  await page.route('**/src/start.js', route => route.fulfill({ contentType: 'text/javascript', body: `
    import { initChat } from './chat-ui.js';
    const ctx = { project: 'Örnek ev', variant: 'Salon', revision: 0 };
    const variants = document.querySelector('#variants');
    const button = document.createElement('button');
    variants.append(button);
    button.textContent = ctx.variant;
    button.onclick = () => button.textContent = ctx.variant = ctx.variant === 'Salon' ? 'Yaz' : 'Salon';
    let localRevision = 0;
    document.querySelector('#notesBtn').onclick = () => localRevision++;
    document.querySelector('#aiSetup').onclick = () => document.querySelector('#setModal').hidden = false;
    initChat({ revision: () => localRevision, context: () => ctx, tools: 'move', apply: async actions => {
      if (actions.length === 1 && actions[0].type === 'search') return 'Koltuk bulundu';
      ctx.revision++;
      return 'Taşındı · ' + actions.length;
    } });
  ` }));
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const move = { reply: 'Koltuk taşınsın mı?', actions: [{ type: 'move', uid: 0, x: 1.25, y: 0 }] };
  let response = move, scope = 'first', release;
  const pendingImage = new Promise(resolve => { release = resolve; });
  await page.route('**/api/chat**', async route => {
    if (route.request().url().endsWith('/scope')) return route.fulfill({ json: { scope } });
    if (route.request().url().endsWith('/image')) await pendingImage;
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: route.request().url().endsWith('/image') ? { image } : response });
  });
  await page.goto(server.base + '/?t=' + TOKEN);
  const at = id => page.locator('#chat' + id);
  const click = name => at('Panel').getByRole('button', { name, exact: true }).click();
  const send = async text => { await at('Text').fill(text); await at('Send').click(); };
  await at('Toggle').click();
  if (process.env.CHAT_CAPTURE) await at('Panel').screenshot({ path: process.env.CHAT_CAPTURE + '-desktop.png' });
  await click('Salon için bir yerleşim öner.');
  await at('Text').press('Enter');
  await at('Log').getByText('1,25 m', { exact: true }).waitFor();
  assert.doesNotMatch(await at('Log').innerText(), /[{}]/);
  await click('Vazgeç');
  assert.match(requests[0].tools, /"image"/);
  await send('Taşı');
  await at('Log').getByText('Onayla ve uygula').waitFor();
  await page.locator('#notesBtn').click();
  await at('Toggle').click();
  await click('Onayla ve uygula');
  await page.getByText(/Tasarım değişti/).waitFor();
  await send('Tekrar taşı');
  await at('Log').getByText('Onayla ve uygula').waitFor();
  response = { reply: 'Tamamlandı', actions: [] };
  await click('Onayla ve uygula');
  await at('Log').getByText('Tamamlandı').waitFor();
  assert.equal(requests.at(-1).context.revision, 1);
  assert.match(requests.at(-1).messages.at(-1).content, /Taşındı · 1/);
  const search = { type: 'search', query: 'koltuk' };
  response = { reply: '', actions: [search] };
  const before = requests.length;
  await send('Koltuk ara');
  await at('Log').getByText('Onayla ve uygula').waitFor();
  assert.equal(requests.length, before + 3);
  for (const request of requests.slice(-2)) assert.match(request.messages.at(-1).content, /Koltuk bulundu/);
  await at('Log').getByText('Arama', { exact: true }).waitFor();
  await click('Vazgeç');
  response = { reply: '', actions: [search, ...move.actions] };
  await send('Ara ve taşı');
  await click('Vazgeç');
  const draw = { type: 'image', prompt: 'Ahşap' };
  for (const actions of [[draw, draw], [...move.actions, draw]]) {
    response = { reply: '', actions };
    await send('Birlikte uygula');
    await at('Log').getByText(/Her onayda yalnızca/).nth(actions[0] === draw ? 0 : 1).waitFor();
    assert.equal(await at('Log').locator('.chat-accept').count(), 0);
    assert.equal(requests.some(r => r.prompt), false);
  }
  await page.locator('#variants button').click();
  await at('Intro').waitFor();
  await page.setViewportSize({ width: 360, height: 640 });
  response = { reply: 'Hazır mısın?', actions: [{ type: 'image', prompt: 'Ahşap' }] };
  await at('File').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(7 * 1024 * 1024 + 1) });
  await at('Log').getByText(/En fazla 7 MB/).waitFor();
  assert.equal(await at('Preview').isVisible(), false);
  const chooser = page.waitForEvent('filechooser');
  await at('Attach').click();
  await (await chooser).setFiles({ name: 'ev.png', mimeType: 'image/png', buffer: Buffer.from(image.split(',')[1], 'base64') });
  await at('Preview').waitFor();
  await send('Çiz');
  await at('Log').getByRole('button', { name: 'Görsel oluştur' }).waitFor();
  assert.ok(await at('Attach').isDisabled());
  assert.ok(await at('Log').getByText('Yeniden kullan').isDisabled());
  await at('Log').getByAltText('Kullanılacak görsel').waitFor();
  const started = page.waitForRequest('**/api/chat/image');
  await click('Görsel oluştur');
  await started;
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.locator('#variants button').click();
  await at('Log').getByText('Tamamlandı').waitFor();
  release();
  await page.locator('#variants button').click();
  await page.setViewportSize({ width: 360, height: 640 });
  await at('Log').getByText('Görsel hazır.').waitFor();
  assert.equal(requests.at(-2).messages.length, 1);
  assert.deepEqual(requests.at(-1), { image, prompt: 'Ahşap', scope });
  await at('Log').getByText('Yeniden kullan').last().click();
  await at('Preview').waitFor();
  assert.equal(await at('Log').locator('a').last().getAttribute('href'), image);
  if (process.env.CHAT_CAPTURE) await page.screenshot({ path: process.env.CHAT_CAPTURE + '-mobile.png' });
  await at('Remove').click();
  await page.setViewportSize({ width: 844, height: 390 });
  assert.ok((await at('Panel').boundingBox()).y >= 0);
  await at('Text').focus();
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press('Tab');
    assert.equal(await at('Panel').locator(':focus').count(), 1);
  }
  scope = 'second';
  response = { error: '<img src=x> Hata' };
  await send('Hata');
  await at('Log').getByText('<img src=x> Hata').waitFor();
  assert.deepEqual(requests.at(-1).messages, [{ role: 'user', content: 'Hata' }]);
  assert.equal(requests.at(-1).scope, scope);
  response = { reply: 'Tamam', actions: [] };
  for (let i = 0; i < 2; i++) {
    await at('Log').getByText('Yeniden kullan').last().click();
    await at('Preview').waitFor();
    await send('Yorumla');
    await at('Log').getByText(/Tamam$/).nth(i).waitFor();
  }
  assert.equal(await at('Log').locator('img').count(), 3);
  await at('Log').getByText('Önceki görsel bellekten kaldırıldı.').waitFor();
  await at('Text').press('Escape');
  assert.equal(await at('Toggle').getAttribute('aria-expanded'), 'false');
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.locator('#variants button').click();
  await at('Toggle').click();
  await at('Log').getByText('Tamamlandı').waitFor();
  await at('Settings').click();
  await page.locator('#setModal').waitFor();
  assert.deepEqual(errors, []);
} finally {
  server.stop();
  await browser.close();
}
