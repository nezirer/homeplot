// "Yapı elemanları" sidebar tab: door / window / wall cards that start the Yapı tool's placing modes (click) or add the
// element where it is dropped on a wall in the plan (drag). Geometry and saving stay in structure.js.
export const STRUCT_CARDS = [
  { id: 'D', name: 'İç kapı', dims: { sill: 0, w: 0.9, h: 2.1 } },
  { id: 'E', name: 'Giriş kapısı', dims: { sill: 0, w: 0.95, h: 2.1 } },
  { id: 'W', name: 'Pencere', dims: { sill: 0.9, w: 1.2, h: 1.4 } },
  { id: 'G', name: 'Balkon kapısı', dims: { sill: 0, w: 1.2, h: 2.1 } },
  { id: 'P', name: 'Kapısız geçiş', dims: { sill: 0, w: 1.0, h: 2.1 } },
  { id: 'wall:0.25', name: 'Dış duvar', wall: 0.25 },
  { id: 'wall:0.1', name: 'İç duvar', wall: 0.1 },
];
const cm = (v) => Math.round(v * 100);
export const sizeText = (c) => (c.wall ? `kalınlık ${cm(c.wall)} cm` : `${cm(c.dims.w)} × ${cm(c.dims.h)} cm${c.dims.sill ? ` · parapet ${cm(c.dims.sill)}` : ''}`);

// Plan symbols (constant markup): wall body grey with a gap, then the element's own drawing.
const WALL = '<rect x="0" y="13" width="14" height="6" fill="#8a8f98"/><rect x="34" y="13" width="14" height="6" fill="#8a8f98"/>';
const SYM = {
  D: `${WALL}<path d="M14 16V3M14 3A13 13 0 0 1 27 16" fill="none" stroke="currentColor" stroke-width="1.5"/>`,
  E: `${WALL}<path d="M14 16V3M14 3A20 20 0 0 1 34 16" fill="none" stroke="currentColor" stroke-width="2.5"/>`,
  W: `${WALL}<path d="M14 14.5H34M14 17.5H34M14 16H34" stroke="currentColor" stroke-width="1.2"/><path d="M14 13v6M34 13v6" stroke="currentColor"/>`,
  G: `${WALL}<path d="M14 14.5H34M14 17.5H34" stroke="currentColor" stroke-width="1.2"/><path d="M24 13v6M14 13v6M34 13v6" stroke="currentColor"/>`,
  P: `${WALL}<path d="M14 13v6M34 13v6" stroke="currentColor" stroke-dasharray="2 2"/>`,
  wall: (t) => `<rect x="2" y="${16 - t * 20}" width="44" height="${t * 40}" fill="#8a8f98"/>`,
};

// deps: { $, structure, mode: () => 1|2|3, flash }
export function initStructTab({ $, structure, mode, flash }) {
  const tabs = [...document.querySelectorAll('#sideTabs [role=tab]')];
  const show = (id) => {
    tabs.forEach((t) => { const on = t.dataset.tab === id; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; $('#' + t.getAttribute('aria-controls')).hidden = !on; });
    try { localStorage.setItem('ev-sidetab', id); } catch {}
  };
  tabs.forEach((t, i) => {
    t.onclick = () => show(t.dataset.tab);
    t.onkeydown = (e) => {
      const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (j == null) return;
      e.preventDefault(); const n = tabs[(j + tabs.length) % tabs.length]; show(n.dataset.tab); n.focus();
    };
  });
  let saved = null; try { saved = localStorage.getItem('ev-sidetab'); } catch {}
  show(tabs.some((t) => t.dataset.tab === saved) ? saved : 'cat');

  const structOn = () => document.querySelector('#tools [data-tool=struct]').click(); // Yapı on = plan mode too
  const start = (c) => {
    structOn();
    if (c.wall) structure.drawWalls(c.wall); else structure.place(c.id, c.dims);
    flash(c.wall ? 'Duvar çiz: başlangıca tıkla · Esc bitir' : `Duvara tıkla: ${c.name.toLocaleLowerCase('tr')} oraya eklenir · Esc vazgeç`);
  };
  let dragged = null;
  const grid = $('#structCards');
  for (const c of STRUCT_CARDS) {
    const b = document.createElement('button');
    b.className = 'card'; b.draggable = true; b.type = 'button';
    b.innerHTML = `<svg viewBox="0 0 48 32" aria-hidden="true">${c.wall ? SYM.wall(c.wall) : SYM[c.id]}</svg><b></b><span></span>`;
    b.querySelector('b').textContent = c.name; b.querySelector('span').textContent = sizeText(c);
    b.onclick = () => start(c);
    b.ondragstart = (e) => { dragged = c; e.dataTransfer.setData('text/plain', c.id); e.dataTransfer.effectAllowed = 'copy'; };
    b.ondragend = () => { dragged = null; };
    grid.append(b);
  }
  const view = $('#view');
  view.addEventListener('dragover', (e) => { if (dragged) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  view.addEventListener('drop', (e) => {
    const c = dragged; if (!c) return;
    e.preventDefault(); dragged = null;
    if (c.wall || mode() !== 1) { start(c); if (!c.wall) flash('Yapı elemanı plana eklenir: plan açıldı, duvara tıkla · Esc vazgeç'); return; }
    structOn();
    structure.dropAt(c.id, c.dims, e);
  });
}
