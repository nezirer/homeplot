// Doors in the scene: which ones stand open, the swing animation, aiming (Gez / 3D / tap) and the floor arc of the
// door being looked at or edited. Geometry: door-geo.js. The meshes are built in app.js (buildWalls), which hands one
// "rig" per door to this module: { at, door, parts, swing, lines, hit, y, shown }.
//
// Opening or closing a door is a look around the house, not a design edit: it is kept for this browser tab only
// (sessionStorage), never saved, and has no undo. How far a door stands open by itself is plan data (o[7].open).
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { arcEnd, arcPoints, blocks, leafPose, segments, slideOffset, symbol } from './door-geo.js';

const DURATION = 380, REACH = 3.5, DOORWAY_REACH = 2.5, WALKER = 0.22;
const SYMBOL_MAT = new THREE.LineBasicMaterial({ color: '#4a4a48' });
const DASH_MAT = new THREE.LineDashedMaterial({ color: '#4a4a48', dashSize: 0.07, gapSize: 0.05 });
const MARK_MAT = new THREE.LineBasicMaterial({ color: '#2f6fde', transparent: true });
const FILL_MAT = new THREE.MeshBasicMaterial({ color: '#2f6fde', opacity: 0.14, transparent: true, depthWrite: false, side: THREE.DoubleSide });

export const doorRigs = []; // refilled by every buildWalls

let A = null, state = {}, stateKey = '';
const running = new Map(); // at -> { from, to, start }
let marked = null, edited = null, aimed = null, note = 0;

export function initDoors(deps) { // { project, scene, prompt, invalidate, shadows, reducedMotion }
  A = deps; stateKey = `ev-doors:${A.project}`;
  try { state = JSON.parse(sessionStorage.getItem(stateKey)) || {}; } catch { state = {}; }
  markGroup.renderOrder = 20; A.scene.add(markGroup);
}
const keyOf = (rig) => `${rig.at},${rig.open ?? ''}`; // a changed plan angle forgets the tab's open / closed choice
export const amountOf = (rig) => (state[keyOf(rig)] == null ? rig.door.def : state[keyOf(rig)] ? rig.door.openTo : 0);
export const isOpen = (rig) => amountOf(rig) == null || amountOf(rig) > 0;
const rigAt = (o) => o && doorRigs.find((r) => r.at === `${o[1]},${o[2]}`);

// Puts the leaf at `amount` (null = today's balcony door: open, no leaf) and redraws its plan symbol.
function apply(rig, amount) {
  rig.shown = amount;
  const value = amount ?? rig.door.openTo;
  rig.parts.forEach((part, i) => {
    if (rig.door.type === 'swing') {
      const p = leafPose(rig.door.leaves[i], value);
      part.position.set(p.x, 0, -p.y); part.rotation.y = p.rot;
    } else {
      const [dx, dy] = slideOffset(rig.door, value);
      part.position.set(dx, 0, -dy);
    }
    if (rig.door.def === null) part.visible = amount != null;
  });
  for (const line of rig.lines.children) line.geometry.dispose();
  rig.lines.clear();
  for (const { pts, dash } of symbol(rig.door, value)) {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map(([x, y]) => new THREE.Vector3(x, rig.y, -y))), dash ? DASH_MAT : SYMBOL_MAT);
    if (dash) line.computeLineDistances();
    rig.lines.add(line);
  }
  if (rig === marked) drawMark();
}
export function syncDoors() { // after every buildWalls
  marked = null;
  for (const rig of doorRigs) apply(rig, running.has(rig.at) ? rig.shown : amountOf(rig));
  aimed = aimed && doorRigs.find((r) => r.at === aimed.at) || null;
  mark(rigAt(edited), true);
}
export const doorSymbols = () => doorRigs.flatMap((r) => symbol(r.door, r.shown ?? r.door.openTo));
export const doorBlocks = (x, z, from) => doorRigs.some((r) => blocks(r.door, r.shown, x, -z, WALKER, from && [from.x, -from.z]));

// walker = the Gez camera position, or null. false = refused because the leaf would end up in the walker.
export function toggleDoor(rig, walker) {
  const open = !isOpen(rig), to = open ? rig.door.openTo : 0;
  if (walker && blocks(rig.door, to, walker.x, -walker.z, WALKER)) {
    note = performance.now() + 1600; showPrompt(aimed); return false;
  }
  note = 0;
  const from = rig.shown ?? rig.door.openTo;
  state[keyOf(rig)] = open;
  try { sessionStorage.setItem(stateKey, JSON.stringify(state)); } catch { /* blocked storage: kept until reload */ }
  apply(rig, from);
  running.set(rig.at, { from, to, start: performance.now() });
  showPrompt(aimed);
  A.invalidate();
  return true;
}
export function tickDoors(now) { // true while something moved
  if (note && now > note) { note = 0; showPrompt(aimed); }
  if (!running.size) return false;
  for (const [at, { from, to, start }] of running) {
    const rig = doorRigs.find((r) => r.at === at);
    const t = A.reducedMotion.matches ? 1 : Math.min(1, Math.max(0, (now - start) / DURATION));
    if (rig) apply(rig, t < 1 ? from + (to - from) * t * t * (3 - 2 * t) : amountOf(rig));
    if (t === 1 || !rig) { running.delete(at); A.shadows(); }
  }
  return true;
}

