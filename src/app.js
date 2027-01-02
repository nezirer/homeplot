import { roomArea, roomHoles } from './rooms-geo.js';
import { normalize, matchesSearch } from './catalog-filter.js';
import { getPhoto, putPhoto } from './photos-db.js';
import { downloadBlob, exportPresentation, exportProject } from './project-backup.js';
import { planSheet } from './plan-sheet.js';
import { listRows } from './shoplist.js';
import { snapElectrical } from './electrical.js';
import { COLOUR_HEX, HANDLE_HEX, pocketLayout, sashLayout } from './opening-style.js';
import { SWING_LIMIT, leafPose, maxSwing, slideTravel } from './door-geo.js';
import { doorRigs, initDoors, syncDoors, tickDoors, doorBlocks, doorSymbols, toggleDoor, pickDoor, hoverDoor, aimDoor, aimedDoor, editDoor, doorInfo, previewDoor } from './doors.js';
import { thumb, disposeModel } from './catalog-thumbs.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { parseRequest } from './reqparse.js';
import { createMirror, pickNotes } from './notes-mirror.js';
import { WALL_H, WALLS, OPENINGS, ROOMS, DEFAULT_ITEMS, PLAN, PLAN_ETAG, PROJECT, applyPlan } from './plan.js';
import { keys as projectKeys, HOME } from './projects.js';
import { openDesign, unpackDesignImport, changedDesigns } from './design-storage.js';

import { CATALOG, DETAIL, mat, loadModels, loadGlb, parseGlb, registerUserModel, unregisterUserModel } from './catalog.js';
import { validateMeta, checkSize, makeId, storeModel, deleteModel, allModels, readPack, PACK } from './usermodels.js';
import { CATS } from './catalog-filter.js';
import { loadCatalogProducts } from './catalog-products.js';
await loadModels(); // GLB models join CATALOG before the save is loaded and built
loadCatalogProducts(CATALOG);
import { migrate, freshState as fresh, OLD_WALL_COLOR, mm, shiftSnapshot, addShift, importDesign } from './state.js';
import { initProducts, renderProductFields } from './products.js';
import { renumberPaint, cutIndexed, copyIndexed, pickFace, roomWallFaces, polyArea } from './structure-geo.js';
import { variantStore, VariantConflict } from './variants.js';
import { initVariants } from './variants-ui.js';
import { copyScene } from './compare-view.js';
import * as measure from './measure.js';
import { hintItems, hintNode } from './hints.js';
import { openHelp } from './help.js';
import * as structure from './structure.js';
import { initStructTab } from './struct-tab.js';
import { footprint, labelPoint, freeSpot, passageZones, pointInPoly } from './measure-geo.js';
import { clampEye, eyeText, EYE_RATE } from './eye-height.js';
import { initRender } from './render.js';
import { isActive, requestStatus, runnerStatus, RUNNERS } from './ai-ui-logic.js';
import { initChat } from './chat-ui.js';
import { chatContext, tools, applyActions, previewActions } from './chat-tools.js';
import { initAI, startJob, onInfo, openSettings, cancel as cancelJob, drawRequest, modelRequestJobs, requestRunner, drawingOptions } from './ai-ui.js';
import { modals, MOD, ask, overlayOpen } from './dialogs.js';

const $ = (s) => document.querySelector(s);
const DEG = Math.PI / 180;
// plan bounds in three coords (x, z = -planY); center = plan.json "center" (plan coords) or the walls' bbox centre
// a plan with no walls yet (new "Duvarları kendin çiz" project): a 12 × 10 m area around the origin; Yapı edits update it
const wallBox = () => (WALLS.length ? WALLS.reduce((b, [x1, y1, x2, y2]) => [Math.min(b[0], x1, x2), Math.max(b[1], x1, x2), Math.min(b[2], -y1, -y2), Math.max(b[3], -y1, -y2)], [Infinity, -Infinity, Infinity, -Infinity]) : [-6, 6, -5, 5]);
const BOX = wallBox();
const [CX, CZ] = PLAN.center ? [PLAN.center[0], -PLAN.center[1]] : [(BOX[0] + BOX[1]) / 2, (BOX[2] + BOX[3]) / 2];
const VIEW = Math.min(18, Math.max(6, BOX[1] - BOX[0] + 2, BOX[3] - BOX[2] + 2)); // plan view height (m): whole plan, 18 at most
const KEYS = projectKeys(PROJECT), STORE = KEYS.store; // project 'ev': the original keys (ev-tasarim-v1, ev-variants)
const designStorage = await openDesign(PROJECT, ask,
  (data) => downloadBlob(PROJECT + '-kurtarma.json', new Blob([JSON.stringify(data)], { type: 'application/json' })),
  () => { if (uiUp) { syncNotesFile(); syncReqFile(); } });
const variants = variantStore(() => designStorage, STORE, KEYS.index); // active design variant's key; just STORE without variants

// ---------- state ----------
const FLOORS = {
  'Meşe': { k: 'wood', c: '#b88a5a' }, 'Ceviz': { k: 'wood', c: '#6b4a32' }, 'Açık ahşap': { k: 'wood', c: '#c9a87f' },
  'Gri ahşap': { k: 'wood', c: '#9a948c' }, 'Beyaz mermer': { k: 'marble', c: '#efeee9' }, 'Gri mermer': { k: 'marble', c: '#8e8c8a' }, 'Gri seramik': { k: 'tile', c: '#b9b9b4' },
  'Bej seramik': { k: 'tile', c: '#d8ccb8' }, 'Antrasit seramik': { k: 'tile', c: '#55575a' }, 'Beton': { k: 'concrete', c: '#9c9c98' },
  // measured from photos of a real flat
  'Laminat meşe': { k: 'wood', c: '#b39a7c', len: 1.2 }, 'Koyu ahşap seramik': { k: 'wood', c: '#5e4a3a', len: 1.2 }, 'Ahşap seramik': { k: 'wood', c: '#a99a86', len: 1.2 },
  // CC0 photo textures from polyhaven.com (assets/polyhaven); len = real-world width of one image in meters
  'Foto laminat': { k: 'photo', ph: 'laminate_floor_02', c: '#a07c58', len: 1.7 }, 'Foto balıksırtı': { k: 'photo', ph: 'herringbone_parquet', c: '#8a6440', len: 3.4 },
  'Foto mermer': { k: 'photo', ph: 'marble_01', c: '#e4e1db', len: 1.5 }, 'Foto seramik': { k: 'photo', ph: 'floor_tiles_06', c: '#b8b2a8', len: 3 },
  'Carrara': { k: 'stone', file: 'carrara', c: '#dadbd7', len: 1 }, 'Calacatta': { k: 'stone', file: 'calacatta', c: '#dfddd6', len: 1 },
  'Emperador': { k: 'stone', file: 'emperador', c: '#70594c', len: 1 }, 'Nero Marquina': { k: 'stone', file: 'nero-marquina', c: '#333334', len: 1 },
  'Traverten': { k: 'stone', file: 'travertine', c: '#c9baa4', len: 1 },
};
const WALL_COLOR = '#a8a7a4'; // a warm light grey
const WALL_SWATCHES = [WALL_COLOR, OLD_WALL_COLOR, '#ffffff', '#e8dfd0', '#d9cbb5', '#c7b8a5', '#b5c4b1', '#8fa89a', '#9fb4c7', '#5d7287', '#2f3e46', '#c98a6b', '#e2c290', '#7a5c4f', '#3b3b3b'];

let uidSeq = 1;
const newItem = (o) => ({ uid: uidSeq++, rot: 0, ...o });
const stateDeps = {
  defaults: DEFAULT_ITEMS, catalog: CATALOG, walls: WALLS, wallColor: WALL_COLOR, newItem,
  backup: (s) => { try { localStorage.setItem(STORE + '-backup-v' + s.v, JSON.stringify(s)); } catch {} },
};
const freshState = () => ({ ...fresh(stateDeps), notes: [] });
const blankState = () => ({ ...freshState(), ...variants.shared() }); // a variant without a save keeps the house's notes/requests
let loadError = null; // shown via flash() once the UI exists
// Why the design is not in browser storage right now (null = saved). Shown in the hint bar until a save works again;
// while set, live reload waits (window.evUnsaved) and closing the tab asks first.
let saveProblem = null, uiUp = false;
const keepKeys = new Set(); // unreadable saves that could not be copied: never overwritten (load)
let state = load() || blankState();
if (state.notes) state.notes = state.notes.filter((n) => n.text?.trim() || n.photos?.length); // an empty pin left open at reload = misclick (saved with the next save)
const history = [], future = [];
let editOrder = 0;
function recordDesignEdit() {
  flushShift();
  history.push({ snapshot: lastSaved, order: ++editOrder });
  if (history.length > 60) history.shift();
  future.length = 0;
  structure.clearRedo();
}

function load(id) { // id: a design variant (default: the active one)
  try {
    const s = variants.read(id);
    if (!s || !Array.isArray(s.items)) return null;
    uidSeq = Math.max(uidSeq, ...s.items.map((i) => (i.uid || 0) + 1)); // never lower: compare loads other variants
    s.items.forEach((i) => { i.uid ??= uidSeq++; }); // repair items duplicated before dupSel set a uid
    return migrate(s, stateDeps);
  } catch (err) { // keep the unreadable save: the next save() would overwrite STORE
    console.error('load failed', err);
    keepKeys.add(variants.key(id));
    loadError = 'Kayıt okunamadı. Eski kayıt korunuyor.';
    return null;
  }
}
function persist() {
  let problem = null;
  if (keepKeys.has(variants.key())) problem = 'Kayıt okunamadı ve korunuyor: değişiklikler kaydedilmiyor. ⋯ → Tasarımı dışa aktar ile indir.';
  else try { variants.write(lastSaved); } catch (err) {
    console.error('save failed', err);
    problem = err instanceof VariantConflict
      ? 'Bu tasarım başka bir sekmede değişti; buradaki değişiklikler kaydedilmedi. ⋯ → Tasarımı dışa aktar ile indir, sonra sayfayı yenile.'
      : 'Tasarım kaydedilemedi. ⋯ → Tasarımı dışa aktar ile indir.';
  }
  const was = saveProblem;
  saveProblem = problem; window.evUnsaved = !!problem;
  const say = (m) => { if (uiUp) flash(m); else loadError ??= m; }; // flash() needs the UI (flashTimer)
  if (problem) say(problem); else if (was) say('Tasarım yeniden kaydedildi.');
  return !problem;
}
addEventListener('beforeunload', (e) => { if (saveProblem) e.preventDefault(); });
function save(pushHistory = true) {
  if (pushHistory) recordDesignEdit();
  lastSaved = JSON.stringify(state);
  persist();
  onSaved();
}
let onSaved = () => {}; // set once the UI exists
let lastSaved = JSON.stringify(state);
// Deltas of items a Yapı wall move carried (shiftItems), not yet applied to the design history. They are applied in
// one pass (shiftSnapshot) before anything is pushed onto history/future or restored from it, or after a short pause.
const shiftPend = new Map();
let shiftTimer = 0;
function flushShift() {
  clearTimeout(shiftTimer);
  if (!shiftPend.size) return;
  for (const entry of [...history, ...future]) entry.snapshot = shiftSnapshot(entry.snapshot, shiftPend);
  shiftPend.clear();
}

// ---------- renderer / scene ----------
const view = $('#view');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const MAX_ANISO = renderer.capabilities.getMaxAnisotropy();
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
view.appendChild(renderer.domElement);
// Render on demand: the loop below draws only while something can change the picture (an input event or a scene rebuild
// in the last DRAW_HOT ms, a moving camera, a resized canvas, the Ölç overlays changing), plus one heartbeat frame a
// second as a safety net for async changes nothing announced. An idle view used to redraw (with GTAO in 3D) every frame.
const DRAW_HOT = 500, DRAW_BEAT = 3000, DRAW_BEAT_WALK = 1000; // Gez keeps the faster heartbeat
let drawUntil = 0;
function invalidate(ms = DRAW_HOT) { drawUntil = Math.max(drawUntil, performance.now() + ms); }
for (const ev of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel', 'keydown', 'keyup', 'input', 'change', 'click',
  'dragenter', 'dragover', 'dragleave', 'drop', 'resize', 'focus', 'blur', 'storage', 'visibilitychange', 'touchstart', 'touchmove'])
  addEventListener(ev, () => invalidate(), { capture: true, passive: true });
THREE.DefaultLoadingManager.onProgress = () => invalidate(); // textures and GLBs finished loading
const labelR = new CSS2DRenderer();
labelR.domElement.className = 'labels';
view.appendChild(labelR.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#e6ebef');
// soft image-based light: reflections on gloss cabinets, glass and marble
// Dimmed to 35 %: at full strength black stone tops and marble mirrored the bright env box and read as white.
const envScene = new RoomEnvironment();
envScene.traverse((o) => {
  if (o.isLight) o.intensity *= 0.35;
  if (o.material?.color) o.material.color.multiplyScalar(0.35);
});
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(envScene, 0.04).texture;
scene.add(new THREE.HemisphereLight('#ffffff', '#cfcac2', 1.0));
scene.add(new THREE.AmbientLight('#ffffff', 0.25));
const sun = new THREE.DirectionalLight('#fff8ee', 1.8);
sun.position.set(CX + 6, 14, CZ + 5);
sun.target.position.set(CX, 0, CZ);
sun.castShadow = true;
sun.shadow.autoUpdate = false;
function invalidateShadow() {
  sun.shadow.needsUpdate = true;
  invalidate();
}
renderer.domElement.addEventListener('webglcontextrestored', invalidateShadow);
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.normalBias = 0.02;
Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11, far: 40 });
function fitSunShadow() { // the shadow box must hold the whole plan (a 25 m flat lost its far shadows with a fixed +-11 m); 4096 px stays
  const r = Math.max(11, Math.hypot(BOX[1] - BOX[0], BOX[3] - BOX[2]) / 2 + 1), c = sun.shadow.camera;
  Object.assign(c, { left: -r, right: r, top: r, bottom: -r, far: 30 + r }); c.updateProjectionMatrix();
}
sun.shadow.bias = -0.0005;
fitSunShadow();
scene.add(sun, sun.target);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: '#dde2e6' }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.06; ground.receiveShadow = true;
scene.add(ground);

const wallGroup = new THREE.Group(), roomGroup = new THREE.Group(), ceilGroup = new THREE.Group(), itemGroup = new THREE.Group();
const noteGroup = new THREE.Group();
scene.add(wallGroup, roomGroup, ceilGroup, itemGroup, noteGroup);
const paintGroup = new THREE.Group(), STRIP_MATS = new Map(); // Duvar boya marks in the plan view (paintMarks)
scene.add(paintGroup);

// ---------- textures ----------
const texCache = {};
const texLoader = new THREE.TextureLoader();
function floorTexture(name) {
  if (name && typeof name === 'object') return stoneTexture(name);
  if (texCache[name]) return texCache[name];
  const { k, c, len = 1, ph, file } = FLOORS[name] || FLOORS['Meşe'];
  if (file) {
    const t = texLoader.load(`assets/marble/${file}.jpg`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / len, 1 / len); t.anisotropy = MAX_ANISO; t.colorSpace = THREE.SRGBColorSpace;
    return (texCache[name] = new THREE.MeshStandardMaterial({ map: t, roughness: 0.25 }));
  }
  if (ph) { // floors UVs are in meters, so repeat = 1 / image width
    const ld = (m, srgb) => {
      const t = texLoader.load(`assets/polyhaven/${ph}_${m}_1k.jpg`);
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / len, 1 / len); t.anisotropy = MAX_ANISO;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    return (texCache[name] = new THREE.MeshStandardMaterial({ map: ld('diff', true), roughnessMap: ld('rough'), normalMap: ld('nor_gl') }));
  }
  const cv = document.createElement('canvas'); cv.width = cv.height = 1024;
  const g = cv.getContext('2d'), base = new THREE.Color(c);
  g.scale(2, 2); // drawn in 512 units, rendered at 2x for sharper close-ups
  const tone = (l) => base.clone().offsetHSL(0, 0, l).getStyle();
  let size = 1, sizeX = len; // meters covered by the canvas (wood: planks 0.2 wide, `len` long)
  if (k === 'wood') { // 0.2 m planks: per-plank tone, wavy grain, a few knots, light bevel seams
    cv.width = cv.height = 2048; g.scale(2, 2); // resizing resets the transform
    const P = 1024 / 5;
    for (let r = 0; r < 5; r++) {
      const y = r * P, off = ((r * 0.37) % 1) * 1024;
      for (const x0 of [off - 1024, off]) {
        g.save(); g.beginPath(); g.rect(x0, y, 1024, P); g.clip();
        g.fillStyle = tone((Math.random() - 0.5) * 0.045); g.fillRect(x0, y, 1024, P); // photos: planks differ only slightly, the grain carries the look
        for (let i = 0; i < 38; i++) { // grain
          const gy = y + Math.random() * P, amp = 2 + Math.random() * 5, ph = Math.random() * 6;
          g.strokeStyle = tone((Math.random() - 0.6) * 0.18); g.globalAlpha = 0.22 + Math.random() * 0.22;
          g.lineWidth = 0.6 + Math.random() * 1.6; g.beginPath();
          for (let x = 0; x <= 1024; x += 32) g.lineTo(x0 + x, gy + Math.sin(x / 140 + ph) * amp);
          g.stroke();
        }
        if (Math.random() < 0.5) { // knot
          const kx = x0 + 100 + Math.random() * 820, ky = y + 30 + Math.random() * (P - 60);
          g.globalAlpha = 0.35; g.fillStyle = tone(-0.18); g.beginPath(); g.ellipse(kx, ky, 14, 6, 0, 0, 7); g.fill();
        }
        g.restore(); g.globalAlpha = 1;
        g.fillStyle = tone(-0.1); g.fillRect(x0, y, 2, P);
      }
      g.fillStyle = tone(-0.1); g.fillRect(0, y, 1024, 2); g.fillStyle = tone(0.06); g.fillRect(0, y + 2, 1024, 1);
    }
  } else if (k === 'tile' || k === 'marble') {
    size = 1.2; sizeX = k === 'marble' ? 2.4 : 1.2; // marble = 60x120 tiles (2x2 per canvas)
    g.fillStyle = tone(0); g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 4000; i++) { g.fillStyle = tone((Math.random() - 0.5) * 0.06); g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2); }
    if (k === 'marble') {
      // grey veins: a few long diagonal random walks with fine branches, softly blurred;
      // the old free bezier loops read as scribbles on full-height bathroom walls
      g.filter = 'blur(0.6px)';
      for (let i = 0; i < 6; i++) {
        let x = Math.random() * 512, y = 0, a = 0.9 + Math.random() * 0.5;
        g.strokeStyle = base.getHSL({}).l < 0.6 ? `rgba(225,224,222,${0.25 + Math.random() * 0.2})` : `rgba(105,105,112,${0.12 + Math.random() * 0.12})`; // dark marble: pale veins
        g.lineWidth = 0.6 + Math.random() * 1.2;
        g.beginPath(); g.moveTo(x, y);
        while (y < 512) {
          a += (Math.random() - 0.5) * 0.35; x += Math.cos(a) * 9; y += Math.abs(Math.sin(a)) * 9 + 2; g.lineTo(x, y);
          if (Math.random() < 0.04) { g.stroke(); g.save(); g.lineWidth *= 0.5; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 60, y + 25 + Math.random() * 30); g.stroke(); g.restore(); g.beginPath(); g.moveTo(x, y); }
        }
        g.stroke();
      }
      g.filter = 'none';
    }
    g.fillStyle = k === 'tile' ? tone(0.12) : tone(-0.03);
    g.fillRect(0, 0, 512, 3); g.fillRect(0, 254, 512, 3); g.fillRect(0, 0, 3, 512); g.fillRect(254, 0, 3, 512);
  } else {
    g.fillStyle = tone(0); g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 9000; i++) { g.fillStyle = tone((Math.random() - 0.5) * 0.12); g.fillRect(Math.random() * 512, Math.random() * 512, 3, 3); }
    size = sizeX = 2;
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / sizeX, 1 / size);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = MAX_ANISO;
  return (texCache[name] = new THREE.MeshStandardMaterial({ map: t, roughness: k === 'marble' ? 0.25 : 0.7 }));
}

// A configured stone surface is stored with its material name, so wall/room reindexing and variant copies keep it.
function stoneTexture(spec) {
  const entry = FLOORS[spec.name];
  if (!entry || entry.k !== 'stone') return floorTexture('Meşe');
  const key = 'stone:' + JSON.stringify(spec);
  if (texCache[key]) return texCache[key];
  const width = Math.max(0.2, Math.min(3, Number(spec.width) || 1.2));
  const height = Math.max(0.2, Math.min(3, Number(spec.height) || 0.6));
  const grout = Math.max(0, Math.min(0.03, Number(spec.grout) || 0));
  const vein = Math.max(0.25, Math.min(4, Number(spec.scale) || 1));
  const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 512;
  const ctx = canvas.getContext('2d'); ctx.fillStyle = entry.c; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1 / (width * 2), 1 / height); texture.center.set(0.5, 0.5);
  texture.anisotropy = MAX_ANISO;
  const material = new THREE.MeshStandardMaterial({ map: texture, roughness: spec.finish === 'honed' ? 0.75 : 0.2 });
  texCache[key] = material;
  const image = new Image();
  image.onload = () => {
    for (let i = 0; i < 2; i++) {
      ctx.save(); ctx.beginPath(); ctx.rect(i * 512, 0, 512, 512); ctx.clip();
      ctx.translate(i * 512 + 256, 256);
      if (spec.bookmatch && i) ctx.scale(-1, 1);
      ctx.rotate((Number(spec.direction) || 0) * Math.PI / 180);
      const size = 512 * vein;
      for (let y = -768; y < 768; y += size) for (let x = -768; x < 768; x += size)
        ctx.drawImage(image, x, y, size, size);
      ctx.restore();
    }
    if (grout) {
      ctx.fillStyle = /^#[0-9a-f]{6}$/i.test(spec.groutColor) ? spec.groutColor : '#c9c5bf';
      const gx = Math.min(70, grout / width * 512), gy = Math.min(70, grout / height * 512);
      ctx.fillRect(0, 0, 1024, gy); ctx.fillRect(0, 0, gx, 512); ctx.fillRect(512, 0, gx, 512);
    }
    texture.needsUpdate = true; invalidate();
  };
  image.src = `assets/marble/${entry.file}.jpg`;
  return material;
}

// ---------- walls ----------
const wallMats = {};
// A wall paint value is a colour or a stone spec ({ name, … }): the flat colour that stands for it, and the one picked in Duvar boya
const paintCss = (c) => FLOORS[typeof c === 'object' ? c?.name : c]?.c || (typeof c === 'string' ? c : '#aaaaaa');
const pickedPaint = () => ($('#paintMaterial').value ? stoneSpec($('#paintMaterial').value, 'wallStone') : $('#paintColor').value);
const wallMat = (c) => (c && typeof c === 'object') || FLOORS[c]?.k === 'stone' ? floorTexture(c) : (wallMats[c] ||= new THREE.MeshStandardMaterial({ color: c, roughness: 0.9 }));
const TOP_MAT = new THREE.MeshStandardMaterial({ color: '#4a4a4a' });
const GLASS_MAT = new THREE.MeshStandardMaterial({ color: '#bcd8e6', transparent: true, opacity: 0.3, roughness: 0.05, depthWrite: false });
const DOOR_MAT = new THREE.MeshStandardMaterial({ color: '#f4f3ef', roughness: 0.4 }); // 1.6 white steel entrance door
let colliders = []; // [x0, z0, x1, z1] in three coords
const doorSwings = []; // hinged interior doors, plan coords: hinge, open/closed leaf directions, radius (clearance check)

function boxAlongWall(w, depth, s, e, y0, y1, mats) {
  const [x1, y1p, x2, y2p] = w, L = Math.hypot(x2 - x1, y2p - y1p), ux = (x2 - x1) / L, uy = (y2p - y1p) / L;
  const m = new THREE.Mesh(new THREE.BoxGeometry(e - s, y1 - y0, depth), mats);
  const mid = (s + e) / 2;
  m.position.set(x1 + ux * mid, (y0 + y1) / 2, -(y1p + uy * mid));
  m.rotation.y = Math.atan2(uy, ux);
  m.castShadow = m.receiveShadow = true;
  return m;
}
function rectOf(mesh) {
  const b = new THREE.Box3().setFromObject(mesh);
  return [b.min.x, b.min.z, b.max.x, b.max.z];
}

