// Render studio: camera preview, gallery and lighting, with a separate renderer for path-traced output.
import { orbit as fOrbit, pan as fPan, zoom as fZoom, mPerPx, lens as fLens, walk as fWalk, collide, fovFromMm, mmFromFov, LENS_MM } from './frame-geo.js';
import { meter, nextEV, solveEV, dayWeight, targetLum, totalEV } from './exposure.js';
import * as THREE from 'three';
import { ask } from './dialogs.js';
import { sunVector } from './sun.js';
import { LIGHT_PRESETS, renderLight, setRenderLight } from './render-light.js';
import { SKIES, PHOTO, PHOTO_KEY, skyThumb, skyOf, setSky, isEvening, isPanorama, photoLayout } from './skies.js';
import { lampPoints } from './lamps.js';
import { ROOMS, WALL_H } from './plan.js';
import { CATALOG, rgbaColors } from './catalog.js';
import { downloadBlob } from './project-backup.js';
import { createDenoiser } from './denoise.js';
import { getPhoto, putPhoto } from './photos-db.js';
import { initAiPhoto } from './ai-photo.js';

const DEG = Math.PI / 180;
// Evening lamps: point lights in physical units (cd, decay 2), the same in the raster view and the path tracer.
// 3 cd lights the floor under a ceiling light to roughly what the day fills give; bulbs / fixtures glow on top.
const LAMP_CD = 3;
const LAMP_COLORS = { warm: '#ffd2a1', neutral: '#fff4e6', cool: '#d4e5ff' };
// sky light of a render: stronger inside (Gez), where it only gets in through the windows; the open 3D dollhouse keeps 0.35
const PT_ENV = 1, PT_ENV_OPEN = 0.35, PT_ENV_NIGHT = 0.0175, PT_SUN = 1.2;
const PREVIEW_DAY_EV = -0.2; // a render has more contrast than the raster view at the same metered level
const PREVIEW_NIGHT_EV = -1; // the raster view's fill lights make its nights about this much brighter than a render
const MAX_VIEWS = 24, THUMB_W = 160;
const WARM = new THREE.Color('#ff9a52'), NIGHT_BG = new THREE.Color('#1c2230');

