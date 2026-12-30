import { ask } from './dialogs.js';
// Header variant switcher (▾ menu) and the Karşılaştır overlay (before/after slider, side by side).
// api = { store (variants.js), save(), design() -> active JSON, fresh() -> fresh-plan JSON, switchTo(id), capture(ids, viewMode 1|2|3) -> { urls, w, h }, mode() -> the app's current mode, flash(msg) }
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

export function initVariants(api) {
  const { store, flash } = api;
  const box = document.getElementById('variants');
  const btn = el('button', { id: 'varBtn', title: 'Tasarım varyantı: aynı evin farklı tasarımları' });
  const menu = el('div', { id: 'varMenu', hidden: true, role: 'menu' });
  box.append(btn, menu);
  const nameOf = (id) => store.index().list.find((v) => v.id === id)?.name ?? '?';
  const sync = () => { btn.textContent = nameOf(store.active()) + ' ▾'; };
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
    ['Karşılaştır…', () => openCompare()],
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

  // ---------- Karşılaştır ----------
  const ov = document.getElementById('cmp');
  const [selA, selB] = ov.querySelectorAll('select');
  const stage = ov.querySelector('.cmp-stage');
  let mode = 'slide', pos = 0.5, shot = null, view = 1; // view: which app mode (1 plan, 2 3D, 3 walk) the snapshots are taken in
  const draw = () => {
    if (!shot) return;
    const [a, b] = shot.urls, nA = nameOf(shot.ids[0]), nB = nameOf(shot.ids[1]);
    ov.querySelectorAll('.pill:not(#cmpView) button').forEach((x) => x.classList.toggle('on', x.dataset.m === mode));
    ov.querySelectorAll('#cmpView button').forEach((x) => x.classList.toggle('on', +x.dataset.v === view));
    const r = stage.getBoundingClientRect(), ar = shot.w / shot.h;
    if (mode === 'slide') {
      const w = Math.min(r.width, r.height * ar), h = w / ar;
      const wrap = el('div', { className: 'cmp-slide' },
        el('img', { src: b, alt: nB }), el('img', { src: a, alt: nA, className: 'cmp-a' }),
        el('div', { className: 'cmp-bar' }), el('span', { className: 'cmp-lab l', textContent: nA }), el('span', { className: 'cmp-lab r', textContent: nB }));
      Object.assign(wrap.style, { width: w + 'px', height: h + 'px' });
      const setPos = () => { wrap.querySelector('.cmp-a').style.clipPath = `inset(0 ${(1 - pos) * 100}% 0 0)`; wrap.querySelector('.cmp-bar').style.left = pos * 100 + '%'; wrap.setAttribute('aria-valuenow', Math.round(pos * 100)); };
      const move = (e) => { const q = wrap.getBoundingClientRect(); pos = Math.min(1, Math.max(0, (e.clientX - q.left) / q.width)); setPos(); };
      const end = () => (wrap.onpointermove = null);
      Object.assign(wrap, { tabIndex: 0, onpointerup: end, onpointercancel: end, onlostpointercapture: end,
        onpointerdown: (e) => { wrap.setPointerCapture(e.pointerId); move(e); wrap.onpointermove = move; },
        onkeydown: (e) => { const d = { ArrowLeft: -0.05, ArrowDown: -0.05, ArrowRight: 0.05, ArrowUp: 0.05 }[e.key]; if (e.key === 'Home') pos = 0; else if (e.key === 'End') pos = 1; else if (d) pos = Math.min(1, Math.max(0, pos + d)); else return; e.preventDefault(); setPos(); } });
      wrap.setAttribute('role', 'slider'); wrap.setAttribute('aria-label', `${nA} ve ${nB} karşılaştırma ayırıcısı`);
      Object.entries({ 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-orientation': 'horizontal' }).forEach(([k, v]) => wrap.setAttribute(k, v));
      setPos(); stage.replaceChildren(wrap);
      note();
    } else {
      const w = Math.min((r.width - 12) / 2, r.height * ar);
      stage.replaceChildren(...[[a, nA], [b, nB]].map(([src, n]) => el('figure', {}, Object.assign(el('img', { src, alt: n }), { style: `width:${w}px` }), el('figcaption', { textContent: n }))));
      note();
    }
  };
  const note = () => { if (shot?.failed?.length) stage.append(el('p', { className: 'cmp-warn', textContent: 'Yüklenemeyen modeller: ' + shot.failed.join(', ') + ' · görüntü eksik olabilir. Yenile ile tekrar dene.' })); };
  let token = 0; // a result that no longer matches the open overlay is dropped
  const capture = async () => {
    const my = ++token, ids = [selA.value, selB.value];
    shot = null;
    if (ids[0] === ids[1]) { stage.replaceChildren(el('p', { textContent: 'İki farklı varyant seç.' })); return; }
    stage.replaceChildren(el('p', { textContent: 'Görüntüler alınıyor…' }));
    try { const r = await api.capture(ids, view); if (my !== token) return; shot = { ...r, ids }; draw(); }
    catch (err) { console.error(err); if (my === token) stage.replaceChildren(el('p', { textContent: 'Görüntü alınamadı: ' + (err.message || err) })); }
  };
  const closeCmp = () => { token++; ov.hidden = true; };
  function openCompare() {
    const { list, active, prev } = store.index();
    if (list.length < 2) return flash('Karşılaştırmak için önce bir varyant daha oluştur.');
    const opts = () => list.map((v) => el('option', { value: v.id, textContent: v.name }));
    selA.replaceChildren(...opts()); selB.replaceChildren(...opts());
    const i = list.findIndex((v) => v.id === active);
    selA.value = list.some((v) => v.id === prev) ? prev : list[i ? i - 1 : 1].id; // öncesi: the previous variant
    selB.value = active; // sonrası: the active one
    view = api.mode(); ov.hidden = false; shot = null; capture();
  }
  selA.onchange = selB.onchange = capture;
  ov.querySelector('.cmp-refresh').onclick = capture;
  ov.querySelectorAll('.pill:not(#cmpView) button').forEach((x) => (x.onclick = () => { mode = x.dataset.m; draw(); }));
  ov.querySelectorAll('#cmpView button').forEach((x) => (x.onclick = () => { view = +x.dataset.v; capture(); }));
  ov.querySelector('.x').onclick = closeCmp;
  addEventListener('keydown', (e) => { if (e.code === 'Escape' && !ov.hidden) closeCmp(); });
  addEventListener('resize', () => { if (!ov.hidden) draw(); });
}