const FRAME_MAT = new THREE.MeshStandardMaterial({ color: '#2b2c2e', roughness: 0.5 }); // 2.1 anthracite PVC
const DOORFRAME_MAT = new THREE.MeshStandardMaterial({ color: '#f4f3ef', roughness: 0.5 }); // 1.5 white casing
const TRIM_MAT = new THREE.MeshStandardMaterial({ color: '#f4f3ef', roughness: 0.5 }); // 1.4 baseboard

// Glass + anthracite PVC: 6 cm outer frame, opening sashes get their own 5 cm frame + lever.
// Window: bottom fixed pane up to a transom at 0.75 m; above it a wide fixed pane and a narrower opening sash.
// Balcony door: two sashes; `half` leaves the right one open so the walk mode can reach the balcony.
const LEVER_MAT = new THREE.MeshStandardMaterial({ color: '#d7d7d7', metalness: 0.7, roughness: 0.3 });
const appearanceMats = {};
function appearanceMat(colour, fallback, glass = false) {
  if (!colour) return fallback;
  const key = `${glass ? 'glass:' : 'solid:'}${colour}`;
  return appearanceMats[key] ||= new THREE.MeshStandardMaterial(glass
    ? { color: colour === 'tinted' ? '#738b98' : '#e5edf0', transparent: true, opacity: colour === 'frosted' ? 0.7 : 0.5, roughness: colour === 'frosted' ? 0.8 : 0.1, depthWrite: false }
    : { color: colour, roughness: 0.45 });
}
function glazing(w, t, s, e, y0, y1, half, style = {}) {
  const f = 0.06, fd = Math.min(t, 0.08), out = [], glass = [], moving = [];
  const frameMat = appearanceMat(COLOUR_HEX[style.frame], FRAME_MAT), glassMat = appearanceMat(style.glass === 'clear' ? null : style.glass, GLASS_MAT, true);
  const fr = (a, b, c, d, dep = fd) => out.push(boxAlongWall(w, dep, a, b, c, d, frameMat));
  const gl = (a, b, c, d) => { const g = boxAlongWall(w, 0.012, a, b, c, d, glassMat); g.castShadow = false; out.push(g); glass.push(g); };
  const sash = (a, b, c, d, leverAt) => { // opening sash: inner frame + lever
    const k = 0.05; fr(a, a + k, c, d, fd - 0.01); fr(b - k, b, c, d, fd - 0.01); fr(a + k, b - k, c, c + k, fd - 0.01); fr(a + k, b - k, d - k, d, fd - 0.01);
    if (leverAt != null) out.push(boxAlongWall(w, fd + 0.06, leverAt - 0.012, leverAt + 0.012, (c + d) / 2 - 0.07, (c + d) / 2 + 0.07, LEVER_MAT));
  };
  fr(s, s + f, y0, y1); fr(e - f, e, y0, y1); fr(s + f, e - f, y1 - f, y1);
  if (style.window && style.window !== 'default') {
    fr(s + f, e - f, y0, y0 + f);
    if (['sliding', 'tilt'].includes(style.window) && e - s > 2 * f && y1 - y0 > 2 * f) {
      const bottom = y0 + f, top = y1 - f, theta = Math.atan2(w[3] - w[1], w[2] - w[0]);
      const ux = Math.cos(theta), uy = Math.sin(theta), mid = (s + e) / 2;
      const inside = ROOMS.some(([, , pts]) => pointInPoly(w[0] + ux * mid - uy * (t / 2 + 0.2), w[1] + uy * mid + ux * (t / 2 + 0.2), pts)) ? 1 : -1;
      for (const pane of sashLayout(s + f, e - f, style.window, style.sash)) {
        const { a, b, track } = pane, k = Math.min(0.045, (b - a) / 4, (top - bottom) / 4);
        const start = out.length, depth = fd * (track ? 0.42 : 0.8);
        fr(a, a + k, bottom, top, depth); fr(b - k, b, bottom, top, depth);
        fr(a + k, b - k, bottom, bottom + k, depth); fr(a + k, b - k, top - k, top, depth);
        gl(a + k, b - k, bottom + k, top - k);
        if (pane.handle) {
          const y = (bottom + top) / 2, h = Math.min(0.07, (top - bottom) / 3);
          const handle = boxAlongWall(w, 0.028, b - k * 0.8, b - k * 0.2, y - h, y + h, LEVER_MAT);
          offsetNormal(handle, w, inside * (depth / 2 + 0.014)); out.push(handle);
        }
        const pivot = new THREE.Vector3(w[0] + ux * a, bottom, -w[1] - uy * a);
        const axis = pane.tilt ? new THREE.Vector3(ux, 0, -uy) : new THREE.Vector3(0, 1, 0);
        const angle = inside * (pane.tilt ? -8 : pane.turn ? 75 : 0) * DEG;
        for (const part of out.slice(start)) {
          offsetNormal(part, w, inside * track * fd * 0.25);
          if (angle) {
            part.position.sub(pivot).applyAxisAngle(axis, angle).add(pivot);
            part.rotateOnWorldAxis(axis, angle);
          }
          planHide(part);
        }
        if (pane.handle) moving.push({ ...pane, depth, inside, parts: out.slice(start) });
      }
    } else {
      gl(s + f, e - f, y0 + f, y1 - f);
      if (style.window === 'multi') {
        const mid = (s + e) / 2; fr(mid - 0.025, mid + 0.025, y0 + f, y1 - f);
        fr(s + f, e - f, (y0 + y1) / 2 - 0.025, (y0 + y1) / 2 + 0.025);
      }
    }
  } else if (half) {
    const mid = (s + e) / 2;
    sash(s + f, mid, y0, y1 - f, mid - 0.03);
    gl(s + f + 0.05, mid - 0.05, y0 + 0.05, y1 - f - 0.05);
    fr(mid, mid + 0.02, y0, y1 - f);
  } else {
    const tr = y0 < 0.6 ? 0.75 : y0 + 0.3;
    fr(s + f, e - f, y0, y0 + f); fr(s + f, e - f, tr - 0.035, tr + 0.035);
    gl(s + f, e - f, y0 + f, tr - 0.035);
    if (e - s > 0.9) {
      const m = s + (e - s) * 0.58; // wide fixed pane left, opening sash right
      fr(m - 0.035, m + 0.035, tr, y1 - f);
      gl(s + f, m - 0.035, tr + 0.035, y1 - f);
      sash(m + 0.035, e - f, tr + 0.035, y1 - f, e - f - 0.06);
      gl(m + 0.085, e - f - 0.05, tr + 0.085, y1 - f - 0.05);
    } else {
      sash(s + f, e - f, tr + 0.035, y1 - f, e - f - 0.06);
      gl(s + f + 0.05, e - f - 0.05, tr + 0.085, y1 - f - 0.05);
    }
  }
  return { meshes: out, glass, moving };
}
const RAIL_GLASS = new THREE.MeshStandardMaterial({ color: '#5d6a70', transparent: true, opacity: 0.45, roughness: 0.1, depthWrite: false });

let builtLow = false; // walls are built cut at LOW_H (closed tops) while the low-walls section view is on
// Free what a rebuild throws away: every geometry (GPU buffers) and the materials made for that build only
// (userData.own: tile strips with their cloned map, door handles). Shared/cached materials stay. Before this, every
// buildWalls (each Plan <-> 3D switch with low walls, paint, wall colour) leaked ~1400 GL buffers.
function freeGroup(g) {
  g.traverse((o) => {
    o.geometry?.dispose();
    for (const m of [].concat(o.material || [])) if (m.userData.own) { m.map?.dispose(); m.dispose(); }
  });
}
// Only an opening drag guarantees unchanged rooms, wall finishes and wall layout.
let wallParts = [];
function buildWalls(openingOnly = false) {
  if (doorRigs.length) aimDoor(null);
  const previous = openingOnly && builtLow === isLow() ? wallParts : [];
  const discarded = new Set(wallGroup.children);
  wallParts = [];
  wallGroup.clear();
  invalidateShadow();
  builtLow = isLow();
  const cut = builtLow ? LOW_H : Infinity;
  colliders = []; doorSwings.length = 0; doorRigs.length = 0;
  const base = wallMat(state.wallColor);
  WALLS.forEach((w, wi) => {
    const [x1, y1, x2, y2, t, wallH = WALL_H] = w, len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 0.01) return;
    const ux = (x2 - x1) / len, uy = (y2 - y1) / len, wallAlongX = Math.abs(ux) > 0.5;
    const cuts = [];
    for (const [kind, ox, oy, sill, ow, oh, rot, style] of OPENINGS) {
      const along = (ox - x1) * ux + (oy - y1) * uy, perp = Math.abs(-(ox - x1) * uy + (oy - y1) * ux);
      if (perp > t / 2 + 0.12 || (Math.abs(Math.cos(rot * DEG)) > 0.5) !== wallAlongX || along < -0.05 || along > len + 0.05) continue;
      cuts.push({ kind, at: `${ox},${oy}`, s: Math.max(0, along - ow / 2), e: Math.min(len, along + ow / 2), z0: sill, z1: Math.min(wallH, sill + oh), style: style || {} });
    }
    cuts.sort((a, b) => a.s - b.s);
    const signature = JSON.stringify(cuts), cached = previous[wi];
    if (cached && cached.signature === signature) {
      for (const mesh of cached.meshes) {
        discarded.delete(mesh);
        wallGroup.add(mesh);
      }
      colliders.push(...cached.colliders);
      doorSwings.push(...cached.swings);
      doorRigs.push(...cached.doors);
      wallParts[wi] = cached;
      return;
    }
    const start = wallGroup.children.length, rectStart = colliders.length, swingStart = doorSwings.length, rigStart = doorRigs.length;
    const mats = [base, base, TOP_MAT, base, wallMat(state.paint[`${wi}:4`] || state.wallColor), wallMat(state.paint[`${wi}:5`] || state.wallColor)];
    const pockets = pocketLayout(cuts, len, t);
    cuts.forEach((c, i) => { c.pocket = pockets[i]; c.slide = slideTravel(cuts, i, len); });
    const pieces = [];
    const addAll = (list) => list.forEach((m) => wallGroup.add(m));
    let cur = 0;
    for (const c of cuts) {
      const pocket = c.pocket;
      const left = pocket?.side === -1 ? pocket.recess : 0;
      if (c.s - left > cur) pieces.push([cur, c.s - left, 0, wallH]);
      if (pocket?.recess) {
        const a = left ? c.s - left : c.e, b = a + pocket.recess;
        const skin = (t - pocket.depth) / 2;
        for (const sign of [-1, 1]) pieces.push([a, b, 0, c.z1, false, skin, sign * (t - skin) / 2]);
        if (c.z1 < wallH) pieces.push([a, b, c.z1, wallH]);
      }
      if (c.z0 > 0.01) pieces.push([c.s, c.e, 0, c.z0, true]);
      if (c.z1 < wallH - 0.01) pieces.push([c.s, c.e, c.z1, wallH, true]); // plan reads every opening as a cut
      if (c.kind === 'W') {
        addAll(glazing(w, t, c.s, c.e, c.z0, c.z1, false, c.style).meshes);
        addWindowSill(w, t, c);
      } else if (c.kind === 'G') {
        addBalconyDoor(w, wi, t, c);
      } else {
        const fd = t + 0.03, f = 0.05, casing = appearanceMat(COLOUR_HEX[c.style.frame], DOORFRAME_MAT); // door casing
        for (const side of [-1, 1]) {
          const a = side < 0 ? c.s : c.e - f;
          if (pocket?.recess && pocket.side === side) {
            const strip = (fd - pocket.depth) / 2;
            for (const sign of [-1, 1]) {
              const jamb = boxAlongWall(w, strip, a, a + f, 0, c.z1 - f, casing);
              offsetNormal(jamb, w, sign * (fd - strip) / 2); wallGroup.add(jamb); jamb.userData.door = c.at;
            }
          } else { const jamb = boxAlongWall(w, fd, a, a + f, 0, c.z1 - f, casing); jamb.userData.door = c.at; wallGroup.add(jamb); }
        }
        wallGroup.add(planHide(boxAlongWall(w, fd, c.s, c.e, c.z1 - f, c.z1, casing)));
        if (c.kind === 'E' && (!c.style.door || c.style.door === 'default') && [c.style.hinge, c.style.swing].every((v) => !v || v === 'default')) addEntranceDoor(w, wi, t, c, f);
        else if (c.kind === 'D' || c.kind === 'E') addDoorLeaf(w, wi, t, c, f);
      }
      if (c.kind === 'W' || c.kind === 'G') {
        // Draw the glazing above all 3D geometry so it remains legible in the overhead view.
        for (const offset of [-0.025, 0.025]) {
          const top = Math.max(WALL_H, wallH);
          const line = boxAlongWall(w, 0.012, c.s, c.e, top + 0.03, top + 0.04, FRAME_MAT);
          line.position.x -= uy * offset; line.position.z -= ux * offset;
          line.userData.plan = 'only'; line.visible = mode === 1; wallGroup.add(line);
        }
      }
      cur = Math.max(cur, c.e + (pocket?.side === 1 ? pocket.recess : 0));
    }
    if (cur < len) pieces.push([cur, len, 0, wallH]);
    if (wallH < WALL_H) { // balcony: 10 cm curb, tinted glass balustrade + black handrail instead of a solid parapet
      pieces.length = 0; pieces.push([0, len, 0, 0.1]);
      const rg = boxAlongWall(w, 0.015, 0, len, 0.1, wallH - 0.04, RAIL_GLASS); rg.castShadow = false; wallGroup.add(rg);
      wallGroup.add(boxAlongWall(w, 0.06, 0, len, wallH - 0.04, wallH + 0.01, FRAME_MAT)); // 2.7 enclosed balcony: glass from parapet to ceiling, black posts ~0.8 m apart
      const n = Math.max(1, Math.round(len / 0.8));
      for (let i = 0; i <= n; i++) { const a = (len / n) * i; wallGroup.add(boxAlongWall(w, 0.05, a - 0.025, a + 0.025, wallH, WALL_H, FRAME_MAT)); }
      wallGroup.add(boxAlongWall(w, 0.05, 0, len, WALL_H - 0.05, WALL_H, FRAME_MAT));
      const g = boxAlongWall(w, 0.012, 0, len, wallH, WALL_H - 0.05, GLASS_MAT); g.castShadow = false; wallGroup.add(g);
    }
    for (let [s, e, y0, y1p, overDoor, depth = t, offset = 0] of pieces) {
      if (y0 >= cut) continue;
      y1p = Math.min(y1p, cut); // section cut: a real top face instead of squashing the wall (doors and windows keep their size)
      const m = boxAlongWall(w, depth, s, e, y0, y1p, mats);
      if (offset) offsetNormal(m, w, offset);
      if (mats[4].map || mats[5].map) {
        const uv = m.geometry.attributes.uv, pos = m.geometry.attributes.position;
        for (let i = 16; i < 24; i++) uv.setXY(i, s + pos.getX(i) + (e - s) / 2, y0 + pos.getY(i) + (y1p - y0) / 2);
      }
      m.userData.wall = wi;
      if (overDoor) planHide(m);
      wallGroup.add(m);
      if (y0 < 0.5) colliders.push(rectOf(m));
    }
    wallParts[wi] = {
      signature, meshes: wallGroup.children.slice(start),
      colliders: colliders.slice(rectStart), swings: doorSwings.slice(swingStart), doors: doorRigs.slice(rigStart)
    };
  });
  for (const mesh of discarded) freeGroup(mesh);
  buildTrim();
  syncDoors();
  applyWallHeight();
  paintMarks(); // undo, variant switch, Tümüne
}

// Interior doors: white two-panel leaf with black lever, by default standing open at 90° into the room side
// (rooms win over the hall; between two rooms the smaller one, e.g. the en-suite bathroom).
// 2.4 grey marble sill on the room side: 3 cm slab from the frame to 3 cm past the wall face, 2 cm wider each side
function addWindowSill(w, t, c) {
  const [x1, y1, x2, y2] = w, L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L;
  const mid = (c.s + c.e) / 2, cx = x1 + ux * mid, cy = y1 + uy * mid;
  const sgn = [1, -1].find((k) => ROOMS.some(([, , pts]) => pointInPoly(cx - uy * k * (t / 2 + 0.4), cy + ux * k * (t / 2 + 0.4), pts)));
  if (!sgn) return;
  const a = Math.min(t, 0.08) / 2, b = t / 2 + 0.03, off = (a + b) / 2;
  const m = boxAlongWall(w, b - a, c.s - 0.02, c.e + 0.02, c.z0 - 0.01, c.z0 + 0.02, floorTexture('Gri mermer'));
  m.position.x += -uy * sgn * off; m.position.z -= ux * sgn * off;
  wallGroup.add(planHide(m));
}
const HANDLE_MAT = new THREE.MeshStandardMaterial({ color: '#1a1a1a', roughness: 0.4, metalness: 0.4 });
const PANEL_MAT = new THREE.MeshStandardMaterial({ color: '#fbfbf9', roughness: 0.45 });
// plan view = a cut below the lintels, so door openings read as gaps (setMode toggles userData.plan objects)
const planHide = (o) => { o.userData.plan = 'hide'; o.visible = mode !== 1; return o; };
// ---------- doors: fixed casing above, moving leaves here, each registered as a rig with doors.js ----------
const wallFrame = (w) => { const [x1, y1, x2, y2] = w, L = Math.hypot(x2 - x1, y2 - y1); return { x1, y1, ux: (x2 - x1) / L, uy: (y2 - y1) / L }; };
const roomSide = (w, t, c, pick) => { // unit normal of the wall towards the room the door belongs to
  const { x1, y1, ux, uy } = wallFrame(w), mid = (c.s + c.e) / 2, cx = x1 + ux * mid, cy = y1 + uy * mid;
  let best = null;
  for (const sgn of [1, -1]) {
    const nx = -uy * sgn, ny = ux * sgn, px = cx + nx * (t / 2 + 0.4), py = cy + ny * (t / 2 + 0.4);
    const room = ROOMS.find(([, , pts]) => pointInPoly(px, py, pts));
    if (!room) continue;
    const score = pick(room);
    if (!best || score < best.score) best = { score, nx, ny };
  }
  if (c.style.swing === 'left') return { nx: -uy, ny: ux };
  if (c.style.swing === 'right') return { nx: uy, ny: -ux };
  return best || { nx: -uy, ny: ux };
};
// A swing leaf hinged `along` the wall, `face` out from its centre line, closing towards `dir` (±1 along the wall).
function swingLeaf(w, along, face, n, dir, r, th) {
  const { x1, y1, ux, uy } = wallFrame(w);
  return { hx: x1 + ux * along + n.nx * face, hy: y1 + uy * along + n.ny * face, cx: dir * ux, cy: dir * uy, ox: n.nx, oy: n.ny, r, th };
}
function swingDoor(wi, c, leaves, def) {
  const gap = [wi, c.s, c.e];
  const max = Math.max(1, Math.min(SWING_LIMIT, ...leaves.map((l) => maxSwing(l, WALLS, gap))));
  const open = c.style.open, value = open == null ? def : Math.min(open, max);
  return { type: 'swing', leaves, max, def: value, openTo: value || Math.min(90, max) };
}
function slideDoor(w, c, a, b, th, move, pop, def, extra) { // a, b: distances of the closed panel along the wall
  const { x1, y1, ux, uy } = wallFrame(w), at = (d) => [x1 + ux * d, y1 + uy * d];
  return { type: 'slide', a: at(a), b: at(b), th, move: [ux * move, uy * move], pop, def: c.style.open == null ? def : Math.min(c.style.open, 100),
    openTo: c.style.open || 100, max: 100, ...extra };
}
// parts: one group per leaf (a swing leaf's meshes are local to it; a slider's are built closed, in place).
function addDoor(w, c, door, parts) {
  const lines = new THREE.Group();
  lines.userData.plan = 'only'; lines.visible = mode === 1;
  const hit = boxAlongWall(w, 0.06, c.s, c.e, 0, c.z1, GLASS_MAT); hit.updateMatrixWorld(true); // never drawn: aiming only
  for (const g of parts) { g.traverse((o) => { o.userData.door = c.at; }); wallGroup.add(g); }
  wallGroup.add(lines);
  doorRigs.push({ at: c.at, open: c.style.open, door, parts, lines, hit, y: c.z1 + 0.05, shown: door.def });
}
const leafGroup = (meshes) => { const g = new THREE.Group(); if (meshes.length) g.add(...meshes); return g; };
function addDoorLeaf(w, wi, t, c, f) {
  const W = c.e - c.s - 2 * f, H = c.z1 - f - 0.01, T = 0.04;
  const style = c.style, doorMat = appearanceMat(COLOUR_HEX[style.colour], DOOR_MAT), handleMat = appearanceMat(HANDLE_HEX[style.handle], HANDLE_MAT);
  const best = roomSide(w, t, c, (room) => (room[0].includes('Hol') ? 1000 : 0) + polyArea(room[2]));
  const { x1, y1, ux, uy } = wallFrame(w);
  if (style.door === 'pocket') { // shown open (in its pocket) by default, as before
    const { start, end, depth, side } = c.pocket, closed = c.s + 0.05, travel = side * (start - closed);
    const th = Math.min(T, depth * 0.8), leaf = boxAlongWall(w, th, closed, closed + end - start, 0.01, H, doorMat);
    addDoor(w, c, slideDoor(w, c, closed, closed + end - start, th, side * travel, [0, 0], 100, { pocket: true, wall: t }), [leafGroup([leaf])]);
    return;
  }
  if (style.door === 'sliding' || style.door === 'barn') { // closed by default; opens along the room face of the wall
    const parts = [boxAlongWall(w, T, c.s + f, c.e - f, 0, H, doorMat)];
    for (const side of [-1, 1]) {
      const h = boxAlongWall(w, 0.02, c.e - f - 0.15, c.e - f - 0.05, Math.min(1, H * 0.5), Math.min(1, H * 0.5) + 0.025, handleMat);
      offsetNormal(h, w, side * (T / 2 + 0.015)); parts.push(h);
    }
    if (style.door === 'barn') wallGroup.add(boxAlongWall(w, 0.05, c.s, c.e, H + 0.04, H + 0.09, handleMat));
    const { side, travel } = c.slide, out = t / 2 + T / 2 + 0.035;
    addDoor(w, c, slideDoor(w, c, c.s + f, c.e - f, T, side * travel, [best.nx * out, best.ny * out], 0, { wall: t }), [leafGroup(parts)]);
    return;
  }
  if (style.door === 'double') {
    const leafWidth = W / 2, leaves = [], parts = [];
    for (const [hs, dir] of [[c.s + f, 1], [c.e - f, -1]]) {
      const g = new THREE.Group();
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(leafWidth, H, T), doorMat);
      leaf.position.set(leafWidth / 2, H / 2, 0); leaf.castShadow = leaf.receiveShadow = true; g.add(leaf);
      for (const sz of [1, -1]) {
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.025), handleMat);
        handle.position.set(leafWidth - 0.09, Math.min(1, H * 0.5), sz * (T / 2 + 0.02)); g.add(handle);
      }
      leaves.push(swingLeaf(w, hs, t / 2, best, dir, leafWidth, T)); parts.push(g);
    }
    addClearance(c, leaves);
    addDoor(w, c, swingDoor(wi, c, leaves, 90), parts);
    return;
  }
  // hinge on the end whose open leaf clears the furniture (e.g. Ebv. banyo leaf landed on the vanity)
  const hits = (hs) => state.items.filter((it) => {
    if (!CATALOG[it.type] || CATALOG[it.type].noCollide) return false; // old saves may hold removed types
    const r = Math.max(it.w ?? CATALOG[it.type].w, it.d ?? CATALOG[it.type].d) / 2 + 0.05;
    const bx = x1 + ux * hs + best.nx * t / 2, by = y1 + uy * hs + best.ny * t / 2; // hinge in plan coords
    const px = it.x - bx, py = -it.z - by, along = px * best.nx + py * best.ny, side = px * ux + py * uy;
    return along > -r && along < W + r && Math.abs(side) < r + 0.03;
  }).length;
  const flip = style.hinge === 'end' || (style.hinge !== 'start' && hits(c.e - f) < hits(c.s + f));
  const g = new THREE.Group();
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; g.add(m); return m; };
  if (style.door === 'glazed') {
    const edge = W * 0.175, low = H * 0.35, high = H * 0.85;
    add(new THREE.BoxGeometry(edge, H, T), doorMat, edge / 2, H / 2, 0);
    add(new THREE.BoxGeometry(edge, H, T), doorMat, W - edge / 2, H / 2, 0);
    add(new THREE.BoxGeometry(W - 2 * edge, low, T), doorMat, W / 2, low / 2, 0);
    add(new THREE.BoxGeometry(W - 2 * edge, H - high, T), doorMat, W / 2, (H + high) / 2, 0);
    add(new THREE.BoxGeometry(W - 2 * edge, high - low, 0.012), appearanceMat(style.glass === 'clear' ? null : style.glass, GLASS_MAT, true), W / 2, (low + high) / 2, 0);
  } else add(new THREE.BoxGeometry(W, H, T), doorMat, W / 2, H / 2, 0);
  for (const sz of [1, -1]) {
    if (!style.door || style.door === 'default' || style.door === 'panel') for (const [p0, p1] of [[0.18, 0.85], [1.0, H - 0.18]]) if (p1 > p0 && W > 0.26) add(new THREE.BoxGeometry(W - 0.26, p1 - p0, 0.008), PANEL_MAT, W / 2, (p0 + p1) / 2, sz * (T / 2 + 0.004));
    add(new THREE.BoxGeometry(0.13, 0.02, 0.02), handleMat, W - 0.12, 1.0, sz * (T / 2 + 0.05));
    add(new THREE.BoxGeometry(0.02, 0.02, 0.05), handleMat, W - 0.06, 1.0, sz * (T / 2 + 0.025));
  }
  const leaf = swingLeaf(w, flip ? c.e - f : c.s + f, t / 2, best, flip ? -1 : 1, W, T);
  addClearance(c, [leaf]);
  addDoor(w, c, swingDoor(wi, c, [leaf], 90), [g]);
}
// Passage clearance uses the whole swing (90°, or more if the door is set to), never the current angle.
function addClearance(c, leaves) {
  for (const { hx, hy, cx, cy, ox, oy, r } of leaves) doorSwings.push({ hx, hy, ox, oy, cx, cy, r, ...(c.style.open > 90 && { a: c.style.open * DEG }) });
}
// Steel entrance door: closed in the middle of the wall by default, opens into the home.
function addEntranceDoor(w, wi, t, c, f) {
  const best = roomSide(w, t, c, (room) => -polyArea(room[2])), parts = [];
  const slab = boxAlongWall(w, 0.06, c.s + f, c.e - f, 0, c.z1 - f, appearanceMat(COLOUR_HEX[c.style.colour], DOOR_MAT));
  const W = c.e - c.s - 2 * f;
  parts.push(slab);
  for (const off of [0.035, -0.035]) { // three raised panels + horizontal bar handle
    for (const [p0, p1] of [[0.2, 0.75], [0.9, 1.25], [1.4, c.z1 - f - 0.2]]) {
      const m = boxAlongWall(w, 0.006, c.s + f + 0.12, c.e - f - 0.12, p0, p1, PANEL_MAT);
      offsetNormal(m, w, off); parts.push(m);
    }
    const hnd = boxAlongWall(w, 0.02, c.s + f + W * 0.25, c.s + f + W * 0.6, 1.02, 1.04, appearanceMat(HANDLE_HEX[c.style.handle], LEVER_MAT));
    offsetNormal(hnd, w, off * 1.8); parts.push(hnd);
  }
  const leaf = swingLeaf(w, c.e - f, 0.03, best, -1, W, 0.06); // the handle sits near the other jamb
  addDoor(w, c, swingDoor(wi, c, [leaf], 0), [hingedGroup(leaf, parts)]);
}
// Meshes built closed, in place, re-expressed in the leaf's own frame so doors.js can swing them.
function hingedGroup(leaf, meshes) {
  const g = new THREE.Group(), p = leafPose(leaf, 0);
  g.position.set(p.x, 0, -p.y); g.rotation.y = p.rot; g.updateMatrixWorld(true);
  for (const m of meshes) { m.updateMatrixWorld(true); g.attach(m); }
  return g;
}
// Balcony door. Plain: the right half is open and has no leaf until somebody closes it. Sliding / tilt-turn models:
// their moving sash opens and closes.
function addBalconyDoor(w, wi, t, c) {
  const style = c.style, sashed = style.window === 'tilt' && style.sash !== 'tilt' || style.window === 'sliding';
  const gz = glazing(w, t, c.s, c.e, 0, c.z1, true, sashed ? { ...style, sash: 'closed' } : style);
  const moving = new Set(sashed ? gz.moving.flatMap((p) => p.parts) : []);
  for (const m of gz.meshes) if (!moving.has(m)) wallGroup.add(m);
  for (const g of gz.glass) if (!moving.has(g)) colliders.push(rectOf(g));
  const f = 0.06, fd = Math.min(t, 0.08), pane = sashed && gz.moving[0];
  if (pane?.track && style.window === 'sliding') { // two tracks: the inner sash slides over the fixed one
    const half = (c.e - c.s - 2 * f) / 2, off = pane.inside * pane.track * fd * 0.25, { ux, uy } = wallFrame(w);
    const door = slideDoor(w, c, pane.a, pane.b, pane.depth, Math.min(0.02, half / 5) - half, [0, 0], style.sash === 'open' ? 100 : 0, { wall: t });
    door.a = [door.a[0] - uy * off, door.a[1] + ux * off]; door.b = [door.b[0] - uy * off, door.b[1] + ux * off];
    for (const m of moving) m.visible = true;
    addDoor(w, c, door, [leafGroup([...moving])]);
    return;
  }
  if (sashed && pane) { // turn sash hinged on its left stile
    const leaf = swingLeaf(w, pane.a, pane.depth / 2, { nx: -wallFrame(w).uy * pane.inside, ny: wallFrame(w).ux * pane.inside }, 1, pane.b - pane.a, pane.depth);
    leaf.hx -= leaf.ox * pane.depth / 2; leaf.hy -= leaf.oy * pane.depth / 2;
    const door = swingDoor(wi, c, [leaf], style.sash === 'open' ? 75 : 0);
    door.openTo = door.def || Math.min(75, door.max);
    addDoor(w, c, door, [hingedGroup(leaf, [...moving])]);
    return;
  }
  if (style.window && style.window !== 'default') return;
  const mid = (c.s + c.e) / 2, a = mid + 0.02, b = c.e - f, y1 = c.z1 - f, k = 0.05;
  const frameMat = appearanceMat(COLOUR_HEX[style.frame], FRAME_MAT), dep = fd - 0.01;
  const parts = [[a, a + k, 0, y1], [b - k, b, 0, y1], [a + k, b - k, 0, k], [a + k, b - k, y1 - k, y1]]
    .map(([s, e, lo, hi]) => boxAlongWall(w, dep, s, e, lo, hi, frameMat));
  const pane2 = boxAlongWall(w, 0.012, a + k, b - k, k, y1 - k, appearanceMat(style.glass === 'clear' ? null : style.glass, GLASS_MAT, true));
  pane2.castShadow = false;
  parts.push(pane2, boxAlongWall(w, dep + 0.07, a + 0.02, a + 0.044, y1 / 2 - 0.07, y1 / 2 + 0.07, LEVER_MAT));
  const n = roomSide(w, t, c, (room) => (/balkon|teras/i.test(room[0]) ? 1000 : 0) - polyArea(room[2]));
  const leaf = swingLeaf(w, b, dep / 2, n, -1, b - a, dep);
  leaf.hx -= leaf.ox * dep / 2; leaf.hy -= leaf.oy * dep / 2;
  addDoor(w, c, swingDoor(wi, c, [leaf], null), [hingedGroup(leaf, parts)]);
}
function offsetNormal(m, w, d) {
  const [x1, y1, x2, y2] = w, L = Math.hypot(x2 - x1, y2 - y1), nx = -(y2 - y1) / L, ny = (x2 - x1) / L;
  m.position.x += nx * d; m.position.z -= ny * d;
}

