// Guided tour: a ring around real UI plus a small popover (Geri / İleri / Bitir). Never touches the design:
// the only write is the preference `ev-tour-done`. Static Turkish text, built with textContent.
export const STEPS = [
  { sel: 'nav.tabs', title: 'Üç görünüm', text: 'Plan (1) düzeni çizdirir, 3D Dekor (2) evi maket gibi gösterir, Gez (3) içinde yürütür. Aralarında 1, 2, 3 tuşlarıyla geçersin.' },
  { sel: '#sideToggle', title: 'Katalog', text: 'Eşyaları buradan seç. Karta tıklarsan eşya uygun bir boşluğa gelir, planın üstüne sürüklersen istediğin yere bırakırsın.' },
  { sel: '#structToggle', title: 'Duvar, kapı ve pencere', text: 'Elemanlar’dan duvar, kapı ve pencere kartlarını al. Sağdaki Yapı aracıyla duvarları sürükleyip kalınlığını değiştirebilirsin.' },
  { sel: '#selPanel', title: 'Seçili eşya', text: 'Bir eşyaya tıklayınca bu panel açılır: ölçü, renk, döndürme ve kilit burada.' },
  { sel: '#listBtn', title: 'Alışveriş listesi', text: 'Yerleştirdiğin ürünler marka, fiyat ve bağlantıyla burada listelenir. CSV olarak indirir ya da yazdırırsın.' },
  { sel: '#viewBR', title: 'Görüntü ve render', text: 'Kamera düğmesi anlık görüntü alır veya gerçekçi bir render üretir.' },
  { sel: '#setBtn', title: 'Ayarlar', text: 'Izgara, gölge, kalite ve yapay zekâ gibi tercihleri buradan değiştirirsin.' },
  { sel: '#helpBtn', title: 'Yardım', text: 'Ayrıntılar için Yardım’ı aç. Bu turu oradan istediğin zaman yeniden başlatabilirsin.' },
];

// shortcut: a step is skipped when its target is not on screen right now; it is not scrolled into view, upgrade if panels ever need it.
export const visibleSteps = (steps, isShown) => steps.filter((s) => isShown(s.sel));

const KEY = 'ev-tour-done';
const store = (() => { try { return localStorage; } catch { return null; } })();
const done = () => { try { store?.setItem(KEY, '1'); } catch {} };
const shown = (sel) => { const e = document.querySelector(sel); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[hidden]'); };
const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

let ring, pop, steps, i, prevFocus;

function place() {
  const t = document.querySelector(steps[i].sel), r = t.getBoundingClientRect(), pad = 4;
  Object.assign(ring.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + 2 * pad + 'px', height: r.height + 2 * pad + 'px' });
  const phone = matchMedia('(max-width: 760px)').matches;
  pop.classList.toggle('sheet', phone);
  pop.style.left = pop.style.top = pop.style.bottom = '';
  if (phone) { if (r.top + r.height / 2 > innerHeight / 2) pop.style.top = '8px'; else pop.style.bottom = '8px'; return; }
  const w = pop.offsetWidth, h = pop.offsetHeight;
  let x = Math.min(Math.max(8, r.left), innerWidth - w - 8), y = r.bottom + 12;
  if (y + h > innerHeight - 8) { y = r.top - h - 12; if (y < 8) { y = 8; x = r.right + 12 + w < innerWidth ? r.right + 12 : Math.max(8, r.left - w - 12); } }
  pop.style.left = x + 'px'; pop.style.top = y + 'px';
}

function show() {
  const s = steps[i];
  pop.querySelector('h2').textContent = s.title;
  pop.querySelector('p').textContent = s.text;
  pop.querySelector('.n').textContent = `${i + 1} / ${steps.length}`;
  pop.querySelector('.back').disabled = i === 0;
  const last = i === steps.length - 1;
  pop.querySelector('.next').textContent = last ? 'Bitir' : 'İleri';
  place();
  pop.querySelector('.next').focus();
}

function end() {
  removeEventListener('keydown', onKey, true); removeEventListener('resize', place);
  ring?.remove(); pop?.remove(); ring = pop = null; done();
  prevFocus?.isConnected && prevFocus.focus?.();
}
const go = (d) => { i += d; if (i >= steps.length) end(); else show(); };
function onKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); end(); }
  else if (e.key === 'Tab') { // keep focus inside the popover
    const b = [...pop.querySelectorAll('button:not(:disabled)')], k = b.indexOf(document.activeElement);
    if (k < 0 || (e.shiftKey ? k === 0 : k === b.length - 1)) { e.preventDefault(); b[e.shiftKey ? b.length - 1 : 0].focus(); }
  } else if (!e.target.closest?.('button') || e.key.length === 1) e.stopImmediatePropagation(); // app shortcuts stay quiet during the tour
}

export function startTour() {
  if (ring) return;
  document.querySelector('#tourPrompt')?.remove();
  steps = visibleSteps(STEPS, shown); i = 0;
  if (!steps.length) return;
  prevFocus = document.activeElement;
  ring = el('div', { id: 'tourRing' });
  const btn = (cls, text, onclick) => el('button', { type: 'button', className: cls, textContent: text, onclick });
  pop = el('div', { id: 'tourPop', role: 'dialog' }, el('h2', { id: 'tourTitle' }), el('p'),
    el('div', { className: 'row' }, el('span', { className: 'n', ariaLive: 'polite' }), btn('back', 'Geri', () => go(-1)), btn('next on', 'İleri', () => go(1)), btn('skip', 'Kapat', end)));
  pop.setAttribute('aria-labelledby', 'tourTitle');
  document.body.append(ring, pop);
  addEventListener('keydown', onKey, true); addEventListener('resize', place);
  show();
}

// Offered once per browser: a centred welcome window. Both buttons and Esc count as an answer.
export function offerTour() {
  if (!store || store.getItem(KEY)) return;
  setTimeout(() => {
    if (store.getItem(KEY) || document.querySelector('dialog[open]') || document.querySelector('#tourPop')) return;
    const close = () => { done(); p.remove(); };
    const p = el('dialog', { id: 'tourPrompt', oncancel: close, onkeydown: (e) => e.stopPropagation() }, // app shortcuts stay quiet
      el('img', { src: 'assets/help/gorunumler.webp', width: 640, height: 488, alt: '' }),
      el('div', { className: 'body' },
        el('h2', { id: 'tourPromptTitle', textContent: 'Homeplot’a hoş geldin' }),
        el('p', { textContent: 'Evini planla, 3D gör, içinde gez. 1 dakikalık kısa turla başla.' }),
        el('div', { className: 'row' },
          el('button', { type: 'button', className: 'on', textContent: 'Turu başlat', autofocus: true, onclick: startTour }),
          el('button', { type: 'button', textContent: 'Şimdi değil', onclick: close }))));
    p.setAttribute('aria-labelledby', 'tourPromptTitle');
    document.body.append(p);
    p.showModal();
  }, 1500);
}
