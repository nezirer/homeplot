import { ask } from './dialogs.js';
import { initCompare } from './compare.js';
// Header variant switcher (▾ menu) and its Karşılaştır button (compare.js).
// api = { store (variants.js), save(), design() -> active JSON, fresh() -> fresh-plan JSON, switchTo(id), compare (app.js compareHost), flash(msg) }
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

export function initVariants(api) {
  const { store, flash } = api;
  const box = document.getElementById('variants');
  const btn = el('button', { id: 'varBtn', title: 'Tasarım varyantı: aynı evin farklı tasarımları' });
  const menu = el('div', { id: 'varMenu', hidden: true, role: 'menu' });
  const cmpBtn = el('button', { id: 'cmpBtn', className: 'ib', title: 'Tasarımları karşılaştır', ariaLabel: 'Tasarımları karşılaştır', hidden: true });
  const NS = 'http://www.w3.org/2000/svg', icon = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) icon.setAttribute(k, v);
  path.setAttribute('d', 'M4 5h16v14H4z M12 2v20 M7 12h2 M15 12h2');
  icon.append(path);
  cmpBtn.append(icon, el('span', { className: 'lbl', textContent: 'Karşılaştır' }));
  box.append(btn, cmpBtn, menu);
  const nameOf = (id) => store.index().list.find((v) => v.id === id)?.name ?? '?';
  const sync = () => { btn.textContent = nameOf(store.active()) + ' ▾'; cmpBtn.hidden = store.index().list.length < 2; };
  const close = () => (menu.hidden = true);
  const nextName = () => { const n = store.index().list.map((v) => v.name); let i = n.length + 1; while (n.includes('Tasarım ' + i)) i++; return 'Tasarım ' + i; };
  const guard = (fn) => async () => { close(); try { await fn(); } catch (err) { console.error(err); flash('Varyant kaydedilemedi: ' + (err.message || err)); } };

  const make = async (json) => {
    const name = (await ask('Yeni varyantın adı', { value: nextName() }))?.trim();
    if (!name) return;
    api.save();
    const id = store.create(name, json());
    api.switchTo(id); sync();
    flash(`"${name}" açıldı. Geri al geçmişi temizlendi; notlar ve istekler tüm varyantlarda ortak.`);
  };
  const actions = [
    ['Yeni varyant (kopya)', () => make(api.design)],
    ['Yeni varyant (boş başlangıç planı)', () => make(api.fresh)],
    ['Yeniden adlandır', async () => {
      const id = store.active(), name = (await ask('Varyantın yeni adı', { value: nameOf(id) }))?.trim();
      if (name) { api.save(); store.rename(id, name); sync(); }
    }],
    ['Sil', async () => {
      const id = store.active(), name = nameOf(id);
      if (store.index().list.length < 2) return flash('Son varyant silinemez.');
      if (!await ask(`"${name}" varyantı silinsin mi? Bu geri alınamaz. Notlar ve istekler korunur.`)) return;
      api.save(); store.remove(id); api.switchTo(null, false); sync(); // no save after remove: it would write the deleted design over the new active one
      flash(`"${name}" silindi, "${nameOf(store.active())}" açıldı. Geri al geçmişi temizlendi.`);
    }],
    ['Karşılaştır…', () => compare.open()],
  ];
  const render = () => {
    const { list, active } = store.index();
    menu.replaceChildren(
      ...list.map((v) => el('button', { textContent: (v.id === active ? '✓ ' : ' ') + v.name, className: 'var-item', onclick: guard(() => {
        if (v.id === store.active()) return;
        api.switchTo(v.id); sync();
        flash(`"${v.name}" açıldı. Geri al geçmişi temizlendi.`);
      }) })),
      el('hr'),
      ...actions.map(([t, fn]) => el('button', { textContent: t, onclick: guard(fn), disabled: t === 'Sil' && list.length < 2 })),
    );
  };
  // Keep the menu inside the viewport: shift left from its anchor only as far as needed.
  const fit = () => {
    menu.style.left = '0px';
    const b = box.getBoundingClientRect(), w = menu.offsetWidth, vw = document.documentElement.clientWidth;
    menu.style.left = Math.min(0, Math.max(8 - b.left, vw - 8 - w - b.left)) + 'px';
  };
  btn.onclick = (e) => { e.stopPropagation(); if (menu.hidden) { render(); menu.hidden = false; fit(); } else close(); };
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); e.stopPropagation(); close(); btn.focus(); } });
  addEventListener('resize', () => { if (!menu.hidden) fit(); });
  addEventListener('pointerdown', (e) => { if (!box.contains(e.target)) close(); });
  sync();

  const compare = initCompare(store, { host: api.compare, flash, copy: guard(() => make(api.design)),
    switchTo: (id) => guard(() => { api.switchTo(id); sync(); })() });
  cmpBtn.onclick = () => { close(); compare.open(); };
}
