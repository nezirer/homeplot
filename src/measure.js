// Saved dimension lines, distances from the selected item, and layout checks.
// Everything is drawn on top (no depth test) in plan coords lifted to three (x, y, -planY).
import { overlayOpen } from './dialogs.js';
import { passageRoute } from './passage-route.js';
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { bounds, intersects, footprint, itemAxes, swingPoly, wallRects, edgesOf, rayHit, snapPoint, passageZones, conflicts, overlapDepth, roomAt } from './measure-geo.js';

let A; // deps from app.js
const root = new THREE.Group(), measG = new THREE.Group(), selG = new THREE.Group(), clrG = new THREE.Group(), routeG = new THREE.Group();
root.add(measG, selG, clrG, routeG);
root.name = 'measure'; // hidden for the AI picture's reference (render.js)
const lineMat = (color, opacity = 1) => new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest: false });
const MEAS = lineMat('#e0782f'), SEL = lineMat('#2d7ff9'), TIGHT = lineMat('#9e461d'), RED_LINE = lineMat('#d93b30', 0.7);
const ROUTE = lineMat('#128155');
const fillMat = (opacity) => new THREE.MeshBasicMaterial({ color: '#d93b30', transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
const ITEM_FILL = fillMat(0.45), ZONE_FILL = fillMat(0.12);
const Y = 0.02;
const v3 = ([x, y]) => new THREE.Vector3(x, Y, -y);

let segs = [], wallCorners = [], zones = [];
let routeMode = false, routeStart = null, routeVersion;
let pending = null, cursor = null, measKey = '', selKey = '', clrKey = '', selVersion, clrVersion;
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
  clearRoute();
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
  const route = document.querySelector('#measureRoute');
  route.onclick = () => {
    routeMode = !routeMode; routeStart = pending = cursor = null; clearRoute();
    route.setAttribute('aria-pressed', String(routeMode));
    if (routeMode) A.flash('80 cm geçişi kontrol etmek için başlangıca, sonra varışa tıkla.');
  };
  addEventListener('keydown', (e) => {
    if (e.code !== 'Escape' || overlayOpen(e)) return;
    pending = cursor = null;
    if (routeMode) route.click();
  });
  document.querySelector('#measureClear').onclick = () => { if (A.dimensions().length) A.saveDimensions([]); pending = cursor = null; };
  const box = document.querySelector('#clearance');
  box.checked = pref('ev-clearance', '1') === '1';
  box.onchange = () => { try { localStorage.setItem('ev-clearance', box.checked ? '1' : '0'); } catch {} };
  A.view.append(badge, details);
  badge.onclick = () => { details.hidden = !details.hidden; badge.setAttribute('aria-expanded', String(!details.hidden)); };
}
const pref = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const badge = Object.assign(document.createElement('button'), { id: 'clearBadge', type: 'button', hidden: true, ariaExpanded: 'false', ariaControls: 'clearDetails' });

const details = Object.assign(document.createElement('ul'), { id: 'clearDetails', hidden: true });
const spaceItems = () => A.items().filter((it) => {
  const d = A.catalog[it.type], p = d && A.props(it);
  return p && !d.noCollide && !d.electrical && p.h > 0.05;
}).map((it) => {
  const p = A.props(it);
  return { it, name: A.catalog[it.type].name, poly: itemPoly(it), lo: p.y, hi: p.y + p.h };
});
function hideDetails() {
  details.hidden = true;
  badge.setAttribute('aria-expanded', 'false');
}

function clearRoute() { clear(routeG); A?.invalidate(); }
function routeDown(e) {
  const h = A.floorPoint(e);
  if (!h) return;
  const p = [h.x, -h.z];
  if (!routeStart) { clearRoute(); routeStart = p; A.flash('Geçişin varış noktasına tıkla.'); return; }
  const result = passageRoute(A.plan(), spaceItems().filter(({ lo, hi }) => lo < 1.8 && hi > 0.05).map(({ poly }) => poly), routeStart, p);
  routeStart = null; clearRoute();
  if (!result.path) {
    A.flash(result.tooLarge ? 'Bu plan otomatik geçiş kontrolü için fazla büyük.' : result.endpoint
      ? 'Başlangıç veya varışın çevresinde 80 cm boşluk yok.' : 'Bu iki nokta arasında 80 cm geçiş bulunamadı.');
    return;
  }
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(result.path.map(v3)), ROUTE);
  line.renderOrder = 1002; routeG.add(line); routeVersion = A.version(); A.invalidate();
  A.flash('Bu noktalar arasında yaklaşık 80 cm genişlikte geçiş var.');
}

