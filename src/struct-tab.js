// "Yapı elemanları" sidebar panel (its own left-edge tab, opened by app.js like the catalog): door / window / wall / room
// cards grouped by kind. A click starts the Yapı tool's placing / drawing mode; an opening card dropped on a wall in the
// plan adds it there. `style` is the opening's optional appearance (opening-style.js). Geometry and saving stay in structure.js.
export const STRUCT_GROUPS = [
  { name: 'Duvarlar', cards: [
    { id: 'wall:0.25', name: 'Dış duvar', wall: 0.25 },
    { id: 'wall:0.2', name: 'Taşıyıcı duvar', wall: 0.2 },
    { id: 'wall:0.135', name: 'Tuğla duvar', wall: 0.135 },
    { id: 'wall:0.1', name: 'İç duvar', wall: 0.1 },
    { id: 'wall:0.075', name: 'Alçıpan bölme', wall: 0.075 },
  ] },
  { name: 'Odalar', cards: [
    { id: 'room', name: 'Oda çiz', note: 'köşelere tıkla', room: 'draw' },
    { id: 'rooms', name: 'Odaları duvarlardan oluştur', note: 'eksik odaları ekler', room: 'fill' },
  ] },
  { name: 'Kapılar', cards: [
    { id: 'D', name: 'İç kapı', dims: { sill: 0, w: 0.9, h: 2.1 } },
    { id: 'D', key: 'D80', name: 'Banyo kapısı', dims: { sill: 0, w: 0.8, h: 2.1 } },
    { id: 'E', name: 'Giriş kapısı', dims: { sill: 0, w: 0.95, h: 2.1 } },
    { id: 'D', key: 'Dglazed', name: 'Camlı kapı', dims: { sill: 0, w: 0.9, h: 2.1, style: { door: 'glazed' } } },
    { id: 'D', key: 'Ddouble', name: 'Çift kanatlı kapı', dims: { sill: 0, w: 1.4, h: 2.1, style: { door: 'double' } } },
    { id: 'D', key: 'Dsliding', name: 'Sürgülü kapı', dims: { sill: 0, w: 0.9, h: 2.1, style: { door: 'sliding' } } },
    { id: 'D', key: 'Dpocket', name: 'Cep sürgülü kapı', dims: { sill: 0, w: 0.9, h: 2.1, style: { door: 'pocket' } } },
    { id: 'D', key: 'Dbarn', name: 'Ahır kapısı', dims: { sill: 0, w: 1.0, h: 2.1, style: { door: 'barn' } } },
  ] },
  { name: 'Pencereler', cards: [
    { id: 'W', name: 'Pencere', dims: { sill: 0.9, w: 1.2, h: 1.4 } },
    { id: 'W', key: 'Wwide', name: 'Geniş pencere', dims: { sill: 0.9, w: 1.8, h: 1.4, style: { window: 'multi' } } },
    { id: 'W', key: 'Wkitchen', name: 'Mutfak penceresi', dims: { sill: 1.1, w: 1.0, h: 1.0, style: { window: 'tilt' } } },
    { id: 'W', key: 'Wbath', name: 'Banyo penceresi', dims: { sill: 1.5, w: 0.6, h: 0.6, style: { window: 'tilt', glass: 'frosted' } } },
    { id: 'W', key: 'Wfixed', name: 'Sabit pencere', dims: { sill: 0.9, w: 1.2, h: 1.4, style: { window: 'fixed' } } },
    { id: 'W', key: 'Wsliding', name: 'Sürgülü pencere', dims: { sill: 0.9, w: 1.6, h: 1.4, style: { window: 'sliding' } } },
  ] },
  { name: 'Balkon ve geçişler', cards: [
    { id: 'G', name: 'Balkon kapısı', dims: { sill: 0, w: 1.2, h: 2.1 } },
    { id: 'G', key: 'Gsliding', name: 'Sürgülü balkon kapısı', dims: { sill: 0, w: 2.4, h: 2.1, style: { window: 'sliding' } } },
    { id: 'P', name: 'Kapısız geçiş', dims: { sill: 0, w: 1.0, h: 2.1 } },
    { id: 'P', key: 'Pwide', name: 'Geniş geçiş', dims: { sill: 0, w: 1.8, h: 2.1 } },
  ] },
];
// Order = what people do first: walls, rooms, then what goes in them.
export const STRUCT_CARDS = STRUCT_GROUPS.flatMap((g) => g.cards);
const cm = (v) => String(Math.round(v * 1000) / 10).replace('.', ','); // Turkish decimal comma
export const sizeText = (c) => c.note || (c.wall ? `kalınlık ${cm(c.wall)} cm` : `${cm(c.dims.w)} × ${cm(c.dims.h)} cm${c.dims.sill ? ` · parapet ${cm(c.dims.sill)}` : ''}`);

