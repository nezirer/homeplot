// Yapı tool (plan view): drag walls (items standing against them follow) and doors/windows, change wall thickness,
// draw a new wall, delete a wall or an opening. Edits go live into the
// scene (deps.rebuild) and are written back to projects/<id>/plan.json a moment after each change.
// Geometry is pure and tested: structure-geo.js. Plan snapshots participate in the editor’s chronological undo and redo.
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { ask, overlayOpen } from './dialogs.js';
import { shiftDefaults, createsOpeningConflict, local, setThickness, moveOpening, pick, frame, clone, hostWall, itemsOnWall, deleteWall, addWall, snapToWall,
  moveWalls, collinearChain, splitRooms, roomAt, addOpening, setOpening, wallUnder } from './structure-geo.js';
import { pendingKey, planHash, readPending, resolvePending, cleanName } from './projects.js';
import { roomsAfterDraw, addMissingRooms, addManualRoom } from './rooms-geo.js';
import * as D from './structure-draw.js';
import { electricalThicknessMoves, fittingChanges, eligibleElectrical, hostedElectrical, fittingsByVariant, blockedText } from './electrical.js';
import { DOOR_STYLES, WINDOW_STYLES, COLOURS, GLASS, HANDLES, HINGES, SWINGS } from './opening-style.js';
import { retryDelay, planProblem } from './save-status.js';

let A; // deps from app.js
const G = new THREE.Group(), panel = document.querySelector('#structPanel');
const mat = (color, opacity) => new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthTest: false, depthWrite: false });
const SEL = mat('#2d7ff9', 0.55), HOV = mat('#ffb020', 0.45), CHAIN = mat('#2d7ff9', 0.3);
const KIND = { D: 'Kapı', W: 'Pencere', G: 'Balkon kapısı', E: 'Giriş kapısı', P: 'Geçit' };
let sel = null, hov = null, drag = null, saveTimer = null;
let drawing = null; // Duvar çiz: structure-draw.js newDrawing() = { a, b, start, n, t, typed, outline }
let placing = null; // Kapı / Pencere ekle: { kind, dims, at: { o, wall } preview under the cursor or null }
let roomDraw = null; // manually traced room: { points, cursor }
const undoS = [], redoS = []; // entries { p: plan JSON, items: [[uid, dx, dz]] moved along with that edit }
export const undoOrder = () => undoS.at(-1)?.order ?? 0;
export const redoOrder = () => redoS.at(-1)?.order ?? Infinity;
export const clearRedo = () => { redoS.length = 0; };
function record(entry) {
  undoS.push({ ...entry, order: A.recordEdit() });
  clearRedo();
}

// defaultItems ride along so a moved wall also moves the starting furniture (Sıfırla, new variants) and undo restores it
const plan = () => ({ faceWalls: A.PLAN.faceWalls, openings: A.PLAN.openings, rooms: A.PLAN.rooms, defaultItems: A.PLAN.defaultItems });
const snap = () => JSON.stringify(plan());

function box(group, cx, cy, len, thick, ang, m) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(len, 0.02, thick), m);
  b.position.set(cx, A.WALL_H + 0.1, -cy); b.rotation.y = ang; b.renderOrder = 1000; group.add(b);
}
function mark(group, s, m) {
  if (!s) return;
  if (s.room != null) return markRoom(group, s.room, m);
  if (s.wall != null) {
    const w = A.WALLS[s.wall]; if (!w) return;
    const f = frame(w); box(group, (w[0] + w[2]) / 2, (w[1] + w[3]) / 2, f.L, f.t, Math.atan2(f.uy, f.ux), m);
  } else {
    const o = A.OPENINGS[s.opening], wi = o && hostWall(plan(), o); if (!o || wi < 0) return;
    markOpening(group, o, wi, m);
  }
}
function markOpening(group, o, wi, m) { const f = frame(A.PLAN.faceWalls[wi]); box(group, o[1], o[2], o[4], f.t + 0.1, Math.atan2(f.uy, f.ux), m); }
function draw() {
  A.editDoor(A.active() && sel?.opening != null ? A.OPENINGS[sel.opening] : null);
  G.traverse((o) => { o.geometry?.dispose(); o.element?.remove(); }); G.clear();
  if (!A.active()) return;
  if (roomDraw) {
    const pts = roomDraw.points, all = roomDraw.cursor ? [...pts, roomDraw.cursor] : pts;
    for (let i = 1; i < all.length; i++) {
      const [x, y] = all[i - 1], [x2, y2] = all[i], L = Math.hypot(x2 - x, y2 - y);
      if (L > 0.01) box(G, (x + x2) / 2, (y + y2) / 2, L, 0.06, Math.atan2(y2 - y, x2 - x), SEL);
    }
    if (pts.length) box(G, pts[0][0], pts[0][1], 0.2, 0.2, Math.PI / 4, CHAIN);
    return;
  }
  if (placing) { if (placing.at) markOpening(G, placing.at.o, placing.at.wall, SEL); return; }
  if (drawing) {
    const { a } = drawing, b = D.target(drawing);
    if (a && b) { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L > 0.01) box(G, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, L, drawing.t, Math.atan2(b[1] - a[1], b[0] - a[0]), SEL); }
    if (drawing.start && drawing.n >= 2) box(G, drawing.start[0], drawing.start[1], 0.3, 0.3, Math.PI / 4, CHAIN); // click here to close
    if (b) box(G, b[0], b[1], 0.14, 0.14, 0, HOV);
    return;
  }
  if (hov && JSON.stringify(hov) !== JSON.stringify(sel)) mark(G, hov, HOV);
  for (const wi of chainOf(sel).slice(1)) mark(G, { wall: wi }, CHAIN); // collinear walls that move along
  mark(G, sel, SEL);
  if (sel?.opening != null && matchMedia('(min-width: 761px)').matches) {
    const opening = A.OPENINGS[sel.opening], wi = opening && hostWall(plan(), opening);
    if (wi >= 0) {
      const f = frame(A.PLAN.faceWalls[wi]);
      for (const [a, text] of [[0, 'A'], [f.L, 'B']]) {
        const element = Object.assign(document.createElement('span'), { textContent: text, className: 'dim-label sel' });
        const label = new CSS2DObject(element);
        label.position.set(f.x1 + f.ux * a + f.nx * f.t / 2, A.WALL_H + 0.1, -(f.y1 + f.uy * a + f.ny * f.t / 2));
        G.add(label);
      }
    }
  }
}