// ---------- trim: baseboards (1.4), wall frames (3.2), coffered ceiling (3.1) ----------
// Works on room polygon edges (= inner wall faces) in plan coords.
function roomEdges(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i += 2) { const j = (i + 2) % pts.length; a += pts[i] * pts[j + 1] - pts[j] * pts[i + 1]; }
  const edges = [];
  for (let i = 0; i < pts.length; i += 2) {
    const j = (i + 2) % pts.length, px = pts[i], py = pts[i + 1], len = Math.hypot(pts[j] - px, pts[j + 1] - py);
    if (len < 0.05) continue;
    const ux = (pts[j] - px) / len, uy = (pts[j + 1] - py) / len;
    edges.push({ px, py, ux, uy, len, nx: a > 0 ? -uy : uy, ny: a > 0 ? ux : -ux }); // n points into the room
  }
  return edges;
}
function freeSpans(e, kinds, margin) {
  const blocks = [];
  for (const [kind, ox, oy, , ow] of OPENINGS) {
    if (!kinds.includes(kind)) continue;
    const along = (ox - e.px) * e.ux + (oy - e.py) * e.uy, perp = Math.abs((ox - e.px) * e.uy - (oy - e.py) * e.ux);
    if (perp < 0.35 && along > -ow / 2 && along < e.len + ow / 2) blocks.push([along - ow / 2 - margin, along + ow / 2 + margin]);
  }
  blocks.sort((a, b) => a[0] - b[0]);
  const spans = []; let cur = 0;
  for (const [a, b] of blocks) { if (a > cur) spans.push([cur, a]); cur = Math.max(cur, b); }
  if (cur < e.len) spans.push([cur, e.len]);
  return spans;
}
// Parts of a room edge that have a real wall behind them, with the offset of that wall's inner face from the edge
// (room polygons follow wall centre lines in places, and some edges are open passages with no wall at all).
function wallFaces(e) {
  const out = [];
  for (const [x1, y1, x2, y2, t, h = WALL_H] of WALLS) {
    if (h < WALL_H) continue; // balcony parapets get no trim
    const L = Math.hypot(x2 - x1, y2 - y1), wx = (x2 - x1) / L, wy = (y2 - y1) / L;
    if (Math.abs(wx * e.uy - wy * e.ux) > 0.05) continue; // not parallel
    const face = (x1 - e.px) * e.nx + (y1 - e.py) * e.ny + t / 2;
    if (Math.abs(face) > 0.15) continue;
    const a1 = (x1 - e.px) * e.ux + (y1 - e.py) * e.uy, a2 = (x2 - e.px) * e.ux + (y2 - e.py) * e.uy;
    const a = Math.max(0, Math.min(a1, a2)), b = Math.min(e.len, Math.max(a1, a2));
    if (b - a > 0.05) out.push([a, b, face]);
  }
  return out;
}
const tileMats = {}; // one shared material (and texture) per preset: no userData.own, so freeGroup keeps it
function wallTileMat(name) { // tiles keep their real size: marble 120x60 laid horizontally, wood planks 120x20
  if (tileMats[name]) return tileMats[name];
  const tex = floorTexture(name).map.clone(); // the preset's repeat is baked into each strip's UVs instead
  tex.repeat.set(1, 1); tex.needsUpdate = true;
  return (tileMats[name] = new THREE.MeshStandardMaterial({ map: tex, roughness: FLOORS[name].k === 'marble' ? 0.2 : 0.6 }));
}
function tileRepeat(name, len) { const marble = FLOORS[name].k === 'marble'; return [len / (marble ? 2.4 : FLOORS[name].len || 1), WALL_H / (marble ? 1.2 : 1)]; }
function clipSpans(spans, a, b) {
  return spans.map(([s, t]) => [Math.max(s, a), Math.min(t, b)]).filter(([s, t]) => t - s > 0.02);
}
function strip(list, e, s, t, y0, y1, depth, mat, off = 0, uvScale) { // box on the wall face from s..t along the edge
  const g = new THREE.BoxGeometry(t - s, y1 - y0, depth), mid = (s + t) / 2, o = off + depth / 2;
  if (uvScale) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * uvScale[0], uv.getY(i) * uvScale[1]); }
  g.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.atan2(e.uy, e.ux)).setPosition(e.px + e.ux * mid + e.nx * o, (y0 + y1) / 2, -(e.py + e.uy * mid + e.ny * o)));
  list.push([mat, g]);
}
function buildTrim() {
  const trim = new THREE.Group(), list = []; // strips are merged per material below
  const frameMat = wallMat('#' + new THREE.Color(paintCss(state.wallColor)).offsetHSL(0, 0, 0.04).getHexString());
  ROOMS.forEach(([name, , pts, opt = {}]) => {
    if (name.startsWith('Balkon')) return;
    for (const e of roomEdges(pts)) for (const [fa, fb, off] of wallFaces(e)) {
      if (opt.tile) { // full-height wall tiles instead of paint + baseboard
        for (const [a, b] of clipSpans(freeSpans(e, ['D', 'E', 'G', 'W'], 0.05), fa, fb)) strip(list, e, a, b, 0, WALL_H, 0.008, wallTileMat(opt.tile), off, tileRepeat(opt.tile, b - a));
        continue;
      }
      for (const [a, b] of clipSpans(freeSpans(e, ['D', 'E', 'G'], 0.05), fa, fb)) strip(list, e, a, b, 0, 0.08, 0.012, TRIM_MAT, off);
      if (!opt.trim) continue;
      for (const [a, b] of clipSpans(freeSpans(e, ['D', 'E', 'G', 'W'], 0.15), fa, fb)) {
        const L = b - a - 0.3; // 15 cm from corners/openings
        if (L < 0.45) continue;
        const n = Math.max(1, Math.round(L / 1.0)), gap = 0.15, c = 0.03;
        const parts = n === 3 ? [1, 2, 1] : Array(n).fill(1), unit = (L - gap * (n - 1)) / parts.reduce((x, y) => x + y); // 3 panels: narrow-wide-narrow (photos 4303, 4306)
        for (let i = 0, s0 = a + 0.15; i < n; s0 += unit * parts[i] + gap, i++) {
          const s1 = s0 + unit * parts[i];
          for (const [y0, y1] of [[0.2, 0.85], [1.0, 2.3]]) {
            strip(list, e, s0, s1, y0, y0 + c, 0.015, frameMat, off); strip(list, e, s0, s1, y1 - c, y1, 0.015, frameMat, off);
            strip(list, e, s0, s0 + c, y0 + c, y1 - c, 0.015, frameMat, off); strip(list, e, s1 - c, s1, y0 + c, y1 - c, 0.015, frameMat, off);
          }
        }
      }
    }
  });
  const byMat = new Map();
  for (const [m, g] of list) byMat.set(m, [...(byMat.get(m) || []), g]);
  for (const [m, gs] of byMat) { trim.add(new THREE.Mesh(mergeGeometries(gs), m)); gs.forEach((g) => g.dispose()); }
  wallGroup.add(trim);
}

// ---------- rooms ----------
const roomMeshes = [], roomLabels = []; // roomLabels: { obj, div, area, size?, tight } biggest room first (declutterLabels)
function buildRooms() {
  roomLabels.length = 0;
  const holes = roomHoles(PLAN.faceWalls, ROOMS);
  ROOMS.forEach(([name, floor, pts], ri) => {
    const shape = new THREE.Shape();
    for (let i = 0; i < pts.length; i += 2) i ? shape.lineTo(pts[i], pts[i + 1]) : shape.moveTo(pts[i], pts[i + 1]);
    for (const ring of holes[ri]) {
      const path = new THREE.Path();
      path.moveTo(ring[0], ring[1]);
      for (let i = 2; i < ring.length; i += 2) path.lineTo(ring[i], ring[i + 1]);
      shape.holes.push(path);
    }
    const geo = new THREE.ShapeGeometry(shape);
    const xs = pts.filter((_, i) => i % 2 === 0), ys = pts.filter((_, i) => i % 2 === 1);
    if (Math.max(...ys) - Math.min(...ys) > Math.max(...xs) - Math.min(...xs)) { // planks run along the room's long side (photos 64az, 4301)
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i));
    }
    const m = new THREE.Mesh(geo, floorTexture(state.floors[ri] || floor));
    m.rotation.x = -Math.PI / 2; m.receiveShadow = true; m.userData.room = ri;
    if (name.startsWith('Balkon')) m.position.y = -0.03; // balcony steps down from the rooms
    roomGroup.add(m); roomMeshes[ri] = m;
    const c = new THREE.Mesh(geo.clone(), new THREE.MeshStandardMaterial({ color: '#f7f6f3', emissive: '#f2efe9', emissiveIntensity: 0.55, side: THREE.DoubleSide }));
    c.material.userData.own = true;  // own copy: the path tracer mixes up meshes that share a geometry
    c.rotation.x = -Math.PI / 2; c.position.y = WALL_H; c.castShadow = true; // sun only through windows in walk mode
    ceilGroup.add(c);
    if (ROOMS[ri][3]?.trim || ROOMS[ri][3]?.coffer) addCoffers(ROOMS[ri][3].coffer || pts);
    if (ROOMS[ri][3]?.tray) addCoffers(pts, false);
    if (ROOMS[ri][3]?.drop) addDrop(...ROOMS[ri][3].drop);
    if (ROOMS[ri][3]?.beam) addBeam(pts, ROOMS[ri][3].beam);
    const area = roomArea(pts, holes[ri]);
    const div = document.createElement('div');
    div.className = 'room-label';
    div.append(Object.assign(document.createElement('b'), { textContent: name }), Object.assign(document.createElement('span'), { textContent: `${area.toFixed(1)} m²` }));
    const lbl = new CSS2DObject(div);
    const [lx, ly] = labelPoint(pts, 0.05, holes[ri]); lbl.position.set(lx, 0.05, -ly);
    roomGroup.add(lbl);
    roomLabels.push({ obj: lbl, div, area, tight: false });
  });
  roomLabels.sort((a, b) => b.area - a.area);
}
// Small rooms: a label that would overlap a bigger room's label drops its m² line and shrinks (plan and 3D, every frame).
// Sizes are measured once per label (forcing layout every frame would be slow); the name-only box is estimated from the <b>.
const lblV = new THREE.Vector3();
function declutterLabels() {
  if (mode === 3 || !roomLabels.length) return;
  const cam = activeCam(), w = view.clientWidth, h = view.clientHeight, placed = [];
  for (const L of roomLabels) {
    if (!L.size) {
      const b = L.div.firstChild;
      if (L.tight || !L.div.offsetWidth) continue; // hidden (labels off) or measured while tight: measure later
      L.size = [L.div.offsetWidth, L.div.offsetHeight, b.offsetWidth * 11 / 12, b.offsetHeight];
    }
    lblV.copy(L.obj.position).project(cam);
    if (lblV.z > 1) continue; // behind the camera
    const x = (lblV.x + 1) / 2 * w, y = (1 - lblV.y) / 2 * h;
    const box = (bw, bh) => [x - bw / 2, y - bh / 2, x + bw / 2, y + bh / 2];
    const hit = (r) => placed.some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1]);
    let r = box(L.size[0], L.size[1]);
    const tight = hit(r);
    if (tight) r = box(L.size[2], L.size[3]);
    placed.push(r);
    if (tight !== L.tight) { L.tight = tight; L.div.classList.toggle('tight', tight); }
  }
}

const CEIL_MAT = new THREE.MeshStandardMaterial({ color: '#f7f6f3', emissive: '#f2efe9', emissiveIntensity: 0.45 });
function addBeam(pts, side) { // 30 cm wide, 25 cm deep ceiling soffit along one side of the room
  let xs = pts.filter((_, i) => i % 2 === 0), ys = pts.filter((_, i) => i % 2 === 1);
  // span only that side's own edge: an L-shaped room's bounding box let the beam cross into the next room (note 28)
  const on = (v, k) => (_, i) => Math.abs([xs, ys][k][i] - v) < 0.01;
  if (side === 'N' || side === 'S') { const y = side === 'N' ? Math.max(...ys) : Math.min(...ys); xs = xs.filter(on(y, 1)); ys = [y]; }
  else { const x = side === 'E' ? Math.max(...xs) : Math.min(...xs); ys = ys.filter(on(x, 0)); xs = [x]; }
  let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (side === 'E') x0 = x1 - 0.3; if (side === 'W') x1 = x0 + 0.3; if (side === 'N') y0 = y1 - 0.3; if (side === 'S') y1 = y0 + 0.3;
  const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.25, y1 - y0), CEIL_MAT);
  m.position.set((x0 + x1) / 2, WALL_H - 0.125, -(y0 + y1) / 2); m.castShadow = true; ceilGroup.add(m);
}
function addDrop(x0, y0, x1, y1, h = 0.2) { // lowered ceiling box (hall corridor)
  const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, h, y1 - y0), CEIL_MAT);
  m.position.set((x0 + x1) / 2, WALL_H - h / 2, -(y0 + y1) / 2); m.castShadow = true; ceilGroup.add(m);
}
// 3.1: 0.35 m perimeter band + 0.7 m grid of 4 cm strips; grid=false: plain tray (kitchen 04u/7am)
function addCoffers(pts, grid = true) {
  const drop = grid ? 0.15 : 0.2; // kitchen band ends exactly on the 2.60 m cabinet tops (4282-4284)
  const xs = pts.filter((_, i) => i % 2 === 0), ys = pts.filter((_, i) => i % 2 === 1);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), b = 0.35, H = WALL_H;
  const box = (ax, bx, ay, by, h0, h1) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(bx - ax, h1 - h0, by - ay), CEIL_MAT);
    m.position.set((ax + bx) / 2, (h0 + h1) / 2, -(ay + by) / 2); m.castShadow = true; ceilGroup.add(m);
  };
  box(x0, x1, y0, y0 + b, H - drop, H); box(x0, x1, y1 - b, y1, H - drop, H);
  box(x0, x0 + b, y0 + b, y1 - b, H - drop, H); box(x1 - b, x1, y0 + b, y1 - b, H - drop, H);
  if (!grid) return;
  const ix0 = x0 + b, ix1 = x1 - b, iy0 = y0 + b, iy1 = y1 - b;
  const nx = Math.max(1, Math.round((ix1 - ix0) / 0.7)), ny = Math.max(1, Math.round((iy1 - iy0) / 0.7));
  for (let i = 1; i < nx; i++) { const x = ix0 + ((ix1 - ix0) / nx) * i; box(x - 0.02, x + 0.02, iy0, iy1, H - 0.03, H); }
  for (let j = 1; j < ny; j++) { const y = iy0 + ((iy1 - iy0) / ny) * j; box(ix0, ix1, y - 0.02, y + 0.02, H - 0.03, H); }
}

// ---------- items ----------
const itemObjs = new Map();
const selBox = new THREE.BoxHelper(undefined, '#ffb020');
selBox.visible = false;
scene.add(selBox);
let selected = null;
// Photoshop-style resize handles: 4 floor corners (width/depth, opposite corner stays put) + 1 on top (height, 3D only).
const handles = new THREE.Group(), GRIP_MAT = new THREE.MeshBasicMaterial({ color: '#ffb020', depthTest: false });
for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 0]]) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.09), GRIP_MAT);
  m.renderOrder = 999; m.userData.handle = { sx, sz }; handles.add(m);
}
handles.visible = false;
scene.add(handles);
function syncSel() { // selection box + handles follow the selected item
  const obj = selected && itemObjs.get(selected.uid);
  selBox.visible = !!obj && mode !== 3 && !R.on;
  handles.visible = selBox.visible && tool === 'move' && !isLocked(selected);
  selBox.material.color.set(isLocked(selected) ? '#d33' : '#ffb020'); // red outline = locked
  if (!obj) return;
  selBox.setFromObject(obj);
  const p = props(selected);
  handles.position.set(selected.x, p.y, selected.z); handles.rotation.y = (selected.rot || 0) * DEG;
  for (const m of handles.children) {
    const { sx, sz } = m.userData.handle;
    m.position.set(sx * p.w / 2, sx ? 0 : p.h, sz * p.d / 2);
    m.visible = !!sx || mode === 2; // height handle is useless seen from above
  }
}

