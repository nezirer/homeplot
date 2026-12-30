import { offerMigration } from './storage-migration.js';

export function initStorageSettings(id, ask) {
  const $ = (selector) => document.querySelector(selector);
  const list = $('#backupList'), message = $('#backupMessage'), restore = $('#restoreBackup');
  const buttons = [...document.querySelectorAll('#setp-storage button')];
  async function run(action, { allowDirty = false } = {}) {
    if (!allowDirty && (window.evSaving || window.evUnsaved || window.evHold || window.evPlanConflict)) {
      message.textContent = 'Önce bekleyen değişiklikleri kaydet.'; return;
    }
    buttons.forEach((button) => { button.disabled = true; });
    message.textContent = 'İşlem sürüyor…';
    try { message.textContent = await action(); }
    catch (err) { message.textContent = err.message; }
    finally {
      buttons.forEach((button) => { button.disabled = false; });
      restore.disabled = !list.value;
    }
  }
  async function request(path, options) {
    const r = await fetch('/api/storage/' + path, options);
    if (!r.ok) throw new Error(r.status === 507 ? 'Diskte yeterli alan yok.' : 'Yedek işlemi başarısız. Dosyaları ve disk alanını kontrol et. HTTP ' + r.status);
    return r.json();
  }
  async function refresh() {
    const names = await request('backup');
    const kinds = { manual: 'Manuel', safety: 'Güvenlik', daily: 'Günlük' };
    list.replaceChildren(...names.map((name) => {
      const [kind, d, t] = name.split('-');
      return new Option(kinds[kind] + ' · ' + d.slice(6) + '.' + d.slice(4, 6) + '.' + d.slice(0, 4) + ' ' +
        t.slice(0, 2) + ':' + t.slice(2, 4) + ':' + t.slice(4, 6), name);
    }));
    return names.length ? '' : 'Henüz yedek yok.';
  }
  $('#makeBackup').onclick = () => run(async () => {
    const { name } = await request('backup', { method: 'POST' });
    await refresh(); list.value = name;
    return 'Yedek oluşturuldu.';
  });
  restore.onclick = () => run(async () => {
    const name = list.value;
    if (!name || !await ask('Tüm projeler seçilen tarihe dönecek. Sonradan eklenen projeler yalnızca güvenlik yedeğinde kalacak. Diğer sekmeleri kapattıktan sonra devam et.', { confirmLabel: 'Geri yükle' })) return '';
    await request('restore', { method: 'POST', body: JSON.stringify({ name }) });
    location.assign('?projeler');
    return 'Geri yüklendi.';
  }, { allowDirty: true });
  $('#retryMigration').hidden = !id;
  $('#retryMigration').onclick = () => run(async () => {
    if (await offerMigration(id, ask, true)) location.reload();
    return '';
  });
  const update = () => { if (!$('#setModal').hidden && !$('#setp-storage').hidden) run(refresh, { allowDirty: true }); };
  const observer = new MutationObserver(update);
  for (const node of [$('#setModal'), $('#setp-storage')]) observer.observe(node, { attributes: true, attributeFilter: ['hidden'] });
}