function markRoom(group, ri, m) { // outline of a room polygon
  const pts = A.PLAN.rooms[ri]?.[2]; if (!pts) return;
  for (let i = 0; i < pts.length; i += 2) {
    const j = (i + 2) % pts.length, x1 = pts[i], y1 = pts[i + 1], x2 = pts[j], y2 = pts[j + 1], L = Math.hypot(x2 - x1, y2 - y1);
    if (L > 0.01) box(group, (x1 + x2) / 2, (y1 + y2) / 2, L, 0.06, Math.atan2(y2 - y1, x2 - x1), m);
  }
}
// Walls a drag of the selected wall moves: its collinear chain (Shift at pointer down = this wall only).
function chainOf(s) { return s?.wall == null ? [] : drag?.walls || collinearChain(plan(), s.wall); }
function roomPanel() { // selected room: rename it
  const r = A.PLAN.rooms[sel.room];
  panel.insertAdjacentHTML('beforeend', '<label>Oda <input type="text" maxlength="40" data-a="rname"></label>');
  const inp = panel.querySelector('[data-a=rname]');
  inp.value = r[0]; inp.style.width = '140px';
  const floor = A.floors(sel.room);
  const floorLabel = Object.assign(document.createElement('label'), { textContent: 'Zemin ' });
  const floorSelect = document.createElement('select');
  for (const name of floor.names) floorSelect.add(new Option(name, name));
  floorSelect.value = floor.current?.name ?? floor.current;
  floorSelect.onchange = () => A.setRoomFloor(sel.room, floorSelect.value);
  floorLabel.append(floorSelect);
  panel.append(floorLabel);
  if (matchMedia('(min-width: 761px)').matches) {
    const colour = Object.assign(document.createElement('input'), { type: 'color', value: A.roomColour(sel.room), ariaLabel: 'Oda duvar rengi' });
    const apply = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Oda duvarlarını boya',
      onclick: () => A.paintRoom(sel.room, colour.value) });
    panel.append(colour, apply);
  }
  inp.onchange = () => { const v = cleanName(inp.value); if (v && v !== r[0]) { const p = clone(plan()); p.rooms[sel.room][0] = v; commit(p); } else inp.value = r[0]; };
}

// Existing electrical items use geometric attachment; preserve them across structure edits.
function electricalOn(wi, source = plan(), all = A.electricalPolys()) { if (!all) return null;
  return { active: hostedElectrical(source, wi, all.active), inactive: hostedElectrical(source, wi, [...all.inactive, ...all.defaults]), polys: all.active };
}
function wallBlocked(wi, all) { const g = all && fittingsByVariant(plan(), wi, all, A.variantNames()); if (g?.length) A.flash(blockedText(g)); else electricalBlocked(); }
function electricalBlocked() { A.flash('Bu duvardaki elektrik elemanlarını önce başka bir duvara taşıyın'); }
function carryMetadata(ids, source, all) {
  return A.carryMetadata(ids).map((m) => {
    if (!m.electrical) return m;
    const poly = all.active.find((p) => p.uid === m.uid);
    return { ...m, host: poly ? source.faceWalls.findIndex((_, wi) => hostedElectrical(source, wi, [poly]).length) : -1 };
  });
}
function checkFittings(before, next, all) {
  const moves = all && fittingChanges(before, next, [...all.active, ...all.inactive, ...all.defaults]);
  if (!moves) A.flash('Bu işlem bir elektrik elemanını duvardan ayırıyor veya açıklıkla çakıştırıyor. Diğer tasarımları da kontrol et.');
  return moves;
}
function saveFittings(all, moves) {
  try { A.shiftInactive(all.snapshot, moves); return true; }
  catch { A.flash('Varyantlar güncellenemedi. İşlem iptal edildi. Kayıt alanını kontrol edip projeyi yeniden aç.'); return false; }
}
function changeThickness(wi, t) {
  const before = plan(), all = A.electricalPolys(), next = setThickness(before, wi, t);
  if (createsOpeningConflict(before, next)) { A.flash('Bu kalınlık bir kapı veya pencere açıklığını kesiyor.'); showPanel(); return; }
  const moves = checkFittings(before, next, all);
  if (!moves || !saveFittings(all, moves)) { showPanel(); return; }
  for (const { variant, uid, dx, dz } of moves) if (variant === null) next.defaultItems = shiftDefaults(next.defaultItems, [uid], dx, dz);
  const moving = electricalThicknessMoves(before, wi, all.active, t);
  const meta = carryMetadata(moving.map(([uid]) => uid), before, all);
  commit(next, moving, { carryMeta: meta, carryVariant: A.activeVariant() });
  if (moving.length) A.shiftItems(moving);
}

