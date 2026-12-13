// Render studio: full-screen overlay (gallery, camera views, light, window view); Yeni render runs the path tracer (three-gpu-pathtracer, loaded on first use) in a modal with its own renderer, saved viewpoints
// (state.views) and daylight from the real sun position (state.site). Wired up by initRender() from app.js.
import * as THREE from 'three';
import { ask } from './dialogs.js';
import { sunPosition, sunVector, ISTANBUL } from './sun.js';
import { SKIES, PHOTO, PHOTO_KEY, skyThumb, skyOf, setSky, isEvening, isPanorama, photoLayout } from './skies.js';
import { lampPoints } from './lamps.js';
import { ROOMS, WALL_H } from './plan.js';
import { CATALOG } from './catalog.js';

const DEG = Math.PI / 180;
// Evening lamps: point lights in physical units (cd, decay 2), the same in the raster view and the path tracer.
// 3 cd lights the floor under a ceiling light to roughly what the day fills give; bulbs / fixtures glow on top.
const LAMP_CD = 3, LAMP_COLOR = new THREE.Color('#ffd2a1');
const PT_ENV = 0.35, PT_SUN = 1.2;
const MAX_VIEWS = 24, THUMB_W = 160;
const DEFAULT_SITE = (north = 0) => ({ north, date: new Date().toLocaleDateString('sv'), time: 14 }); // 'sv' = YYYY-MM-DD
const WARM = new THREE.Color('#ff9a52'), NIGHT_BG = new THREE.Color('#1c2230');