// The door under the ray (already set): its leaf or casing; with `doorway`, also the opening itself, so an open
// sliding door or a doorway can be aimed at. Anything solid in front hides it.
export function pickDoor(ray, solids, { doorway = false, maxY = Infinity, reach = REACH } = {}) {
  const first = ray.intersectObjects(solids, true).find((h) => h.object.isMesh && h.object.visible && h.point.y <= maxY);
  if (first?.object.userData.door && first.distance <= reach) return doorRigs.find((r) => r.at === first.object.userData.door) || null;
  if (!doorway) return null;
  let best = null, near = Math.min(first?.distance ?? Infinity, DOORWAY_REACH);
  for (const rig of doorRigs) {
    const h = ray.intersectObject(rig.hit)[0];
    if (h && h.point.y <= maxY && h.distance < near) { best = rig; near = h.distance; }
  }
  return best;
}

// ---------- floor arc of one door: hovered / aimed, or selected in Yapı (then with the angle) ----------
const markGroup = new THREE.Group();
const label = document.createElement('div');
label.className = 'door-angle';
const labelObj = new CSS2DObject(label);
let withLabel = false;
function drawMark() {
  for (const o of markGroup.children) o.geometry?.dispose();
  markGroup.clear();
  const rig = marked; if (!rig) return;
  MARK_MAT.depthTest = FILL_MAT.depthTest = !withLabel; // on top only in Yapı's plan view; else a floor drawing
  const { door } = rig, value = rig.shown ?? door.openTo, at = ([x, y]) => new THREE.Vector3(x, 0.03, -y);
  const line = (pts) => { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map(at)), MARK_MAT); l.renderOrder = 20; markGroup.add(l); };
  let centre;
  if (door.type === 'swing') for (const leaf of door.leaves) {
    const arc = arcPoints(leaf, arcEnd(door, value)), hinge = [leaf.hx, leaf.hy];
    const tip = segments({ type: 'swing', leaves: [leaf] }, value)[0][1];
    line(arc); line([hinge, tip]);
    const sector = new THREE.BufferGeometry().setFromPoints(arc.slice(1).flatMap((p, i) => [at(hinge), at(arc[i]), at(p)]));
    const fill = new THREE.Mesh(sector, FILL_MAT); fill.renderOrder = 19; markGroup.add(fill);
    centre ||= arc[Math.floor(arc.length / 2)].map((v, i) => hinge[i] + (v - hinge[i]) * 0.6);
  } else {
    for (const { pts } of symbol(door, value)) line(pts);
    const [a, b] = segments(door, value)[0];
    const nx = (b[1] - a[1]) * 0.4, ny = (a[0] - b[0]) * 0.4; // the angle tag stands clear of the panel
    centre = [(a[0] + b[0]) / 2 + nx, (a[1] + b[1]) / 2 + ny];
  }
  if (withLabel && centre) {
    label.textContent = door.type === 'swing' ? `${Math.round(value)}°` : `%${Math.round(value)} açık`;
    labelObj.position.copy(at(centre)); markGroup.add(labelObj);
  }
}
function mark(rig, angle = false) {
  if (rig === marked && angle === withLabel) return;
  marked = rig || null; withLabel = angle; drawMark(); A.invalidate();
}
export const hoverDoor = (rig) => mark(rig || rigAt(edited), !rig && !!edited);

// Yapı: the selected opening (or null) and a live preview while its slider moves.
export function editDoor(o) { edited = o ? o.slice() : null; mark(rigAt(edited), true); }
export const doorInfo = (o) => {
  const rig = rigAt(o);
  return rig && { value: Math.round(rig.shown ?? rig.door.openTo), max: rig.door.max, slide: rig.door.type === 'slide' };
};
export function previewDoor(o, value) {
  const rig = rigAt(o); if (!rig) return;
  running.delete(rig.at); apply(rig, value); A.shadows(); A.invalidate();
}

// ---------- Gez: the prompt under the crosshair ----------
function showPrompt(rig) {
  const p = A.prompt; p.hidden = !rig;
  if (!rig) return;
  const blocked = note > performance.now();
  const text = blocked ? 'Kapının önünden çekil' : isOpen(rig) ? 'Kapıyı kapat' : 'Kapıyı aç';
  if (p.dataset.text !== text) { p.dataset.text = text; p.querySelector('span').textContent = text; }
  p.querySelector('kbd').hidden = blocked;
}
export function aimDoor(rig) { // null = nothing aimed (also when leaving Gez)
  if (rig !== aimed) note = 0;
  aimed = rig || null; showPrompt(aimed); hoverDoor(aimed);
}
export const aimedDoor = () => aimed;