function showPanel() {
  panel.hidden = !A.active();
  if (panel.hidden) return;
  if (roomDraw) {
    panel.innerHTML = '<span>Oda köşelerine tıkla · ilk köşeye tıklayarak kapat</span><button type="button" data-a="stop">Vazgeç</button>';
    panel.querySelector('[data-a=stop]').onclick = () => { roomDraw = null; refresh(); };
    return;
  }
  if (drawing) {
    panel.innerHTML = D.panelHTML(drawing);
    panel.querySelector('[data-a=stop]').onclick = stopDrawing;
    panel.querySelectorAll('[data-t]').forEach((b) => { b.onclick = () => { drawing.t = D.pref.t = +b.dataset.t; refresh(); }; });
    const length = panel.querySelector('[data-a=lengthInput]'), angle = panel.querySelector('[data-a=angle]');
    const apply = panel.querySelector('[data-a=apply]');
    length.value = drawing.typed;
    length.oninput = () => {
      if (D.validLengthInput(length.value)) drawing.typed = length.value;
      else length.value = drawing.typed;
      apply.disabled = !D.typedLength(drawing);
      panel.querySelector('[data-a=length]').textContent = D.lengthText(drawing);
      draw();
    };
    angle.oninput = () => { drawing.angle = angle.value === '' ? null : angle.valueAsNumber; draw(); };
    apply.onclick = () => {
      if (!angle.reportValidity()) return;
      const pt = D.typedPoint(drawing);
      if (pt) drawTo(pt);
      else A.flash('Yön için açı gir veya imleci çizim alanına taşı.');
    };
    length.onkeydown = angle.onkeydown = (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (apply.disabled) length.focus();
      else apply.click();
    };
    return;
  }
  if (placing) {
    panel.innerHTML = `<span>${KIND[placing.kind]} için bir duvara tıkla · Esc = vazgeç</span><button type="button">Vazgeç</button>`;
    panel.querySelector('button').onclick = stopPlacing;
    return;
  }
  // the selection's fields; drawing and adding start from the sidebar's Yapı elemanları cards (struct-tab.js)
  panel.replaceChildren();
  rejectedPanel();
  if (sel?.wall != null) {
    const w = A.PLAN.faceWalls[sel.wall], f = frame(w);
    const n = chainOf(sel).length;
    panel.insertAdjacentHTML('beforeend', `<span>Duvar · <b>${f.L.toFixed(2)} m</b></span><label>kalınlık <input type="number" min="3" max="60" step="1" value="${Math.round(f.t * 100)}"> cm</label><button type="button" data-a="del">Sil</button>${n > 1 ? `<span class="info">Aynı hizada ${n} duvar birlikte taşınır (Shift = yalnız bu)</span>` : ''}`);
    panel.querySelector('input').onchange = (e) => { const v = +e.target.value; if (v >= 3 && v <= 60) changeThickness(sel.wall, v / 100); };
  } else if (sel?.opening != null) {
    openingPanel(A.OPENINGS[sel.opening]);
  }
  else if (sel?.room != null) roomPanel();
  const del = panel.querySelector('[data-a=del]'); if (del) del.onclick = delSel;
  panel.hidden = !panel.childElementCount;
}
// Close-time saves that were not applied (the server plan had changed meanwhile): a quiet link in row 1 opens the
// list; each record can be downloaded as JSON, "Temizle" forgets them. Never applied from here.
let showRejected = false;
function rejectedPanel() {
  const rej = readPending(localStorage, A.PROJECT).rejected;
  if (!rej.length) { showRejected = false; return; }
  const mk = (tag, props) => Object.assign(document.createElement(tag), props);
  const link = mk('button', { type: 'button', className: 'link', textContent: `Kaydedilemeyen ${rej.length} değişiklik`,
    title: 'Kapanan sekmelerden kalan, sunucudaki daha yeni plan yüzünden uygulanmamış Yapı değişiklikleri', onclick: () => { showRejected = !showRejected; showPanel(); } });
  link.dataset.a = 'rej'; link.setAttribute('aria-expanded', String(showRejected));
  panel.append(link);
  if (!showRejected) return;
  const when = (t) => new Date(t).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }), box = mk('div', { className: 'rej' });
  box.append(mk('span', { className: 'info', textContent: 'Uygulanmadı: kaydedildiğinde sunucudaki plan değişmişti. İndirip elle karşılaştırabilirsin.' }));
  rej.forEach((r) => {
    const row = mk('span', { textContent: when(r.t) });
    row.append(mk('button', { type: 'button', textContent: 'İndir (JSON)', onclick: () => {
      const a = mk('a', { href: URL.createObjectURL(new Blob([r.plan], { type: 'application/json' })),
        download: `${A.PROJECT}-plan-kaydedilemeyen-${new Date(r.t).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json` });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } }));
    box.append(row);
  });
  box.append(mk('button', { type: 'button', textContent: 'Temizle', onclick: async () => {
    if (!await ask(`Kaydedilemeyen ${rej.length} Yapı değişikliği silinsin mi? (İndirmediysen geri gelmez.)`)) return;
    editPending((s) => { s.rejected = []; }); showRejected = false; showPanel();
  } }));
  panel.append(box);
}
function stopDrawing() { drawing = null; refresh(); }
// "Duvarları kendin çiz" projects open here (start.js): Yapı is on, Duvar çiz starts with outer walls.
export function drawOutline() { if (!A.active()) return; sel = hov = null; drawing = D.newDrawing(true); refresh(); A.flash(D.OUTLINE_HINT); }
function roomsFromWallsCmd() { // only adds rooms for regions (open-plan parts too) without one; never renames, moves or removes
  const r = addMissingRooms(clone(plan()), undefined, { open: true });
  if (!r.added.length) { A.flash('Eksik oda yok: duvarların kapattığı her alanda zaten bir oda var'); return; }
  commit(r.plan); A.flash(saveNote = `Eklendi: ${r.added.join(', ')} · adı için odaya tıkla`);
}
// End the current segment at pt: the wall, the rooms it splits or closes (one undo step); the chain goes on from pt,
// or ends when pt is the chain's start (closed outline).
function drawTo(pt) {
  if (Math.hypot(pt[0] - drawing.a[0], pt[1] - drawing.a[1]) < 0.1) { A.flash('Duvar 10 cm’den kısa olurdu: çizilmedi. Sonunu biraz daha uzağa tıkla.'); return false; }
  const before = clone(plan()), next = addWall(before, drawing.a, pt, drawing.t);
  if (!next) return false;
  if (createsOpeningConflict(before, next)) { A.flash('Duvar kapı veya pencere açıklığını kesiyor. Duvarın ucunu açıklığın dışına taşı.'); return false; }
  // a wall across a room splits it; deleting the wall later does not merge them back
  const { plan: p1, split, rooms } = splitRooms(next, drawing.a, pt);
  const r = roomsAfterDraw(before, p1, undefined, { open: true, cut: rooms }), closed = D.closes(drawing, pt), copies = [...rooms, ...r.rooms];
  // new parts of a split room take its floor choice in every variant; before the rebuild so it shows at once.
  // An undo of this step cuts the keys again (dropRemoved), redo puts them back.
  if (copies.length) A.designCopy('floors', copies);
  commit(r.plan);
  const msg = [...split, ...r.split].map(([a, b]) => `${a} / ${b}`), wasOutline = drawing.outline;
  drawing = closed ? D.afterClose(drawing) : { ...drawing, a: pt, b: pt, n: drawing.n + 1, typed: '' };
  refresh();
  // saveNote: the save's flash repeats it instead of a bare "Yapı kaydedildi"
  if (r.added.length) A.flash(saveNote = `Oda oluştu: ${r.added.join(', ')}${wasOutline && closed ? ' · şimdi iç duvarları çiz (10 cm) ya da Esc' : ' · adı için Yapı’da odaya tıkla'}`);
  else if (msg.length) A.flash(saveNote = 'Oda bölündü: ' + msg.join(', ') + ' · adı için Yapı’da odaya tıkla');
  return true;
}
// Entry points of the sidebar's Yapı elemanları tab (struct-tab.js); the tool is already on.
export function place(kind, dims) { if (!A.active()) return; sel = hov = drawing = roomDraw = null; placing = { kind, dims, at: null }; refresh(); }
export function drawWalls(t) { if (!A.active()) return; sel = hov = placing = roomDraw = null; drawing = D.newDrawing(!A.PLAN.faceWalls.length && t === D.OUTER_T); drawing.t = D.pref.t = t; refresh(); }
export function drawRoom() { if (!A.active()) return; sel = hov = drawing = placing = null; roomDraw = { points: [], cursor: null }; refresh(); }
export const roomsFromWalls = () => { if (A.active()) roomsFromWallsCmd(); };
export function dropAt(kind, dims, e) {
  if (!A.active()) return;
  const p = at(e); sel = hov = drawing = placing = roomDraw = null;
  if (!p || wallUnder(plan(), p[0], p[1]) < 0) { A.flash('Bir duvarın üstüne bırak'); refresh(); return; }
  const r = addOpening(plan(), kind, p[0], p[1], dims);
  if (!r) { A.flash(`${KIND[kind]} buraya sığmıyor: duvarda boş bir yere bırak`); refresh(); return; }
  sel = { opening: r.index }; commit(r.plan);
}
function stopPlacing() { placing = null; refresh(); }