const props = (it) => {
  const d = CATALOG[it.type];
  return { w: it.w ?? d.w, d: it.d ?? d.d, h: it.h ?? d.h, y: it.y ?? d.y ?? 0, color: it.color ?? d.color, drawers: it.drawers };
};
// Free a removed item's geometries (GPU buffers too). Materials come from catalog.js's shared cache and GLB clones share
// geometry with the loaded model, so those stay. Before this, every rebuild (resize drag, colour, undo, variant) leaked them.
function dropItemObj(uid) {
  const o = itemObjs.get(uid);
  if (!o) return;
  invalidateShadow();
  o.removeFromParent(); itemObjs.delete(uid);
  o.traverse((x) => x.element?.remove()); // CSS2D labels (lock pin): three only fires 'removed' on the group, not on its children
  if (o.userData.ownGeo) o.traverse((x) => x.geometry?.dispose());
}
// Draw calls: a built-in item is dozens of small boxes. Merge the ones that share a material, shadow flags and vertex
// layout into one mesh (geometry baked into the item's frame): 1437 -> ~600 meshes for 300 items. Kept as is: GLB clones.
function mergeItemMeshes(g) {
  g.updateMatrixWorld(true);
  const by = new Map();
  g.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material) || o.parent?.isLight) return;
    const k = [o.castShadow, o.receiveShadow, o.renderOrder, Object.keys(o.geometry.attributes).join(), !!o.geometry.index].join('|');
    let m = by.get(o.material); if (!m) by.set(o.material, m = new Map());
    m.set(k, [...(m.get(k) || []), o]);
  });
  for (const [mat, groups] of by) for (const ms of groups.values()) {
    if (ms.length < 2) continue;
    const merged = mergeGeometries(ms.map((o) => o.geometry.clone().applyMatrix4(o.matrixWorld)));
    if (!merged) continue;
    ms.forEach((o) => { o.removeFromParent(); o.geometry.dispose(); });
    const n = new THREE.Mesh(merged, mat); n.castShadow = ms[0].castShadow; n.receiveShadow = ms[0].receiveShadow; n.renderOrder = ms[0].renderOrder;
    g.add(n);
  }
}
function buildItem(it) {
  const def = CATALOG[it.type];
  if (!def) return;
  dropItemObj(it.uid); invalidateShadow();
  const g = new THREE.Group(), p = props(it);
  if (DETAIL.hq) {
    const pending = def.build(g, p);
    if (!def.glb) mergeItemMeshes(g);
    else pending?.then(() => {
      if (itemObjs.get(it.uid) !== g) return;
      invalidateShadow();
      if (mode === 3) buildItemColliders();
    }, () => {}); // glbBuild reports load failures
  } else { // simple detail: one box per item, see-through for tall fixtures you look past (shower, curtain)
    const m = new THREE.Mesh(new THREE.BoxGeometry(p.w, Math.max(p.h, 0.01), p.d), mat(p.color, def.noCollide && p.h > 1 ? { op: 0.35 } : {}));
    m.position.y = Math.max(p.h, 0.01) / 2; g.add(m);
  }
  g.position.set(it.x, p.y, it.z);
  g.rotation.y = (it.rot || 0) * DEG;
  g.userData.uid = it.uid; g.userData.ownGeo = !(DETAIL.hq && def.glb); // a GLB clone shares the loaded model's geometry
  if (it.lock === true) { // padlock marker only on items the user locked; built-ins are locked by default and stay unmarked
    const pad = document.createElement('div'); pad.className = 'lock-pin'; pad.textContent = '🔒';
    const o = new CSS2DObject(pad); o.position.set(0, Math.max(p.h, 0.01) + 0.08, 0); g.add(o);
  }
  itemGroup.add(g);
  itemObjs.set(it.uid, g);
}
function rebuildItems() {
  for (const uid of [...itemObjs.keys()]) dropItemObj(uid);
  itemGroup.clear();
  state.items.forEach(buildItem);
  if (mode === 3) buildItemColliders(); // undo / redo in Gez
  select(findItem(selected?.uid) ? selected.uid : null);
}
const findItem = (uid) => state.items.find((i) => i.uid === uid && CATALOG[i.type]); // items of an unavailable model stay in the save but are never selectable

function select(uid) {
  selected = uid == null ? null : findItem(uid) || null;
  syncSel();
  renderSelPanel();
}
function refreshSelected() {
  if (!selected) return;
  buildItem(selected);
  syncSel(); selSub();
}
// The selection panel's "room · w × d cm" line: kept in step with every size or position change (resize, fields, nudge).
function selSub() {
  if (!selected || $('#selPanel').hidden) return;
  const pr = props(selected);
  $('#selRoom').textContent = `${roomOf(selected)} · ${Math.round(pr.w * 100)} × ${Math.round(pr.d * 100)} cm` + sameElsewhere(selected);
  if (document.activeElement?.id?.startsWith('sel-')) return; // a field being typed into keeps its text
  for (const k of ['w', 'd', 'h', 'y']) $(`#sel-${k}`).value = Math.round(pr[k] * 100);
}

// ---------- cameras & controls ----------
const persp = new THREE.PerspectiveCamera(50, 1, 0.05, 200);
persp.position.set(CX + 10 * VIEW / 18, 17 * VIEW / 18, CZ + 15 * VIEW / 18); // small plans: closer
const orbit = new OrbitControls(persp, renderer.domElement);
orbit.target.set(CX, 0, CZ); orbit.maxPolarAngle = Math.PI / 2 - 0.05; orbit.enableDamping = true;

const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
ortho.position.set(CX, 40, CZ + 0.001);
const planCtl = new OrbitControls(ortho, renderer.domElement);
planCtl.target.set(CX, 0, CZ); planCtl.enableRotate = false; planCtl.screenSpacePanning = true;

const walkCam = new THREE.PerspectiveCamera(72, 1, 0.05, 100);
// ⚙ Gez: eye height (m) and walking speed factor, per browser; a stored value outside the lists is ignored
const walkPref = (k, ok, d) => { try { const v = localStorage.getItem(k); return ok.includes(v) ? +v : d; } catch { return d; } };
const WALK = { eye: walkPref('ev-eye', ['1.2', '1.5', '1.6', '1.7', '1.8'], 1.6), speed: walkPref('ev-speed', ['0.6', '1', '1.6'], 1) };
walkCam.position.set(...(PLAN.walk ? [PLAN.walk[0], WALK.eye, -PLAN.walk[1]] : [CX, WALK.eye, CZ])); // plan.json "walk": start point in plan coords
const plc = new PointerLockControls(walkCam, renderer.domElement);
const OPT = { shadows: true, collide: true }; // ⚙ Ayarlar toggles read by the render/walk code
plc.addEventListener('lock', () => { $('#hint').classList.add('dim'); updateHint(); });
plc.addEventListener('unlock', () => { $('#hint').classList.remove('dim'); updateHint(); });

let mode = 1;
const activeCam = () => (mode === 1 ? ortho : mode === 2 ? persp : walkCam);
const activeCtl = () => (mode === 1 ? planCtl : mode === 2 ? orbit : null);
// Hint bar (#hint): a few key-cap items for the current mode, tool and selection (hints.js), or a flash() message.
// Only messages are announced to screen readers; the items change on every selection and stay quiet.
let flashTimer, hintBusy = false, hintSig = '';
const hintSay = Object.assign(document.createElement('div'), { className: 'sr-only' });
hintSay.setAttribute('role', 'status'); document.body.append(hintSay);
const hintKeys = Object.assign(document.createElement('button'), { type: 'button', className: 'hi-all', textContent: '?', title: 'Tüm kısayollar', onclick: () => openHelp('keys') });
hintKeys.setAttribute('aria-label', 'Tüm kısayollar');
function hintText(msg, shown) { // a message wraps in full; it is never cut off
  const h = $('#hint');
  hintSig = ''; h.replaceChildren(msg); h.classList.add('msg'); h.classList.toggle('flash', shown);
}
function fitHint() { // one line: drop the least important items that do not fit
  const h = $('#hint'), items = [...h.querySelectorAll('.hi')];
  items.forEach((n) => { n.hidden = false; });
  for (let i = items.length - 1; i > 0 && h.scrollWidth > h.clientWidth; i--) items[i].hidden = true;
}
function updateHint() { // selection / tool state changed: never cuts a message short
  if (hintBusy) return;
  if (saveProblem) return hintText(saveProblem, true);
  const items = hintItems({ mode, tool, touch: COARSE.matches, mod: MOD, locked: plc.isLocked,
    sel: selected && { locked: isLocked(selected), electrical: !!CATALOG[selected.type]?.electrical }, struct: tool === 'struct' ? structure.hintState() : null });
  const sig = JSON.stringify(items), h = $('#hint');
  if (sig === hintSig) return;
  hintSig = sig; h.classList.remove('msg');
  h.replaceChildren(...items.map(hintNode), hintKeys);
  fitHint();
}
function showHint() { clearTimeout(flashTimer); hintBusy = false; hintSig = ''; $('#hint').classList.remove('flash'); updateHint(); }
// after a tool switch: show the items even with the hint bar off or on a phone, then fall back to the setting
function peekHint() { showHint(); $('#hint').classList.add('flash'); fitHint(); flashTimer = setTimeout(() => { $('#hint').classList.remove('flash'); }, 4000); }
let enteredWalk = false;
function setMode(m) {
  const was = mode;
  mode = m;
  if (m !== 1 && tool === 'struct') $('#tools [data-tool=move]').click();
  if (m !== 3 && plc.isLocked) plc.unlock();
  aimDoor(null);
  planCtl.enabled = m === 1; orbit.enabled = m === 2;
  invalidateShadow();
  ceilGroup.visible = m === 3;
  for (const o of wallGroup.children) if (o.userData.plan) o.visible = (o.userData.plan === 'only') === (m === 1);
  renderer.toneMappingExposure = m === 3 ? 1.05 : 0.9; // env map adds light; 1.45 washed out
  labelR.domElement.style.display = m === 3 ? 'none' : '';
  syncSel();
  $('#crosshair').hidden = m !== 3;
  $('#walkPad').hidden = m !== 3 || !COARSE.matches;
  $('#eyeCtl').hidden = m !== 3;
  if (m !== 3) document.querySelectorAll('#walkPad button, #eyeCtl [data-k]').forEach((b) => { keys[b.dataset.k] = false; b.classList.remove('on'); });
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', +b.dataset.mode === m));
  document.body.dataset.mode = m;
  if (m === 3 && COARSE.matches) peekHint(); else showHint();
  if (m === 3) {
    buildItemColliders(); select(null);
    if (was !== 3 && (!enteredWalk || blocked(walkCam.position.x, walkCam.position.z))) {
      if (!PLAN.walk || blocked(walkCam.position.x, walkCam.position.z)) {
        const room = [...ROOMS].sort((a, b) => polyArea(b[2]) - polyArea(a[2]))[0];
        if (room) {
          const [x, y] = labelPoint(room[2]);
          const point = freeSpot({ x, z: -y, w: 0.55, d: 0.55 }, {
            rooms: [room], walls: WALLS, items: itemColliders.map(([x0, z0, x1, z1]) =>
              [[x0, -z0], [x1, -z0], [x1, -z1], [x0, -z1]])
          });
          if (point && !blocked(point.x, point.z)) {
            walkCam.position.set(point.x, WALK.eye, point.z);
            walkCam.lookAt(point.x, WALK.eye, point.z - 1);
          }
        }
      }
      enteredWalk = true;
    }
  }
  sun.castShadow = OPT.shadows && DETAIL.hq && m !== 1; // plan view reads better without wall shadows
  applyWallHeight();
  paintMarks();
}
const LOW_H = WALL_H * 0.42, LOW_CUT = [new THREE.Plane(new THREE.Vector3(0, -1, 0), LOW_H + 0.01)];
function toggleLow() { const c = $('#lowWalls'); c.checked = !c.checked; c.dispatchEvent(new Event('change')); }
const isLow = () => mode === 2 && $('#lowWalls').checked && $('#rpStudio').hidden; // render studio open = full height: the path tracer's own renderer has no clipping plane
function applyWallHeight() { // low walls = dollhouse section: walls are rebuilt cut at LOW_H; the plane cuts doors, windows and tall built-ins at the same height
  if (isLow() !== builtLow) return buildWalls(); // buildWalls calls back here
  renderer.clippingPlanes = builtLow ? LOW_CUT : [];
}

let itemColliders = [];
function buildItemColliders() {
  itemColliders = [];
  for (const it of state.items) {
    const def = CATALOG[it.type], p = def && props(it); // items of unknown type (removed model) are skipped
    if (!def || def.noCollide || p.y > 1 || p.h < 0.3) continue;
    itemColliders.push(rectOf(itemObjs.get(it.uid)));
  }
}

// 3D + walk: MSAA render target + ground-truth AO in corners and under furniture
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: THREE.HalfFloatType }));
const renderPass = new RenderPass(scene, walkCam);
const gtao = new GTAOPass(scene, walkCam, 1, 1, undefined, { radius: 0.3, distanceExponent: 2, thickness: 0.5, scale: 1, samples: 16 }, { radius: 10, samples: 16 });
gtao.blendIntensity = 0.55; // full strength left black smudges in every corner
// shortcut: patches GTAOPass internals (three@0.165); re-check when the three version in index.html changes
const baseOverride = gtao.overrideVisibility.bind(gtao);
gtao.overrideVisibility = () => { // glass must not occlude what is behind it
  baseOverride();
  gtao.scene.traverse((o) => { if (o.isMesh && o.material?.transparent) o.visible = false; }); // gtao.scene: Karşılaştır draws its copies
};
composer.addPass(renderPass); composer.addPass(gtao); composer.addPass(new OutputPass());
function resize() {
  const w = view.clientWidth, h = view.clientHeight;
  renderer.setSize(w, h); labelR.setSize(w, h); composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h);
  persp.aspect = walkCam.aspect = w / h;
  persp.updateProjectionMatrix(); walkCam.updateProjectionMatrix();
  const vh = VIEW, a = w / h;
  Object.assign(ortho, { left: (-vh * a) / 2, right: (vh * a) / 2, top: vh / 2, bottom: -vh / 2 });
  ortho.updateProjectionMatrix();
  invalidate();
}
addEventListener('resize', resize);
// Free area of #view for the plan: below the toolbar, above the hint, left of the map controls.
function freeRect() {
  const w = view.clientWidth, h = view.clientHeight;
  const desktopPlan = mode === 1 && matchMedia('(min-width: 761px)').matches;
  const vr = view.getBoundingClientRect(), box = (id) => { const r = document.getElementById(id)?.getBoundingClientRect(); return r && r.width ? r : null; };
  const tabs = box('edgeTabs'), ctl = [box('tools'), box('mapCtl')].filter(Boolean);
  const L = tabs ? Math.max(16, tabs.right - vr.left + 12) : 16; // 12 px clear of the left tabs (sidebar open: they sit at its edge)
  const R = Math.max(L + 80, ctl.length ? Math.min(...ctl.map((r) => r.left)) - vr.left - 12 : w - (desktopPlan ? 180 : 60)); // 12 px clear of the right tool rail
  const T = Math.min(desktopPlan && tool === 'struct' ? 105 : 60, h / 4), B = Math.max(T + 80, h - 50);
  return { w, h, L, R, T, B };
}
const fitted = { plan: null, d3: null }; // camera pose right after the last fit; a resize refits only while the camera is still there
const pose = (c, t) => [...c.position.toArray(), ...t.toArray(), c.zoom].map((v) => v.toFixed(4)).join();
function fitPlan() { // walls' bounding box fills the free area (Görünümü sıfırla, start, resize while untouched)
  const { w, h, L, R, T, B } = freeRect();
  if (!w || !h) return;
  const s = Math.min((R - L) / (BOX[1] - BOX[0] + 0.4), (B - T) / (BOX[3] - BOX[2] + 0.4)); // px per metre
  ortho.zoom = s * VIEW / h; // the frustum is VIEW metres high at zoom 1 (resize)
  const x = (BOX[0] + BOX[1]) / 2 - ((L + R) / 2 - w / 2) / s, z = (BOX[2] + BOX[3]) / 2 - ((T + B) / 2 - h / 2) / s; // screen down = +z
  ortho.position.set(x, 40, z + 0.001); planCtl.target.set(x, 0, z);
  ortho.updateProjectionMatrix(); planCtl.update();
  fitted.plan = pose(ortho, planCtl.target);
}
function fit3D() { // same view direction as before, distance and target so the walls' box fills the free area
  const { w, h, L, R, T, B } = freeRect();
  if (!w || !h) return;
  const dir = new THREE.Vector3(10, 17, 15).normalize(), right = new THREE.Vector3(), up = new THREE.Vector3(), v = new THREE.Vector3();
  const tgt = new THREE.Vector3((BOX[0] + BOX[1]) / 2, 0, (BOX[2] + BOX[3]) / 2);
  const corners = [];
  for (const x of [BOX[0], BOX[1]]) for (const y of [0, WALL_H]) for (const z of [BOX[2], BOX[3]]) corners.push(new THREE.Vector3(x, y, z));
  let d = Math.hypot(BOX[1] - BOX[0], BOX[3] - BOX[2], WALL_H);
  for (let i = 0; i < 6; i++) {
    persp.position.copy(tgt).addScaledVector(dir, d); persp.lookAt(tgt); persp.updateMatrixWorld();
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const c of corners) { v.copy(c).project(persp); const px = (v.x + 1) / 2 * w, py = (1 - v.y) / 2 * h; x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
    const k = Math.max((x1 - x0) / (R - L), (y1 - y0) / (B - T));
    const ppm = h / (2 * persp.position.distanceTo(tgt) * Math.tan(persp.fov * DEG / 2)); // px per metre at the target
    right.setFromMatrixColumn(persp.matrixWorld, 0); up.setFromMatrixColumn(persp.matrixWorld, 1);
    tgt.addScaledVector(right, ((x0 + x1) / 2 - (L + R) / 2) / ppm).addScaledVector(up, ((T + B) / 2 - (y0 + y1) / 2) / ppm); // centre in the free area
    d *= 0.35 + 0.65 * k; // damped: perspective is not linear in distance
  }
  persp.position.copy(tgt).addScaledVector(dir, d); orbit.target.copy(tgt); orbit.update();
  fitted.d3 = pose(persp, orbit.target);
}
function refit() {
  if (fitted.plan === pose(ortho, planCtl.target)) fitPlan();
  if (fitted.d3 === pose(persp, orbit.target)) fit3D();
}
// sidebar toggle, window size: canvas and untouched views follow
new ResizeObserver(() => { resize(); refit(); }).observe(view);

// ---------- render studio (render.js): full-screen overlay, path tracer, saved viewpoints, daylight ----------
const R = initRender({ renderer, scene, sun, noteGroup, labelR, $, flash, getMode: () => mode, setMode, activeCam, activeCtl, walkCam,
  getState: () => state, save, renderFrame, syncSel, CX, CZ, blocked, project: PROJECT, variants, ceilGroup, photoDB: KEYS.photos, invalidate,
  clearDoorMark: () => aimDoor(null), overlays: () => [selBox, handles, scene.getObjectByName('measure')] });
new MutationObserver(applyWallHeight).observe($('#rpStudio'), { attributes: true, attributeFilter: ['hidden'] });

// ---------- pointer: select / drag / paint ----------
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hitP = new THREE.Vector3();
let tool = 'move', drag = null, openStructTab = () => {};
export function beginLayout() {
  $('#tools [data-tool=struct]').click();
}
const SNAP = { step: 0.02 }; // grid step in metres, set in ⚙ Ayarlar
const snap = (v) => mm(Math.round(v / SNAP.step) * SNAP.step);

function setRay(e) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, activeCam());
}
function uidOf(o) { while (o && o.userData.uid == null) o = o.parent; return o?.userData.uid; }

renderer.domElement.addEventListener('pointerdown', (e) => {
  doorDown = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
  if (mode === 3) {
    if (e.pointerType !== 'mouse') lookStart(e); // touch/pen: drag to look, a tap opens a door
    else if (plc.isLocked) { if (e.button === 0 && aimedDoor()) toggleDoor(aimedDoor(), walkCam.position); }
    else {
      const rig = e.button === 0 && doorUnder(e); // a click on a door works it, anywhere else locks the mouse
      if (rig) toggleDoor(rig, walkCam.position); else plc.lock();
    }
    return;
  }
  if (e.button !== 0) return;
  setRay(e);
  if (tool !== 'move') { drag = {}; activeCtl().enabled = false; renderer.domElement.setPointerCapture(e.pointerId); } // a click with a slight slip must not spin the 3D camera
  if (tool === 'paint') {
    const f = paintTarget();
    if (f) {
      state.paint[`${f.wall}:${f.face}`] = pickedPaint();
      buildWalls(); save(); paintMarks(f); // buildWalls drew them without the hover strip
    } else if (mode === 1) flash('Boyamak için duvarın boyanacak yüzüne yakın tıkla');
    return;
  }
  if (tool === 'floor') {
    const h = ray.intersectObject(roomGroup, true).find((x) => x.object.userData.room != null);
    if (h) {
      const ri = h.object.userData.room;
      state.floors[ri] = FLOORS[currentFloor]?.k === 'stone' ? stoneSpec(currentFloor, 'floorStone') : currentFloor;
      roomMeshes[ri].material = floorTexture(state.floors[ri]); save();
    }
    return;
  }
  if (tool === 'measure') return measure.down(e);
  if (tool === 'struct') return structure.down(e);
  if (tool === 'note') {
    e.preventDefault(); // no compat mousedown: it would move focus off the new note's text box onto the page
    const cut = renderer.clippingPlanes.length ? LOW_H : Infinity; // lowered walls: ignore the clipped-away part
    const h = ray.intersectObjects([itemGroup, wallGroup, roomGroup], true).find((x) => x.point.y <= cut + 0.02);
    if (h) addNote(h.point);
    return;
  }
  const hh = handles.visible && ray.intersectObject(handles, true).find((x) => x.object.visible);
  if (hh && CATALOG[selected?.type]?.electrical) { flash('Elektrik elemanının boyutu sabittir'); return; }
  if (hh) { // resize from a handle; start values are kept so the fixed corner never drifts
    const p = props(selected);
    drag = { resize: hh.object.userData.handle, x: selected.x, z: selected.z, w: p.w, d: p.d, h: p.h, y: p.y, moved: false };
    activeCtl().enabled = false;
    renderer.domElement.setPointerCapture(e.pointerId);
    return;
  }
  const h = ray.intersectObject(itemGroup, true)[0];
  const uid = h && uidOf(h.object);
  if (uid == null) { select(null); return; }
  select(uid);
  if (isLocked(selected)) { lockedMsg('taşımak'); return; }
  ray.ray.intersectPlane(floorPlane, hitP);
  drag = { ox: selected.x - hitP.x, oz: selected.z - hitP.z, moved: false };
  activeCtl().enabled = false;
  renderer.domElement.setPointerCapture(e.pointerId);
}, { capture: true });

// A press that does not move is a click on whatever door is under it (3D, and a tap in Gez). Items and walls in front
// win, so selecting, dragging and orbiting work as before.
let doorDown = null;
const doorSolids = () => [wallGroup, roomGroup, itemGroup];
function doorUnder(e, opts = {}) {
  setRay(e);
  return pickDoor(ray, doorSolids(), { maxY: builtLow ? LOW_H : Infinity, reach: mode === 2 ? Infinity : 3.5, ...opts });
}
renderer.domElement.addEventListener('pointerup', (e) => {
  const down = doorDown; doorDown = null;
  if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
  if (mode === 2 && tool === 'move') { const rig = doorUnder(e); if (rig) toggleDoor(rig); hoverDoor(rig); } // a tap elsewhere drops the arc
  else if (mode === 3 && e.pointerType !== 'mouse') { const rig = doorUnder(e, { doorway: true }); if (rig) toggleDoor(rig, walkCam.position); }
});