export function initRender(ctx) {
  const { renderer, scene, sun, noteGroup, labelR, $, flash: pageFlash, getMode, setMode, activeCam, activeCtl, getState, save, renderFrame, syncSel, CX, CZ, ceilGroup, invalidate, blocked } = ctx;

  // Messages: the page's hint bar is under the studio, so while it is open they go to its own status line.
  let sayT = 0;
  const flash = (m) => {
    if ($('#rpStudio').hidden) return pageFlash(m);
    const el = $('#rsStatus'); el.textContent = m; clearTimeout(sayT); sayT = setTimeout(() => (el.textContent = ''), 6000);
  };

  // ---------- light: fixed defaults, direct studio controls or a saved solar position ----------
  const rasterEnv = scene.environment, rasterBg = scene.background, bgColor = rasterBg.clone();
  const RASTER_SUN = sun.intensity, SUN_COLOR = sun.color.clone();
  const fills = scene.children.filter((o) => o.isHemisphereLight || o.isAmbientLight).map((o) => [o, o.intensity]);
  let evening = false, dayW = 1, dayT = 0.2; // exposure: metered share and target (exposure.js)
  function applyLight() {
    sun.shadow.needsUpdate = true;
    const st = getState(), pt = ptOn, sky = ptSky || skyOf(st), light = renderLight(st);
    const skyDef = SKIES.find((s) => s.id === sky.bg);
    const p = light.legacySun || { azimuth: light.direction, elevation: light.elevation };
    const direct = !!(light.legacySun || st.renderLight), v = sunVector(p);
    let k = light.daylight, day = 1, rot = 0;
    if (direct) {
      const altitude = THREE.MathUtils.clamp(v[1] / Math.sin(25 * DEG), 0, 1);
      k *= altitude;
      day = THREE.MathUtils.clamp((p.elevation + 6) / 6, 0, 1);
      sun.position.set(CX + v[0] * 18, v[1] * 18, CZ + v[2] * 18);
      sun.color.copy(WARM).lerp(SUN_COLOR, Math.sqrt(altitude));
      if (skyDef) rot = skyDef.sunPhi * DEG - Math.atan2(v[2], v[0]);
    } else {
      sun.position.set(CX + 6, 14, CZ + 5); sun.color.copy(SUN_COLOR);
    }
    evening = isEvening(light.lamps, direct ? p.elevation : null);
    if (light.legacyNight) k = day = 0;
    dayW = dayWeight(light.legacyNight ? 0 : day, light.daylight); dayT = targetLum(light.daylight, direct ? p.elevation : 45);
    if (sky.bg === PHOTO) rot = sky.turn * DEG; // a photo has no sun to line up with: the user turns it
    scene.environmentRotation.y = scene.backgroundRotation.y = pt ? rot : 0;
    if (!pt) { syncLamps(evening); dimCeilings(0.25 + 0.75 * day); document.body.classList.toggle('eve', day < 0.5); } // a running render keeps the lamps it was built with; eve = light room labels
    sun.intensity = (pt ? PT_SUN : RASTER_SUN) * k;
    const fill = day * light.daylight;
    scene.environmentIntensity = pt ? PT_ENV_NIGHT + ((getMode() === 3 ? PT_ENV : PT_ENV_OPEN) - PT_ENV_NIGHT) * fill : 0.15 + 0.85 * fill;
    scene.backgroundIntensity = pt ? 0.05 + 0.95 * day : 1;
    if (!pt) bgColor.copy(NIGHT_BG).lerp(rasterBg, day);
    fills.forEach(([o, i]) => (o.intensity = i * (0.15 + 0.85 * fill)));
    syncLight();
  }

  // ---------- evening lamps (lamps.js): a point light + glowing bulb per lamp item, a ceiling light per room without one ----------
  const lampGroup = new THREE.Group(), fixtures = []; // fixtures (ceiling discs) live in ceilGroup: hidden with the ceilings in 2 · 3D
  scene.add(lampGroup);
  let lampCount = 0;
  function syncLamps(on) { // rebuilt on every call; while the light count stays the same three.js reuses its shaders
    lampGroup.children.forEach((o) => { o.geometry?.dispose(); o.material?.dispose(); }); lampGroup.clear();
    fixtures.forEach((m) => { m.geometry.dispose(); m.material.dispose(); m.removeFromParent(); }); fixtures.length = 0;
    const pts = on ? lampPoints(getState().items || [], CATALOG, ROOMS, WALL_H) : [];
    const { power, temperature } = renderLight(getState());
    const lampColor = new THREE.Color(LAMP_COLORS[temperature]);
    lampCount = pts.length;
    for (const p of pts) {
      const l = new THREE.PointLight(lampColor, LAMP_CD * power / 100, 0, 2);
      l.position.set(p.x, p.y, p.z);
      lampGroup.add(l);
      const glow = new THREE.MeshStandardMaterial({ color: '#fff4e6', emissive: lampColor, emissiveIntensity: (p.room != null ? 3 : 6) * power / 100 });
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
  const QUALITY = { draft: { max: 100, scale: 0.5, bounces: 3 }, standard: { max: 400, scale: 1, bounces: 10 }, detail: { max: 800, scale: 1, bounces: 10 } };
  const PT_LONG = 1600; // image width at Çözünürlük 100 %
  let ptSky = null, ptBg = null; // the sky choice and background texture a running render was started with
  let requestId = 0;
  let denoiser = null;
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
    requestId++;
    cancelAnimationFrame(raf);
    if (ptOn) {
      ptOn = false; ptSky = null;
      scene.environment = rasterEnv; scene.background = bgColor;
      dimCeilings();
      applyLight();
      noteGroup.visible = true; unsplitMultiMaterial();
      labelR.domElement.style.display = getMode() === 3 ? 'none' : '';
      invalidate();
      syncSel();
    }
    try { pathTracer?.dispose?.(); } catch {}
    denoiser?.dispose(); denoiser = null;
    pathTracer = null;
    if (ptBg?.userData.photo) ptBg.dispose(); // the photo sky is built per render; HDRIs stay cached
    ptBg = null;
    if (r2) { r2.domElement.remove(); r2.dispose(); r2.forceContextLoss(); r2 = null; }
    modal.hidden = true; finishing = false; busy = false; askClose(false);
    syncPT();
    if (!studio.hidden) $('#rpStart').focus();
  }
  async function startPT() {
    if (getMode() === 1) return flash('Planda render yok: 2 · 3D Dekor ya da 3 · Gez görünümüne geç.');
    if (busy || ptOn) return;
    const id = ++requestId, [W, H] = outputSize();
    busy = true; syncPT();
    $('#rpRunTitle').textContent = 'Render hazırlanıyor';
    $('#rpRunSize').textContent = `${W} × ${H} px`;
    $('#rpSaveStatus').textContent = '';
    $('#rpStat').textContent = 'Sahne ve pencere manzarası yükleniyor…';
    $('#rpBar').removeAttribute('value');
    $('#rpFinish').hidden = false; $('#rpFinish').disabled = true;
    $('#rpStop').textContent = 'Vazgeç';
    modal.hidden = false;
    try {
      ptLib ||= await (async () => {
        const [{ WebGLPathTracer }, { RGBELoader }] = await Promise.all([import('three-gpu-pathtracer'), import('three/addons/loaders/RGBELoader.js')]);
        return { WebGLPathTracer, RGBELoader, hdrs: new Map() };
      })();
      if (id !== requestId) return;
      const sky = skyOf(getState());
      const photo = sky.bg === PHOTO ? await photoSky().catch((e) => (console.error(e), null)) : null;
      if (id !== requestId) { photo?.dispose(); return; }
      if (sky.bg === PHOTO && !photo) {
        $('#rpSaveStatus').textContent = 'Manzara fotoğrafı bulunamadı. Bulutlu gökyüzü kullanılıyor.';
        sky.bg = SKIES[0].id;
      }
      const background = photo || await loadHdr(sky.bg);
      if (id !== requestId) return;
      ptBg = background;
      r2 = new THREE.WebGLRenderer({ antialias: false });
      r2.setPixelRatio(1); r2.setSize(W, H, false);
      r2.toneMapping = renderer.toneMapping; r2.toneMappingExposure = 2 ** ev(ptAuto = previewAuto); r2.outputColorSpace = renderer.outputColorSpace;
      $('#rpCanvas').replaceChildren(r2.domElement);
      pathTracer = new ptLib.WebGLPathTracer(r2);
      pathTracer.bounces = PT.bounces;
      // Early saves must capture a full traced sample without the raster fallback.
      pathTracer.minSamples = 1;
      pathTracer.fadeDuration = 0;
      pathTracer.tiles.set(3, 3); // one ninth of the image per frame keeps the page responsive (2x2 still froze the tab)
      scene.environment = scene.background = ptBg; // sky light comes in through the windows
      ptOn = true; ptSky = sky;
      applyLight(); // path tracer: no ambient/hemisphere fill, but full-strength sky washed everything white
      syncLamps(evening); dimCeilings(0); // lamps at the items' current places
      noteGroup.visible = false;
      labelR.domElement.style.display = 'none';
      syncSel();
      splitMultiMaterial(); rgbaColors(scene);
      const camera = snapCam(W, H);
      pathTracer.setScene(scene, camera); ptPose = pose(); // the live camera may move during the render
      denoiser = createDenoiser(r2, scene, camera, sun, W, H);
      // The live view, the saved file and the end result are all the denoised picture.
      let clean = null, cleanAt = 0;
      pathTracer.renderToCanvasCallback = (target, renderer, quad) => {
        const n = Math.floor(pathTracer.samples);
        if (!clean || (n !== cleanAt && (n <= 32 || n - cleanAt >= 8 || n >= PT.max))) { clean = denoiser.run(target.texture, n); cleanAt = n; }
        quad.material.map = clean;
        const autoClear = renderer.autoClear;
        renderer.autoClear = false;
        quad.render(renderer);
        renderer.autoClear = autoClear;
      };
      $('#rpRunTitle').textContent = 'Render alınıyor';
      $('#rpBar').value = 0;
      r2.domElement.addEventListener('webglcontextlost', () => {
        if (id !== requestId) return;
        closeModal();
        flash('Grafik bağlantısı kesildi. Render yeniden başlatılabilir.');
      });
      t0 = performance.now(); tEnd = 0; ptShown = ''; meterAt = 1;
      raf = requestAnimationFrame(tick);
    } catch (e) {
      if (id !== requestId) return;
      console.error(e); flash('Render başlatılamadı: ' + e.message);
      closeModal();
    } finally { if (id === requestId) { busy = false; syncPT(); } }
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
    const blob = await photo(PHOTO_KEY);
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
  // The sky photo shares the project's photo store,
  // so Kopyala / Sil on the start screen copy and delete it with the project.
  const photo = (key) => getPhoto(ctx.photoDB, key);
  // Exposure: metered from the picture itself (the preview and the render use the same meter and target).
  let previewAuto = 2, ptAuto = 2;
  const probe = Object.assign(document.createElement('canvas'), { width: 64, height: 48 }).getContext('2d', { willReadFrequently: true });
  const luminance = (src) => { probe.drawImage(src, 0, 0, 64, 48); return meter(probe.getImageData(0, 0, 64, 48).data); };
  // Only Gez is metered: the 3D dollhouse has no ceilings, is lit from the open sky and keeps the fixed exposure.
  const metered = () => (getMode() === 3 ? dayW : 0);
  const ev = (auto) => { const l = renderLight(getState()); return getMode() === 3 ? totalEV(dayW, auto, l.exposure, l.trim) : l.exposure + l.trim; };
  let meterAt = 1; // samples at which the render is metered next: 1, 2, 4, 8 … so it settles early and costs little
  function meterRender() {
    if (!metered() || pathTracer.samples < meterAt) return;
    meterAt *= 2;
    const target = pathTracer.target, { width: w, height: h } = target, buf = new Float32Array(w * h * 4);
    r2.readRenderTargetPixels(target, 0, 0, w, h, buf);
    ptAuto = solveEV(buf, w, h, dayT);
    r2.toneMappingExposure = 2 ** ev(ptAuto);
  }
  function tick() {
    raf = requestAnimationFrame(tick);
    const done = pathTracer.samples >= PT.max;
    pathTracer.pausePathTracing = done;
    try { pathTracer.renderSample(); } catch (error) {
      console.error(error); closeModal(); flash('Render tamamlanamadı. Kaliteyi düşürüp tekrar deneyebilirsin.'); return;
    } // a save must read the canvas in this same task (no preserveDrawingBuffer)
    if (metered() && pathTracer.samples >= meterAt) { meterRender(); pathTracer.pausePathTracing = true; pathTracer.renderSample(); } // redraw with it
    const n = Math.min(PT.max, Math.floor(pathTracer.samples));
    $('#rpFinish').disabled = n < 1;
    if (done && !tEnd) {
      tEnd = performance.now();
      capture();
      askClose(false);
      $('#rpRunTitle').textContent = 'Render tamamlandı';
      $('#rpFinish').hidden = true;
      $('#rpStop').textContent = 'Kapat';
    }
    else if (finishing) { capture(); closeModal(); return; }
    const s = Math.round(((tEnd || performance.now()) - t0) / 1000), shown = `${n}/${s}/${done}`;
    if (shown === ptShown) return;
    ptShown = shown;
    $('#rpBar').value = (100 * n) / PT.max;
    $('#rpStat').textContent = `${n} / ${PT.max} örnek · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  // ---------- gallery: projects/<id>/renders/ on the server (file name = <ms>-<variant>-<w>x<h>.jpg) ----------
  const RURL = `projects/${ctx.project}/renders/`;
  let renders = [], shown = null, galleryRequest = 0, galleryOpener = null;
  const variantName = (id) => ctx.variants.index().list.find((v) => v.id === id)?.name || id;
  function capture() {
    const cv = r2.domElement, vid = ctx.variants.active().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24) || 'main';
    const name = `${Date.now()}-${vid}-${cv.width}x${cv.height}.jpg`;
    const camera = ptPose, id = requestId;
    const status = (message) => { if (id === requestId) $('#rpSaveStatus').textContent = message; };
    status('Galeriye kaydediliyor…');
    const headers = { 'X-Cam': JSON.stringify(camera) };
    try {
      const preview = document.createElement('canvas');
      preview.width = 104;
      preview.height = Math.max(1, Math.min(144, Math.round(104 * cv.height / cv.width)));
      preview.getContext('2d').drawImage(cv, 0, 0, preview.width, preview.height);
      const data = preview.toDataURL('image/jpeg', 0.7);
      if (data.length <= 12000) headers['X-Preview'] = data;
    } catch (err) { console.warn('Render preview', err); }
    cv.toBlob(async (b) => {
      if (!b) { status('Görüntü alınamadı'); flash('Render görüntüsü alınamadı (tarayıcı belleği yetmedi olabilir); kaydedilmedi.'); return; }
      let r = null;
      try { r = await fetch(RURL + name, { method: 'PUT', body: b, headers }); } catch {}
      if (r?.ok) { status('Galeriye kaydedildi'); flash('Render galeriye kaydedildi.'); loadGallery(); return; }
      status('Galeriye kaydedilemedi. Görüntü indirildi.');
      flash(`Sunucuya kaydedilemedi${r ? ` (HTTP ${r.status})` : ''}; görüntü indiriliyor.`);
      downloadBlob(name, b);
    }, 'image/jpeg', 0.92);
  }
  async function loadGallery() {
    const id = ++galleryRequest, box = $('#rpGallery');
    let failed = false, list = [];
    try {
      const response = await fetch(RURL);
      if (!response.ok) throw new Error(response.status);
      list = await response.json();
    } catch { failed = true; }
    if (id !== galleryRequest) return;
    renders = aiPhoto.pictures(list);
    box.replaceChildren();
    $('#rpCount').textContent = failed ? '' : `${renders.length} görüntü`;
    if (!renders.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = failed ? 'Galeri yüklenemedi.' : 'Kaydettiğin renderlar burada görünecek.';
      box.append(empty);
      return;
    }
    for (const r of renders) {
      const b = document.createElement('button'), img = document.createElement('img'), cap = document.createElement('span');
      const name = document.createElement('b'), size = document.createElement('small');
      img.src = RURL + r.file; img.alt = ''; img.loading = 'lazy';
      name.textContent = variantName(r.variant); size.textContent = `${r.w} × ${r.h}`;
      cap.append(name, size); b.append(img, cap);
      b.setAttribute('aria-label', `${name.textContent}, ${size.textContent}, render seçeneklerini aç`);
      b.onclick = () => { galleryOpener = b; openRender(r); };
      aiPhoto.card(b, r);
      box.append(b);
    }
  }
  const viewer = $('#rpView'), renderImage = new Image();
  renderImage.alt = 'Render';
  viewer.querySelector('.rp-image').append(renderImage);
  function openRender(r) {
    shown = r;
    const index = renders.indexOf(r);
    renderImage.src = RURL + r.file;
    $('#rpViewInfo').textContent = `${variantName(r.variant)} · ${r.w} × ${r.h} px`;
    $('#rpViewStatus').textContent = '';
    $('#rpDl').href = RURL + r.file; $('#rpDl').download = r.file;
    $('#rpAgain').disabled = !r.cam?.pos || r.cam.mode === 1;
    $('#rpAgain').title = $('#rpAgain').disabled ? 'Bu renderın kullanılabilir bir kamera kaydı yok' : 'Kadrajı stüdyoya yükle';
    $('#rpPrev').disabled = index <= 0;
    $('#rpNext').disabled = index >= renders.length - 1;
    aiPhoto.view(r, variantName(r.variant));
    viewer.hidden = false;
  }
  function closeRender() {
    viewer.hidden = true; shown = null;
    (galleryOpener?.isConnected ? galleryOpener : $('#rpStart')).focus();
    galleryOpener = null;
  }
  function moveRender(step) {
    const r = renders[renders.indexOf(shown) + step];
    if (!r) return;
    openRender(r);
    if (document.activeElement.disabled) $('#rpViewX').focus();
  }
  $('#rpPrev').onclick = () => moveRender(-1);
  $('#rpNext').onclick = () => moveRender(1);
  viewer.onkeydown = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step) { e.preventDefault(); moveRender(step); }
  };
  viewer.onclick = (e) => { if (e.target === viewer) closeRender(); };
  $('#rpViewX').onclick = closeRender;
  $('#rpAgain').onclick = () => {
    const c = shown?.cam;
    if (!c?.pos || c.mode === 1) return;
    closeRender(); useFrame(c);
  };
  function useFrame(camera) {
    if (!ownFov.has(activeCam())) ownFov.set(activeCam(), activeCam().fov);
    goView(camera); refreshPreview();
    for (const el of $('#rpPad').querySelectorAll('[data-cam]')) el.hidden = +el.dataset.cam !== getMode();
    $('.rs-main').scrollTop = 0;
    $('.rs-body').scrollTop = 0;
    $('#rpStart').focus();
  }
  $('#rpDel').onclick = async () => {
    const r = shown;
    if (!r || !await ask('Bu render silinsin mi?', { confirmLabel: 'Sil' })) return;
    $('#rpDel').disabled = true;
    const ok = (await fetch(RURL + r.file, { method: 'DELETE' }).catch(() => ({}))).ok;
    $('#rpDel').disabled = false;
    if (!ok) {
      if (shown === r) $('#rpViewStatus').textContent = 'Render silinemedi.';
      else flash('Render silinemedi.');
      return;
    }
    if (shown === r) closeRender();
    await aiPhoto.removed(r);
    await loadGallery();
    if (!studio.hidden && viewer.hidden && document.activeElement === document.body) $('#rpStart').focus();
  };
  // Vazgeç / Esc: a render that just started closes at once; a longer one asks first (save, discard or go on), since
  // one key press would throw away minutes of samples. A finished render is saved already.
  const ASK_S = 10, ASK_N = 32;
  const asking = () => !$('#rpAsk').hidden;
  function askClose(show) {
    $('#rpAsk').hidden = !show; $('#rpStop').parentElement.style.display = show ? 'none' : ''; // .row sets display, so [hidden] alone would not hide it
    if (show) $('#rpAskGo').focus();
    else if (modal.contains(document.activeElement) && !modal.hidden) $('#rpStop').focus();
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
    if (e.code === 'Escape' && $('dialog[open]')) return; // a dialog on top closes itself
    if (!modal.hidden && e.code === 'Escape') { e.stopImmediatePropagation(); if (asking()) askClose(false); else requestClose(); } // Esc = Vazgeç; again = Devam et
    else if (e.code === 'Escape' && !$('#rpView').hidden) { e.stopImmediatePropagation(); closeRender(); }
    else if (e.code === 'Escape' && !studio.hidden) { e.stopImmediatePropagation(); document.activeElement?.blur(); openStudio(false); } // blur: an edited view name commits first
  }, true);

  // ---------- studio overlay: the main view is covered, so app.js skips drawing it while this is open ----------
  const studio = $('#rpStudio');
  function outputSize() {
    const src = renderer.domElement, w = Math.round(PT_LONG * PT.scale);
    return [w, Math.max(1, Math.round(w * src.height / Math.max(1, src.width)))];
  }
  function syncPT() {
    $('#rpStart').disabled = busy || ptOn;
    $('#rpOutputInfo').textContent = `${outputSize().join(' × ')} px · ${PT.max} örnek`;
    $('#rpQuality').value = Object.keys(QUALITY).find((key) => Object.entries(QUALITY[key]).every(([k, v]) => PT[k] === v)) || 'custom';
  }
  const previewExposure = () => 2 ** (ev(previewAuto) + (getMode() === 3 ? dayW * PREVIEW_DAY_EV + (1 - dayW) * PREVIEW_NIGHT_EV : 0));
  function refreshPreview() {
    if (studio.hidden || busy || ptOn) return;
    const trim = renderLight(getState()).trim;
    for (let i = 0; i < 5 && metered(); i++) { // usually one pass: it starts from the last frame's value
      draw(2 ** (previewAuto + trim));
      const next = nextEV(previewAuto, luminance(renderer.domElement) * 2 ** -trim, dayT), done = Math.abs(next - previewAuto) < 0.15;
      previewAuto = next;
      if (done) break;
    }
    preview.src = thumb(1000, previewExposure());
    syncLens();
    $('#rpFrameInfo').textContent = getMode() === 3 ? 'Gez · sürükle = bak · tekerlek veya WASD = yürü' : '3D Dekor · sürükle = döndür · Shift + sürükle = kaydır · tekerlek = yaklaş';
    syncPT();
  }
  // Closing the studio must not leave Gez at the framing's height: only "Kamerayı ayarla" and a saved Gez view keep it.
  let walkY = 0;
  function openStudio(open, keepHeight) {
    if (open) { walkY = ctx.walkCam.position.y; ctx.clearDoorMark(); } // the floor arc of an aimed door is not part of the picture
    else if (!keepHeight || getMode() !== 3) ctx.walkCam.position.y = walkY;
    studio.hidden = !open;
    $('#ptBtn').classList.toggle('on', open);
    if (open) {
      setLens(storedLens());
      openPose = livePose(); // ↺ target
      for (const el of $('#rpPad').querySelectorAll('[data-cam]')) el.hidden = +el.dataset.cam !== getMode();
      refreshPreview(); renderViews(); syncLight(); loadGallery(); readPhotoInfo();
    } else { release(); restoreLens(); invalidate(); }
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
  $('#rpAdjust').onclick = () => { openStudio(false, true); pageFlash('Kamerayı ayarla, ardından Kamera → Render ile kadrajı kontrol et.'); };
  $('#rpStart').onclick = startPT;
  $('#rpStop').onclick = requestClose;
  $('#rpFinish').onclick = () => { if (pathTracer?.samples >= 1) finishing = true; else flash('Önce birkaç örnek birikmeli.'); };
  const ptControls = [['max', '#ptMax'], ['scale', '#ptScale'], ['bounces', '#ptBounces']];
  $('#rpQuality').onchange = (e) => {
    const quality = QUALITY[e.target.value];
    if (!quality) { syncPT(); return; }
    Object.assign(PT, quality);
    for (const [k, el] of ptControls) $(el).value = PT[k];
    applyPTSettings(); syncPT();
  };
  for (const [k, el] of ptControls) {
    $(el).value = String(PT[k]);
    $(el).onchange = (e) => { PT[k] = +e.target.value; applyPTSettings(); syncPT(); };
  }
  new ResizeObserver(() => { if (!studio.hidden) refreshPreview(); }).observe(renderer.domElement);

  // ---------- saved viewpoints: state.views ----------
  const views = () => (getState().views ||= []);
  const r3 = (a) => a.map((v) => +v.toFixed(3));
  function draw(exposure) {
    const before = renderer.toneMappingExposure;
    renderer.toneMappingExposure *= exposure;
    try { renderFrame(); } finally { renderer.toneMappingExposure = before; }
  }
  function thumb(width = THUMB_W, exposure = 1) { // render and read back in the same task (no preserveDrawingBuffer)
    draw(exposure);
    const src = renderer.domElement, cv = document.createElement('canvas');
    cv.width = width; cv.height = Math.round((width * src.height) / src.width);
    cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', width > THUMB_W ? 0.88 : 0.7); // ~5 KB
  }
  function livePose(round = r3) { // the current camera as { mode, pos, target, fov, zoom }; goView() restores it
    const c = activeCam(), ctl = activeCtl();
    const target = ctl ? ctl.target.clone() : c.getWorldDirection(new THREE.Vector3()).add(c.position); // walk: a point ahead
    return { mode: getMode(), pos: round(c.position.toArray()), target: round(target.toArray()), fov: c.fov, zoom: +c.zoom.toFixed(3) };
  }
  const pose = () => livePose();

  // ---------- framing in the preview: the studio camera IS the main camera, so Render al and saved views use it ----------
  // Decision: the main view keeps the adjusted camera when the studio closes (like Kamerayı ayarla); ↺ returns to the pose the studio opened with.
  let openPose = null, previewQ = 0;
  const queuePreview = () => previewQ ||= requestAnimationFrame(() => { previewQ = 0; refreshPreview(); });
  function frame(fn) { // fn(pose) -> new pose (frame-geo.js); a running render keeps its own detached camera
    const m = getMode();
    if (m === 1 || busy || ptOn) return;
    const cur = livePose((a) => a);
    let nxt = { ...cur, ...fn(cur, m) };
    if (m === 3) nxt = collide(cur, nxt, blocked); // no walking or sliding through walls and furniture
    goView(nxt); queuePreview();
  }
  const stage = $('#rpStage'), RAD = Math.PI / 180;
  // factor > 1 = closer: 3D dollies towards the target, Gez walks (the lens has its own control)
  const closer = (c, m, factor) => (m === 3 ? fWalk(c, Math.log(factor) * 2, 0) : fZoom(c, m, factor));
  const rise = (c, dy) => { // camera and aim together; in Gez between the floor and the ceiling
    const y = getMode() === 3 ? THREE.MathUtils.clamp(c.pos[1] + dy, 0.3, WALL_H - 0.15) : c.pos[1] + dy;
    return { ...c, pos: [c.pos[0], y, c.pos[2]], target: [c.target[0], c.target[1] + y - c.pos[1], c.target[2]] };
  };
  // one step of a button or key; Gez: walk / turn / height, 3D: orbit / closer
  const STEP = {
    3: {
      forward: (c) => fWalk(c, 0.12, 0), back: (c) => fWalk(c, -0.12, 0), left: (c) => fWalk(c, 0, -0.12), right: (c) => fWalk(c, 0, 0.12),
      turnLeft: (c) => fOrbit(c, 3, -c.fov * RAD / 20, 0), turnRight: (c) => fOrbit(c, 3, c.fov * RAD / 20, 0),
      up: (c) => rise(c, 0.05), down: (c) => rise(c, -0.05),
      level: (c) => ({ ...c, target: [c.target[0], c.pos[1], c.target[2]] }), // vertical lines stay parallel
    },
    2: {
      orbitLeft: (c) => fOrbit(c, 2, 4 * RAD, 0), orbitRight: (c) => fOrbit(c, 2, -4 * RAD, 0),
      orbitUp: (c) => fOrbit(c, 2, 0, 3 * RAD), orbitDown: (c) => fOrbit(c, 2, 0, -3 * RAD),
      forward: (c) => fZoom(c, 2, 1.06), back: (c) => fZoom(c, 2, 1 / 1.06),
    },
  };
  const step = (act) => { const fn = STEP[getMode()]?.[act]; if (fn) frame(fn); };
  let holdT = 0;
  const release = () => clearTimeout(holdT);
  for (const b of $('#rpPad').querySelectorAll('button[data-act]')) {
    const hold = (ms) => { step(b.dataset.act); holdT = setTimeout(hold, ms, 60); };
    b.addEventListener('pointerdown', (e) => { if (e.button) return; release(); b.setPointerCapture(e.pointerId); hold(350); });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, release);
    b.addEventListener('click', (e) => { if (!e.detail) step(b.dataset.act); }); // Enter / Space
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ---------- lens: the studio photographs with its own lens (ev-lens, 35 mm equivalent); closing gives the view's back ----------
  const aspect = () => renderer.domElement.width / Math.max(1, renderer.domElement.height);
  const LENS_DEFAULT = 24; // natural for a room; the walking view's wide default reads as fisheye in a still picture
  const ownFov = new Map(); // camera -> field of view it had before the studio changed it
  const storedLens = () => { let v; try { v = +localStorage.getItem('ev-lens'); } catch {} return v >= LENS_MM[0] && v <= LENS_MM[1] ? v : LENS_DEFAULT; };
  function setLens(mm) {
    const c = activeCam();
    if (!c.isPerspectiveCamera) return;
    if (!ownFov.has(c)) ownFov.set(c, c.fov);
    const cur = livePose((a) => a);
    goView({ ...cur, ...fLens(cur, getMode(), fovFromMm(mm, aspect())) });
  }
  function restoreLens() {
    for (const [c, fov] of ownFov) {
      if (c === activeCam()) { const cur = livePose((a) => a); goView({ ...cur, ...fLens(cur, getMode(), fov) }); }
      else { c.fov = fov; c.updateProjectionMatrix(); }
    }
    ownFov.clear();
  }
  function syncLens() {
    const c = activeCam();
    if (!c.isPerspectiveCamera) return;
    const mm = mmFromFov(c.fov, aspect()), wide = (2 * Math.atan(18 / mm)) / RAD;
    $('#rpLens').value = mm;
    $('#rpLens').setAttribute('aria-valuetext', `${Math.round(mm)} milimetre, ${Math.round(wide)} derece`);
    $('#rpLensOut').textContent = `${Math.round(mm)} mm · ${Math.round(wide)}°`;
    for (const b of $('#rpLensPresets').children) b.setAttribute('aria-pressed', Math.abs(mm - b.dataset.mm) < 0.5);
  }
  const chooseLens = (mm) => {
    if (busy || ptOn) return;
    try { localStorage.setItem('ev-lens', mm); } catch {}
    setLens(mm); syncLens(); queuePreview();
  };
  $('#rpLens').oninput = (e) => chooseLens(+e.target.value);
  $('#rpLensPresets').onclick = (e) => { const mm = +e.target.closest('button')?.dataset.mm; if (mm) chooseLens(mm); };
  const preview = Object.assign(new Image(), { id: 'rpPreview', alt: 'Render alınacak kamera açısı', draggable: false });
  stage.append(preview);
  const pointers = new Map(); let pinch = 0;
  stage.addEventListener('pointerdown', (e) => {
    stage.focus(); stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button === 2 });
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); } else pinch = 0;
  });
  stage.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y, h = stage.clientHeight;
    p.x = e.clientX; p.y = e.clientY;
    if (pointers.size === 2) { // pinch: spread = closer
      const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch && d) frame((c, m) => closer(c, m, d / pinch));
      pinch = d; return;
    }
    if (p.pan) frame((c) => fPan(c, -dx * mPerPx(c, h), dy * mPerPx(c, h)));
    // Gez: the scene follows the pointer exactly, whatever the lens; 3D: a stage height is a quarter turn
    else frame((c, m) => { const k = (m === 3 ? c.fov * RAD : Math.PI / 2) / h; return fOrbit(c, m, dx * k, dy * k); });
  });
  const endPtr = (e) => { pointers.delete(e.pointerId); pinch = 0; };
  stage.addEventListener('pointerup', endPtr); stage.addEventListener('pointercancel', endPtr);
  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  stage.addEventListener('wheel', (e) => { e.preventDefault(); frame((c, m) => closer(c, m, Math.exp(-e.deltaY * 0.0015))); }, { passive: false });
  const resetFrame = () => { if (openPose) { goView(openPose); queuePreview(); } };
  stage.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const act = { KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right', KeyQ: 'turnLeft', KeyE: 'turnRight', KeyR: 'up', KeyF: 'down', PageUp: 'up', PageDown: 'down' }[e.code];
    if (dir) frame((c, m) => (e.shiftKey ? fPan(c, dir[0] * 0.05, -dir[1] * 0.05) : fOrbit(c, m, dir[0] * c.fov * RAD / 40, dir[1] * c.fov * RAD / 40)));
    else if (act && getMode() === 3) step(act);
    else if (e.key === '+' || e.key === '=') step('forward');
    else if (e.key === '-') step('back');
    else if (e.key === '0') resetFrame();
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  $('#rpReset').onclick = resetFrame;
  function addView() {
    const vs = views();
    if (vs.length >= MAX_VIEWS) return flash(`En fazla ${MAX_VIEWS} bakış açısı; önce birini sil.`);
    const id = Math.max(0, ...vs.map((v) => v.id)) + 1;
    vs.push({ id, name: `Görünüm ${id}`, ...pose(), thumb: thumb() });
    save(); renderViews();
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
      goBtn.onclick = () => { goView(v); ownFov.delete(activeCam()); openStudio(false, true); } /* the view keeps its own lens */; goBtn.append(img);
      const name = document.createElement('input'); name.value = v.name; name.setAttribute('aria-label', 'Görünüm adı');
      name.onchange = () => { v.name = name.value.trim() || `Görünüm ${v.id}`; save(); };
      const sub = document.createElement('small'); sub.textContent = ['', 'Plan', '3D Dekor', 'Gez'][v.mode];
      const go = document.createElement('button'); go.textContent = 'Kullan'; go.disabled = v.mode === 1; go.title = v.mode === 1 ? 'Plan açısı render edilmez' : 'Bu kadrajı stüdyoya yükle';
      go.onclick = () => useFrame(v);
      const del = document.createElement('button'); del.textContent = '✕'; del.className = 'danger'; del.setAttribute('aria-label', `${v.name} sil`);
      del.onclick = () => { getState().views = vs.filter((x) => x !== v); save(); renderViews(); };
      const row = document.createElement('div'); row.className = 'row'; row.append(go, del);
      card.append(goBtn, name, sub, row);
      list.append(card);
    }
  }
  $('#vwAdd').onclick = addView;

  // ---------- studio lighting (direct controls; legacy solar settings are read by render-light.js) ----------
  const ranges = [
    ['trim', '#rsExposure', (v) => `${v > 0 ? '+' : ''}${v.toLocaleString('tr')} EV`],
    ['power', '#rsPower', (v) => `% ${v}`],
    ['daylight', '#rsDaylight', (v) => `% ${Math.round(v * 100)}`],
    ['direction', '#rsDirection', (v) => `${v}°`],
    ['elevation', '#rsElevation', (v) => `${v}°`],
  ];
  function syncLight() {
    const light = renderLight(getState());
    for (const [key, selector, label] of ranges) {
      const input = $(selector);
      input.value = light[key]; input.nextElementSibling.textContent = label(light[key]);
    }
    $('#rsTemperature').value = light.temperature;
    for (const button of $('#rsLightPresets').querySelectorAll('button')) {
      button.setAttribute('aria-pressed', Object.entries(LIGHT_PRESETS[button.dataset.light]).every(([key, value]) => light[key] === value));
    }
    syncSky();
  }
  function editLight(changes) {
    setRenderLight(getState(), changes);
    applyLight(); save(); refreshPreview();
  }
  for (const [key, selector, label] of ranges) {
    const input = $(selector);
    input.oninput = () => { input.nextElementSibling.textContent = label(+input.value); };
    input.onchange = () => editLight({ [key]: +input.value });
  }
  $('#rsLightPresets').onclick = (e) => {
    const preset = LIGHT_PRESETS[e.target.closest('button')?.dataset.light];
    if (preset) editLight(preset);
  };
  $('#rsTemperature').onchange = (e) => editLight({ temperature: e.target.value });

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
  const readPhotoInfo = () => photo(PHOTO_KEY).then(async (b) => {
    if (photoUrl) URL.revokeObjectURL(photoUrl); photoUrl = null;
    if (!b) return (photoInfo = null);
    photoUrl = URL.createObjectURL(b);
    const img = await createImageBitmap(b); photoInfo = { w: img.width, h: img.height }; img.close?.();
  }).catch(() => (photoInfo = null)).then(syncSky);
  function syncSky() {
    const s = skyOf(getState()), photo = s.bg === PHOTO, def = SKIES.find((k) => k.id === s.bg);
    markSky(s.bg); markEve(renderLight(getState()).lamps);
    const pc = skyCards[skyCards.length - 1]; // the photo card shows the user's photo when there is one
    if (photoUrl) { let i = pc.querySelector('img'); if (!i) { i = document.createElement('img'); i.alt = ''; pc.querySelector('.ph')?.replaceWith(i); } i.src = photoUrl; }
    $('#skyPhotoBtn').hidden = !photo || !photoInfo; $('#skyTurnRow').hidden = !photo || !photoInfo;
    $('#skyTurn').value = s.turn; $('#skyTurnVal').textContent = `${s.turn}°`;
    $('#skyInfo').textContent = !photo ? `${def.credit}`
      : !photoInfo ? 'Bu projede fotoğraf yok: kartı seçip bir fotoğraf yükle.'
        : isPanorama(photoInfo.w, photoInfo.h) ? `Panorama ${photoInfo.w}×${photoInfo.h}: tüm çevreyi sarar.`
          : `Normal fotoğraf ${photoInfo.w}×${photoInfo.h}: ufka dört kez (aynalanarak) döşenir, güneşi yok.`;
    $('#eveInfo').textContent = evening ? `${lampCount} ışık açık` : 'Lambalar kapalı';
  }
  const editSky = (k, v, commit = true) => { setSky(getState(), k, v); applyLight(); if (commit) save(); };
  $('#skyCards').onclick = (e) => {
    const v = e.target.closest('[role=radio]')?.dataset.v;
    if (!v) return;
    if (v === PHOTO && !photoInfo) { if (!viaKey) $('#skyPhotoIn').click(); return; } // no photo yet: only a click / Enter / Space asks for one; bg becomes 'photo' once it is stored
    editSky('bg', v);
  };
  $('#skyEve').onclick = (e) => { const v = e.target.closest('[role=radio]')?.dataset.v; if (v) editLight({ lamps: v }); };
  $('#skyTurn').oninput = (e) => editSky('turn', +e.target.value, false); $('#skyTurn').onchange = () => save();
  $('#skyPhotoIn').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { // panoramas keep up to 4096 px (the sky is drawn at 2048 × 1024), other photos up to 2048 px
      const img = await createImageBitmap(f), lim = isPanorama(img.width, img.height) ? 4096 : 2048, k = Math.min(1, lim / Math.max(img.width, img.height));
      const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); img.close?.();
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
      await putPhoto(ctx.photoDB, PHOTO_KEY, blob);
      editSky('bg', PHOTO); await readPhotoInfo();
      flash('Manzara fotoğrafı kaydedildi; bir sonraki renderda pencerelerden görünür.');
    } catch (err) { console.error(err); flash('Fotoğraf eklenemedi: ' + (err.message || err)); }
  };

  const aiPhoto = initAiPhoto({ $, thumb, pose, getState, getMode, flash, variants: ctx.variants, project: ctx.project, url: RURL, canvas: renderer.domElement,
    exposure: previewExposure, hidden: () => [noteGroup, ...ctx.overlays()],
    reload: loadGallery, closeViewer: () => closeRender(), closeStudio: () => openStudio(false) });

  applyLight();
  return {
    get on() { return ptOn; },
    get studio() { return !studio.hidden; },
    sync() { applyLight(); if (!studio.hidden) { renderViews(); refreshPreview(); } }, // state replaced (undo, import)
    lamps() { if (evening && !ptOn) syncLamps(true); }, // items changed: lamps follow (no-op in daylight)
  };
}