// Selected door/window: kind, width, height, sill (cm). A wider opening shifts along its wall to fit, else is refused.
function openingPanel(o) {
  const cm = (v) => Math.round(v * 100), opts = Object.entries(KIND).map(([k, n]) => `<option value="${k}"${k === o[0] ? ' selected' : ''}>${n}</option>`).join('');
  panel.insertAdjacentHTML('beforeend', `<select data-f="kind">${opts}</select>`
    + `<label title="genişlik">en <input type="number" data-f="w" min="30" max="400" step="1" value="${cm(o[4])}"> cm</label>`
    + `<label title="yükseklik">yük. <input type="number" data-f="h" min="20" max="${cm(A.WALL_H)}" step="1" value="${cm(o[5])}"> cm</label>`
    + `<label>parapet <input type="number" data-f="sill" min="0" max="${cm(A.WALL_H) - 20}" step="1" value="${cm(o[3])}"> cm</label>`
    + '<button type="button" data-a="del">Sil</button>');
  if (o[0] !== 'P') {
    const style = o[7] || {}, window = o[0] === 'W' || o[0] === 'G';
    const select = (key, label, choices, fallback = 'default') => {
      const field = document.createElement('label'); field.textContent = label + ' ';
      const input = document.createElement('select');
      for (const [value, title] of Object.entries(choices)) input.add(new Option(title, value));
      input.value = Object.hasOwn(choices, style[key]) ? style[key] : fallback;
      input.onchange = () => commit(setOpening(plan(), sel.opening, { style: { [key]: input.value, ...((key === 'door' || key === 'sash') && { open: undefined }) } })); // another model: its own default
      field.append(input); panel.append(field);
    };
    select(window ? 'window' : 'door', 'Model', window ? WINDOW_STYLES : DOOR_STYLES);
    if (window && ['sliding', 'tilt'].includes(style.window)) {
      const positions = { closed: 'Kapalı', open: 'Açık' };
      if (style.window === 'tilt') positions.tilt = 'Vasistas';
      select('sash', 'Kanat', positions, 'closed');
    }
    if (!window) select('colour', 'Kapı rengi', COLOURS);
    select('frame', 'Kasa rengi', COLOURS);
    if (window || style.door === 'glazed') select('glass', 'Cam', GLASS, 'clear');
    if (!window) {
      select('handle', 'Kol', HANDLES);
      if (!['sliding', 'pocket', 'barn'].includes(style.door)) {
        select('swing', 'Açılış yönü', SWINGS);
        if (style.door !== 'double') select('hinge', 'Menteşe', HINGES);
      }
    }
  }
  doorControls(o);
  const wi = hostWall(plan(), o);
  if (wi >= 0) {
    const f = frame(plan().faceWalls[wi]), start = local(f, o[1], o[2]).along - o[4] / 2;
    panel.insertAdjacentHTML('beforeend', `<label title="Duvarın A işaretli ucundan açıklığın yakın kenarına">A ucundan <input type="number" data-start min="0" step="0.1" value="${Math.max(0, Math.round(start * 1000) / 10)}"> cm</label>`);
    panel.querySelector('[data-start]').onchange = (e) => {
      const next = e.target.value && setOpening(plan(), sel.opening, { start: +e.target.value / 100 });
      if (next) commit(next);
      else { A.flash('Açıklık bu mesafede sığmıyor.'); showPanel(); }
    };
  }
  panel.querySelector('[data-f=kind]').onchange = (e) => commit(setOpening(plan(), sel.opening, { kind: e.target.value, wallH: A.WALL_H }));
  panel.querySelectorAll('input[data-f]').forEach((inp) => { inp.onchange = () => {
    const f = inp.dataset.f, v = +inp.value / 100, cur = A.OPENINGS[sel.opening];
    const ok = Number.isFinite(v) && v >= +inp.min / 100 && v <= +inp.max / 100 && (f === 'w' || (f === 'h' ? cur[3] : cur[5]) + v <= A.WALL_H + 1e-9);
    const next = ok && setOpening(plan(), sel.opening, { [f]: v });
    if (next) commit(next); else { A.flash(f === 'w' && ok ? 'Bu genişlik duvara sığmıyor' : 'Geçersiz ölçü (parapet + yükseklik ≤ duvar yüksekliği)'); showPanel(); }
  }; });
}
// How far the selected door stands open: degrees for a swinging leaf (up to where it meets a wall), percent for a slider.
function doorControls(o) {
  const door = A.doorInfo(o); if (!door) return;
  const box = Object.assign(document.createElement('label'), { textContent: door.slide ? 'Açıklık ' : 'Açılma açısı ' });
  const field = (type) => Object.assign(document.createElement('input'), { type, min: 0, max: door.max, step: 1, value: door.value });
  const range = field('range'), number = field('number');
  range.dataset.open = 'range'; number.dataset.open = 'number';
  range.setAttribute('aria-label', door.slide ? 'Açıklık (yüzde)' : 'Açılma açısı (derece)');
  number.setAttribute('aria-label', range.getAttribute('aria-label'));
  range.style.width = '110px';
  box.append(range, number, door.slide ? ' %' : '°');
  panel.append(box);
  const apply = (input) => {
    const v = Math.max(0, Math.min(door.max, Math.round(+input.value)));
    if (input.value === '' || !Number.isFinite(v)) return showPanel();
    commit(setOpening(plan(), sel.opening, { style: { open: v } }));
    panel.querySelector(`[data-open=${input.dataset.open}]`)?.focus(); // the panel was rebuilt: keep the keyboard here
  };
  range.oninput = () => { number.value = range.value; A.previewDoor(A.OPENINGS[sel.opening], +range.value); };
  range.onchange = () => apply(range);
  number.onchange = () => apply(number);
}
function placeAt(p) { const r = addOpening(plan(), placing.kind, p[0], p[1], placing.dims); return r && { o: r.plan.openings[r.index], wall: r.wall, r }; }
let busyFn = null, wasBusy = false;
export const onBusy = (fn) => { busyFn = fn; }; // the sidebar card highlight follows placing / drawing mode
const refresh = () => { draw(); showPanel(); const b = !!(placing || drawing || roomDraw); if (b !== wasBusy) { wasBusy = b; busyFn?.(b); } A.hint?.(); };
export const hintState = () => (drawing ? 'draw' : roomDraw ? 'room' : placing ? 'place' : sel?.wall != null ? 'wall' : sel?.opening != null ? 'opening' : null);

