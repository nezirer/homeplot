// Ölç tool (temporary dimension lines), wall distances of the selected item and the door/passage clearance check.
// Everything is drawn on top (no depth test) in plan coords lifted to three (x, y, -planY). Nothing here is saved.
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { footprint, itemAxes, swingPoly, wallRects, edgesOf, rayHit, snapPoint, passageZones, conflicts, roomAt } from './measure-geo.js';

let A; // deps from app.js
const root = new THREE.Group(), measG = new THREE.Group(), selG = new THREE.Group(), clrG = new THREE.Group();
root.add(measG, selG, clrG);
const lineMat = (color, opacity = 1) => new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest: false });
const MEAS = lineMat('#e0782f'), SEL = lineMat('#2d7ff9'), RED_LINE = lineMat('#d93b30', 0.7);
const fillMat = (opacity) => new THREE.MeshBasicMaterial({ color: '#d93b30', transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
const ITEM_FILL = fillMat(0.45), ZONE_FILL = fillMat(0.12);
const Y = 0.02;
const v3 = ([x, y]) => new THREE.Vector3(x, Y, -y);

let segs = [], wallCorners = [], zones = [];
const done = []; // finished measurements [[p, q], ...] in plan coords
let pending = null, cursor = null, measKey = '', selKey = '', clrKey = '';
export let found = []; // current clearance conflicts, for the badge and window.ev

// Dimension line p -> q with end ticks and a cm label at its middle.
function dimLine(group, p, q, mat, cls = '') {
  const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
  if (L < 0.005) return;
  const nx = -(q[1] - p[1]) / L * 0.07, ny = (q[0] - p[0]) / L * 0.07, pts = [p, q];
  for (const [x, y] of [p, q]) pts.push([x + nx, y + ny], [x - nx, y - ny]);
  const g = new THREE.BufferGeometry().setFromPoints(pts.map(v3));
  const l = new THREE.LineSegments(g, mat); l.renderOrder = 1001; group.add(l);
  const el = document.createElement('div'); el.className = 'dim-label' + cls; el.textContent = `${Math.round(L * 100)} cm`;
  const o = new CSS2DObject(el); o.position.copy(v3([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2])); group.add(o);
}
function clear(g) { g.traverse((o) => o.geometry?.dispose()); g.clear(); }
function fill(group, poly, mat, outline) {
  const shape = new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x, y)));
  const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat);
  m.rotation.x = -Math.PI / 2; m.position.y = Y; m.renderOrder = 1000; group.add(m);
  if (outline) { const l = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(poly.map(v3)), outline); l.renderOrder = 1000; group.add(l); }
}

const itemPoly = (it) => { const p = A.props(it); return footprint({ x: it.x, z: it.z, w: p.w, d: p.d, rot: it.rot || 0 }); };
function pickPoint(e) {
  const h = A.floorPoint(e);
  if (!h) return null;
  return snapPoint(h.x, -h.z, [...wallCorners, ...A.items().flatMap(itemPoly)], segs);
}

// Recompute the plan-derived caches after the Yapı tool edited WALLS / OPENINGS / ROOMS in place.
export function refresh() {
  const rects = wallRects(A.WALLS);
  segs = edgesOf(rects); wallCorners = rects.flat();
  zones = passageZones(A.WALLS, A.OPENINGS, A.ROOMS);
  measKey = selKey = clrKey = '';
}

export function init(deps) {
  A = deps;
  A.scene.add(root);
  refresh();
  const cv = A.renderer.domElement;
  cv.addEventListener('pointermove', (e) => { if (A.tool() === 'measure' && pending) cursor = pickPoint(e); });
  addEventListener('keydown', (e) => { if (e.code === 'Escape') pending = cursor = null; });
  document.querySelector('#measureClear').onclick = () => { done.length = 0; pending = cursor = null; };
  const box = document.querySelector('#clearance');
  box.checked = pref('ev-clearance', '1') === '1';
  box.onchange = () => { try { localStorage.setItem('ev-clearance', box.checked ? '1' : '0'); } catch {} };
  A.view.append(badge);
}
const pref = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const badge = Object.assign(document.createElement('div'), { id: 'clearBadge', hidden: true });

// Pointer down with the Ölç tool: first click starts, second click finishes a measurement.
export function down(e) {
  const p = pickPoint(e);
  if (!p) return;
  if (!pending) { pending = cursor = p; return; }
  done.push([pending, p]); pending = cursor = null;
}

// Called every frame; rebuilds only what changed. Returns true when the overlays changed (the view must be drawn).
export function update() {
  const mode = A.mode(), pt = A.ptOn(), sel = A.selected(), vis = mode !== 3 && !pt;
  let changed = root.visible !== vis;
  root.visible = vis;
  if (!root.visible) { badge.hidden = true; return changed; }

  const mk = JSON.stringify([done, pending, cursor]);
  if (mk !== measKey) {
    measKey = mk; clear(measG); changed = true;
    for (const [p, q] of done) dimLine(measG, p, q, MEAS);
    if (pending && cursor) dimLine(measG, pending, cursor, MEAS, ' live');
  }

  const p = sel && A.props(sel);
  const sk = mode === 1 && A.tool() === 'move' && sel ? [sel.x, sel.z, p.w, p.d, sel.rot].join() : '';
  if (sk !== selKey) {
    selKey = sk; clear(selG); changed = true;
    if (sk) {
      const { ex, ez } = itemAxes(sel.rot || 0), c = [sel.x, -sel.z];
      for (const [dir, half] of [[ex, p.w / 2], [ez, p.d / 2], [ex.map((v) => -v), p.w / 2], [ez.map((v) => -v), p.d / 2]]) {
        const s = [c[0] + dir[0] * half, c[1] + dir[1] * half], t = rayHit(s[0], s[1], dir[0], dir[1], segs, 3);
        if (t != null && t > 0.005) dimLine(selG, s, [s[0] + dir[0] * t, s[1] + dir[1] * t], SEL, ' sel');
      }
    }
  }

  const on = document.querySelector('#clearance').checked;
  const ck = on ? A.version() + sk + mode : '';
  if (ck !== clrKey) {
    clrKey = ck; clear(clrG); found = []; changed = true;
    if (on) {
      const swings = A.doorSwings.map((s) => {
        const room = roomAt(A.ROOMS, s.hx + s.ox * 0.4, s.hy + s.oy * 0.4) || 'Oda';
        return { poly: swingPoly(s), name: `${room} kapısı açılımı` };
      });
      // Ignored: see-through fixtures (noCollide), wall-hung items above 1 m, and built-ins that sit there by design.
      const items = A.items().filter((it) => { const d = A.catalog[it.type]; return d && !d.noCollide && !it.fitted && A.props(it).y <= 1; })
        .map((it) => ({ it, name: A.catalog[it.type].name, poly: itemPoly(it) }));
      found = conflicts(items, [...swings, ...zones]);
      if (mode === 1) {
        const shown = new Set();
        for (const { item, zone } of found) {
          if (!shown.has(zone)) { shown.add(zone); fill(clrG, zone.poly, ZONE_FILL, RED_LINE); }
          if (!shown.has(item)) { shown.add(item); fill(clrG, item.poly, ITEM_FILL); }
        }
      }
    }
    badge.textContent = `⚠ ${found.length} geçiş çakışması`;
    badge.title = found.map(({ item, zone }) => `${item.name} ↔ ${zone.name}`).join('\n');
  }
  badge.hidden = !found.length;
  return changed;
}
