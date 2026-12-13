import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CATALOG } from './catalog.js';

// Catalog thumbnails: each model rendered once by a small offscreen renderer, one per task (queued, so the first load
// and typing in the search box are not blocked by all of them at once), the PNG encoded off the main thread (toBlob
// snapshots the canvas at the call, so the next thumbnail can reuse it). Resolves with an object URL kept for the page's
// life (cached). Rendering + toDataURL of the 17 cards in one go used to block the first load for ~2 s.
const thumbs = new Map(), thumbQueue = [];
let thumbKit = null;
// Free a throwaway model's geometries. Materials come from catalog.js's shared cache and GLB clones share geometry with the
// loaded scene, so those stay.
export const disposeModel = (g, d) => { if (!d.glb) g.traverse((o) => o.geometry?.dispose()); };
// view = camera direction from the model centre (x, y, z), scaled by the model size; the default is the catalog 3/4 view.
export function thumb(id, view = [0.85, 0.6, 1.7]) {
  const key = id + view;
  if (!thumbs.has(key)) {
    const p = new Promise((ok, fail) => { if (thumbQueue.push({ id, view, ok, fail }) === 1) setTimeout(thumbNext); });
    // a failed or empty thumbnail (lost GL context) is not cached: the next request draws it again
    thumbs.set(key, p.then((url) => { if (!url) thumbs.delete(key); return url; }, (err) => { thumbs.delete(key); throw err; }));
  }
  return thumbs.get(key);
}
function thumbNext() {
  const job = thumbQueue[0];
  try { job.ok(thumbDraw(job.id, job.view)); } catch (err) { job.fail(err); }
  thumbQueue.shift();
  if (thumbQueue.length) setTimeout(thumbNext); else setTimeout(thumbFree, 2000);
}
// Queue drained: give the second GL context back (thumbDraw recreates it on the next thumbnail). toBlob has already snapshotted.
function thumbFree() {
  if (thumbQueue.length || !thumbKit) return;
  thumbKit.sc.environment.dispose(); thumbKit.r.dispose(); thumbKit.r.forceContextLoss(); thumbKit = null;
}
function thumbDraw(id, view) {
  if (!thumbKit) {
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    r.setSize(240, 180, false); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.95;
    const sc = new THREE.Scene(); sc.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
    const sunT = new THREE.DirectionalLight('#ffffff', 1.4); sunT.position.set(-2, 4, 3); sc.add(sunT);
    thumbKit = { r, sc, cam: new THREE.PerspectiveCamera(30, 4 / 3, 0.05, 50) };
  }
  const { r, sc, cam } = thumbKit, d = CATALOG[id], g = new THREE.Group();
  d.build(g, { w: d.w, d: d.d, h: d.h, color: d.color });
  sc.add(g);
  const box = new THREE.Box3().setFromObject(g), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()).length();
  cam.position.set(c.x + size * view[0], c.y + size * view[1], c.z + size * view[2]);
  cam.up.set(0, 1, 0); if (!view[0] && !view[2]) cam.up.set(0, 0, -1); // straight down: keep the front at the bottom
  cam.lookAt(c);
  r.render(sc, cam);
  const url = new Promise((ok) => r.domElement.toBlob((b) => ok(b ? URL.createObjectURL(b) : '')));
  sc.remove(g); disposeModel(g, d);
  return url;
}