// A drag step changes the data at once but redraws the scene at most once per frame (rebuild = all walls and rooms).
let rebuildRaf = 0, openingOnly = false;
function rebuildSoon(opening) {
  openingOnly = opening && (!rebuildRaf || openingOnly);
  if (!rebuildRaf) rebuildRaf = requestAnimationFrame(flushRebuild);
}
function flushRebuild() { if (!rebuildRaf) return; cancelAnimationFrame(rebuildRaf); rebuildRaf = 0; A.rebuild(openingOnly); }
function apply(p) {
  A.applyPlan(p);
  if (rebuildRaf) {
    cancelAnimationFrame(rebuildRaf);
    rebuildRaf = 0;
  }
  A.rebuild();
  if (sel?.wall >= A.PLAN.faceWalls.length || sel?.opening >= A.OPENINGS.length || sel?.room >= A.PLAN.rooms.length) sel = null;
  refresh();
}
export const editing = () => !!(drag || drawing || roomDraw || placing);
export function applyChatPlan({ plan: next, copies }) {
  if (conflicted || editing()) throw new Error('Yapı düzenlemesi şu anda kullanılamıyor.');
  if (!commit(next, [], {}, copies)) throw new Error('Plan elektrik elemanlarıyla çakışıyor.');
}
function commit(p, items = [], extra = {}, copies = []) {
  if (!p) { refresh(); return; }
  if (extra.del == null && !extra.carryMeta && JSON.stringify(p.openings) !== JSON.stringify(plan().openings)
      && !checkFittings(plan(), p, A.electricalPolys())) {
    if (sel?.opening >= A.OPENINGS.length) sel = null;
    refresh(); return;
  }
  if (copies.length) A.designCopy('floors', copies);
  saveNote = ''; record({ p: snap(), items, ...extra }); apply(p); scheduleSave(); A.syncUndo();
  return true;
}
const UNDO_KEY = (globalThis.navigator && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) ? '⌘Z' : 'Ctrl+Z';
let saveNote = ''; // what the last edit did, repeated by the save's flash so "Yapı kaydedildi" does not hide it
function deleted(what) { saveNote = `${what} silindi · Geri al (${UNDO_KEY})`; A.flash(saveNote); }
function delSel() {
  if (sel?.opening != null) { const k = KIND[A.OPENINGS[sel.opening]?.[0]] || 'Açıklık', p = clone(plan()); p.openings.splice(sel.opening, 1); sel = null; commit(p); deleted(k); }
  else if (sel?.wall != null) { const wi = sel.wall, found = electricalOn(wi); if (!found || found.active.length || found.inactive.length) return wallBlocked(wi, found && A.electricalPolys()); const p = deleteWall(plan(), wi); sel = null; commit(p, [], { del: wi, paint: A.paintDelete(wi) }); deleted('Duvar'); }
}
export function undo() { step(undoS, redoS, -1); }
export function redo() { step(redoS, undoS, 1); }
function step(from, to, sign) { // items keep deltas, not positions, so later Taşı moves of them are not undone
  if (!from.length) return;
  saveNote = '';
  const e = from[from.length - 1], next = JSON.parse(e.p), current = plan();
  const removed = next.faceWalls.length < current.faceWalls.length;
  if (e.items?.length && e.carryVariant != null && e.carryVariant !== A.activeVariant()) return electricalBlocked();
  const all = A.electricalPolys();
  if (!all) return electricalBlocked();
  const meta = e.carryMeta || [], valid = eligibleElectrical(meta, e.items || [], A.carryMetadata((e.items || []).map(([uid]) => uid)), sign);
  const carried = new Set((e.items || []).filter(([uid]) => {
    const m = meta.find((entry) => entry.uid === uid), now = A.carryMetadata([uid])[0];
    return !m ? false : now?.type === m.type && (!m.electrical || (valid.has(uid) && m.host >= 0 && hostedElectrical(current, m.host, all.active).includes(uid)));
  }).map(([uid]) => uid));
  if (removed) {
    // A single chat edit can append several walls. Undo must check each one.
    for (let wi = e.del ?? next.faceWalls.length; wi < current.faceWalls.length; wi++) {
      const found = electricalOn(wi, current, all);
      if (found.active.length || found.inactive.length) return wallBlocked(wi, all);
      if (e.del != null) break;
    }
  } else if (next.faceWalls.length === current.faceWalls.length) {
    const moves = checkFittings(current, next, all);
    if (!moves) return;
    if (moves.some((m) => m.variant === A.activeVariant() && !carried.has(m.uid))) return electricalBlocked();
    if (!saveFittings(all, moves)) return;
  }
  from.pop();
  // walls/rooms this step removes (an undone Duvar çiz / room split): their paint/floor keys leave every design, so a
  // later wall or room with the same index starts clean; they come back when the step is redone
  const cut = e.del == null ? dropRemoved(next) : null;
  // a wall delete renumbers paint: undo gives every design its old paint back, redo renumbers again
  to.push({ p: snap(), order: e.order, items: e.items, carryMeta: e.carryMeta, carryVariant: e.carryVariant, del: e.del, paint: sign < 0 || e.del == null ? null : A.paintDelete(e.del), cut });
  if (sign < 0 && e.paint) A.paintRestore(e.paint);
  if (e.cut) for (const [field, kept] of Object.entries(e.cut)) A.designAdd(field, kept);
  apply(next);
  if (e.items.length) A.shiftItems(e.items.filter(([u]) => carried.has(u)).map(([u, dx, dz]) => [u, sign * dx, sign * dz]));
  scheduleSave(); A.syncUndo();
}