let hoverPending = false;
renderer.domElement.addEventListener('pointermove', (e) => {
  // drag = {} marks a tool click (Yapı, Ölç, paint…): never an item move, even with an item still selected (it would get NaN)
  if (!drag || !selected || (drag.ox == null && !drag.resize)) return hover(e);
  setRay(e);
  if (drag.resize) return resizeDrag(drag, e.shiftKey);
  if (!ray.ray.intersectPlane(floorPlane, hitP)) return;
  const oldX = selected.x, oldZ = selected.z;
  selected.x = snap(hitP.x + drag.ox); selected.z = snap(hitP.z + drag.oz);
  if (!e.altKey || CATALOG[selected.type]?.electrical) {
    if (!wallSnap(selected) && CATALOG[selected.type]?.electrical) { selected.x = oldX; selected.z = oldZ; }
  }
  placeObj(selected);
  syncSel();
  drag.moved = true;
});
const resizePlane = new THREE.Plane(), camDir = new THREE.Vector3(), loc = new THREE.Vector3();
function resizeDrag(r, keep) { // keep (Shift) = scale w, d and h by one factor, unsnapped so the ratio holds
  const { sx, sz } = r.resize, rot = (selected.rot || 0) * DEG;
  if (!sx) { // height: vertical plane through the item, facing the camera
    activeCam().getWorldDirection(camDir); camDir.y = 0;
    if (camDir.lengthSq() < 1e-6) return;
    resizePlane.setFromNormalAndCoplanarPoint(camDir.normalize(), loc.set(r.x, 0, r.z));
    if (!ray.ray.intersectPlane(resizePlane, hitP)) return;
    if (keep) {
      const k = Math.max(0.02 / r.h, 0.05 / r.w, 0.05 / r.d, (hitP.y - r.y) / r.h);
      selected.w = mm(r.w * k); selected.d = mm(r.d * k); selected.h = mm(r.h * k);
    } else selected.h = Math.max(0.02, snap(hitP.y - r.y));
  } else {
    resizePlane.set(UP, -r.y);
    if (!ray.ray.intersectPlane(resizePlane, hitP)) return;
    loc.set(hitP.x - r.x, 0, hitP.z - r.z).applyAxisAngle(UP, -rot); // pointer in the item's own axes
    const fx = -sx * r.w / 2, fz = -sz * r.d / 2; // fixed opposite corner
    if (keep) {
      const k = Math.max(0.05 / r.w, 0.05 / r.d, 0.02 / r.h, sx * (loc.x - fx) / r.w, sz * (loc.z - fz) / r.d);
      selected.w = mm(r.w * k); selected.d = mm(r.d * k); selected.h = mm(r.h * k);
    } else {
      selected.w = Math.max(0.05, snap(sx * (loc.x - fx)));
      selected.d = Math.max(0.05, snap(sz * (loc.z - fz)));
    }
    loc.set(fx + sx * selected.w / 2, 0, fz + sz * selected.d / 2).applyAxisAngle(UP, rot);
    selected.x = mm(r.x + loc.x); selected.z = mm(r.z + loc.z);
  }
  refreshSelected();
  r.moved = true;
}
// Duvar boya: the wall face under the ray (setRay first). 3D: the side face hit; plan (top view, the ray hits wall tops):
// the wall whose body is nearest the clicked floor point, the face on the click's side of its centre line.
function paintTarget() {
  if (mode === 1) return ray.ray.intersectPlane(floorPlane, hitP) ? pickFace(WALLS, hitP.x, -hitP.z, 0.3) : null;
  const h = ray.intersectObject(wallGroup, true).find((x) => x.object.userData.wall != null);
  return h && (h.face.materialIndex === 4 || h.face.materialIndex === 5) ? { wall: h.object.userData.wall, face: h.face.materialIndex } : null;
}
// Plan view feedback for Duvar boya (faces are vertical, so invisible from above): a thin strip along every painted
// face in its colour, and a wider one in the picked colour on the face under the cursor.
function paintMarks(hov = null) {
  paintGroup.children.forEach((m) => m.geometry.dispose()); paintGroup.clear();
  if (mode !== 1 || tool !== 'paint') return;
  const strip = (wi, face, color, d, lift = 0) => {
    const w = WALLS[wi]; if (!w) return;
    const [x1, y1, x2, y2, t] = w, L = Math.hypot(x2 - x1, y2 - y1); if (L < 0.01) return;
    const o = (t / 2 + d / 2) * (face === 5 ? 1 : -1), nx = -(y2 - y1) / L * o, ny = (x2 - x1) / L * o; // face 5 = left of the centre line
    if (!STRIP_MATS.has(color)) { if (STRIP_MATS.size > 64) { STRIP_MATS.forEach((x) => x.dispose()); STRIP_MATS.clear(); } STRIP_MATS.set(color, new THREE.MeshBasicMaterial({ color, depthTest: false })); }
    const m = boxAlongWall([x1 + nx, y1 + ny, x2 + nx, y2 + ny], d, 0, L, WALL_H + 0.02 + lift, WALL_H + 0.03 + lift, STRIP_MATS.get(color));
    m.castShadow = m.receiveShadow = false; m.renderOrder = 5 + lift * 100; paintGroup.add(m);
  };
  for (const [k, c] of Object.entries(state.paint)) { const [wi, f] = k.split(':').map(Number); strip(wi, f, paintCss(c), 0.06); }
  if (hov) { strip(hov.wall, hov.face, '#2f6fde', 0.14, 0.01); strip(hov.wall, hov.face, paintCss(pickedPaint()), 0.08, 0.02); } // blue frame, picked colour inside
}
renderer.domElement.addEventListener('pointerleave', (e) => { if (tool === 'paint') paintMarks(); if (mode === 2 && e.pointerType === 'mouse') hoverDoor(null); });
function hover(e) { // grab cursor over furniture (pointer over locked built-ins)
  if (mode === 1 && tool === 'paint' && !hoverPending) {
    hoverPending = true;
    requestAnimationFrame(() => { hoverPending = false; setRay(e); const f = paintTarget(); paintMarks(f); renderer.domElement.style.cursor = f ? 'pointer' : ''; });
    return;
  }
  if (mode === 3 || tool !== 'move' || hoverPending) return;
  hoverPending = true;
  requestAnimationFrame(() => {
    hoverPending = false;
    setRay(e);
    if (handles.visible && ray.intersectObject(handles, true).some((x) => x.object.visible)) { renderer.domElement.style.cursor = 'nwse-resize'; return; }
    const uid = uidOf(ray.intersectObject(itemGroup, true)[0]?.object);
    const door = mode === 2 && uid == null ? doorUnder(e) : null;
    if (mode === 2) hoverDoor(door);
    renderer.domElement.style.cursor = door ? 'pointer' : uid == null ? '' : isLocked(findItem(uid)) ? 'pointer' : 'grab';
  });
}
function placeObj(it) { invalidateShadow(); const o = itemObjs.get(it.uid); o.position.x = it.x; o.position.z = it.z; o.rotation.y = (it.rot || 0) * DEG; }
const isLocked = (it) => !!it && (it.lock ?? !!it.fitted);

// Wall-type items (sofa, wardrobe, bed, mirror…) glide onto the nearest wall face, back to the wall, facing the room.
function wallSnap(it) {
  const def = CATALOG[it.type];
  if (!def?.wall) return false;
  if (def.electrical) {
    const p = props(it), target = snapElectrical(PLAN, it, p.w, p.d, p.y, p.h);
    if (!target) return false;
    it.x = mm(target.x); it.z = mm(target.z); it.rot = target.rot; return true;
  }
  const d = props(it).d;
  let best = null;
  for (const [x1, y1, x2, y2, t] of WALLS) {
    const ax = x1, az = -y1, dx = x2 - x1, dz = -(y2 - y1), L = Math.hypot(dx, dz);
    if (L < 0.3) continue;
    const ux = dx / L, uz = dz / L, s = (it.x - ax) * ux + (it.z - az) * uz;
    if (s < 0 || s > L) continue;
    const px = ax + ux * s, pz = az + uz * s;
    let nx = -uz, nz = ux, dist = (it.x - px) * nx + (it.z - pz) * nz;
    if (dist < 0) { nx = -nx; nz = -nz; dist = -dist; }
    const gap = dist - t / 2 - d / 2;
    if (gap < 0.2 && (!best || gap < best.gap)) best = { gap, nx, nz, px, pz, t };
  }
  if (!best) return false;
  it.x = snap(best.px + best.nx * (best.t / 2 + d / 2 + 0.005));
  it.z = snap(best.pz + best.nz * (best.t / 2 + d / 2 + 0.005));
  it.rot = ((Math.round(Math.atan2(best.nx, best.nz) / DEG) % 360) + 360) % 360;
  return true;
}
renderer.domElement.addEventListener('pointerup', () => {
  if (!drag) return;
  if (drag.moved) save();
  drag = null;
  activeCtl().enabled = true;
  renderSelPanel();
});

// ---------- keyboard ----------
const keys = {};
// typing into a field (note, request, panel inputs…) must never trigger a shortcut
const typing = (e) => e.target instanceof Element && !!e.target.closest('input, select, textarea, [contenteditable]:not([contenteditable="false"])');
addEventListener('keydown', (e) => {
  if (e.defaultPrevented || typing(e) || overlayOpen(e) || e.target.closest?.('#cameraMenu')) return; // defaultPrevented: a menu already used this key
  // closing the render studio leaves the focus on the camera button: in Gez its letters (walk, height) still work
  if (e.target.closest?.('#ptBtn') && !(mode === 3 && e.code.startsWith('Key'))) return;
  const mod = e.metaKey || e.ctrlKey;
  if (!mod) keys[e.code] = true; // macOS sends no keyup for a letter released while ⌘ is held
  if (!mod && ['Digit1', 'Digit2', 'Digit3'].includes(e.code)) return setMode(+e.code.slice(5));
  if (mod && e.code === 'KeyZ') { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
  if (mod && e.code === 'KeyY') { e.preventDefault(); return redo(); }
  if (mod && e.code === 'KeyD' && selected && mode !== 3) { e.preventDefault(); return dupSel(); }
  if (mod || e.altKey) return; // ⌘R, ⌥← … belong to the browser
  if (e.code === 'KeyH' && mode === 2) return toggleLow();
  if (mode === 3 && e.code === 'KeyG') return setEye(WALK.eye);
  if (e.code === 'KeyO' && mode === 3) { if (aimedDoor() && !e.repeat) toggleDoor(aimedDoor(), walkCam.position); return; }
  if (mode === 3 || !selected) return;
  const step = e.shiftKey ? 0.01 : 0.05;
  const act = {
    KeyL: toggleLock, KeyR: () => rotateSel(e.shiftKey ? 15 : 90), Delete: delSel, Backspace: delSel, Escape: () => select(null),
    ArrowLeft: () => nudge(-step, 0), ArrowRight: () => nudge(step, 0), ArrowUp: () => nudge(0, -step), ArrowDown: () => nudge(0, step),
  }[e.code];
  if (act) { e.preventDefault(); act(); }
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => Object.keys(keys).forEach((k) => (keys[k] = false)));

// built-ins ("Sabit eleman", isLocked) stay put: no move, rotate or delete until the panel's lock is opened
function lockedMsg(what) {
  if (!isLocked(selected)) return false;
  flash(selected.fitted && selected.lock == null ? `Sabit eleman: ${what} için paneldeki kilidi aç.` : `Kilitli: ${what} için kilidi aç (L).`);
  return true;
}
function toggleLock() { // lock: true only for normal items; a fitted built-in is locked by default, so unlock = false, lock = back to default
  if (!selected) return;
  if (isLocked(selected)) { if (selected.fitted) selected.lock = false; else delete selected.lock; }
  else if (selected.fitted) delete selected.lock; else selected.lock = true;
  refreshSelected(); save(); renderSelPanel();
}
function rotateSel(deg) { if (!selected || lockedMsg('döndürmek')) return; if (CATALOG[selected.type]?.electrical) return flash('Elektrik elemanı duvara bakar'); selected.rot = (((selected.rot || 0) + deg) % 360 + 360) % 360; refreshSelected(); save(); renderSelPanel(); }
function nudge(dx, dz) { if (lockedMsg('taşımak')) return; const x = selected.x, z = selected.z; selected.x = snap(x + dx); selected.z = snap(z + dz); if (CATALOG[selected.type]?.electrical && !wallSnap(selected)) { selected.x = x; selected.z = z; } refreshSelected(); save(); }
function dupSel() { const c = newItem({ ...selected, uid: uidSeq++, lock: undefined, fitted: undefined, x: mm(selected.x + 0.3), z: mm(selected.z + 0.3) }); if (CATALOG[c.type]?.electrical && !wallSnap(c)) return flash('Bu yükseklikte uygun duvar yok'); state.items.push(c); buildItem(c); select(c.uid); save(); }
function delSel() { if (!selected || lockedMsg('silmek')) return; state.items = state.items.filter((i) => i !== selected); dropItemObj(selected.uid); select(null); save(); }
function restore(from, to) {
  flushShift();
  if (!from.length) return;
  const missing = () => state.items.filter((i) => !CATALOG[i.type]).length, before = missing();
  const entry = from.pop();
  to.push({ snapshot: lastSaved, order: entry.order });
  state = JSON.parse(entry.snapshot);
  lastSaved = JSON.stringify(state);
  persist();
  applyAll(); onSaved(); // same hooks as save(): lamps, undo buttons, notlar.md / istekler.md mirror
  const gone = missing() - before; // items of a user GLB deleted since came back: kept in the save, not shown
  if (gone > 0) flash(`${gone} eşyanın modeli katalogda yok; görünmüyor. Modeli yeniden eklersen geri gelir.`);
}
const undoStructure = () => structure.undoOrder() > (history.at(-1)?.order ?? 0);
const redoStructure = () => structure.redoOrder() < (future.at(-1)?.order ?? Infinity);
const undo = () => undoStructure() ? structure.undo() : restore(history, future);
const redo = () => redoStructure() ? structure.redo() : restore(future, history);
function syncUndo() {
  $('#undo').disabled = !structure.undoOrder() && !history.length;
  $('#redo').disabled = structure.redoOrder() === Infinity && !future.length;
  $('#undo').title = `Geri al (${undoStructure() ? 'Yapı' : 'Tasarım'}) · ${MOD}+Z`;
  $('#redo').title = `İleri al (${redoStructure() ? 'Yapı' : 'Tasarım'}) · ${MOD}+Shift+Z`;
}
// Apply fn(paint, variantId) to the wall paint of every design variant (paint is keyed by wall index); returns the old maps.
// only: restrict to these variant ids. Live state is used for the active variant, stored saves for the others.
// field: another index-keyed map of the design ('floors', keyed by room index).
function remapPaint(fn, only, field = 'paint') {
  const old = {}, act = variants.active();
  for (const { id } of variants.index().list) {
    if (only && !(id in only)) continue;
    try {
      if (id === act) { old[id] = state[field]; state[field] = fn(state[field] || {}, id); continue; }
      const s = variants.read(id); if (!s) continue;
      old[id] = s[field] || {}; s[field] = fn(old[id], id);
      if (JSON.stringify(s[field]) !== JSON.stringify(old[id])) variants.write(JSON.stringify(s), id);
    } catch (err) { console.error('paint remap', id, err); }
  }
  save(false);
  return old;
}
function rebuildStructure(openingOnly = false) {
  buildWalls(openingOnly);
  if (!openingOnly) {
    for (const group of [roomGroup, ceilGroup]) {
      freeGroup(group);
      group.clear();
    }
    roomMeshes.length = 0;
    buildRooms();
    BOX.splice(0, 4, ...wallBox());
    fitSunShadow();
  }
  measure.refresh();
  R.sync(); invalidate();
}

// ---------- walk ----------
const fwd = new THREE.Vector3();
function blocked(x, z, from) { // from = where the walker stands, so a door that moved onto them never traps them
  if (!OPT.collide) return false;
  const r = 0.22;
  for (const [x0, z0, x1, z1] of colliders) if (x > x0 - r && x < x1 + r && z > z0 - r && z < z1 + r) return true;
  for (const [x0, z0, x1, z1] of itemColliders) if (x > x0 - r && x < x1 + r && z > z0 - r && z < z1 + r) return true;
  return doorBlocks(x, z, from);
}
const UP = new THREE.Vector3(0, 1, 0);
function updateWalk(dt) {
  if (keys.KeyQ) walkCam.rotateOnWorldAxis(UP, 1.8 * dt); // keyboard turning for trackpads
  if (keys.KeyE) walkCam.rotateOnWorldAxis(UP, -1.8 * dt);
  walkCam.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
  let mx = 0, mz = 0;
  if (keys.KeyW || keys.ArrowUp) { mx += fwd.x; mz += fwd.z; }
  if (keys.KeyS || keys.ArrowDown) { mx -= fwd.x; mz -= fwd.z; }
  if (keys.KeyD || keys.ArrowRight) { mx -= fwd.z; mz += fwd.x; }
  if (keys.KeyA || keys.ArrowLeft) { mx += fwd.z; mz -= fwd.x; }
  const len = Math.hypot(mx, mz);
  const p = walkCam.position, lift = (keys.KeyR ? 1 : 0) - (keys.KeyF ? 1 : 0);
  if (len) {
    const sp = ((keys.ShiftLeft || keys.ShiftRight) ? 3.2 : 1.5) * WALK.speed * dt / len;
    if (!blocked(p.x + mx * sp, p.z, p)) p.x += mx * sp;
    if (!blocked(p.x, p.z + mz * sp, p)) p.z += mz * sp;
  }
  // a height set elsewhere (saved view, studio, preset) stays exact until the user walks or changes it
  if (len || lift) setEye(lift ? p.y + lift * EYE_RATE * dt : null);
}
// eyeWant = the height the user chose; the camera dips below it under a lintel or a lowered ceiling and comes back
let eyeWant = WALK.eye, eyeSet = null, eyeShown = '';
const upRay = new THREE.Raycaster(), upFrom = new THREE.Vector3();
function ceilingAt(x, z) {
  let low = WALL_H;
  for (const [dx, dz] of [[0, 0], [0.1, 0], [-0.1, 0], [0, 0.1], [0, -0.1]]) {
    upRay.set(upFrom.set(x + dx, 1, z + dz), UP); // from 1 m: above sills, below every lintel
    const hit = upRay.intersectObjects([ceilGroup, wallGroup]).find((h) => h.object.isMesh && h.object.visible);
    if (hit) low = Math.min(low, hit.point.y);
  }
  return low;
}
function setEye(y = null) { // null = keep the chosen height, only re-apply the limits at this spot
  const p = walkCam.position, ceil = ceilingAt(p.x, p.z);
  if (y != null) eyeWant = clampEye(y, ceil);
  else if (p.y !== eyeSet) eyeWant = p.y;
  p.y = eyeSet = clampEye(eyeWant, ceil);
}
function syncEye() {
  const text = eyeText(walkCam.position.y), normal = Math.abs(walkCam.position.y - WALK.eye) < 0.005;
  if (text + normal + WALK.eye === eyeShown) return;
  eyeShown = text + normal + WALK.eye;
  $('#eyeVal').textContent = text;
  $('#eyeReset').disabled = normal;
  $('#eyeReset').title = `Normal göz yüksekliğine dön: ${eyeText(WALK.eye)} (G)`;
}

// Touch (no pointer lock on phones/tablets): one finger dragging the view turns the camera; the #walkPad buttons hold
// the same keys as WASD, so walking keeps the speed and the collision setting.
const look = { id: null, x: 0, y: 0 }, lookE = new THREE.Euler(0, 0, 0, 'YXZ');
function lookStart(e) {
  if (look.id != null) return;
  Object.assign(look, { id: e.pointerId, x: e.clientX, y: e.clientY });
  renderer.domElement.setPointerCapture(e.pointerId);
}
renderer.domElement.addEventListener('pointermove', (e) => {
  if (e.pointerId !== look.id || mode !== 3) return;
  const k = 0.005 * plc.pointerSpeed, dx = e.clientX - look.x, dy = e.clientY - look.y;
  look.x = e.clientX; look.y = e.clientY;
  lookE.setFromQuaternion(walkCam.quaternion);
  lookE.y += dx * k; lookE.x = Math.max(-1.4, Math.min(1.4, lookE.x + dy * k)); // drag the scene: it follows the finger
  walkCam.quaternion.setFromEuler(lookE);
});
for (const t of ['pointerup', 'pointercancel']) renderer.domElement.addEventListener(t, (e) => { if (e.pointerId === look.id) look.id = null; });
function initWalkPad() {
  const set = (b, on) => { keys[b.dataset.k] = on; b.classList.toggle('on', on); };
  $('#eyeReset').onclick = () => setEye(WALK.eye);
  // Enter / Space on a focused height button (no pointer events): one 5 cm step, key repeat = continuous
  $('#eyeCtl').addEventListener('click', (e) => { const k = e.target.closest('[data-k]')?.dataset.k; if (k && !e.detail) setEye(walkCam.position.y + (k === 'KeyR' ? 0.05 : -0.05)); });
  document.querySelectorAll('#walkPad button, #eyeCtl [data-k]').forEach((b) => {
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); set(b, true); });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, () => set(b, false));
    b.addEventListener('contextmenu', (e) => e.preventDefault()); // long press must not open a menu
  });
}
const COARSE = matchMedia('(pointer: coarse)');