// Pointer down with the Ölç tool: first click starts, second click finishes a measurement.
export function down(e) {
  if (routeMode) return routeDown(e);
  const p = pickPoint(e);
  if (!p) return;
  if (!pending) { pending = cursor = p; return; }
  const pair = [pending, p]; pending = cursor = null;
  if (Math.hypot(pair[0][0] - p[0], pair[0][1] - p[1]) >= 0.005) A.saveDimensions([...A.dimensions(), pair]);
}

// Called every frame; rebuilds only what changed. Returns true when the overlays changed (the view must be drawn).
export function update() {
  const mode = A.mode(), pt = A.ptOn(), sel = A.selected(), vis = mode !== 3 && !pt;
  let changed = root.visible !== vis;
  root.visible = vis;
  if (!root.visible) { badge.hidden = true; hideDetails(); return changed; }

  if (routeMode && A.tool() !== 'measure') document.querySelector('#measureRoute').click();
  const done = A.dimensions();

  const mk = JSON.stringify([done, pending, cursor]);
  if (mk !== measKey) {
    measKey = mk; clear(measG); changed = true;
    for (const [p, q] of done) dimLine(measG, p, q, MEAS);
    if (pending && cursor) dimLine(measG, pending, cursor, MEAS, ' live');
  }

  const p = sel && A.props(sel), on = document.querySelector('#clearance').checked, version = A.version();
  const sk = mode === 1 && A.tool() === 'move' && sel ? [sel.uid, sel.x, sel.z, p.w, p.d, sel.rot, on].join() : '';
  if (sk !== selKey || (sk && version !== selVersion)) {
    selKey = sk; selVersion = version; clear(selG); changed = true;
    if (sk) {
      const { ex, ez } = itemAxes(sel.rot || 0), c = [sel.x, -sel.z];
      const neighbours = edgesOf(spaceItems().filter((o) => o.it !== sel && o.lo < p.y + p.h && o.hi > p.y).map((o) => o.poly));
      const obstacles = [...segs, ...neighbours];
      for (const [dir, half, front] of [[ex, p.w / 2], [ez, p.d / 2, true], [ex.map((v) => -v), p.w / 2], [ez.map((v) => -v), p.d / 2]]) {
        const s = [c[0] + dir[0] * half, c[1] + dir[1] * half], t = rayHit(s[0], s[1], dir[0], dir[1], obstacles, 3);
        if (t != null && t > 0.005) {
          const tight = on && front && t < 0.8;
          dimLine(selG, s, [s[0] + dir[0] * t, s[1] + dir[1] * t], tight ? TIGHT : SEL, tight ? ' tight' : ' sel');
        }
      }
    }
  }

  const ck = on ? sk + mode : '';
  if (version !== routeVersion && routeG.children.length) clearRoute();
  if (ck !== clrKey || (on && version !== clrVersion)) {
    clrKey = ck; clrVersion = version; clear(clrG); found = []; changed = true;
    if (on) {
      const swings = A.doorSwings.map((s) => {
        const room = roomAt(A.ROOMS, s.hx + s.ox * 0.4, s.hy + s.oy * 0.4) || 'Oda';
        return { poly: swingPoly(s), name: `${room} kapısı açılımı` };
      });
      const items = spaceItems();
      found = conflicts(items.filter((o) => !o.it.fitted && o.lo <= 1), [...swings, ...zones]);
      const boxes = items.map((item) => bounds(item.poly));
      for (const [i, item] of items.entries()) for (let j = i + 1; j < items.length; j++) {
        if (!intersects(boxes[i], boxes[j])) continue;
        const other = items[j];
        if (Math.min(item.hi, other.hi) - Math.max(item.lo, other.lo) > 0.015 && overlapDepth(item.poly, other.poly) > 0.015) {
          found.push({ item, zone: other, overlap: true });
        }
      }
      if (mode === 1) {
        const shown = new Set();
        for (const { item, zone } of found) {
          if (!shown.has(zone)) { shown.add(zone); fill(clrG, zone.poly, ZONE_FILL, RED_LINE); }
          if (!shown.has(item)) { shown.add(item); fill(clrG, item.poly, ITEM_FILL); }
        }
      }
    }
    badge.textContent = `⚠ ${found.length} yerleşim uyarısı`;
    details.replaceChildren(...found.map(({ item, zone, overlap }) => Object.assign(document.createElement('li'), {
      textContent: overlap ? `${item.name} ve ${zone.name} üst üste` : `${item.name} · ${zone.name}`
    })));
  }
  badge.hidden = !found.length;
  if (badge.hidden) hideDetails();
  return changed;
}