function dropRemoved(next) {
  const cut = {};
  if (next.faceWalls.length < A.PLAN.faceWalls.length) cut.paint = A.designCut('paint', next.faceWalls.length);
  if (next.rooms.length < A.PLAN.rooms.length) cut.floors = A.designCut('floors', next.rooms.length);
  return Object.keys(cut).length ? cut : null;
}

let planFails = 0;
function scheduleSave() { dirty = true; clearTimeout(saveTimer); saveTimer = setTimeout(save, 400); }
async function save(keepalive = false, isRetry = false) {
  flushRebuild();
  clearTimeout(saveTimer); saveTimer = null;
  if (saving) return; // the in-flight save will pick up a newer edit
  const body = JSON.stringify(A.PLAN);
  saving = true;
  window.evHold = true; // no live reload from our own write
  try {
    revision = await put(body, revision, keepalive);
    planFails = 0;
    base = planHash(body);
    dirty = body !== JSON.stringify(A.PLAN);
    if (dirty) {
      rememberPending();
    } else {
      editPending((s) => { delete s.tabs[TAB]; });
      await window.evSyncVersion?.();
      A.flash(saveNote ? saveNote + ' · kaydedildi' : 'Yapı kaydedildi'); saveNote = '';
    }
  } catch (err) {
    rememberPending();
    if (conflicted && A.active()) showPanel();
    if (!isRetry) A.flash('Yapı kaydedilemedi: ' + planProblem(err));
    if (!conflicted && !keepalive) saveTimer = setTimeout(() => save(false, true), retryDelay(++planFails)); // until it lands
  } finally {
    saving = false;
    window.evHold = false;
    if (!keepalive && body !== JSON.stringify(A.PLAN) && saveTimer == null) scheduleSave();
  }
}

