import { keys } from './projects.js';
import { snapshot } from './design-storage.js';
import { legacyPhotos } from './photos-db.js';
import { legacyModels } from './usermodels.js';

async function checked(url, options) {
  const r = await fetch(url, options);
  if (!r.ok) throw new Error('Aktarım tamamlanamadı (HTTP ' + r.status + '). Eski kayıtlar korundu.');
  return r.json();
}

// Staging is content-addressed. Only the final conditional request publishes references.
export async function transfer(id, etag, source, data, pictures, models) {
  const photos = [], files = [];
  const stage = async (kind, body) => (await checked('/api/storage/' + kind, { method: 'PUT', body })).digest;
  for (const [key, blob] of pictures) photos.push({ key, digest: await stage('photos', blob) });
  for (const { meta, buf } of models) files.push({ key: meta.id, meta, digest: await stage('models', buf) });
  const designs = Object.keys(data.designs).length;
  const counts = { designs, variants: data.index?.list.length ?? designs, photos: photos.length, models: files.length };
  const result = await checked('/api/projects/' + id + '/migrate', {
    method: 'POST', headers: { 'If-Match': etag },
    body: JSON.stringify({ index: data.index, designs: data.designs, source, counts, photos, models: files }),
  });
  if (Object.keys(counts).some((k) => result.counts?.[k] !== counts[k])) throw new Error('Aktarım sayıları doğrulanamadı.');
}

function choose(sources, photos, models) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog'), form = document.createElement('form');
    dialog.className = 'ask-dialog migration-dialog'; form.method = 'dialog';
    dialog.setAttribute('aria-label', 'Eski kayıtları aktar');
    const el = (tag, props, ...children) => {
      const node = Object.assign(document.createElement(tag), props);
      node.append(...children);
      return node;
    };
    const choices = el('div', { className: 'migration-choices' });
    for (const [value, [label, data]] of Object.entries(sources)) {
      const main = data.designs.main;
      const summary = Object.keys(data.designs).length + ' tasarım · ' +
        (main?.notes?.length || 0) + ' not · ' + (main?.requests?.length || 0) + ' istek';
      choices.append(el('button', { value }, el('b', { textContent: label }), el('small', { textContent: summary })));
    }
    const actions = el('div', { className: 'row' }, el('button', { value: '', textContent: 'Şimdilik aktarma' }));
    form.append(
      el('h2', { textContent: 'Eski kayıtları aktar' }),
      el('p', { textContent: 'Tasarım kaynağını seç. Aktarım eski dosyaları silmez. Tarayıcıdan ' + photos + ' fotoğraf ve ' + models + ' model de aktarılır.' }),
      choices,
      actions,
    );
    dialog.append(form); document.body.append(dialog);
    dialog.onclose = () => { dialog.remove(); resolve(dialog.returnValue); };
    dialog.showModal();
  });
}

export async function offerMigration(id, ask, force = false) {
  const r = await fetch('/api/projects/' + id + '/design');
  if (r.status === 401 && !force) return;
  if (!r.ok) throw new Error('Sunucudaki tasarım okunamadı.');
  const server = await r.json(), key = 'ev-migrated:' + server.scope + ':' + id;
  if (!force && server.migrated && localStorage.getItem(key)) return;
  const browser = snapshot(localStorage, id);
  const [photos, models, response] = await Promise.all([
    legacyPhotos(keys(id).photos), legacyModels(), fetch('projects/' + id + '/design-backup.json'),
  ]);
  if (!response.ok && response.status !== 404) throw new Error('Eski yedek okunamadı.');
  const backup = response.ok ? await response.json() : null;
  const sources = {};
  if (server.index || photos.length || models.length) sources.server = ['Sunucuyu koru ve dosyaları aktar', server];
  if (browser.designs.main) sources.browser = ['Bu tarayıcı', browser];
  if (backup?.designs?.main && (force || !server.migrated)) sources.backup = ['Dosya yedeği', backup];
  if (!sources.browser && !sources.backup && !models.length && !photos.length) {
    if (force) throw new Error('Aktarılacak eski kayıt bulunamadı.');
    return;
  }
  const source = await choose(sources, photos.length, models.length);
  if (!source) return;
  if (source !== 'server' && server.index && !await ask('Sunucudaki tüm tasarımlar seçtiğin kayıtla değiştirilsin mi?', { confirmLabel: 'Değiştir' })) return;
  await transfer(id, r.headers.get('etag'), source, sources[source][1], photos, models);
  try { localStorage.setItem(key, '1'); } catch {}
  return true;
}