// ---------- UI ----------
let currentFloor = 'Meşe';
function buildUI() {
  document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => setMode(+b.dataset.mode)));
  document.querySelectorAll('#tools button').forEach((b) => (b.onclick = () => {
    tool = b.dataset.tool;
    document.querySelectorAll('#tools button').forEach((x) => x.classList.toggle('on', x === b));
    document.body.dataset.tool = tool;
    document.querySelectorAll('#tools button').forEach((x) => x.setAttribute('aria-pressed', x === b));
    if (tool !== 'move') select(null);
    if (tool === 'struct') { if (mode !== 1) setMode(1); openStructTab(); } // Yapı works on the plan only; its cards are in the sidebar
    structure.sync(); syncUndo(); paintMarks();
    if (mode === 1 && matchMedia('(min-width: 761px)').matches) refit();
    if (tool === 'move') showHint(); else peekHint();
  }));
  // map overlay: reset / zoom / labels
  const zoom = (k) => { // k > 1 zooms in; walk mode has no overlay
    if (mode === 1) { ortho.zoom = Math.min(Math.max(ortho.zoom * k, planCtl.minZoom), planCtl.maxZoom); ortho.updateProjectionMatrix(); }
    else if (mode === 2) { persp.position.sub(orbit.target).multiplyScalar(1 / k).add(orbit.target); }
  };
  $('#vZoomIn').onclick = () => zoom(1.25); $('#vZoomOut').onclick = () => zoom(0.8);
  $('#vReset').onclick = () => { if (mode === 1) fitPlan(); else if (mode === 2) fit3D(); };
  const setLabels = (on) => {
    document.body.classList.toggle('nolabels', !on); $('#vLabels').setAttribute('aria-pressed', String(!on));
    $('#setLabels').checked = on;
    try { localStorage.setItem('ev-labels', on ? '1' : '0'); } catch {}
  };
  $('#setLabels').onchange = (e) => setLabels(e.target.checked);
  $('#vLabels').onclick = () => setLabels(document.body.classList.contains('nolabels'));
  setLabels((() => { try { return localStorage.getItem('ev-labels') !== '0'; } catch { return true; } })());
  const sw = $('#swatches');
  WALL_SWATCHES.forEach((c) => {
    const b = document.createElement('button'); b.style.background = c; b.title = c;
    b.onclick = () => { $('#paintColor').value = c; $('#paintMaterial').value = ''; };
    sw.appendChild(b);
  });
  $('#paintColor').oninput = () => { $('#paintMaterial').value = ''; };
  $('#allWalls').onclick = () => { state.wallColor = pickedPaint(); state.paint = {}; buildWalls(); save(); };
  initStoneControls($('#wallStone'), 'wallStone');
  const fo = $('#floorOpts');
  initStoneControls($('#floorStone'), 'floorStone');
  Object.keys(FLOORS).forEach((n) => {
    const b = document.createElement('button');
    b.append(Object.assign(document.createElement('span'), { textContent: n })); b.title = n; b.className = n === currentFloor ? 'on' : '';
    b.style.setProperty('--sw', FLOORS[n].c);
    b.onclick = () => { currentFloor = n; fo.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); };
    fo.appendChild(b);
  });
  $('#lowWalls').onchange = (e) => { try { localStorage.setItem('ev-lowwalls', e.target.checked ? '1' : '0'); } catch {} $('#lowBtn').setAttribute('aria-pressed', String(e.target.checked)); applyWallHeight(); };
  $('#lowBtn').onclick = toggleLow;
  // left edge tabs: Katalog and Yapı each open their own panel in the sidebar slot; the open one's tab closes it
  let sidePanel = 'cat';
  const EDGE = { cat: '#sideToggle', struct: '#structToggle', ai: '#aiToggle' };
  const setSide = (hide, panel = sidePanel, keep = true) => { // keep: remember it as the user's choice
    if (panel !== sidePanel) $('#side').scrollTop = 0;
    $('#tabAi').hidden = panel !== 'ai';
    sidePanel = panel; $('#tabCat').hidden = panel !== 'cat'; $('#tabStruct').hidden = panel !== 'struct';
    document.body.classList.toggle('noside', hide);
    for (const [k, b] of Object.entries(EDGE)) $(b).setAttribute('aria-expanded', String(!hide && k === panel));
    resize(); if (keep) try { localStorage.setItem('ev-noside', hide ? '1' : ''); localStorage.setItem('ev-sidetab', panel); } catch {}
  };
  for (const [k, b] of Object.entries(EDGE)) $(b).onclick = () => setSide(!document.body.classList.contains('noside') && sidePanel === k, k);
  try { const last = localStorage.getItem('ev-sidetab'); setSide(!!localStorage.getItem('ev-noside'), Object.hasOwn(EDGE, last) ? last : 'cat'); } catch { setSide(false, 'cat'); }
  openStructTab = () => setSide(false, 'struct', false);
  const setFov = (f) => { walkCam.fov = +f; walkCam.updateProjectionMatrix(); $('#fov').value = f; $('#fovVal').textContent = f; try { localStorage.setItem('ev-fov', f); } catch {} };
  $('#fov').oninput = (e) => setFov(e.target.value);
  setFov((() => { try { return localStorage.getItem('ev-fov'); } catch { return null; } })() || walkCam.fov);

  const requests = $('#catalogRequests');
  if (matchMedia('(min-width: 761px)').matches) $('#tabCat').append(requests);
  const chips = $('#catChips');
  ['Tümü', ...new Set(Object.values(CATALOG).map((d) => d.cat))].forEach((c) => {
    const b = document.createElement('button'); b.textContent = c; b.className = c === catFilter ? 'on' : '';
    b.onclick = () => { catFilter = c; chips.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); renderCatalog(); };
    chips.appendChild(b);
  });
  $('#catSearch').oninput = renderCatalog;
  renderCatalog();
  initStructTab({ $, structure, mode: () => mode, flash });
  view.addEventListener('dragover', onDragOver);
  view.addEventListener('drop', onDrop);
  view.addEventListener('dragleave', (e) => { if (!view.contains(e.relatedTarget)) dropGhost(); });
  document.querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => setQuality(b.dataset.q))); // header pill + settings
  // Settings modal (⚙): app preferences, each kept per browser in localStorage
  const pref = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, setPref = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  modals('#setModal', '#reqModal', '#umModal', '#modelModal', '#listModal', '#rpStudio', '#rpView', '#rpModal'); // focus in on open, Tab stays inside, back on close
  $('#setBtn').onclick = () => { $('#setModal').hidden = false; };
  $('#setModal').onclick = (e) => { if (e.target.id === 'setModal' || e.target.classList.contains('x')) $('#setModal').hidden = true; };
  $('#lowWalls').checked = pref('ev-lowwalls', '1') === '1';
  $('#lowBtn').setAttribute('aria-pressed', String($('#lowWalls').checked));
  $('#snapStep').value = String(SNAP.step = +pref('ev-snap', '0.02') || 0.02);
  $('#snapStep').onchange = (e) => { SNAP.step = +e.target.value; setPref('ev-snap', e.target.value); };
  // simple on/off preferences: [checkbox id, key, body class that is set when OFF, default on]
  [['setArea', 'ev-area', 'noarea'], ['setPins', 'ev-pins', 'nopins'], ['setHint', 'ev-hint', 'nohint']].forEach(([id, k, cls]) => {
    const el = $('#' + id), apply = () => document.body.classList.toggle(cls, !el.checked);
    el.checked = pref(k, '1') === '1'; apply();
    el.onchange = () => { apply(); setPref(k, el.checked ? '1' : '0'); };
  });
  $('#setShadows').checked = OPT.shadows = pref('ev-shadows', '1') === '1';
  $('#setShadows').onchange = (e) => { invalidateShadow(); OPT.shadows = e.target.checked; setPref('ev-shadows', e.target.checked ? '1' : '0'); sun.castShadow = OPT.shadows && DETAIL.hq && mode !== 1; };
  sun.castShadow = OPT.shadows && DETAIL.hq && mode !== 1;
  $('#setCollide').checked = OPT.collide = pref('ev-collide', '1') === '1';
  $('#setCollide').onchange = (e) => { OPT.collide = e.target.checked; setPref('ev-collide', e.target.checked ? '1' : '0'); };
  $('#setSpeed').value = String(WALK.speed);
  $('#setSpeed').onchange = (e) => { WALK.speed = +e.target.value; setPref('ev-speed', e.target.value); };
  $('#setEye').value = String(WALK.eye);
  $('#setEye').onchange = (e) => { WALK.eye = +e.target.value; walkCam.position.y = WALK.eye; setPref('ev-eye', e.target.value); invalidate(); };
  const MOUSE = { low: 0.5, normal: 1, high: 1.6 };
  $('#setMouse').value = MOUSE[pref('ev-mouse', 'normal')] ? pref('ev-mouse', 'normal') : 'normal';
  plc.pointerSpeed = MOUSE[$('#setMouse').value];
  $('#setMouse').onchange = (e) => { plc.pointerSpeed = MOUSE[e.target.value]; setPref('ev-mouse', e.target.value); };
  // shortcut: only stored, nothing is translated yet; wire up when the open-source build gets i18n
  $('#lang').value = pref('ev-lang', 'tr');
  $('#lang').onchange = (e) => setPref('ev-lang', e.target.value);
  $('#liveReload').checked = pref('ev-livereload', '1') === '1';
  $('#liveReload').onchange = (e) => setPref('ev-livereload', e.target.checked ? '1' : '0');
  // settings tabs (role=tablist) + per-category reset: set the control to its data-def and fire the normal change path
  const setTabs = [...document.querySelectorAll('.settabs [role=tab]')];
  const showSetTab = (id, focus) => {
    if (!setTabs.some((t) => t.dataset.tab === id)) id = setTabs[0].dataset.tab;
    setTabs.forEach((t) => { const on = t.dataset.tab === id; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; $('#setp-' + t.dataset.tab).hidden = !on; if (on && focus) t.focus(); });
    setPref('ev-settab', id);
  };
  setTabs.forEach((t, i) => {
    t.onclick = () => showSetTab(t.dataset.tab);
    t.onkeydown = (e) => {
      const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (d) { e.preventDefault(); showSetTab(setTabs[(i + d + setTabs.length) % setTabs.length].dataset.tab, true); }
    };
  });
  showSetTab(pref('ev-settab', 'gorunum'));
  document.querySelectorAll('.setreset').forEach((b) => (b.onclick = () => {
    b.closest('.setpane').querySelectorAll('[data-def]').forEach((el) => {
      if (el.matches('.pill')) el.querySelector(`[data-q="${el.dataset.def}"]`).click();
      else { if (el.type === 'checkbox') el.checked = el.dataset.def === '1'; else el.value = el.dataset.def; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); }
    });
  }));
  $('#redo').onclick = redo;
  initFileMenu(); initWalkPad();
  $('#skipTools').onclick = (e) => { e.preventDefault(); (mode === 3 ? $('#mapCtl button, .tabs button') : $('#tools button.on') || $('#tools button'))?.focus(); };
  $('#shot').onclick = () => { // render and read back in the same task, so no preserveDrawingBuffer is needed
    aimDoor(null); // without the floor arc of an aimed door
    renderFrame();
    renderer.domElement.toBlob((b) => downloadBlob(`ev-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`, b), 'image/png');
  };
  $('#lockBtn').onclick = toggleLock;
  const ss = $('#selSwatches');
  ITEM_SWATCHES.forEach((c) => {
    const b = document.createElement('button'); b.style.background = c; b.title = c; b.setAttribute('aria-label', 'Renk ' + c);
    b.onclick = () => { if (selected) { selected.color = c; refreshSelected(); save(); renderSelPanel(); } };
    ss.appendChild(b);
  });

  for (const k of ['w', 'd', 'h', 'y']) $(`#sel-${k}`).onchange = (e) => {
    const v = parseFloat(e.target.value);
    if (!selected || !Number.isFinite(v)) return;
    if (lockedMsg(k === 'y' ? 'yüksekliği değiştirmek' : 'boyutu değiştirmek')) { renderSelPanel(); return; }
    const max = CATALOG[selected.type]?.electrical && k === 'y' ? Math.max(0, (WALL_H - props(selected).h) * 100) : 800;
    const old = selected[k];
    selected[k] = mm(Math.max(k === 'y' ? 0 : 1, Math.min(max, v)) / 100);
    if (CATALOG[selected.type]?.electrical && !wallSnap(selected)) { if (old == null) delete selected[k]; else selected[k] = old; flash('Bu yükseklikte uygun duvar yok'); }
    e.target.value = Math.round(props(selected)[k] * 100);
    refreshSelected(); save();
  };
  $('#sel-color').oninput = (e) => { if (selected) { selected.color = e.target.value; refreshSelected(); } };
  $('#sel-color').onchange = () => save();
  $('#rotL').onclick = () => rotateSel(-15); $('#rotR').onclick = () => rotateSel(15); $('#rot90').onclick = () => rotateSel(90);
  $('#dup').onclick = dupSel;
  $('#del').onclick = delSel;

  $('#undo').onclick = undo;
  const shopping = () => listRows(state.items, CATALOG, ROOMS);
  const sheet = () => planSheet(PLAN, state.items.filter((it) => CATALOG[it.type]).map((it) =>
    ({ ...props(it), x: it.x, z: it.z, rot: it.rot || 0, name: CATALOG[it.type].name })), state.dimensions, doorSymbols());
  $('#planExport').onclick = () => downloadBlob(`${PROJECT}-plan.svg`, new Blob([sheet()], { type: 'image/svg+xml' }));
  $('#presentationExport').onclick = async () => {
    try { await exportPresentation(PROJECT, PLAN.name, sheet(), shopping()); }
    catch (err) { flash('Sunum indirilemedi: ' + err.message); }
  };
  $('#projectExport').onclick = async () => {
    const button = $('#projectExport');
    if (button.disabled) return;
    button.disabled = true;
    try {
      lastSaved = JSON.stringify(state); persist(); // a failed write is shown; the backup takes this tab's design from memory
      if (await exportProject(PROJECT, PLAN, CATALOG, { variant: variants.active(), state, storage: designStorage }, ask)) flash('Proje yedeği hazır.');
    } catch (err) { flash('Proje yedeği alınamadı: ' + err.message); }
    finally { button.disabled = false; }
  };
  $('#export').onclick = () => downloadBlob('ev-tasarim.json', new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
  $('#import').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const raw = JSON.parse(await f.text()), unpacked = unpackDesignImport(raw);
      if (!unpacked) throw new Error('items listesi yok');
      const { state: s, variantName } = unpacked;
      const keep = !Array.isArray(s.notes) && !Array.isArray(s.requests) ? 'Notlar ve katalog istekleri korunur.'
        : `Dosyadaki ${[Array.isArray(s.notes) && 'notlar', Array.isArray(s.requests) && 'katalog istekleri'].filter(Boolean).join(' ve ')} evdekilerin yerine geçer.`;
      const who = variantName ? ` ("${variantName}" varyantı)` : '';
      const others = changedDesigns(raw, (id) => variants.read(id));
      const more = others.length ? `Dosyadaki farklı ${others.length} tasarım daha yeni varyant olarak eklenir.` : '';
      if (await ask(`Tasarım "${f.name}"${who} dosyasıyla değiştirilsin mi? ${keep} ${more} (Geri al ile dönebilirsin)`)) {
        loadState(s);
        for (const o of others) variants.create(o.name + ' (kurtarılan)', JSON.stringify(o.state));
      }
    } catch (err) { flash('Dosya okunamadı: ' + err.message); }
    e.target.value = '';
  };
  $('#reset').onclick = async () => { if (await ask('Tüm değişiklikler silinip başlangıç planına dönülsün mü? Notlar ve katalog istekleri korunur. (Geri al ile dönebilirsin)')) { recordDesignEdit(); state = { ...freshState(), notes: state.notes || [], requests: state.requests || [] }; save(false); applyAll(); } };
  $('#noteCopy').onclick = copyNotes;
  $('#noteShowDone').onchange = () => { renderNotes(); buildNotes(); };
}
// Header ⋯ menu: rarely used file actions. Arrow keys move, Esc / click outside / picking an item closes it.
function initFileMenu() {
  const btn = $('#fileBtn'), menu = $('#fileMenu'), items = () => [...menu.querySelectorAll('[role=menuitem]')];
  const open = (on, focus = true) => {
    menu.hidden = !on; btn.setAttribute('aria-expanded', String(on));
    if (on && focus) items()[0].focus(); else if (!on && focus && menu.contains(document.activeElement)) btn.focus();
  };
  btn.onclick = () => open(menu.hidden);
  btn.onkeydown = (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); open(true); } };
  menu.addEventListener('click', (e) => { if (e.target.closest('[role=menuitem]')) open(false); });
  menu.addEventListener('keydown', (e) => {
    const l = items(), i = l.indexOf(document.activeElement);
    const go = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: l.length - 1 }[e.key];
    if (go != null) { e.preventDefault(); l[(go + l.length) % l.length].focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); open(false); }
    else if (e.key === 'Tab') open(false, false);
  });
  addEventListener('pointerdown', (e) => { if (!menu.hidden && !$('#fileWrap').contains(e.target)) open(false, false); });
  $('#importBtn').onclick = () => $('#import').click();
}

function initStoneControls(host, prefix) {
  const fields = [
    ['width', 'Plaka eni (cm)', 'number', '120'], ['height', 'Plaka boyu (cm)', 'number', '60'],
    ['grout', 'Derz (mm)', 'number', '2'], ['groutColor', 'Derz rengi', 'color', '#c9c5bf'],
    ['direction', 'Damar yönü (°)', 'number', '0'], ['scale', 'Damar ölçeği', 'number', '1'],
    ['finish', 'Yüzey', 'select', 'polished'], ['bookmatch', 'Kitap eşleme', 'checkbox', ''],
  ];
  for (const [name, text, type, value] of fields) {
    const label = document.createElement('label'); label.textContent = text + ' ';
    const input = document.createElement(type === 'select' ? 'select' : 'input'); input.id = `${prefix}-${name}`;
    if (type === 'select') { input.add(new Option('Parlak', 'polished')); input.add(new Option('Mat', 'honed')); }
    else { input.type = type; if (type !== 'checkbox') input.value = value; if (name === 'scale') input.step = '0.25'; }
    label.append(input); host.append(label);
  }
}
function stoneSpec(name, prefix) {
  const val = (key) => document.getElementById(`${prefix}-${key}`).value;
  return { name, width: Math.max(0.2, Math.min(3, (+val('width') || 120) / 100)),
    height: Math.max(0.2, Math.min(3, (+val('height') || 60) / 100)),
    grout: Math.max(0, Math.min(0.03, (+val('grout') || 0) / 1000)), groutColor: val('groutColor'),
    direction: Math.max(-360, Math.min(360, +val('direction') || 0)), scale: Math.max(0.25, Math.min(4, +val('scale') || 1)),
    finish: val('finish'), bookmatch: document.getElementById(`${prefix}-bookmatch`).checked };
}

function flash(msg) { hintBusy = true; hintText(msg, true); hintSay.textContent = msg; clearTimeout(flashTimer); flashTimer = setTimeout(showHint, Math.max(3000, msg.length * 60)); }

function addItem(type) {
  const t = activeCtl()?.target.clone() || new THREE.Vector3(CX, 0, CZ);
  ray.setFromCamera(ndc.set(0, 0), activeCam()); // drop where the middle of the screen looks at the floor
  if (mode !== 3 && ray.ray.intersectPlane(floorPlane, hitP)) t.copy(hitP);
  const it = newItem({ type, x: snap(t.x), z: snap(t.z) });
  if (mode === 3) { walkCam.getWorldDirection(fwd); it.x = snap(walkCam.position.x + fwd.x * 1.5); it.z = snap(walkCam.position.z + fwd.z * 1.5); }
  // no drag to aim with (a tap on a phone, a click): a free spot in the room nearest that point, never across a wall
  const others = state.items.filter((o) => CATALOG[o.type]).map((o) => ({ ...o, ...props(o), rot: o.rot || 0 }))
    .filter((o) => o.h > 0.05 && o.y < 1).map(footprint); // rugs and wall/ceiling-hung items leave the floor free
  others.push(...passageZones(WALLS, OPENINGS, ROOMS).map((z) => z.poly)); // and not in front of a door
  const spot = freeSpot({ x: it.x, z: it.z, ...props(it), rot: 0 }, { rooms: ROOMS, walls: WALLS, items: others });
  if (spot) { it.x = snap(spot.x); it.z = snap(spot.z); }
  if (!wallSnap(it) && CATALOG[it.type]?.electrical) return flash('Bu yükseklikte uygun duvar yok');
  state.items.push(it); buildItem(it); if (mode === 3) buildItemColliders(); select(it.uid); save();
  if (tool !== 'move') $('#tools [data-tool=move]').click();
}

function placeSelPanel() { // item in the right part of the view (under the panel column): panel goes left
  const p = $('#selPanel'), obj = itemObjs.get(selected.uid), { w, R } = freeRect();
  if (!obj || mode === 3) return;
  const x = (lblV.copy(obj.position).project(activeCam()).x + 1) / 2 * w;
  p.classList.toggle('left', x > R - 300 - 24 && x > 360);
}
// An electrical item: other variants with a fitting at the same spot (within 2 cm, same type).
function sameElsewhere(it) {
  if (!CATALOG[it.type]?.electrical) return '';
  try {
    const names = Object.fromEntries(variants.index().list.map((v) => [v.id, v.name])), at = variants.inactiveSnapshot().filter(({ items }) => items.some((o) => o.type === it.type && Math.hypot(o.x - it.x, o.z - it.z) < 0.02));
    return at.length ? ` · Ayrıca: ${at.map(({ id }) => names[id] || id).join(', ')}` : '';
  } catch { return ''; }
}
function renderSelPanel() {
  const p = $('#selPanel');
  p.hidden = !selected;
  updateHint();
  if (!selected) return;
  const d = CATALOG[selected.type], pr = props(selected);
  $('#selName').textContent = d.name;
  $('#sel-color').value = '#' + new THREE.Color(pr.color).getHexString();
  for (const k of ['w', 'd', 'h', 'y']) { $(`#sel-${k}`).value = Math.round(pr[k] * 100); $(`#sel-${k}`).disabled = !!d.electrical && k !== 'y'; }
  $('#sel-rot').textContent = `${Math.round(selected.rot || 0)}°`;
  const r = roomOf(selected);
  $('#selRoom').textContent = `${r} · ${Math.round(pr.w * 100)} × ${Math.round(pr.d * 100)} cm` + sameElsewhere(selected); // also selSub()
  const lk = isLocked(selected);
  $('#lockBtn').setAttribute('aria-pressed', lk); $('#lockBtn').classList.toggle('on', lk);
  $('#lockTxt').textContent = lk ? 'Kilitli' : 'Kilitle';
  $('#lockNote').textContent = selected.fitted && selected.lock == null ? 'Sabit eleman (mutfak, dolap). Taşımak için kilidi aç (L).' : 'Kilitli: taşıma, boyut, döndürme ve silme kapalı (L ile aç).';
  $('#lockNote').hidden = !lk;
  renderProductFields(selected);
  placeSelPanel();
}

// ---------- catalog, drag & drop, item list ----------
const ITEM_SWATCHES = ['#f4f3ef', '#e8e2d8', '#d8c3a5', '#b88a5a', '#8a6545', '#5a3e2b', '#2b2b2b', '#111111', '#7d8a8f',
  '#9fb4c7', '#5d7287', '#2f3e46', '#8fa89a', '#3f5e4a', '#c98a6b', '#a8574a', '#e2c290', '#6b5b95'];