// The plan hash identifies a replay candidate. The ETag protects the write itself under the server's project lock.
const TAB = Math.random().toString(36).slice(2, 10);
const KEEPALIVE_MAX = 60000; // bytes
let base = null, revision = null, dirty = false, saving = false, conflicted = false;
async function put(body, etag, keepalive = false) {
  if (conflicted) throw new Error('Plan başka bir yerde değişti. Yeniden yüklemeden kaydedilemez.');
  if (!etag) throw new Error('Plan sürümü alınamadı. Homeplot sunucusunu yeniden başlat.');
  const r = await fetch(`projects/${A.PROJECT}/plan.json`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-Match': etag }, body, keepalive,
  });
  if (r.status === 412) {
    conflicted = true;
    window.evPlanConflict = true; // no live reload while the unsaved edit waits to be downloaded (index.html)
    throw new Error('Plan başka bir yerde değişti. Değişikliklerini Yapı → Kaydedilemeyen değişiklik bölümünde bulabilirsin.');
  }
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.headers.get('ETag');
}
function editPending(fn) {
  try {
    const s = readPending(localStorage, A.PROJECT), out = fn(s);
    if (Object.keys(s.tabs).length || s.rejected.length) localStorage.setItem(pendingKey(A.PROJECT), JSON.stringify(s));
    else localStorage.removeItem(pendingKey(A.PROJECT));
    return out;
  } catch (err) { console.warn('Yapı: pending plan', err); return null; } // full or blocked storage: only the keepalive PUT is left
}
function rememberPending(body = JSON.stringify(A.PLAN)) {
  const rec = { base, hash: planHash(body), t: Date.now(), plan: body };
  editPending((s) => {
    if (!conflicted) { s.tabs[TAB] = rec; return; }
    delete s.tabs[TAB];
    if (!s.rejected.some((r) => r.hash === rec.hash)) s.rejected = [...s.rejected, rec].slice(-3);
  });
}
function flush(e) {
  if (drag) up();
  flushRebuild();
  if (!dirty) return;
  const body = JSON.stringify(A.PLAN);
  rememberPending(body);
  if (e.type === 'pagehide') {
    clearTimeout(saveTimer); saveTimer = null;
    if (!saving && new Blob([body]).size <= KEEPALIVE_MAX) save(true);
  } else if (saveTimer != null) save();
}
// On load: replay a candidate only against the exact server revision read for that decision.
async function recoverPending() {
  if (!Object.keys(readPending(localStorage, A.PROJECT).tabs).length) return;
  let server, etag;
  try {
    const r = await fetch(`projects/${A.PROJECT}/plan.json`, { cache: 'no-store' });
    if (!r.ok) return;
    server = JSON.stringify(await r.json()); etag = r.headers.get('ETag');
  } catch { return; }
  const res = editPending((s) => { const x = resolvePending(s, server); Object.assign(s, x.store); return x; });
  if (!res) return;
  if (res.conflicts) A.flash('Kapanan bir sekmedeki kaydedilmemiş Yapı değişikliği, sunucudaki daha yeni plan yüzünden uygulanmadı (Yapı → Kaydedilemeyen değişiklik)');
  if (!res.put || dirty || etag !== revision || server !== JSON.stringify(A.PLAN)) return; // edits here, or a plan newer than ours: next load decides
  saving = true;
  window.evHold = true;
  try {
    const before = snap();
    const saved = await put(res.put.plan, etag);
    editPending((s) => { delete s.tabs[res.tab]; });
    if (dirty) return; // edits began from the old plan: keep their old revision so they cannot replace the replay
    revision = saved;
    record({ p: before, items: [] });
    apply(JSON.parse(res.put.plan)); base = planHash(res.put.plan); A.syncUndo();
    await window.evSyncVersion?.();
    A.flash('Kapanan sekmede kaydedilmemiş kalan Yapı değişikliği geri yüklendi');
  } catch (err) { console.warn('Yapı: replay', err); } finally {
    saving = false;
    window.evHold = false;
    if (dirty && saveTimer == null) scheduleSave();
  }
}

const at = (e) => { const h = A.floorPoint(e); return h && [h.x, -h.z]; };