// Plan symbols (constant markup): wall body grey with a gap of the card's width (relative), then the element's own drawing.
const G = '#8a8f98';
const wallGap = (a, b) => `<rect x="0" y="13" width="${a}" height="6" fill="${G}"/><rect x="${b}" y="13" width="${48 - b}" height="6" fill="${G}"/>`;
const jambs = (a, b, dash = '') => `<path d="M${a} 13v6M${b} 13v6" stroke="currentColor"${dash}/>`;
const line = (d, w = 1.2) => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${w}"/>`;
const swing = (a, r, w = 1.5) => line(`M${a} 16V${16 - r}M${a} ${16 - r}A${r} ${r} 0 0 1 ${a + r} 16`, w);
function symbol(c) {
  if (c.wall) return `<rect x="2" y="${16 - c.wall * 20}" width="44" height="${c.wall * 40}" fill="${G}"/>`;
  if (c.room === 'draw') return '<path d="M8 26V8h20v8h12v10z" fill="#e8e3d6" stroke="currentColor" stroke-dasharray="2 1.5"/><circle cx="8" cy="8" r="1.6" fill="currentColor"/><circle cx="28" cy="8" r="1.6" fill="currentColor"/><circle cx="40" cy="16" r="1.6" fill="currentColor"/>';
  if (c.room === 'fill') return `<path d="M6 6h36v20H6zM24 6v20" fill="none" stroke="${G}" stroke-width="2.5"/><path d="M8 8h14v16H8z" fill="#e8e3d6"/><path d="M26 8h14v16H26z" fill="#d9e6d3"/>`;
  const w = Math.min(36, Math.max(12, c.dims.w * (c.id === 'D' || c.id === 'E' ? 16 : 20))) /* door arcs fit 32 px */, a = Math.round(24 - w / 2), b = 48 - a, s = c.dims.style || {};
  const k = s.door || s.window || 'default', base = wallGap(a, b);
  if (c.id === 'P') return base + jambs(a, b, ' stroke-dasharray="2 2"');
  if (c.id === 'W' || c.id === 'G') {
    if (k === 'sliding') return base + jambs(a, b) + line(`M${a} 14.5H${b - 6}M${a + 6} 17.5H${b}`);
    if (k === 'fixed') return base + jambs(a, b) + line(`M${a} 16H${b}`, 2);
    const mid = c.id === 'G' || k === 'multi' ? line(`M24 13v6`, 1) : '';
    const glass = s.glass === 'frosted' ? `<rect x="${a}" y="14.5" width="${b - a}" height="3" fill="#c9d3dc"/>` : '';
    return base + glass + jambs(a, b) + line(c.id === 'G' ? `M${a} 14.5H${b}M${a} 17.5H${b}` : `M${a} 14.5H${b}M${a} 17.5H${b}M${a} 16H${b}`) + mid;
  }
  if (k === 'sliding') return base + line(`M${a} 11H${b}`, 2) + line(`M${a - 4} 9H${b - 4}`, 0.8);
  if (k === 'pocket') return base + line(`M${a - 10} 16H${a + 2}`, 2) + `<path d="M${a - 10} 13v6" stroke="currentColor" stroke-dasharray="1.5 1.5"/>`;
  if (k === 'barn') return base + line(`M${a - 3} 10H${b - 3}`, 2.2) + line(`M${a - 4} 8H${b + 4}`, 0.8);
  if (k === 'double') { const r = (b - a) / 2; return base + swing(a, r) + line(`M${b} 16V${16 - r}M${b} ${16 - r}A${r} ${r} 0 0 0 ${b - r} 16`, 1.5); }
  const r = b - a, door = swing(a, r, c.id === 'E' ? 2.5 : 1.5);
  return base + door + (k === 'glazed' ? line(`M${a + 1.2} ${16 - r * 0.8}V${16 - r * 0.25}`, 0.8) : '');
}

// deps: { $, structure, mode: () => 1|2|3, flash }
export function initStructTab({ $, structure, mode, flash }) {
  let active = null; // card whose placing / drawing mode runs (cleared by structure.onBusy when it ends)
  const structOn = () => document.querySelector('#tools [data-tool=struct]').click(); // Yapı on = plan mode too
  const start = (c) => {
    structOn(); setActive(null);
    if (c.room === 'draw') { structure.drawRoom(); setActive(c); flash('Oda çiz: köşelere tıkla, ilk köşeye tıklayınca biter · Esc vazgeç'); return; }
    if (c.room === 'fill') { structure.roomsFromWalls(); return; }
    if (c.wall) structure.drawWalls(c.wall); else structure.place(c.id, c.dims);
    setActive(c); // after the mode starts: ending the previous mode on the way clears the highlight
    flash(c.wall ? 'Duvar çiz: başlangıca tıkla · Esc bitir' : `Duvara tıkla: ${c.name.toLocaleLowerCase('tr')} oraya eklenir · Esc vazgeç`);
  };
  const btns = new Map();
  const setActive = (c) => { active = c; for (const [k, b] of btns) { b.classList.toggle('on', k === c); b.setAttribute('aria-pressed', k === c); } };
  structure.onBusy((busy) => { if (!busy && active) setActive(null); });
  let dragged = null;
  const root = $('#structCards');
  for (const g of STRUCT_GROUPS) {
    const box = Object.assign(document.createElement('details'), { open: true, className: 'sgroup' });
    box.append(Object.assign(document.createElement('summary'), { textContent: `${g.name} (${g.cards.length})` }));
    const grid = Object.assign(document.createElement('div'), { className: 'cat-grid' });
    for (const c of g.cards) {
      const b = document.createElement('button');
      b.className = 'card'; b.type = 'button'; b.draggable = !c.room; b.setAttribute('aria-pressed', 'false'); btns.set(c, b);
      b.title = c.room ? c.name : c.wall ? `${c.name}: tıkla, sonra planda çiz` : `${c.name}: tıkla ve duvara yerleştir, ya da duvara sürükle`;
      b.innerHTML = `<svg viewBox="0 0 48 32" aria-hidden="true">${symbol(c)}</svg><b></b><span></span>`;
      b.querySelector('b').textContent = c.name; b.querySelector('span').textContent = sizeText(c);
      b.onclick = () => start(c);
      b.ondragstart = (e) => { dragged = c; e.dataTransfer.setData('text/plain', c.key || c.id); e.dataTransfer.effectAllowed = 'copy'; };
      b.ondragend = () => { dragged = null; };
      grid.append(b);
    }
    box.append(grid); root.append(box);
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