let catFilter = 'Tümü', dragType = null, ghost = null;
const VIEWS = { '3/4': [0.85, 0.6, 1.7], 'Ön': [0, 0.15, 2], 'Yan': [2, 0.15, 0], 'Arka': [-0.85, 0.6, -1.7], 'Üst': [0, 2, 0] };
function showModel(id) { // double-clicked catalog card: the model from every side, its size and request photos
  const d = CATALOG[id], box = $('#modelBox');
  box.querySelector('h2').textContent = d.name;
  box.querySelector('p').textContent = `${d.cat} · ${Math.round(d.w * 100)} × ${Math.round(d.d * 100)} × ${Math.round(d.h * 100)} cm (en × derinlik × yükseklik)`;
  const grid = box.querySelector('.mv'); grid.innerHTML = '';
  for (const [n, v] of Object.entries(VIEWS)) {
    const f = document.createElement('figure'), img = new Image(), c = document.createElement('figcaption');
    (d.glb ? loadGlb(d.glb).then(() => thumb(id, v)) : thumb(id, v)).then((u) => { img.src = u; }, () => {}); img.alt = `${d.name} ${n}`; img.onclick = () => openViewer(id, v); c.textContent = n;
    f.append(img, c); grid.append(f);
  }
  const r = reqs().find((q) => matchesRequest(d, q));
  for (const ph of r?.photos || []) photoURL(ph).then((url) => {
    const f = document.createElement('figure'), img = new Image(), c = document.createElement('figcaption');
    img.src = url; img.alt = d.name; img.onclick = () => showPhoto(url); c.textContent = 'İstek fotoğrafı'; f.append(img, c); grid.append(f);
  });
  box.querySelector('.product').onclick = async () => {
    const { openCatalogDetail } = await import('./catalog-studio.js');
    $('#modelModal').hidden = true;
    openCatalogDetail(id, () => renderProductFields(selected));
  };
  box.querySelector('.add').onclick = () => { $('#modelModal').hidden = true; addItem(id); };
  $('#modelModal').hidden = false;
}
// Full-screen 3D look at one catalog model: drag to orbit, wheel to zoom. Own renderer: GL textures can't be shared.
let viewer = null;
function openViewer(id, view) {
  const box = $('#viewer');
  if (!viewer) {
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    r.setPixelRatio(devicePixelRatio); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.95;
    const sc = new THREE.Scene(); sc.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
    const l = new THREE.DirectionalLight('#ffffff', 1.4); l.position.set(-2, 4, 3); sc.add(l);
    const cam = new THREE.PerspectiveCamera(30, 1, 0.01, 100), ctl = new OrbitControls(cam, r.domElement);
    ctl.enableDamping = true;
    box.prepend(r.domElement);
    viewer = { r, sc, cam, ctl, g: null };
    r.setAnimationLoop(() => {
      if (box.hidden) return;
      if (r.domElement.width !== Math.floor(innerWidth * devicePixelRatio)) { r.setSize(innerWidth, innerHeight); cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); }
      ctl.update(); r.render(sc, cam);
    });
  }
  const { sc, cam, ctl } = viewer, d = CATALOG[id], g = new THREE.Group();
  if (viewer.g) { viewer.g.removeFromParent(); disposeModel(viewer.g, viewer.d); }
  viewer.d = d;
  d.build(g, { w: d.w, d: d.d, h: d.h, color: d.color });
  sc.add(g); viewer.g = g;
  const b = new THREE.Box3().setFromObject(g), c = b.getCenter(new THREE.Vector3()), size = b.getSize(new THREE.Vector3()).length();
  cam.up.set(0, 1, 0);
  cam.position.set(c.x + size * view[0], c.y + size * view[1], c.z + size * (view[2] || 0.001)); // orbit controls can't look exactly straight down
  ctl.target.copy(c); ctl.update();
  box.querySelector('b').textContent = `${d.name} · ${Math.round(d.w * 100)} × ${Math.round(d.d * 100)} × ${Math.round(d.h * 100)} cm`;
  box.hidden = false;
}
// Thumbnails are drawn (and GLBs fetched) only for cards near the visible area of the catalog.
let thumbIO = null;
function renderCatalog() {
  thumbIO?.disconnect();
  thumbIO = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    thumbIO.unobserve(e.target); e.target.onvisible();
  }), { rootMargin: '200px' });
  const q = normalize($('#catSearch').value.trim()), cat = $('#catalog');
  cat.innerHTML = '';
  const groups = {};
  for (const [id, d] of Object.entries(CATALOG)) {
    if (catFilter !== 'Tümü' && d.cat !== catFilter) continue;
    if (q && !matchesSearch(d, q)) continue;
    (groups[d.cat] ||= []).push([id, d]);
  }
  if (!Object.keys(groups).length) { cat.innerHTML = '<div class="empty">Sonuç yok.</div>'; return; }
  const order = Object.entries(groups);
  if (matchMedia('(min-width: 761px)').matches) order.sort(([a], [b]) => (a === 'Elektrik') - (b === 'Elektrik'));
  for (const [g, list] of order) {
    const h = document.createElement('h3'); h.textContent = g; cat.appendChild(h);
    const wrap = document.createElement('div'); wrap.className = 'cat-grid';
    for (const [id, d] of list) {
      const b = document.createElement('button'); b.className = 'card'; b.draggable = true;
      b.innerHTML = `<img alt="" draggable="false"><b></b><span>${Math.round(d.w * 100)} × ${Math.round(d.d * 100)} × ${Math.round(d.h * 100)} cm</span>`;
      b.querySelector('b').append(d.name);
      if (d.ai) b.append(Object.assign(document.createElement('i'), { className: 'aib', textContent: 'AI', title: 'Yapay zekâyla çizildi' }));
      const img = b.querySelector('img');
      img.onvisible = () => (d.glb ? loadGlb(d.glb).then(() => thumb(id)) : thumb(id)).then((u) => { img.src = u; invalidate(); }, () => {});
      thumbIO.observe(img);
      let clickT; // single click adds, double click opens the detail view instead
      b.onclick = (e) => { if (e.detail < 2) clickT = setTimeout(() => addItem(id), 250); };
      b.ondblclick = () => { clearTimeout(clickT); showModel(id); };
      b.ondragstart = (e) => { dragType = id; e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'copy'; };
      b.ondragend = () => { dropGhost(); dragType = null; };
      if (!d.user) { wrap.appendChild(b); continue; }
      const u = document.createElement('div'), x = document.createElement('button'); u.className = 'ucard'; x.className = 'udel'; x.textContent = '✕'; x.title = x.ariaLabel = 'Modeli sil';
      x.onclick = () => delUserModel(id);
      u.append(b, x); wrap.appendChild(u);
    }
    cat.appendChild(wrap);
  }
}
// ---------- user-added GLB models (usermodels.js; stored on the local server) ----------
let umPending = null; // { buf, scene }
async function pickUserModel(f) {
  if (!f) return;
  const bad = checkSize(f.size); if (bad) return flash(bad);
  try {
    const buf = await f.arrayBuffer(), scene = (await parseGlb(buf)).scene, s = new THREE.Box3().setFromObject(scene).getSize(new THREE.Vector3());
    if (!isFinite(s.x + s.y + s.z) || s.x + s.y + s.z === 0) throw new Error('empty');
    umPending = { buf, scene };
    const cats = [...new Set(Object.values(CATALOG).map((d) => d.cat))];
    $('#umCat').replaceChildren(...cats.map((c) => Object.assign(document.createElement('option'), { textContent: c })));
    $('#umName').value = f.name.replace(/\.glb$/i, '');
    [$('#umW').value, $('#umD').value, $('#umH').value] = [s.x, s.z, s.y].map((v) => Math.round(v * 100)); // assumes metres, the glTF unit
    $('#umMsg').textContent = ''; $('#umModal').hidden = false; $('#umName').focus();
  } catch (err) { console.error('glb', err); flash('Geçersiz GLB dosyası, model eklenmedi.'); }
}
async function saveUserModel() {
  const cats = [...$('#umCat').options].map((o) => o.value);
  const r = validateMeta({ name: $('#umName').value, cat: $('#umCat').value, w: $('#umW').value, d: $('#umD').value, h: $('#umH').value }, cats);
  if (r.error) { $('#umMsg').textContent = r.error; return; }
  const meta = { id: makeId(Object.keys(CATALOG)), ...r.meta };
  try { await storeModel(meta.id, meta, umPending.buf); } catch (err) { console.error(err); $('#umMsg').textContent = 'Sunucu modeli kaydedemedi.'; return; }
  registerUserModel(meta, umPending.scene); umPending = null;
  $('#umModal').hidden = true; renderCatalog(); flash(`"${meta.name}" kataloğa eklendi.`);
}
async function delUserModel(id) {
  const n = state.items.filter((i) => i.type === id).length;
  if (n) return flash('Önce bu modelin yerleştirilmiş kopyalarını kaldır.');
  if (!await ask(`"${CATALOG[id].name}" modeli sunucudan silinsin mi?`)) return;
  await designStorage.flush?.();
  try { await deleteModel(id); } catch (err) { flash(err.message); return; }
  unregisterUserModel(id);
  renderCatalog();
}
const toB64 = (buf) => new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => fail(r.error); r.readAsDataURL(new Blob([buf])); });
async function exportUserModels() {
  const rows = await allModels();
  if (!rows.length) return flash('Sunucuda eklenmiş model yok.');
  const models = await Promise.all(rows.map(async ({ meta, buf }) => ({ meta, glb: await toB64(buf) })));
  downloadBlob('ev-modeller.json', new Blob([JSON.stringify({ format: PACK, models })], { type: 'application/json' }));
}
async function importUserModels(f) {
  if (!f) return;
  let pack;
  try { pack = readPack(JSON.parse(await f.text()), [...new Set(Object.values(CATALOG).map((d) => d.cat))]); } catch { pack = { error: 'Dosya okunamadı.' }; }
  if (pack.error) return flash(pack.error);
  let added = 0, skipped = pack.bad;
  for (const { meta, glb } of pack.ok) {
    if (CATALOG[meta.id]) { skipped++; continue; } // already here (same id = same model)
    try {
      const buf = await (await fetch('data:application/octet-stream;base64,' + glb)).arrayBuffer(), scene = (await parseGlb(buf)).scene;
      await storeModel(meta.id, meta, buf); registerUserModel(meta, scene); added++;
    } catch (err) { console.error('import model', meta.id, err); skipped++; }
  }
  if (added) { rebuildItems(); renderCatalog(); } // placed items waiting for these models appear now
  flash(`${added} model eklendi${skipped ? `, ${skipped} atlandı (zaten var ya da bozuk)` : ''}.`);
}
function onDragOver(e) { // live ghost under the cursor while dragging a catalog card into the scene
  if (!dragType || mode === 3) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
  view.classList.add('dropping');
  setRay(e);
  if (!ray.ray.intersectPlane(floorPlane, hitP)) return;
  if (!ghost) { ghost = newItem({ type: dragType, x: hitP.x, z: hitP.z }); buildItem(ghost); }
  ghost.x = snap(hitP.x); ghost.z = snap(hitP.z); ghost.rot = 0;
  let valid = true;
  if (!e.altKey || CATALOG[ghost.type]?.electrical) valid = wallSnap(ghost) || !CATALOG[ghost.type]?.electrical;
  itemObjs.get(ghost.uid).visible = valid;
  placeObj(ghost);
}
function onDrop(e) {
  e.preventDefault(); view.classList.remove('dropping');
  if (!ghost) return;
  if (CATALOG[ghost.type]?.electrical && !wallSnap(ghost)) { dropGhost(); dragType = null; return flash('Bu yükseklikte uygun duvar yok'); }
  invalidateShadow();
  itemObjs.get(ghost.uid).visible = true;
  const it = ghost; ghost = null; dragType = null;
  if (tool !== 'move') $('#tools [data-tool=move]').click();
  state.items.push(it); select(it.uid); save();
}
function dropGhost() {
  view.classList.remove('dropping');
  if (!ghost) return;
  dropItemObj(ghost.uid); ghost = null;
}
function roomOf(it) {
  const r = ROOMS.find(([, , pts]) => pointInPoly(it.x, -it.z, pts));
  return r ? r[0] : 'Oda dışı';
}
function setQuality(q) {
  DETAIL.hq = q !== 'low';
  try { localStorage.setItem('ev-quality', q); } catch {}
  document.querySelectorAll('[data-q]').forEach((b) => b.classList.toggle('on', b.dataset.q === q));
  renderer.setPixelRatio(DETAIL.hq ? Math.min(devicePixelRatio, 2) : 1);
  sun.castShadow = OPT.shadows && DETAIL.hq && mode !== 1;
  resize(); rebuildItems();
}

// ---------- notes: pins the user drops in plan/3D to tell Claude what to build or fix ----------
const NOTE_KINDS = { todo: 'Yapılacak', bug: 'Hata' };
let editNote = null;
const notes = () => (state.notes ||= []);
const noteVisible = (n) => !n.done || $('#noteShowDone').checked;
function camView() {
  const c = activeCam(), t = activeCtl()?.target;
  return { mode, pos: c.position.toArray().map((v) => +v.toFixed(2)), target: t?.toArray().map((v) => +v.toFixed(2)), zoom: +c.zoom.toFixed(2) };
}
function addNote(p) {
  const n = { id: Math.max(0, ...notes().map((x) => x.id)) + 1, kind: 'todo', text: '', done: false,
    x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), view: camView(), at: new Date().toISOString().slice(0, 16) };
  notes().push(n); save(); buildNotes(); renderNotes(); openNote(n, true);
}
function buildNotes() {
  noteGroup.clear();
  for (const n of notes()) {
    if (!noteVisible(n)) continue;
    const el = document.createElement('button');
    el.className = `pin ${n.kind}${n.done ? ' done' : ''}${n === editNote ? ' cur' : ''}`;
    el.textContent = n.id; el.title = n.text || 'Boş not';
    el.onpointerdown = (e) => e.stopPropagation();
    el.onclick = () => openNote(n);
    const wrap = document.createElement('div'); wrap.append(el); // CSS2DRenderer owns the wrapper's transform
    const o = new CSS2DObject(wrap); o.position.set(n.x, n.y, n.z); noteGroup.add(o);
  }
}
function setNotesPanel(on) { $('#notesPanel').hidden = !on; $('#notesBtn').setAttribute('aria-expanded', String(on)); }
function openNote(n, fresh = false) {
  if (editNote && editNote !== n) closeNote(); // drops the previous pin if it was left empty
  editNote = n;
  const box = $('#noteBox'); box.hidden = false; setNotesPanel(false); // the two dock in the same corner
  $('#noteNum').textContent = `Not ${n.id} · ${roomOf(n)}`;
  $('#noteText').value = n.text;
  box.querySelectorAll('[data-kind]').forEach((b) => b.classList.toggle('on', b.dataset.kind === n.kind));
  $('#noteDone').checked = n.done;
  renderNotePhotos();
  buildNotes(); renderNotes();
  if (fresh) { // focus after this pointer gesture is over, so typed text goes into the note, not to the shortcuts
    $('#noteText').focus({ preventScroll: true });
    requestAnimationFrame(() => { if (editNote === n && !$('#noteBox').hidden) $('#noteText').focus({ preventScroll: true }); });
  }
}
function closeNote() {
  const n = editNote; editNote = null; $('#noteBox').hidden = true;
  if (n && !n.text.trim() && !n.photos?.length) { state.notes = notes().filter((x) => x !== n); save(); } // empty pin = misclick
  buildNotes(); renderNotes();
}
function showNote(n) { // jump back to the camera the note was written from
  const v = n.view;
  if (v && v.mode !== mode) setMode(v.mode);
  const c = activeCam(), ctl = activeCtl();
  if (v?.pos && v.mode === mode && ctl) { c.position.fromArray(v.pos); if (v.target) ctl.target.fromArray(v.target); c.zoom = v.zoom || 1; c.updateProjectionMatrix(); }
  else if (ctl) { const d = new THREE.Vector3(n.x - ctl.target.x, 0, n.z - ctl.target.z); ctl.target.add(d); c.position.add(d); }
  openNote(n);
}
function renderNotes() {
  const list = $('#noteList'), all = notes();
  $('#noteCount').textContent = all.length ? `${all.filter((n) => !n.done).length} açık / ${all.length}` : '';
  const open = all.filter((n) => !n.done).length;
  $('#notesBtn').textContent = open ? `Notlar · ${open} açık` : 'Notlar';
  list.innerHTML = '';
  if (!all.length) { list.innerHTML = '<div class="empty">Henüz not yok. “Not” aracını seçip plana ya da 3D sahneye tıkla.</div>'; return; }
  for (const n of all) {
    if (!noteVisible(n)) continue;
    const b = document.createElement('button'); b.className = `note-row ${n.kind}${n.done ? ' done' : ''}${n === editNote ? ' cur' : ''}`;
    const i = document.createElement('i'); i.textContent = n.id;
    const t = document.createElement('span'); t.textContent = n.text || '(boş)';
    const r = document.createElement('small'); r.textContent = `${NOTE_KINDS[n.kind]} · ${roomOf(n)}${n.photos?.length ? ` · ${n.photos.length} foto` : ''}`;
    b.append(i, t, r); b.onclick = () => showNote(n);
    list.append(b);
  }
}
const noteLine = (n) => {
  const f = (v) => v.toFixed(2);
  return `${n.id}. [${NOTE_KINDS[n.kind]}${n.done ? ', yapıldı' : ''}] ${roomOf(n)} — ${n.text.trim() || '(boş)'}${n.photos?.length ? ` [fotoğraf: ${n.photos.map((p) => `${NOTES_DIR}${p}.jpg`).join(', ')}]` : ''}\n   konum x ${f(n.x)}, z ${f(n.z)}, yükseklik ${f(n.y)} m · görünüm ${JSON.stringify(n.view)}`;
};
const notesText = () => ['# Ev notları', ...notes().map(noteLine)].join('\n');
async function copyNotes() {
  if (!notes().length) return flash('Kopyalanacak not yok.');
  try { await navigator.clipboard.writeText(notesText()); flash('Notlar panoya kopyalandı — sohbete yapıştırabilirsin.'); }
  catch { flash('Pano erişimi yok; Dışa aktar ile JSON indirebilirsin.'); }
}
// Notes keep photo ids. The server retains removed photos for undo.
// shortcut: photos are not part of Dışa aktar JSON and removed photos stay in the DB (so undo works); add a sweep if it grows.
// With serve.py running, photos and a readable notes list are also mirrored to the project's notlar/ folder.
// Only the user's own tab (localhost) mirrors: a 127.0.0.1 test tab would overwrite notlar/ with its test notes.
// Project 'ev' (the user's home) mirrors into notlar/ itself, any other project into notlar/<id>/ (same file names).
const NOTES_DIR = PROJECT === HOME ? 'notlar/' : `notlar/${PROJECT}/`, MIRROR = location.hostname === 'localhost';
const putNoteFile = (name, body) => !MIRROR ? Promise.resolve(false) : fetch(NOTES_DIR + name, { method: 'PUT', body }).then((r) => r.ok, () => false);
// Mirror writes are skipped when the text is unchanged. An empty list is written only once this tab knew a non-empty one
// (the last note/request was removed, or an undo took it away): a browser without the house's notes must not wipe the file.
const lsDel = (n) => `ev-mirror-del:${PROJECT}:${n}`;
const mirrorQ = createMirror({ put: putNoteFile, intent: {
  get: (n) => { try { return !!localStorage.getItem(lsDel(n)); } catch { return false; } },
  set: (n) => { try { localStorage.setItem(lsDel(n), '1'); } catch { /* storage full or blocked: only the close-time safety is lost */ } },
  clear: (n) => { try { localStorage.removeItem(lsDel(n)); } catch { /* as above */ } } } });