export function initRender(ctx) {
  const { renderer, scene, sun, noteGroup, labelR, $, flash: pageFlash, getMode, setMode, activeCam, activeCtl, getState, save, renderFrame, syncSel, CX, CZ, ceilGroup, invalidate } = ctx;

  // Messages: the page's hint bar is under the studio, so while it is open they go to its own status line.
  let sayT = 0;
  const flash = (m) => {
    if ($('#rpStudio').hidden) return pageFlash(m);
    const el = $('#rsStatus'); el.textContent = m; clearTimeout(sayT); sayT = setTimeout(() => (el.textContent = ''), 6000);
  };

  // ---------- light: the fixed default sun, or the computed one when state.site is set ----------
  const rasterEnv = scene.environment, rasterBg = scene.background, bgColor = rasterBg.clone();
  const RASTER_SUN = sun.intensity, SUN_COLOR = sun.color.clone();
  const fills = scene.children.filter((o) => o.isHemisphereLight || o.isAmbientLight).map((o) => [o, o.intensity]);
  let sunInfo = null, evening = false;
  function applyLight() {
    const st = getState(), site = st.site, pt = ptOn, sky = ptSky || skyOf(st); // a running render keeps what it was built with: no tracer updates here
    const skyDef = SKIES.find((s) => s.id === sky.bg);
    let k = 1, day = 1, rot = 0;
    if (site) {
      const p = sunPosition(site.date, site.time, ISTANBUL), v = sunVector(p, site.north);
      sunInfo = p;
      k = THREE.MathUtils.clamp(v[1] / Math.sin(25 * DEG), 0, 1); // full strength above 25°
      day = THREE.MathUtils.clamp((p.elevation + 6) / 6, 0, 1); // civil twilight fades the sky out
      sun.position.set(CX + v[0] * 18, v[1] * 18, CZ + v[2] * 18);
      sun.color.copy(WARM).lerp(SUN_COLOR, Math.sqrt(k));
      // sky HDRI turned so its baked sun stands where the computed sun is (azimuth only; its elevation stays as baked)
      if (skyDef) rot = skyDef.sunPhi * DEG - Math.atan2(v[2], v[0]);
    } else {
      sunInfo = null;
      sun.position.set(CX + 6, 14, CZ + 5); sun.color.copy(SUN_COLOR);
    }
    evening = isEvening(sky.evening, sunInfo ? sunInfo.elevation : null);
    if (sky.evening === 'on') k = day = 0; // Akşam: no sun, dark sky, only the lamps
    if (sky.bg === PHOTO) rot = sky.turn * DEG; // a photo has no sun to line up with: the user turns it
    scene.environmentRotation.y = scene.backgroundRotation.y = pt ? rot : 0;
    if (!pt) { syncLamps(evening); dimCeilings(evening ? 0.25 : 1); document.body.classList.toggle('eve', evening); } // a running render keeps the lamps it was built with; eve = light room labels
    sun.intensity = (pt ? PT_SUN : RASTER_SUN) * k;
    scene.environmentIntensity = pt ? PT_ENV * (0.05 + 0.95 * day) : 0.15 + 0.85 * day;
    scene.backgroundIntensity = pt ? 0.05 + 0.95 * day : 1;
    if (!pt) bgColor.copy(NIGHT_BG).lerp(rasterBg, day);
    fills.forEach(([o, i]) => (o.intensity = i * (0.15 + 0.85 * day)));
    syncSite();
  }

  // ---------- evening lamps (lamps.js): a point light + glowing bulb per lamp item, a ceiling light per room without one ----------
  const lampGroup = new THREE.Group(), fixtures = []; // fixtures (ceiling discs) live in ceilGroup: hidden with the ceilings in 2 · 3D
  scene.add(lampGroup);
  let lampCount = 0;
  function syncLamps(on) { // rebuilt on every call; while the light count stays the same three.js reuses its shaders
    lampGroup.children.forEach((o) => { o.geometry?.dispose(); o.material?.dispose(); }); lampGroup.clear();
    fixtures.forEach((m) => { m.geometry.dispose(); m.material.dispose(); m.removeFromParent(); }); fixtures.length = 0;
    const pts = on ? lampPoints(getState().items || [], CATALOG, ROOMS, WALL_H) : [];
    lampCount = pts.length;
    for (const p of pts) {
      const l = new THREE.PointLight(LAMP_COLOR, LAMP_CD, 0, 2);
      l.position.set(p.x, p.y, p.z);
      lampGroup.add(l);
      const glow = new THREE.MeshStandardMaterial({ color: '#fff4e6', emissive: LAMP_COLOR, emissiveIntensity: p.room != null ? 3 : 6 });
      if (p.room != null) { // flush ceiling fixture: 30 cm disc facing down (own geometry: the path tracer mixes up shared ones)
        const m = new THREE.Mesh(new THREE.CircleGeometry(0.15, 32), glow);
        m.rotation.x = Math.PI / 2; m.position.set(p.x, WALL_H - 0.005, p.z); m.userData.lamp = true;
        ceilGroup.add(m); fixtures.push(m);
      } else { // bulb inside the lamp's shade
        const m = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), glow);
        m.position.set(p.x, p.y, p.z); m.userData.lamp = true;
        lampGroup.add(m);
      }
    }
  }
  // In the evening the ceilings stop glowing: their emissive stands in for daylight bounce in the raster view and
  // would light the whole flat at night. k = share of the glow kept (raster 0.25 so ceilings don't go black; render 0).
  let ceilGlow = [];
  function dimCeilings(k = 1) {
    ceilGlow.forEach(([m, i]) => (m.emissiveIntensity = i)); ceilGlow = [];
    if (k < 1) ceilGroup.traverse((o) => { if (o.isMesh && !o.userData.lamp && o.material.emissiveIntensity > 0 && !ceilGlow.some(([m]) => m === o.material)) { ceilGlow.push([o.material, o.material.emissiveIntensity]); o.material.emissiveIntensity *= k; } });
  }
  scene.background = bgColor; // own copy, so night can darken it without touching the original

  // ---------- path tracer: runs in its own modal with its own renderer, so nothing in the main view can reset it ----------
  const PT = (() => { try { return { max: 400, scale: 1, bounces: 10, ...JSON.parse(localStorage.getItem('ev-pt') || '{}') }; } catch { return { max: 400, scale: 1, bounces: 10 }; } })();
  const PT_LONG = 1600; // image width at Çözünürlük 100 %
  let ptSky = null, ptBg = null; // the sky choice and background texture a running render was started with
  let pathTracer = null, r2 = null, ptLib = null, ptOn = false, ptShown = '', t0 = 0, tEnd = 0, raf = 0, finishing = false, busy = false, ptPose = null;
  const modal = $('#rpModal');
  // shortcut: three-gpu-pathtracer 0.0.23 indexes materials per mesh, so multi-material meshes (walls) shift every later
  // mesh's material; during a render each such mesh is swapped for one proxy per group. Drop when the pathtracer is upgraded.
  const ptProxies = new THREE.Group();
  let ptHidden = [];
  function splitMultiMaterial() {
    scene.updateMatrixWorld();
    scene.traverseVisible((o) => { if (o.isMesh && Array.isArray(o.material)) ptHidden.push(o); });
    for (const o of ptHidden) {
      const g = o.geometry, idx = g.index, n = idx ? idx.count : g.attributes.position.count;
      for (const { start, count, materialIndex } of g.groups.length ? g.groups : [{ start: 0, count: n, materialIndex: 0 }]) {
        const sub = new THREE.BufferGeometry();
        for (const k in g.attributes) sub.setAttribute(k, g.attributes[k]);
        const end = Math.min(start + count, n);
        sub.setIndex(idx ? Array.from(idx.array.subarray(start, end)) : Array.from({ length: end - start }, (_, i) => start + i));
        const m = new THREE.Mesh(sub, o.material[materialIndex]);
        m.matrixAutoUpdate = false; m.matrix.copy(o.matrixWorld);
        ptProxies.add(m);
      }
      o.visible = false;
    }
    scene.add(ptProxies);
  }
  function unsplitMultiMaterial() {
    ptHidden.forEach((o) => (o.visible = true)); ptHidden = [];
    ptProxies.children.forEach((m) => m.geometry.dispose()); ptProxies.clear(); ptProxies.removeFromParent();
  }
  function applyPTSettings() { try { localStorage.setItem('ev-pt', JSON.stringify(PT)); } catch {} } // read at the start of the next render
  function snapCam(w, h) { // detached copy: the live camera may move freely while the render runs
    const c = activeCam(), s = c.clone();
    c.updateMatrixWorld();
    c.matrixWorld.decompose(s.position, s.quaternion, s.scale);
    if (s.isPerspectiveCamera) s.aspect = w / h;
    s.updateProjectionMatrix(); s.updateMatrixWorld(true);
    return s;
  }
  function closeModal() { // gives back everything the render borrowed from the scene and frees the second renderer
    cancelAnimationFrame(raf);
    if (ptOn) {
      ptOn = false; ptSky = null;
      scene.environment = rasterEnv; scene.background = bgColor;
      dimCeilings();
      applyLight();
      noteGroup.visible = true; unsplitMultiMaterial();
      labelR.domElement.style.display = getMode() === 3 ? 'none' : '';
      syncSel();
    }
    try { pathTracer?.dispose?.(); } catch {}
    pathTracer = null;
    if (ptBg?.userData.photo) ptBg.dispose(); // the photo sky is built per render; HDRIs stay cached
    ptBg = null;
    if (r2) { r2.domElement.remove(); r2.dispose(); r2.forceContextLoss(); r2 = null; }
    modal.hidden = true; finishing = false; busy = false; askClose(false);
    syncPT();
  }
  async function startPT() {
    if (getMode() === 1) return flash('Planda render yok: 2 · 3D Dekor ya da 3 · Gez görünümüne geç.');
    if (busy || ptOn) return;
    busy = true; syncPT();
    try {
      ptLib ||= await (async () => {
        const [{ WebGLPathTracer }, { RGBELoader }] = await Promise.all([import('three-gpu-pathtracer'), import('three/addons/loaders/RGBELoader.js')]);
        return { WebGLPathTracer, RGBELoader, hdrs: new Map() };
      })();
      const sky = skyOf(getState());
      if (sky.bg === PHOTO && !(ptBg = await photoSky().catch((e) => (console.error(e), null)))) {
        flash('Manzara fotoğrafı bu tarayıcıda yok; bulutlu gökyüzü kullanılıyor.'); sky.bg = SKIES[0].id;
      }
      ptBg ||= await loadHdr(sky.bg);
      const src = renderer.domElement, W = Math.round(PT_LONG * PT.scale), H = Math.round(W * src.height / src.width);
      r2 = new THREE.WebGLRenderer({ antialias: false });
      r2.setPixelRatio(1); r2.setSize(W, H, false);
      r2.toneMapping = renderer.toneMapping; r2.outputColorSpace = renderer.outputColorSpace;
      $('#rpCanvas').replaceChildren(r2.domElement);
      pathTracer = new ptLib.WebGLPathTracer(r2);
      pathTracer.bounces = PT.bounces;
      pathTracer.tiles.set(3, 3); // one ninth of the image per frame keeps the page responsive (2x2 still froze the tab)
      scene.environment = scene.background = ptBg; // sky light comes in through the windows
      ptOn = true; ptSky = sky;
      applyLight(); // path tracer: no ambient/hemisphere fill, but full-strength sky washed everything white
      syncLamps(evening); dimCeilings(evening ? 0 : 1); // lamps at the items' current places
      noteGroup.visible = false;
      labelR.domElement.style.display = 'none';
      syncSel();
      splitMultiMaterial();
      pathTracer.setScene(scene, snapCam(W, H)); ptPose = pose(); // the live camera may move during the render
      modal.hidden = false; $('#rpFinish').hidden = false; $('#rpStop').textContent = 'Vazgeç';
      t0 = performance.now(); tEnd = 0; ptShown = ''; saveNote = '';
      raf = requestAnimationFrame(tick);
    } catch (e) {
      console.error(e); flash('Render başlatılamadı: ' + e.message);
      closeModal();
    } finally { busy = false; syncPT(); }
  }
  async function loadHdr(id) {
    const def = SKIES.find((s) => s.id === id) || SKIES[0];
    if (!ptLib.hdrs.has(def.id)) {
      const hdr = await new ptLib.RGBELoader().loadAsync(def.file);
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      ptLib.hdrs.set(def.id, hdr);
    }
    return ptLib.hdrs.get(def.id);
  }
  async function photoSky() { // the user's picture as an equirectangular sky (skies.js photoLayout for a normal photo)
    const blob = await photoTx((st) => st.get(PHOTO_KEY));
    if (!blob) return null;
    const img = await createImageBitmap(blob), W = 2048, H = 1024;
    const cv = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = cv.getContext('2d');
    if (isPanorama(img.width, img.height)) g.drawImage(img, 0, 0, W, H);
    else {
      const s = Object.assign(document.createElement('canvas'), { width: 1, height: 2 }).getContext('2d', { willReadFrequently: true });
      s.drawImage(img, 0, 0, img.width, 1, 0, 0, 1, 1); s.drawImage(img, 0, img.height - 1, img.width, 1, 0, 1, 1, 1); // average edge colours
      const [ra, ga, ba, , rb, gb, bb] = s.getImageData(0, 0, 1, 2).data;
      g.fillStyle = `rgb(${ra},${ga},${ba})`; g.fillRect(0, 0, W, H / 2);
      g.fillStyle = `rgb(${rb},${gb},${bb})`; g.fillRect(0, H / 2, W, H / 2);
      for (const r of photoLayout(img.width, img.height, W, H)) {
        g.save();
        if (r.flip) { g.translate(2 * r.x + r.w, 0); g.scale(-1, 1); }
        g.drawImage(img, r.x, r.y, r.w, r.h);
        g.restore();
      }
    }
    img.close?.();
    // three-gpu-pathtracer 0.0.23 builds its sky sampling from image.data: a float DataTexture in linear colour, top row
    // first like RGBELoader's output (flipY = true)
    const px = g.getImageData(0, 0, W, H).data, lin = new Float32Array(px.length), lut = new Float32Array(256);
    for (let i = 0, c; i < 256; i++) lut[i] = (c = i / 255) < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    for (let i = 0; i < px.length; i += 4) { lin[i] = lut[px[i]]; lin[i + 1] = lut[px[i + 1]]; lin[i + 2] = lut[px[i + 2]]; lin[i + 3] = 1; }
    const t = new THREE.DataTexture(lin, W, H, THREE.RGBAFormat, THREE.FloatType);
    t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.LinearSRGBColorSpace; t.flipY = true;
    t.minFilter = t.magFilter = THREE.LinearFilter; t.userData.photo = true; t.needsUpdate = true;
    return t;
  }
  // The photo lives in the project's note-photo IndexedDB (projects.js keys().photos, store 'p', key PHOTO_KEY),
  // so Kopyala / Sil on the start screen copy and delete it with the project.
  let photoDB = null;
  function photoTx(fn, rw = 'readonly') {
    photoDB ||= new Promise((ok, fail) => {
      const r = indexedDB.open(ctx.photoDB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('p');
      r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error);
    });
    return photoDB.then((db) => new Promise((ok, fail) => { const t = db.transaction('p', rw), q = fn(t.objectStore('p')); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => fail(t.error || new Error('IndexedDB işlemi iptal edildi')); }));
  }
  function tick() {
    raf = requestAnimationFrame(tick);
    const done = pathTracer.samples >= PT.max;
    pathTracer.pausePathTracing = done;
    pathTracer.renderSample(); // a save must read the canvas in this same task (no preserveDrawingBuffer)
    const n = Math.min(PT.max, Math.floor(pathTracer.samples));
    if (done && !tEnd) { tEnd = performance.now(); capture(); askClose(false); $('#rpFinish').hidden = true; $('#rpStop').textContent = 'Kapat'; }
    else if (finishing) { capture(); closeModal(); return; }
    const s = Math.round(((tEnd || performance.now()) - t0) / 1000), shown = `${n}/${s}/${done}/${saveNote}`;
    if (shown === ptShown) return;
    ptShown = shown;
    $('#rpBar').style.width = `${(100 * n) / PT.max}%`;
    $('#rpStat').textContent = `${n} / ${PT.max} örnek · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}${done ? ' · bitti' + (saveNote ? ', ' + saveNote : '') : ''}`;
  }

  // ---------- gallery: projects/<id>/renders/ on the server (file name = <ms>-<variant>-<w>x<h>.jpg) ----------
  const RURL = `projects/${ctx.project}/renders/`;
  let renders = [], shown = null, saveNote = ''; // saveNote: where the last capture went, shown once its PUT answered
  const variantName = (id) => ctx.variants.index().list.find((v) => v.id === id)?.name || id;
  function capture() {
    const cv = r2.domElement, vid = ctx.variants.active().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24) || 'main';
    const name = `${Date.now()}-${vid}-${cv.width}x${cv.height}.jpg`;
    saveNote = 'kaydediliyor…';
    cv.toBlob(async (b) => {
      if (!b) { saveNote = 'görüntü alınamadı'; flash('Render görüntüsü alınamadı (tarayıcı belleği yetmedi olabilir); kaydedilmedi.'); return; }
      let r = null;
      try { r = await fetch(RURL + name, { method: 'PUT', body: b, headers: { 'X-Cam': JSON.stringify(ptPose) } }); } catch {}
      if (r?.ok) { saveNote = 'galeriye kaydedildi'; flash('Render galeriye kaydedildi.'); loadGallery(); return; }
      saveNote = 'sunucuya kaydedilemedi, indirildi';
      flash(`Sunucuya kaydedilemedi${r ? ` (HTTP ${r.status})` : ''}; görüntü indiriliyor.`);
      const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, 'image/jpeg', 0.92);
  }
  async function loadGallery() {
    try { renders = await (await fetch(RURL)).json(); } catch { renders = []; }
    const box = $('#rpGallery');
    box.replaceChildren();
    if (!renders.length) { box.innerHTML = '<div class="empty">Henüz render yok. Sağ üstteki “Yeni render” ile şimdiki kamera açısından bir görüntü üret; bitince burada görünür.</div>'; return; }
    for (const r of renders) {
      const b = document.createElement('button'), img = document.createElement('img'), cap = document.createElement('span');
      img.src = RURL + r.file; img.alt = ''; img.loading = 'lazy';
      cap.textContent = `${new Date(r.ts).toLocaleString('tr', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${variantName(r.variant)}`;
      b.append(img, cap); b.title = 'Aç: indir, sil, bu açıdan yeniden render';
      b.onclick = () => openRender(r);
      box.append(b);
    }
  }
  function openRender(r) {
    shown = r;
    const v = $('#rpView');
    v.querySelector('img').src = RURL + r.file;
    $('#rpViewInfo').textContent = `${new Date(r.ts).toLocaleString('tr')} · ${variantName(r.variant)} · ${r.w}×${r.h}`;
    $('#rpDl').href = RURL + r.file; $('#rpDl').download = r.file;
    $('#rpAgain').disabled = !r.cam; $('#rpAgain').title = r.cam ? 'Kamerayı bu render\'ın açısına getir ve yeniden render al' : 'Bu render\'ın açısı kayıtlı değil (eski render)';
    v.hidden = false;
  }
  const closeRender = () => { $('#rpView').hidden = true; shown = null; };
  $('#rpViewX').onclick = closeRender;
  $('#rpAgain').onclick = () => { const c = shown?.cam; if (!c) return; closeRender(); goView(c); startPT(); };
  $('#rpDel').onclick = async () => {
    if (!shown || !await ask('Bu render silinsin mi?')) return;
    const ok = (await fetch(RURL + shown.file, { method: 'DELETE' }).catch(() => ({}))).ok;
    if (!ok) return flash('Silinemedi.');
    closeRender(); loadGallery();
  };
  // Vazgeç / Esc: a render that just started closes at once; a longer one asks first (save, discard or go on), since
  // one key press would throw away minutes of samples. A finished render is saved already.
  const ASK_S = 10, ASK_N = 32;
  const asking = () => !$('#rpAsk').hidden;
  function askClose(show) {
    $('#rpAsk').hidden = !show; $('#rpStop').parentElement.style.display = show ? 'none' : ''; // .row sets display, so [hidden] alone would not hide it
    if (show) ($('#rpAskSave').hidden ? $('#rpAskGo') : $('#rpAskSave')).focus();
  }
  function requestClose() {
    if (!ptOn || tEnd || !pathTracer) return closeModal();
    const n = Math.floor(pathTracer.samples), s = Math.round((performance.now() - t0) / 1000);
    if (s < ASK_S && n < ASK_N) return closeModal(); // just started: nothing worth asking about
    $('#rpAskQ').textContent = `Render sürüyor: ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}, ${n} örnek. Kapatılsın mı?`;
    $('#rpAskSave').hidden = n < 1; // like Bitir ve kaydet: no image before the first full sample
    askClose(true);
  }
  $('#rpAskSave').onclick = () => { askClose(false); if (tEnd) closeModal(); else finishing = true; }; // tick() saves the current image and closes; a finished one is saved already
  $('#rpAskDrop').onclick = () => { askClose(false); closeModal(); };
  $('#rpAskGo').onclick = () => askClose(false);
  addEventListener('keydown', (e) => { // while a render runs, keys must not edit the scene behind the modal
    if (ptOn && e.code === 'Escape') { e.stopImmediatePropagation(); if (asking()) askClose(false); else requestClose(); } // Esc = Vazgeç; again = Devam et
    else if (ptOn && e.code !== 'Tab') e.stopImmediatePropagation();
    else if (e.code === 'Escape' && !$('#rpView').hidden) { e.stopImmediatePropagation(); closeRender(); }
    else if (e.code === 'Escape' && !studio.hidden) { e.stopImmediatePropagation(); document.activeElement?.blur(); openStudio(false); } // blur: an edited view name commits first
  }, true);

  // ---------- studio overlay: the main view is covered, so app.js skips drawing it while this is open ----------
  const studio = $('#rpStudio');
  function syncPT() { $('#rpStart').textContent = busy ? 'Hazırlanıyor…' : 'Yeni render'; $('#rpStart').disabled = busy || ptOn; }
  function openStudio(open) {
    studio.hidden = !open;
    $('#ptBtn').classList.toggle('on', open);
    if (open) {
      const preview = $('#rpPreview');
      if (matchMedia('(min-width: 761px)').matches) { preview.src = thumb(); preview.hidden = false; }
      renderViews(); syncSite(); syncPT(); loadGallery(); readPhotoInfo();
    } else invalidate();
  }
  const cameraMenu = $('#cameraMenu'), cameraButton = $('#ptBtn');
  const items = [...cameraMenu.querySelectorAll('[role=menuitem]')];
  function showCamera(open, focus = true) {
    cameraMenu.hidden = !open;
    cameraButton.setAttribute('aria-expanded', String(open));
    if (focus) (open ? items[0] : cameraButton).focus();
  }
  cameraButton.onclick = () => showCamera(cameraMenu.hidden);
  cameraButton.onkeydown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); showCamera(true); }
  };
  $('#cameraRender').onclick = () => {
    showCamera(false);
    if (getMode() === 1) setMode(2);
    openStudio(true);
  };
  $('#shot').addEventListener('click', () => showCamera(false));
  document.addEventListener('pointerdown', (e) => {
    if (!cameraMenu.hidden && !cameraMenu.contains(e.target) && !cameraButton.contains(e.target)) showCamera(false, false);
  });
  cameraMenu.addEventListener('keydown', (e) => {
    const i = items.indexOf(document.activeElement);
    const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
    if (next != null) {
      e.preventDefault(); e.stopPropagation();
      items[(next + items.length) % items.length].focus();
    } else if (e.key === 'Escape' || (e.key === 'Tab' && e.shiftKey)) {
      e.preventDefault(); e.stopPropagation();
      showCamera(false);
    }
  });
  cameraMenu.addEventListener('focusout', (e) => {
    if (!cameraMenu.hidden && e.relatedTarget !== cameraButton && !cameraMenu.contains(e.relatedTarget)) showCamera(false, false);
  });
  studio.addEventListener('click', (e) => { if (e.target === studio) openStudio(false); });
  $('#rsClose').onclick = () => openStudio(false);
  $('#rpAdjust').onclick = () => { openStudio(false); pageFlash('Kamerayı ayarla, ardından Kamera → Render ile kadrajı kontrol et.'); };
  $('#rpStart').onclick = startPT;
  $('#rpStop').onclick = requestClose;
  $('#rpFinish').onclick = () => { if (pathTracer?.samples >= 1) finishing = true; else flash('Önce birkaç örnek birikmeli.'); };
  for (const [k, el] of [['max', '#ptMax'], ['scale', '#ptScale'], ['bounces', '#ptBounces']]) {
    $(el).value = String(PT[k]);
    $(el).onchange = (e) => { PT[k] = +e.target.value; applyPTSettings(); };
  }
  const saveKeep = () => save();

  // ---------- saved viewpoints: state.views ----------
  const views = () => (getState().views ||= []);
  const r3 = (a) => a.map((v) => +v.toFixed(3));
  function thumb() { // render and read back in the same task (no preserveDrawingBuffer)
    renderFrame();
    const src = renderer.domElement, cv = document.createElement('canvas');
    cv.width = THUMB_W; cv.height = Math.round((THUMB_W * src.height) / src.width);
    cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.7); // ~5 KB
  }
  function pose() { // the current camera as { mode, pos, target, fov, zoom }; goView() restores it
    const c = activeCam(), ctl = activeCtl();
    const target = ctl ? ctl.target.clone() : c.getWorldDirection(new THREE.Vector3()).add(c.position); // walk: a point ahead
    return { mode: getMode(), pos: r3(c.position.toArray()), target: r3(target.toArray()), fov: c.fov, zoom: +c.zoom.toFixed(3) };
  }
  function addView() {
    const vs = views();
    if (vs.length >= MAX_VIEWS) return flash(`En fazla ${MAX_VIEWS} bakış açısı; önce birini sil.`);
    const id = Math.max(0, ...vs.map((v) => v.id)) + 1;
    vs.push({ id, name: `Görünüm ${id}`, ...pose(), thumb: thumb() });
    saveKeep(); renderViews();
  }
  function goView(v) {
    if (v.mode !== getMode()) setMode(v.mode);
    const c = activeCam(), ctl = activeCtl(), damp = ctl?.enableDamping;
    if (ctl) { ctl.enableDamping = false; ctl.update(); ctl.target.fromArray(v.target); } // flush leftover damping motion first
    c.position.fromArray(v.pos);
    if (ctl) { ctl.update(); ctl.enableDamping = damp; } else c.lookAt(new THREE.Vector3().fromArray(v.target));
    if (c.isPerspectiveCamera && v.fov) c.fov = v.fov;
    if (c.isOrthographicCamera) c.zoom = v.zoom || 1;
    c.updateProjectionMatrix();
    if (c === ctx.walkCam) { $('#fov').value = c.fov; $('#fovVal').textContent = c.fov; }
  }
  function renderViews() {
    const list = $('#vwList'), vs = views();
    $('#vwAdd').disabled = vs.length >= MAX_VIEWS;
    list.innerHTML = vs.length ? '' : '<div class="empty">Kamerayı ayarla, “Bu açıyı kaydet” ile sakla.</div>';
    for (const v of vs) {
      const card = document.createElement('div'); card.className = 'vw';
      const img = document.createElement('img'); img.src = v.thumb || ''; img.alt = '';
      const goBtn = document.createElement('button'); goBtn.type = 'button'; goBtn.className = 'vw-go'; goBtn.title = 'Bu açıya git (stüdyo kapanır)'; goBtn.setAttribute('aria-label', `${v.name} açısına git`);
      goBtn.onclick = () => { goView(v); openStudio(false); }; goBtn.append(img);
      const name = document.createElement('input'); name.value = v.name; name.setAttribute('aria-label', 'Görünüm adı');
      name.onchange = () => { v.name = name.value.trim() || `Görünüm ${v.id}`; saveKeep(); };
      const sub = document.createElement('small'); sub.textContent = ['', 'Plan', '3D Dekor', 'Gez'][v.mode];
      const go = document.createElement('button'); go.textContent = 'Render'; go.disabled = v.mode === 1; go.title = v.mode === 1 ? 'Plan açısı render edilmez' : 'Bu açıya git ve render et';
      go.onclick = () => { goView(v); startPT(); };
      const del = document.createElement('button'); del.textContent = '✕'; del.className = 'danger'; del.setAttribute('aria-label', `${v.name} sil`);
      del.onclick = () => { getState().views = vs.filter((x) => x !== v); saveKeep(); renderViews(); };
      const row = document.createElement('div'); row.className = 'row'; row.append(go, del);
      card.append(goBtn, name, sub, row);
      list.append(card);
    }
  }
  $('#vwAdd').onclick = addView;

  // ---------- daylight: state.site = { north, date, time } ----------
  const hhmm = (t) => `${String(Math.floor(t)).padStart(2, '0')}:${String(Math.round((t % 1) * 60)).padStart(2, '0')}`;
  function syncSite() {
    const s = getState().site, v = s || DEFAULT_SITE(ctx.north);
    $('#dlOn').checked = !!s;
    $('#dlNorth').value = v.north; $('#dlNorthVal').textContent = `${v.north}°`;
    $('#dlDate').value = v.date;
    $('#dlTime').value = v.time; $('#dlTimeVal').textContent = hhmm(v.time);
    $('#dlInfo').textContent = !sunInfo ? 'Sabit varsayılan ışık.'
      : sunInfo.elevation < 0 ? 'Gece: güneş ufkun altında.'
        : `Güneş: yön ${Math.round(sunInfo.azimuth)}°, yükseklik ${Math.round(sunInfo.elevation)}°`;
    syncSky();
  }
  const edit = (k, val, commit) => {
    const st = getState();
    st.site ||= DEFAULT_SITE(ctx.north); // plan.json "north" seeds a new site
    if (k) st.site[k] = val;
    applyLight();
    if (commit) saveKeep();
  };
  $('#dlOn').onchange = (e) => { if (e.target.checked) edit(null, null, true); else { delete getState().site; applyLight(); saveKeep(); } };
  $('#dlNorth').oninput = (e) => edit('north', +e.target.value); $('#dlNorth').onchange = () => saveKeep();
  $('#dlTime').oninput = (e) => edit('time', +e.target.value); $('#dlTime').onchange = () => saveKeep();
  $('#dlDate').onchange = (e) => { if (e.target.value) edit('date', e.target.value, true); };

  // ---------- window view and evening lamps: state.sky = { bg, turn, evening } (skies.js) ----------
  // Radio group of buttons (cards, segmented control): aria-checked, roving tabindex, arrows move and pick.
  let viaKey = false; // arrow / Home / End move the choice but never open the photo picker
  function radios(box) {
    const items = () => [...box.querySelectorAll('[role=radio]')];
    box.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key], all = items();
      if (!d && e.key !== 'Home' && e.key !== 'End') return;
      e.preventDefault(); e.stopPropagation();
      const n = e.key === 'Home' ? all[0] : e.key === 'End' ? all.at(-1) : all[(all.indexOf(document.activeElement) + d + all.length) % all.length];
      n.focus(); viaKey = true; n.click(); viaKey = false;
    });
    return (val) => items().forEach((b) => { const on = b.dataset.v === val; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; });
  }
  const skyCards = [...SKIES.map((s) => [s.id, s.name, skyThumb(s)]), [PHOTO, 'Kendi fotoğrafın', null]].map(([v, t, src]) => {
    const b = document.createElement('button'), name = document.createElement('b');
    b.type = 'button'; b.className = 'rs-card'; b.dataset.v = v; b.setAttribute('role', 'radio'); name.textContent = t;
    if (src) { const i = document.createElement('img'); i.src = src; i.alt = ''; b.append(i); }
    else { const ph = document.createElement('span'); ph.className = 'ph'; ph.textContent = 'Fotoğraf seç'; b.append(ph); }
    b.append(name); $('#skyCards').append(b);
    return b;
  });
  const markSky = radios($('#skyCards')), markEve = radios($('#skyEve'));
  let photoUrl = null; // object URL of the stored photo's thumbnail card
  let photoInfo = null; // { w, h } of the stored photo, null = none in this browser
  const readPhotoInfo = () => photoTx((st) => st.get(PHOTO_KEY)).then(async (b) => {
    if (photoUrl) URL.revokeObjectURL(photoUrl); photoUrl = null;
    if (!b) return (photoInfo = null);
    photoUrl = URL.createObjectURL(b);
    const img = await createImageBitmap(b); photoInfo = { w: img.width, h: img.height }; img.close?.();
  }).catch(() => (photoInfo = null)).then(syncSky);
  function syncSky() {
    const s = skyOf(getState()), photo = s.bg === PHOTO, def = SKIES.find((k) => k.id === s.bg);
    markSky(s.bg); markEve(s.evening);
    const pc = skyCards[skyCards.length - 1]; // the photo card shows the user's photo when there is one
    if (photoUrl) { let i = pc.querySelector('img'); if (!i) { i = document.createElement('img'); i.alt = ''; pc.querySelector('.ph')?.replaceWith(i); } i.src = photoUrl; }
    $('#skyPhotoBtn').hidden = !photo || !photoInfo; $('#skyTurnRow').hidden = !photo || !photoInfo;
    $('#skyTurn').value = s.turn; $('#skyTurnVal').textContent = `${s.turn}°`;
    $('#skyInfo').textContent = !photo ? `${def.credit}${getState().site ? ' · güneşi gün ışığı ayarıyla hizalanır' : ''}`
      : !photoInfo ? 'Bu tarayıcıda fotoğraf yok: kartı seçip bir fotoğraf yükle.'
        : isPanorama(photoInfo.w, photoInfo.h) ? `Panorama ${photoInfo.w}×${photoInfo.h}: tüm çevreyi sarar.`
          : `Normal fotoğraf ${photoInfo.w}×${photoInfo.h}: ufka dört kez (aynalanarak) döşenir, güneşi yok.`;
    $('#eveInfo').textContent = !evening ? (s.evening === 'auto' && !getState().site ? 'Gün ışığı kapalıyken lambalar yanmaz; “Akşam” seç.' : 'Lambalar şu an kapalı.')
      : `${lampCount} ışık yanıyor (lambalar ve lambası olmayan odalarda tavan lambası).`;
  }
  const editSky = (k, v, commit = true) => { setSky(getState(), k, v); applyLight(); if (commit) saveKeep(); };
  $('#skyCards').onclick = (e) => {
    const v = e.target.closest('[role=radio]')?.dataset.v;
    if (!v) return;
    if (v === PHOTO && !photoInfo) { if (!viaKey) $('#skyPhotoIn').click(); return; } // no photo yet: only a click / Enter / Space asks for one; bg becomes 'photo' once it is stored
    editSky('bg', v);
  };
  $('#skyEve').onclick = (e) => { const v = e.target.closest('[role=radio]')?.dataset.v; if (v) editSky('evening', v); };
  $('#skyTurn').oninput = (e) => editSky('turn', +e.target.value, false); $('#skyTurn').onchange = () => saveKeep();
  $('#skyPhotoIn').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { // panoramas keep up to 4096 px (the sky is drawn at 2048 × 1024), other photos up to 2048 px
      const img = await createImageBitmap(f), lim = isPanorama(img.width, img.height) ? 4096 : 2048, k = Math.min(1, lim / Math.max(img.width, img.height));
      const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); img.close?.();
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
      await photoTx((st) => st.put(blob, PHOTO_KEY), 'readwrite');
      editSky('bg', PHOTO); await readPhotoInfo();
      flash('Manzara fotoğrafı kaydedildi; bir sonraki renderda pencerelerden görünür.');
    } catch (err) { console.error(err); flash('Fotoğraf eklenemedi: ' + (err.message || err)); }
  };

  applyLight();
  return {
    get on() { return ptOn; },
    stopPT() {}, // a running render lives in its own modal and ends only there
    get studio() { return !studio.hidden; },
    sync() { applyLight(); if (!studio.hidden) renderViews(); }, // state replaced (undo, import)
    lamps() { if (evening && !ptOn) syncLamps(true); }, // items changed: lamps follow (no-op in daylight)
  };
}