// Drawing point: grid step, axis-locked to the start point, then pulled onto a crossing wall (Alt = raw point).
function drawPoint(e, p) {
  if (D.nearStart(drawing, p)) return drawing.start; // click the start: the chain closes
  if (e.altKey) return p;
  const q = (v) => Math.round(v / A.step()) * A.step(), a = drawing.a;
  let x = q(p[0]), y = q(p[1]);
  if (drawing.angle != null) return [x, y]; // preserve radial cursor distance for an explicit angle
  if (a) { if (Math.abs(x - a[0]) > Math.abs(y - a[1])) y = a[1]; else x = a[0]; }
  const horiz = a && y === a[1];
  const cross = a ? A.WALLS.filter((w) => (Math.abs(w[1] - w[3]) < Math.abs(w[0] - w[2])) !== horiz) : A.WALLS; // ends join walls across the new one
  return snapToWall(cross, x, y);
}
export function down(e) {
  flushRebuild();
  const p = at(e); if (!p) return;
  if (roomDraw) {
    const q = (v) => e.altKey ? v : Math.round(v / A.step()) * A.step();
    const pt = p.map(q), pts = roomDraw.points;
    if (pts.length >= 3 && Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) < 0.3) {
      const next = addManualRoom(clone(plan()), pts);
      if (!next) { A.flash('Oda çizgileri kesişmemeli, başka bir odayla örtüşmemeli ve en az 0,1 m² alan kaplamalı'); return; }
      roomDraw = null; sel = { room: next.rooms.length - 1 }; commit(next); A.flash('Oda eklendi · adını panelden değiştirebilirsin');
    } else { pts.push(pt); roomDraw.cursor = pt; draw(); }
    return;
  }
  if (placing) {
    const pl = placeAt(p);
    if (!pl) { A.flash(`${KIND[placing.kind]} buraya sığmıyor: duvarda boş bir yere tıkla`); return; }
    placing = null; sel = { opening: pl.r.index }; commit(pl.r.plan); return;
  }
  if (drawing) {
    const pt = drawPoint(e, p);
    if (!drawing.a) { Object.assign(drawing, { a: pt, b: pt, start: pt, n: 0, typed: '' }); refresh(); return; }
    drawing.b = pt;
    drawTo(D.target(drawing));
    return;
  }
  sel = pick(plan(), A.WALLS, p[0], p[1]);
  if (!sel) { const ri = roomAt(plan(), p[0], p[1]); sel = ri >= 0 ? { room: ri } : null; }
  if (sel?.wall != null || sel?.opening != null) {
    const base = clone(plan()), walls = sel.wall == null ? [] : e.shiftKey ? [sel.wall] : collinearChain(base, sel.wall);
    const on = (polys) => [...new Set(walls.flatMap((wi) => itemsOnWall(base, wi, polys.filter((p) => !p.electrical || hostedElectrical(base, wi, [p]).length))))];
    const electrical = A.electricalPolys();
    if (!electrical) { electricalBlocked(); refresh(); return; }
    drag = { base, p0: p, moved: false, last: 0, applied: [0, 0], walls: sel.wall != null ? walls : null, carry: on(A.itemPolys()), carryDef: on(A.defaultPolys()), carryVariant: A.activeVariant(), electrical };
    drag.carryMeta = carryMetadata(drag.carry, base, electrical);
  }
  refresh();
}
function move(e) {
  if (!A.active()) return;
  const p = at(e); if (!p) return;
  if (roomDraw) { const q = (v) => e.altKey ? v : Math.round(v / A.step()) * A.step(); roomDraw.cursor = p.map(q); draw(); return; }
  if (drawing) {
    drawing.b = drawPoint(e, p); draw();
    const length = panel.querySelector('[data-a=length]');
    if (length) length.textContent = D.lengthText(drawing);
    return;
  }
  if (placing) { placing.at = placeAt(p); draw(); return; }
  if (!drag) { const h = pick(plan(), A.WALLS, p[0], p[1]); if (JSON.stringify(h) !== JSON.stringify(hov)) { hov = h; draw(); } return; }
  const { base, p0 } = drag, q = (v) => (e.altKey ? v : Math.round(v / A.step()) * A.step());
  let next, d;
  if (sel.wall != null) {
    const f = frame(base.faceWalls[sel.wall]);
    d = q((p[0] - p0[0]) * f.nx + (p[1] - p0[1]) * f.ny);
    next = () => moveWalls(base, drag.walls, d);
  } else {
    const o = base.openings[sel.opening], f = frame(base.faceWalls[hostWall(base, o)] || base.faceWalls[0]);
    d = q((p[0] - p0[0]) * f.ux + (p[1] - p0[1]) * f.uy);
    next = () => moveOpening(base, sel.opening, o[1] + f.ux * d, o[2] + f.uy * d);
  }
  if (d === drag.last) return;
  const moved = next();
  if (createsOpeningConflict(base, moved)) { A.flash('Bu konumda duvar ile kapı veya pencere çakışıyor.'); return; }
  const moves = checkFittings(base, moved, drag.electrical);
  if (!moves) return;
  drag.fittingMoves = moves;
  drag.last = d; drag.moved = true;
  if (sel.wall != null && drag.carryDef.length) { const f = frame(base.faceWalls[sel.wall]); moved.defaultItems = shiftDefaults(base.defaultItems, drag.carryDef, f.nx * d, -f.ny * d); }
  A.applyPlan(moved); rebuildSoon(sel.opening != null); refresh();
  if (drag.carry.length) { // plan offset (nx, ny)·d is three (x, z) = (nx·d, −ny·d)
    const f = frame(base.faceWalls[sel.wall]), to = [f.nx * d, -f.ny * d], [ax, az] = drag.applied;
    A.shiftItems(drag.carry.map((u) => [u, to[0] - ax, to[1] - az]), true); drag.applied = to;
  }
}
function up() {
  flushRebuild();
  if (!drag) return;
  if (drag.moved) {
    const [dx, dz] = drag.applied, items = dx || dz ? drag.carry.map((u) => [u, dx, dz]) : [];
    if (!saveFittings(drag.electrical, drag.fittingMoves)) {
      apply(drag.base);
      if (items.length) A.shiftItems(items.map(([uid, x, z]) => [uid, -x, -z]));
      drag = null; refresh(); return;
    }
    if (drag.carry.length) A.saveShift();
    record({ p: JSON.stringify(drag.base), items, carryMeta: drag.carryMeta, carryVariant: drag.carryVariant }); scheduleSave(); A.syncUndo();
  }
  drag = null; refresh();
}

export function init(deps) {
  A = deps;
  revision = A.PLAN_ETAG;
  base = planHash(JSON.stringify(A.PLAN));
  A.scene.add(G);
  const cv = A.renderer.domElement;
  cv.addEventListener('pointermove', move);
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  cv.addEventListener('pointerleave', () => { if (hov && !drag) { hov = null; draw(); } });
  addEventListener('pagehide', flush);
  addEventListener('keydown', (e) => { // Duvar çiz: type a length (cm) + Enter = segment of that length towards the cursor
    if (!A.active() || !drawing?.a || e.metaKey || e.ctrlKey || overlayOpen(e) || e.target.closest?.('input, select, textarea, #cameraMenu, #ptBtn')) return;
    if (e.key === 'Enter' && e.target.closest?.('button')) return;
    const r = D.typeKey(drawing, e.key);
    if (!r) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (r === 'go') {
      const pt = D.typedPoint(drawing);
      if (!pt) A.flash('Uzunluk için önce fareyle yönü göster (başlangıçtan uzağa)');
      else drawTo(pt);
      return;
    }
    refresh();
  }, true);
  recoverPending();
  addEventListener('visibilitychange', (e) => { if (document.visibilityState === 'hidden') flush(e); });
  addEventListener('keydown', (e) => {
    if (!A.active() || overlayOpen(e) || e.target.closest?.('input, select, textarea, #cameraMenu, #ptBtn')) return;
    if (e.code === 'Backspace') e.preventDefault(); // not a delete key here: one slip took a wall away (Delete or Sil do)
    if (e.code === 'Delete') { e.preventDefault(); delSel(); }
    if (e.code === 'Escape') { flushRebuild(); if (roomDraw) { roomDraw = null; refresh(); } else if (drawing) stopDrawing(); else if (placing) stopPlacing(); else { sel = null; refresh(); } }
  });
}
// the tool was switched on or off (or the mode changed)
export function sync() {
  if (drag && !A.active()) up();
  flushRebuild();
  if (!A.active()) sel = hov = drag = drawing = placing = roomDraw = null;
  refresh();
}