const mirror = (name, text, any) => { if (MIRROR) mirrorQ.write(name, text, any); };
let notesTimer = 0;
function syncNotesFile() {
  clearTimeout(notesTimer);
  if (MIRROR && !notes().length) mirrorQ.intend('notlar.md'); // survives closing the tab before the timer runs
  notesTimer = setTimeout(() => {
    if (!window.evSaving) mirror('notlar.md', notesText(), notes().length > 0);
  }, 800);
}
async function syncPhotosToFolder() { // one-off upload of photos added before the folder existed
  for (const id of [...notes(), ...reqs()].flatMap((n) => n.photos || [])) {
    if (!MIRROR) return; // a tab that does not mirror needs no HEAD requests either
    if ((await fetch(NOTES_DIR + id + '.jpg', { method: 'HEAD' }).catch(() => null))?.ok) continue;
    const b = await photo(id).catch(() => null);
    if (b && !(await putNoteFile(id + '.jpg', b))) return; // no PUT support here: stop trying
  }
}
const photo = (key) => getPhoto(KEYS.photos, key);
const photoURLs = new Map();
async function photoURL(id) {
  if (!photoURLs.has(id)) { const b = await photo(id).catch(() => null); photoURLs.set(id, b ? URL.createObjectURL(b) : `${NOTES_DIR}${id}.jpg`); } // other browser: fall back to the folder copy
  return photoURLs.get(id);
}
// Downscales an image file to a <=1600 px JPEG, stores it on the server and mirrors it to notlar/; returns its id.
async function storePhoto(f, prefix) {
  const img = await createImageBitmap(f), k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
  if (!blob) throw new Error('görsel küçültülemedi');
  const id = `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  await putPhoto(KEYS.photos, id, blob);
  putNoteFile(id + '.jpg', blob);
  return id;
}
async function addPhotos(files) {
  const n = editNote; if (!n) return;
  const lbl = $('#notePhotoIn').closest('label'); lbl.classList.add('busy'); // spinner while photos are shrunk and stored
  try { await addPhotosTo(n, files); } finally { lbl.classList.remove('busy'); }
}
async function addPhotosTo(n, files) {
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue;
    try { (n.photos ||= []).push(await storePhoto(f, 'n' + n.id)); } catch (err) { console.error(err); flash('Fotoğraf eklenemedi: ' + (err.message || err)); }
  }
  save(); if (editNote === n) renderNotePhotos(); renderNotes();
}
async function renderNotePhotos() {
  const n = editNote, box = $('#notePhotos'); box.innerHTML = '';
  for (const id of n?.photos || []) {
    const url = await photoURL(id);
    if (editNote !== n) return;
    const fig = document.createElement('div'); fig.className = 'thumb';
    if (url) { const img = new Image(); img.src = url; img.alt = 'Not fotoğrafı'; img.onclick = () => showPhoto(url); fig.append(img); }
    else fig.textContent = '?';
    const x = document.createElement('button'); x.textContent = '✕'; x.title = 'Fotoğrafı nottan çıkar';
    x.onclick = () => { n.photos = n.photos.filter((p) => p !== id); save(); renderNotePhotos(); renderNotes(); };
    fig.append(x); box.append(fig);
  }
}
// ---------- catalog requests: models the user wants drawn; mirrored to notlar/istekler.md for Claude ----------
const reqs = () => (state.requests ||= []);
const matchesRequest = (model, request) => !!request.requestKey && model.requestKey === request.requestKey;
const drawnId = (r) => Object.keys(CATALOG).findLast((id) => matchesRequest(CATALOG[id], r)); // redrawn: the newest one
const drawn = (r) => !!drawnId(r);
const reqText = () => ['# Katalog istekleri', ...reqs().map((r) => `${r.id}. [${drawn(r) ? 'çizildi' : 'bekliyor'}] ${r.name} · ${r.cat}${r.category ? ' · Kategori: ' + r.category : ''} · ${[r.w, r.d, r.h].map((v) => v || '?').join(' × ')} cm (en × derinlik × yükseklik)` +
  `${r.text.trim() ? '\n   ' + r.text.trim().replace(/\n/g, '\n   ') : ''}${r.photos.length ? `\n   fotoğraf: ${r.photos.map((p) => `${NOTES_DIR}${p}.jpg`).join(', ')}` : ''}`)].join('\n');
const syncReqFile = () => mirror('istekler.md', reqText(), reqs().length > 0);
const openRequests = new Set(), sendingRequests = new Set(); // ids: rows showing their details / being sent to the server
let submittingRequests = false, requestAI = null; // requestAI: the /api/ai answer, null = no AI here (rows then offer no drawing)
const REQ_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9"/></svg>';
const REQ_ACTS = { draw: 'Çiz', cancel: 'İptal', retry: 'Tekrar', place: 'Yerleştir' };
const node = (tag, className, textContent = '') => Object.assign(document.createElement(tag), { className, textContent });
const requestJob = (r) => modelRequestJobs().get(r.requestKey);
const requestOpen = (r) => !drawn(r) && !isActive(requestJob(r)) && requestJob(r)?.state !== 'cancelled'; // what "Hepsini çiz" sends
async function sendRequest(r) {
  sendingRequests.add(r.id); syncRequests();
  try {
    const runner = await requestRunner(r.aiRunner);
    ensureRequestKey(r);
    await drawRequest(r, () => Promise.all(r.photos.map(photoData)), runner, false); // the row itself shows the progress
  } finally { sendingRequests.delete(r.id); syncRequests(); }
}
async function submitRequestBatch() {
  const list = reqs().filter(requestOpen), status = $('#reqBatchStatus'), failed = [];
  if (submittingRequests || !list.length) return;
  submittingRequests = window.evCatalogSubmitting = true;
  try {
    for (const [i, r] of list.entries()) {
      try { await sendRequest(r); } catch (err) { failed.push(`${r.name}: ${err.message}`); }
      status.textContent = `${i + 1 - failed.length}/${list.length} istek sıraya alındı.${failed.length ? ' ' + failed.join(' · ') : ''}`;
    }
  } finally { submittingRequests = window.evCatalogSubmitting = false; syncRequests(); }
}
function ensureRequestKey(r) {
  if (!r.requestKey) { r.requestKey = crypto.randomUUID(); save(false); }
}
function requestCategories(select, category = '') {
  select.append(new Option('Otomatik', ''), ...CATS.map((c) => new Option(c, c)));
  select.value = CATS.includes(category) ? category : '';
}
// The live part of the list: updated in place on every job poll, so focus and open rows stay.
function syncRequests() {
  const list = reqs(), open = list.filter(requestOpen).length, running = list.filter((r) => isActive(requestJob(r))).length;
  const waiting = list.filter((r) => !drawn(r)).length - list.filter((r) => !drawn(r) && isActive(requestJob(r))).length;
  $('#reqCount').textContent = [running && `${running} çiziliyor`, waiting && `${waiting} bekliyor`].filter(Boolean).join(' · ') || (list.length ? 'hepsi hazır' : '');
  for (const row of $('#reqList').children) row.sync?.();
  const all = $('#reqBatchGo');
  all.hidden = !requestAI || open < 2; all.disabled = submittingRequests; all.textContent = `Bekleyen ${open} isteği çiz`;
  const st = runnerStatus(requestAI, 'model-from-request');
  $('#reqFoot').hidden = !requestAI || !list.length;
  $('#reqSetup').hidden = !requestAI || st.usable; $('#reqSetup span').textContent = st.reason || '';
}
function requestRow(r) {
  const row = node('li', 'req'), id = drawnId(r), d = CATALOG[id];
  const main = node('button', 'req-main'), th = node('span', 'req-th'), tx = node('span', 'req-tx'), st = node('small', 'req-st');
  const act = node('button', 'req-act'), bar = node('div', 'req-bar'), more = node('div', 'req-more');
  main.type = act.type = 'button'; th.innerHTML = REQ_ICON; more.id = `reqMore${r.id}`;
  main.setAttribute('aria-controls', more.id);
  tx.append(node('b', '', r.name), st); main.append(th, tx); row.append(main, act, bar, more);
  bar.append(node('i', ''), node('i', 'cur')); bar.setAttribute('aria-hidden', 'true');
  const show = (src, cls) => { const img = new Image(); img.alt = ''; img.className = cls; img.onload = () => th.replaceChildren(img); img.src = src; };
  if (d) (d.glb ? loadGlb(d.glb).then(() => thumb(id)) : thumb(id)).then((u) => show(u, 'model'), () => {});
  else if (r.photos.length) photoURL(r.photos[0]).then((u) => show(u, 'photo'));

  // details
  if (r.text) more.append(node('p', '', r.text));
  const facts = [d && `Model: ${[d.w, d.d, d.h].map((v) => Math.round(v * 100)).join(' × ')} cm`, r.cat !== 'Belirtilmedi' && r.cat, [r.w, r.d, r.h].some(Boolean) && `İstenen: ${[r.w, r.d, r.h].map((v) => v || '?').join(' × ')} cm`,
    r.aiRunner && (r.aiModel || RUNNERS[r.aiRunner] || r.aiRunner)].filter(Boolean).join(' · ');
  if (facts) more.append(node('small', '', facts));
  const ph = node('div', 'req-ph');
  r.photos.forEach((pid, i) => {
    const b = node('button', ''), img = new Image(); b.type = 'button'; b.setAttribute('aria-label', `İstek fotoğrafı ${i + 1}: büyüt`); img.alt = '';
    b.append(img); ph.append(b); photoURL(pid).then((u) => { img.src = u; b.onclick = () => showPhoto(u); });
  });
  const field = node('label', 'req-category', 'Kategori'), category = document.createElement('select');
  requestCategories(category, r.category);
  category.onchange = () => {
    if (category.value) r.category = category.value; else delete r.category;
    save();
  };
  field.append(category);
  const acts = node('div', 'req-acts'), again = node('button', '', 'Yeniden çiz'), look = node('button', '', 'İncele'), del = node('button', 'del', 'Sil');
  again.type = look.type = del.type = 'button';
  again.title = 'Yeni bir model çizdir'; look.onclick = () => showModel(id);
  del.onclick = () => {
    openRequests.delete(r.id); state.requests = reqs().filter((q) => q !== r); save(); renderReqs();
    $('#reqDetails summary').focus(); flash('İstek silindi · Geri al ile döner');
  };
  const send = () => sendRequest(r).catch((err) => flash(err.message));
  again.onclick = send;
  if (d) acts.append(look, again);
  acts.append(del); more.append(ph, field, acts);

  main.onclick = () => { if (!openRequests.delete(r.id)) openRequests.add(r.id); row.sync(); };
  act.onclick = () => {
    const job = requestJob(r), { act: what } = requestStatus(job, !!d);
    if (what === 'cancel') cancelJob(job, act);
    else if (what === 'place') addItem(id);
    else send();
  };
  let shown = '';
  row.sync = () => {
    const job = requestJob(r), s = requestStatus(job, !!d), sending = sendingRequests.has(r.id), busy = sending || isActive(job), on = openRequests.has(r.id);
    row.dataset.state = sending ? 'run' : s.state; row.classList.toggle('open', on);
    main.setAttribute('aria-expanded', String(on)); more.hidden = !on;
    st.textContent = sending ? 'Gönderiliyor…' : s.text;
    bar.hidden = !s.bar; if (s.bar) [...bar.children].forEach((x, i) => { x.style.width = s.bar[i] + '%'; });
    act.hidden = !requestAI && s.act !== 'place';
    const key = s.act + (job?.id || ''); // a new job or action re-enables it; a pending "İptal" stays disabled until then
    if (sending || key !== shown) act.disabled = sending;
    shown = sending ? '' : key;
    act.textContent = REQ_ACTS[s.act]; act.setAttribute('aria-label', `${REQ_ACTS[s.act]}: ${r.name}`);
    category.disabled = busy; again.disabled = busy; again.hidden = !requestAI;
  };
  return row;
}
function renderReqs() {
  const list = [...reqs()].sort((a, b) => drawn(a) - drawn(b) || b.id - a.id); // open work first, then newest
  $('#reqList').replaceChildren(...list.map(requestRow));
  $('#reqEmpty').hidden = !!list.length;
  syncRequests();
}
let reqPics = []; // files picked for the open request dialog
function reqErr(msg) { const e = $('#reqErr'); e.textContent = msg || ''; e.hidden = !msg; }
function renderReqPics() {
  const box = $('#reqThumbs'); box.innerHTML = '';
  reqPics.forEach((f, i) => {
    const fig = document.createElement('figure'), img = new Image(), x = document.createElement('button');
    img.src = URL.createObjectURL(f); img.alt = f.name; x.textContent = '✕'; x.title = 'Fotoğrafı çıkar';
    x.onclick = () => { reqPics.splice(i, 1); renderReqPics(); };
    fig.append(img, x); box.append(fig);
  });
}
function addReqPics(files) { reqPics.push(...files.filter((f) => f.type.startsWith('image/'))); renderReqPics(); }
function openReq() {
  const it = selected, room = it && ROOMS.find(([, , pts]) => pointInPoly(it.x, -it.z, pts));
  $('#reqModal').dataset.room = room ? room[0] : ''; // room of the selected item, else unknown
  reqErr(''); $('#reqModal').hidden = false; $('#reqText').focus();
}
async function addReq(drawNow = false) {
  if ($('#reqAdd').disabled) return;
  const p = parseRequest($('#reqText').value);
  if (!p.name) { reqErr('Ne çizileceğini yaz (örn. TV ünitesi).'); $('#reqText').focus(); return; }
  reqErr('');
  const id = Math.max(0, ...reqs().map((r) => r.id)) + 1;
  const r = { id, requestKey: crypto.randomUUID(), name: p.name, cat: $('#reqModal').dataset.room || 'Belirtilmedi', w: p.w, d: p.d, h: p.h, text: p.text, photos: [] };
  if ($('#reqCategory').value) r.category = $('#reqCategory').value;
  try { Object.assign(r, drawingOptions()); }
  catch (err) { reqErr(err.message); return; }
  const busy = (on) => {
    $('#reqCategory').disabled = on;
    $('#reqAdd').disabled = on; $('#reqDraw').disabled = on;
    const btn = drawNow ? $('#reqDraw') : $('#reqAdd');
    btn.classList.toggle('busy', on); btn.setAttribute('aria-busy', String(on));
  };
  busy(true);
  const runner = drawNow ? requestRunner(r.aiRunner).catch((error) => error) : null;
  try {
    try { for (const f of reqPics) r.photos.push(await storePhoto(f, 'k' + id)); }
    catch (err) { console.error(err); reqErr('Fotoğraf eklenemedi, istek kaydedilmedi: ' + (err.message || err)); return; }
    reqs().push(r); save(); renderReqs(); $('#reqDetails').open = true;
    if (drawNow) {
      try {
        const selectedRunner = await runner;
        if (selectedRunner instanceof Error) throw selectedRunner;
        await drawRequest(r, () => Promise.all(r.photos.map(photoData)), selectedRunner, false);
      } catch (err) { flash(err.message || String(err)); }
    } else flash('İstek kaydedildi: ' + p.name);
    $('#reqText').value = ''; $('#reqCategory').value = ''; reqPics = []; renderReqPics();
    $('#reqModal').hidden = true;
  } finally {
    busy(false);
  }
}
function showPhoto(url) {
  const lb = $('#lightbox');
  lb.replaceChildren(Object.assign(new Image(), { alt: 'Not fotoğrafı', src: url }));
  lb.hidden = false;
}
// For Claude-in-Chrome: ev.photo(id) -> data URL of a note photo.
async function photoData(id) {
  const b = await photo(id);
  return b && new Promise((r, fail) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.onerror = fr.onabort = () => fail(fr.error); fr.readAsDataURL(b); });
}
function bindNoteBox() {
  $('#notePhotoIn').onchange = (e) => { addPhotos([...e.target.files]); e.target.value = ''; };
  $('#noteBox').addEventListener('paste', (e) => { const fs = [...e.clipboardData.files]; if (fs.length) { e.preventDefault(); addPhotos(fs); } });
  $('#noteBox').addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); } });
  $('#noteBox').addEventListener('drop', (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); addPhotos([...e.dataTransfer.files]); } });
  $('#lightbox').onclick = () => ($('#lightbox').hidden = true);
  $('#modelModal').onclick = (e) => { if (e.target.id === 'modelModal' || e.target.classList.contains('x')) $('#modelModal').hidden = true; };
  addEventListener('keydown', (e) => { // Esc closes the topmost overlay first
    if (e.code !== 'Escape' || $('#catalogDetail').open) return;
    const top = ['#lightbox', '#viewer', '#modelModal', '#reqModal', '#umModal', '#setModal', '#listModal'].map($).find((x) => !x.hidden);
    if (top) { top.hidden = true; return; }
    if (overlayOpen(e)) return; // a window with its own Esc (compare, render…): the notes behind it stay
    if (!$('#notesPanel').hidden) setNotesPanel(false); else if (!$('#noteBox').hidden) closeNote();
  });
  $('#viewer .x').onclick = () => ($('#viewer').hidden = true);
  $('#umFile').onchange = (e) => { pickUserModel(e.target.files[0]); e.target.value = ''; };
  $('#umSave').onclick = saveUserModel;
  $('#umExport').onclick = exportUserModels;
  $('#umImport').onchange = (e) => { importUserModels(e.target.files[0]); e.target.value = ''; };
  $('#umModal').onclick = (e) => { if (e.target.id === 'umModal' || e.target.classList.contains('x')) $('#umModal').hidden = true; };
  $('#notesBtn').onclick = () => { const on = $('#notesPanel').hidden; if (on && editNote) { save(); closeNote(); } setNotesPanel(on); };
  $('#notesClose').onclick = () => setNotesPanel(false);
  $('#reqBatchGo').onclick = submitRequestBatch;
  addEventListener('ai-jobs', syncRequests);
  onInfo((i) => { requestAI = i; syncRequests(); });
  $('#reqSetup button').onclick = () => openSettings();
  $('#reqDetails').open = reqs().some((r) => !drawn(r));
  $('#reqAdd').onclick = () => addReq(false);
  $('#reqDraw').onclick = () => addReq(true);
  requestCategories($('#reqCategory'));
  $('#reqOpen').onclick = openReq;
  $('#reqFiles').onchange = (e) => { addReqPics([...e.target.files]); e.target.value = ''; };
  $('#reqBox').addEventListener('paste', (e) => { const fs = [...e.clipboardData.files]; if (fs.length) { e.preventDefault(); addReqPics(fs); } });
  $('#reqBox').addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
  $('#reqBox').addEventListener('drop', (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); addReqPics([...e.dataTransfer.files]); } });
  $('#reqText').onkeydown = (e) => {
    if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    addReq(!$('#reqDraw').hidden);
  };
  $('#reqModal').onclick = (e) => { if (e.target.id === 'reqModal' || e.target.classList.contains('x')) $('#reqModal').hidden = true; };
  $('#noteText').oninput = (e) => { if (editNote) { editNote.text = e.target.value; renderNotes(); } };
  $('#noteText').onchange = () => { save(); buildNotes(); };
  $('#noteText').onkeydown = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { save(); closeNote(); } if (e.key === 'Escape') closeNote(); };
  $('#noteBox').querySelectorAll('[data-kind]').forEach((b) => (b.onclick = () => { if (editNote) { editNote.kind = b.dataset.kind; save(); openNote(editNote); } }));
  $('#noteDone').onchange = (e) => { if (editNote) { editNote.done = e.target.checked; save(); buildNotes(); renderNotes(); } };
  $('#noteDel').onclick = () => { if (!editNote) return; state.notes = notes().filter((x) => x !== editNote); editNote = null; save(); closeNote(); };
  $('#noteClose').onclick = () => { save(); closeNote(); };
}

function loadState(s) {
  if (!s || !Array.isArray(s.items)) throw new Error('items listesi yok');
  recordDesignEdit();
  state = importDesign(s, state, { paint: {}, floors: {}, wallColor: WALL_COLOR }); // a file without notes/requests keeps the house's
  state.items = state.items.map((i) => ({ ...i, uid: i.uid ?? uidSeq++ }));
  uidSeq = Math.max(uidSeq, ...state.items.map((i) => i.uid)) + 1;
  migrate(state, stateDeps);
  save(false); applyAll();
}
function applyAll() {
  editNote = null; $('#noteBox').hidden = true; // undo/import replaced the note objects
  buildNotes(); renderNotes(); renderReqs();
  buildWalls();
  ROOMS.forEach(([, f], ri) => (roomMeshes[ri].material = floorTexture(state.floors[ri] || f)));
  rebuildItems();
  R.sync();
}

// ---------- design variants (variants.js, variants-ui.js) ----------
function switchVariant(id, saveFirst = true) { // save the current design, load another one; undo history belongs to one design
  if (saveFirst) save(false);
  if (id) variants.setActive(id);
  state = load() || blankState(); lastSaved = JSON.stringify(state);
  history.length = future.length = 0; shiftPend.clear();
  select(null); applyAll(); syncUndo();
}
// Karşılaştır (compare.js): builds each variant into the live scene once, keeps a detached copy, then puts the active
// design back. Nothing is saved. `mode` is set only for what the build reads (3D wall cut, plan lines): no camera moves.
async function variantScenes(ids, viewMode) {
  const keep = state, keepActive = variants.active(), list = ids.map((id) => (id === keepActive ? state : load(id) || blankState()));
  const glbs = new Set(list.flatMap((s) => s.items.map((i) => CATALOG[i.type]?.glb).filter(Boolean)));
  const failed = [];
  await Promise.all([...glbs].map((u) => loadGlb(u).catch(() => failed.push(u.split('/').pop())))); // GLBs must be cached to show in the same frame
  if (state !== keep || variants.active() !== keepActive) throw new Error('Varyant değişti, görüntü iptal edildi'); // never put a stale state back
  const keepMode = mode, keepSelected = selected?.uid, sides = [];
  select(null);
  mode = viewMode;
  try {
    for (const s of list) {
      state = s; applyAll();
      sides.push({ state: s, clip: renderer.clippingPlanes, walls: colliders.slice(), scene: copyScene(scene, {
        groups: [ground, wallGroup, roomGroup, ceilGroup, itemGroup], ceil: ceilGroup, showCeil: viewMode === 3, shadows: OPT.shadows && DETAIL.hq && viewMode !== 1 }) });
    }
  } finally { state = keep; mode = keepMode; applyAll(); select(keepSelected ?? null); }
  return { sides, failed };
}
const compareHost = {
  renderer, composer, renderPass, gtao, catalog: CATALOG, rooms: ROOMS, walls: WALLS, box: BOX, wallColor: WALL_COLOR, wallH: WALL_H,
  scenes: variantScenes,
  view: () => ({ mode, ortho, persp, walkCam, targetPlan: planCtl.target, target3: orbit.target, width: view.clientWidth, height: view.clientHeight, span: VIEW,
    fitted: { 1: fitted.plan === pose(ortho, planCtl.target), 2: fitted.d3 === pose(persp, orbit.target) }, collide: OPT.collide, speed: WALK.speed }),
  hq: () => DETAIL.hq,
  roomCentre: (x, z) => { const r = ROOMS.find(([, , pts]) => pointInPoly(x, -z, pts)); if (!r) return null; const [px, py] = labelPoint(r[2]); return [px, -py]; },
  restore: () => { resize(); invalidate(); },
};

// Hook for Claude-in-Chrome: window.ev.load({...}) applies a full design.
window.ev = { photo: photoData, get notes() { return notesText(); }, get state() { return JSON.parse(JSON.stringify(state)); }, load: loadState, catalog: CATALOG, rooms: ROOMS, setMode, setQuality, walkCam, persp, orbit, ortho, planCtl };

// ---------- go ----------
buildUI();
initProducts({ items: () => state.items, selected: () => selected, catalog: CATALOG, rooms: ROOMS, save, $, variantName: () => variants.index().list.find((v) => v.id === variants.active())?.name });
bindNoteBox();
initAI({ page: 'app', project: PROJECT, flash, notesInput: async () => { // the fix-notes job's input: works without the notlar/ mirror
  const open = notes().filter((n) => !n.done), pick = pickNotes(open, noteLine), photos = [];
  for (const id of pick.photos) {
    const d = await photoData(id).catch((e) => { throw new Error(`Not fotoğrafı okunamadı (${id}): ${e?.message || e}`); });
    if (!d) throw new Error(`Not fotoğrafı bulunamadı (${id}); notu açıp fotoğrafı çıkar ya da yeniden ekle.`);
    photos.push({ name: id + '.jpg', data: d });
  }
  // the notlar.md mirror is what an older job run would have read: tell when it differs from this browser's notes
  const disk = MIRROR ? await fetch(NOTES_DIR + 'notlar.md', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : null), () => null) : null;
  return { notes: pick.text, photos, open: open.length, omittedNotes: pick.omittedNotes, omittedPhotos: pick.omittedPhotos, stale: disk != null && disk.trim() !== '' && disk !== notesText() };
} }); // ⚙ Yapay zekâ, jobs dock, notes fix button
{ // header: which project is open (B2)
  const b = $('#brand'), name = PLAN.name || PROJECT;
  b.textContent = name; b.title = `Açık proje: ${name} (${PROJECT})`; document.title = `${name} · Homeplot`;
  if (PROJECT !== HOME) b.append(Object.assign(document.createElement('small'), { className: 'pid', textContent: PROJECT, title: 'Proje kimliği: bu bir kopya ya da ayrı bir proje' }));
}
initVariants({ store: variants, save: () => save(false), design: () => JSON.stringify(state), fresh: () => JSON.stringify(freshState()), switchTo: switchVariant, compare: compareHost, flash });
onSaved = () => { R.lamps(); syncUndo(); };
// ev's istekler.md is taken as current at start (only changes are written); a copied project gets its istekler.md at once
if (PROJECT === HOME && reqs().length) mirrorQ.seed('istekler.md', reqText());
syncPhotosToFolder();
if (!window.evSaving) { syncNotesFile(); syncReqFile(); }
initDoors({ project: PROJECT, scene, invalidate, shadows: invalidateShadow, prompt: $('#doorPrompt'), reducedMotion: matchMedia('(prefers-reduced-motion: reduce)') });
$('#doorPrompt').onclick = () => { if (aimedDoor()) toggleDoor(aimedDoor(), walkCam.position); };
buildWalls();
buildRooms();
rebuildItems();
buildNotes(); renderNotes(); renderReqs();
measure.init({ scene, renderer, view, WALLS, OPENINGS, ROOMS, doorSwings, catalog: CATALOG, props, items: () => state.items, selected: () => selected,
  plan: () => PLAN, flash, invalidate,
  dimensions: () => state.dimensions || [], saveDimensions: (dimensions) => { state.dimensions = dimensions; save(); },
  mode: () => mode, tool: () => tool, ptOn: () => R.on, version: () => lastSaved, floorPoint: (e) => { setRay(e); return ray.ray.intersectPlane(floorPlane, hitP); } });
structure.init({ hint: () => updateHint(), scene, renderer, PLAN, PLAN_ETAG, PROJECT, WALLS, OPENINGS, WALL_H, applyPlan, rebuild: rebuildStructure, active: () => tool === 'struct' && mode === 1,
  editDoor, doorInfo, previewDoor,
  floorPoint: (e) => { setRay(e); return ray.ray.intersectPlane(floorPlane, hitP); }, step: () => SNAP.step, flash, syncUndo,
  roomColour: (ri) => {
    const field = roomWallFaces(WALLS, ROOMS, ri)[0], colour = state.paint[field] || state.wallColor;
    return typeof colour === 'string' && /^#[0-9a-f]{6}$/i.test(colour) ? colour : '#b5c4b1';
  },
  paintRoom: (ri, colour) => {
    const faces = roomWallFaces(WALLS, ROOMS, ri);
    if (!faces.length) return flash('Bu oda için Duvar boya aracından tek tek yüzey seç.');
    for (const face of faces) state.paint[face] = colour;
    buildWalls(); save(); paintMarks(); invalidate();
  },
  floors: (ri) => ({ names: Object.keys(FLOORS), current: state.floors[ri] ?? ROOMS[ri][1] }),
  setRoomFloor: (ri, name) => {
    state.floors[ri] = FLOORS[name]?.k === 'stone' ? stoneSpec(name, 'floorStone') : name;
    roomMeshes[ri].material = floorTexture(state.floors[ri]); save(); invalidate();
  },
  recordEdit: () => { future.length = 0; return ++editOrder; },
  itemPolys: () => state.items.filter((it) => CATALOG[it.type]).map((it) => ({ uid: it.uid, electrical: !!CATALOG[it.type]?.electrical, rot: it.rot || 0, poly: footprint({ ...props(it), x: it.x, z: it.z, rot: it.rot }) })),
  defaultPolys: () => (PLAN.defaultItems || []).map((d, uid) => ({ uid, d })).filter(({ d }) => CATALOG[d.type]).map(({ uid, d }) => ({ uid, electrical: !!CATALOG[d.type]?.electrical, rot: d.rot || 0, poly: footprint({ ...props(d), x: d.x, z: d.z, rot: d.rot || 0 }) })),
  activeVariant: () => variants.active(),
  variantNames: () => Object.fromEntries(variants.index().list.map((v) => [v.id, v.name])),
  carryMetadata: (ids) => state.items.filter((it) => ids.includes(it.uid)).map(({ uid, type, x, z }) => ({ uid, type, x, z, electrical: !!CATALOG[type]?.electrical })),
  electricalPolys: () => {
    const poly = (items, variant) => (items || []).flatMap((it, i) => {
      if (!CATALOG[it.type]?.electrical) return [];
      const { y, h, w, d } = props(it), rot = it.rot || 0;
      return [{ variant, uid: variant === null ? i : it.uid, rot, y, h, poly: footprint({ w, d, x: it.x, z: it.z, rot }) }];
    });
    try {
      const snapshot = variants.inactiveSnapshot();
      const active = poly(state.items, variants.active()), defaults = poly(PLAN.defaultItems, null);
      const inactive = snapshot.flatMap(({ id, items }) => poly(items, id));
      return { active, inactive, defaults, snapshot };
    } catch { return null; }
  },
  shiftInactive: (snapshot, moves) => variants.shiftInactive(snapshot, moves),
  paintDelete: (wi) => remapPaint((p) => renumberPaint(p, wi)), paintRestore: (snap) => remapPaint((_, id) => snap[id], snap),
  // keys of index >= n leave state[field] of every variant ({ variantId: removed keys }); designAdd puts them back
  designCut: (field, n) => { const gone = {}; remapPaint((m, id) => { const c = cutIndexed(m, n); gone[id] = c.gone; return c.keep; }, null, field); return gone; },
  designAdd: (field, gone) => remapPaint((m, id) => ({ ...m, ...gone[id] }), gone, field),
  // a split room's new part takes the original's floor choice in every variant (an undo of the split cuts it again)
  designCopy: (field, pairs) => remapPaint((m) => copyIndexed(m, pairs), null, field),
  saveShift: () => save(false),
  shiftItems: (list, preview = false) => { // [[uid, dx, dz]] from a moved wall (three coords); saved without a design-undo step
    for (const [uid, dx, dz] of list) { const it = findItem(uid); if (it) { it.x = mm(it.x + dx); it.z = mm(it.z + dz); placeObj(it); } }
    addShift(shiftPend, list, state.items); clearTimeout(shiftTimer); shiftTimer = setTimeout(flushShift, 600); // history follows (A4)
    syncSel();
    if (!preview) save(false);
  } });
function applyChatDesign({ edits, added, paint, flooring }) {
  const changed = [];
  for (const [original, edit] of edits) changed.push(Object.assign(original, edit));
  for (const data of added) {
    const item = newItem(data);
    state.items.push(item);
    changed.push(item);
  }
  Object.assign(state.paint, paint);
  for (const [ri, name] of Object.entries(flooring)) {
    state.floors[ri] = FLOORS[name].k === 'stone' ? stoneSpec(name, 'floorStone') : name;
  }
  save();
  if (Object.keys(paint).length) buildWalls();
  for (const ri of Object.keys(flooring)) roomMeshes[ri].material = floorTexture(state.floors[ri]);
  changed.forEach(buildItem);
  if (changed.length) {
    if (mode === 3) buildItemColliders();
    select(changed.at(-1).uid);
  }
  invalidate();
  if (saveProblem) throw new Error(saveProblem);
}

const chatEnv = () => ({ project: PROJECT, variant: variants.active(), plan: PLAN, walls: WALLS,
  state, selected, catalog: CATALOG, floors: Object.keys(FLOORS), props, locked: isLocked, wallSnap });
initChat({
  tools,
  context: () => chatContext(chatEnv()),
  revision: () => JSON.stringify([variants.active(), PLAN, lastSaved]),
  preview: actions => previewActions(actions, PLAN),
  async apply(actions) {
    if (drag || R.on || R.studio || structure.editing()) return 'Önce açık düzenlemeyi bitir.';
    if (saveProblem || keepKeys.has(variants.key())) return 'Kayıt sorunu nedeniyle uygulanamadı.';
    return applyActions(actions, { ...chatEnv(), design: applyChatDesign, structure: structure.applyChatPlan,
      generate: (text) => startJob('model-from-request', { text }, { project: PROJECT, showJobs: false }) });
  },
});
resize();
fitPlan(); fit3D();
setMode(1);
setQuality((() => { try { return localStorage.getItem('ev-quality'); } catch { return null; } })() || 'hq');
syncUndo();
uiUp = true;
new ResizeObserver(fitHint).observe($('#view'));
showHint();
if (loadError) flash(loadError);
function renderFrame() {
  if (R.on) return; // the render runs in its own modal; the main view rests
  const cam = activeCam();
  if (mode === 1 || !DETAIL.hq) renderer.render(scene, cam);
  else { renderPass.camera = gtao.camera = cam; composer.render(); }
}
const clock = new THREE.Clock();
const lastDraw = { cam: null, m: new Float32Array(32), w: 0, h: 0, t: 0 };
function camMoved(cam) { // camera pose or projection differs from the last drawn frame (controls, damping, walking, fits)
  cam.updateMatrixWorld();
  const a = cam.matrixWorld.elements, b = cam.projectionMatrix.elements, m = lastDraw.m;
  let moved = lastDraw.cam !== cam;
  for (let i = 0; i < 16; i++) if (m[i] !== Math.fround(a[i]) || m[16 + i] !== Math.fround(b[i])) { moved = true; m[i] = a[i]; m[16 + i] = b[i]; }
  lastDraw.cam = cam;
  return moved;
}
let aimedAt = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (mode === 3) { updateWalk(dt); syncEye(); }
  activeCtl()?.update();
  const changed = measure.update(), now = performance.now(), cv = renderer.domElement;
  if (tickDoors(now)) invalidate();
  if (mode === 3 && !R.studio && now - aimedAt > 120) { // what the crosshair is on
    aimedAt = now; ray.setFromCamera(ndc.set(0, 0), walkCam);
    aimDoor(pickDoor(ray, doorSolids(), { doorway: true }));
  }
  const moved = camMoved(activeCam()), sized = cv.width !== lastDraw.w || cv.height !== lastDraw.h;
  if (R.studio || !$('#cmp').hidden || !(moved || sized || changed || now < drawUntil || now - lastDraw.t >= (mode === 3 ? DRAW_BEAT_WALK : DRAW_BEAT))) return; // studio or Karşılaştır open: the view is covered
  lastDraw.w = cv.width; lastDraw.h = cv.height;
  renderFrame();
  if (!R.on) { labelR.render(scene, activeCam()); declutterLabels(); }
  lastDraw.t = performance.now(); // the heartbeat counts from the end of a draw, so a slow GPU is not kept busy by it
});
