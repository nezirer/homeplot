// Karşılaştır's 3D side: a detached copy of the scene per design, one camera shared by both, drawn with the app's
// renderer into a 2D canvas per side. Nothing here touches the editor's cameras or design.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const SETTLE = 160; // ms without movement before the slower ambient-occlusion pass
const EASE = 450;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// A copy of the live scene as it is now (same geometry and materials, own lights and shadow map). `groups` = the
// editor's ground / walls / rooms / ceiling / items groups; selection, handles, notes and tool marks are left out.
export function copyScene(live, { groups, ceil, showCeil, shadows }) {
  const scene = new THREE.Scene();
  scene.background = live.background.clone();
  for (const k of ['environment', 'environmentIntensity']) scene[k] = live[k];
  scene.environmentRotation.copy(live.environmentRotation);
  for (const o of live.children) {
    const lamps = o.isGroup && o.children.some((c) => c.isPointLight);
    if (!(o.isLight || lamps || groups.includes(o))) continue;
    const c = o.clone(true);
    if (o === ceil) {
      c.visible = showCeil;
      // the ceilings' evening glow is dimmed on shared materials: each copy keeps its own
      const own = new Map();
      c.traverse((m) => { if (m.isMesh && m.material.emissive) { if (!own.has(m.material)) own.set(m.material, Object.assign(m.material.clone(), { userData: { own: true } })); m.material = own.get(m.material); } });
    }
    if (c.isDirectionalLight) {
      c.castShadow = shadows;
      c.target.updateMatrixWorld();
      c.shadow.mapSize.set(2048, 2048);
      Object.assign(c.shadow, { normalBias: o.shadow.normalBias, autoUpdate: false, needsUpdate: true });
    }
    scene.add(c);
  }
  return scene;
}

// Frees the GPU side of a copy. Geometry still used by the editor is simply uploaded again on its next frame.
export function freeScene(scene) {
  scene.traverse((o) => {
    o.geometry?.dispose();
    for (const m of [].concat(o.material || [])) if (m.userData.own || o.userData.lamp) { if (m.userData.own) m.map?.dispose(); m.dispose(); }
    o.shadow?.dispose();
  });
}

// An outline (plus a faint fill) around a piece, wall face or floor. ghost = it does not exist on this side: dashed.
function markShape(s, ghost) {
  const color = ghost ? '#6ea8ff' : '#ff9f0a';
  const line = ghost ? new THREE.LineDashedMaterial({ color, dashSize: 0.12, gapSize: 0.08, depthTest: false }) : new THREE.LineBasicMaterial({ color, depthTest: false });
  const fill = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: ghost ? 0.12 : 0.28, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
  line.userData.own = fill.userData.own = true;
  const g = new THREE.Group();
  if (s.poly) {
    const pts = [];
    for (let i = 0; i < s.poly.length; i += 2) pts.push(new THREE.Vector2(s.poly[i], s.poly[i + 1]));
    const m = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(pts)), fill);
    m.rotation.x = -Math.PI / 2;
    const l = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(p.x, 0, -p.y))), line);
    l.computeLineDistances();
    g.add(m, l); g.position.y = s.y;
  } else {
    const geo = new THREE.BoxGeometry(s.w + 0.04, s.h + 0.02, s.d + 0.04);
    const l = new THREE.LineSegments(new THREE.EdgesGeometry(geo), line);
    l.computeLineDistances();
    g.add(new THREE.Mesh(geo, fill), l);
    g.position.set(s.x, s.y + s.h / 2, s.z); g.rotation.y = s.rot * Math.PI / 180;
  }
  g.traverse((o) => (o.renderOrder = 998));
  return g;
}

// host = app.js compareHost. panes = two { el, canvas }. onFrame() after each drawn frame.
export function compareView(host, panes) {
  const { renderer, composer, renderPass, gtao } = host;
  const start = host.view(); // poses of the editor when the overlay opened
  const cams = { 1: start.ortho.clone(), 2: start.persp.clone(), 3: start.walkCam.clone() };
  const target = { 1: start.targetPlan.clone(), 2: start.target3.clone() };
  const mainAspect = start.width / start.height;
  let mode = start.mode, sides = [], walls = [], marks = [], raf = 0, dirty = true, aoDue = false, movedAt = 0, last = '', anim = null, prev = performance.now();
  const keys = new Set();

  const controls = panes.flatMap(({ canvas }) => [1, 2].map((m) => {
    const c = new OrbitControls(cams[m], canvas);
    c.target = target[m];
    c.enableDamping = !calm.matches; c.dampingFactor = 0.12;
    if (m === 1) {
      Object.assign(c, { enableRotate: false, screenSpacePanning: true });
      c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
      c.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    } else c.maxPolarAngle = Math.PI / 2 - 0.05;
    c.addEventListener('start', () => (anim = null)); // the user's hand wins over a fly-to
    return { c, m };
  }));

  // ---------- walking (Gez): drag = look, keys / arrows buttons = walk, wheel = step ----------
  const euler = new THREE.Euler(0, 0, 0, 'YXZ'), fwd = new THREE.Vector3();
  const blocked = (x, z) => start.collide && walls.some(([x0, z0, x1, z1]) => x > x0 - 0.22 && x < x1 + 0.22 && z > z0 - 0.22 && z < z1 + 0.22);
  function step(dist, side = 0) {
    const cam = cams[3]; cam.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
    const dx = fwd.x * dist - fwd.z * side, dz = fwd.z * dist + fwd.x * side;
    if (!blocked(cam.position.x + dx, cam.position.z)) cam.position.x += dx;
    if (!blocked(cam.position.x, cam.position.z + dz)) cam.position.z += dz;
  }
  function turn(yaw, pitch = 0) {
    euler.setFromQuaternion(cams[3].quaternion);
    euler.y += yaw; euler.x = Math.max(-1.4, Math.min(1.4, euler.x + pitch));
    cams[3].quaternion.setFromEuler(euler);
  }
  let look = null;
  const down = (e) => { if (mode === 3 && !look) { look = { id: e.pointerId, x: e.clientX, y: e.clientY }; e.target.setPointerCapture(e.pointerId); anim = null; } };
  const move = (e) => {
    if (look?.id !== e.pointerId) return;
    turn((e.clientX - look.x) * 0.005, (e.clientY - look.y) * 0.005);
    look.x = e.clientX; look.y = e.clientY;
  };
  const up = (e) => { if (look?.id === e.pointerId) look = null; };
  const wheel = (e) => { if (mode === 3) { e.preventDefault(); anim = null; step(-Math.sign(e.deltaY) * Math.min(0.35, Math.abs(e.deltaY) * 0.003)); } };
  for (const { canvas } of panes) {
    canvas.addEventListener('pointerdown', down); canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', wheel, { passive: false });
  }
  function walk(dt) {
    const has = (...c) => c.some((k) => keys.has(k));
    const f = has('KeyW', 'ArrowUp') - has('KeyS', 'ArrowDown'), s = has('KeyD', 'ArrowRight') - has('KeyA', 'ArrowLeft'), t = has('KeyQ') - has('KeyE');
    if (t) turn(t * 1.8 * dt);
    if (f || s) { const v = (has('ShiftLeft', 'ShiftRight') ? 3.2 : 1.5) * start.speed * dt / Math.hypot(f, s); step(f * v, s * v); }
  }

  // ---------- size, camera, drawing ----------
  const size = () => ({ w: panes[0].canvas.clientWidth, h: panes[0].canvas.clientHeight }); // both panes are the same size
  // Fit the camera to the pane; a pane narrower than the editor's view zooms out so the same width stays in sight.
  function shape(w, h) {
    const cam = cams[mode], a = w / h, k = Math.max(mode === 3 ? 0.6 : 0.35, Math.min(1, a / mainAspect));
    if (cam.isPerspectiveCamera) cam.aspect = a;
    else Object.assign(cam, { left: -start.span * a / 2, right: start.span * a / 2, top: start.span / 2, bottom: -start.span / 2 });
    cam.zoom *= k / (cam.userData.k ?? 1); cam.userData.k = k;
    cam.updateProjectionMatrix();
  }
  function draw(ao) {
    const { w, h } = size();
    if (!w || !h || !sides.length) return false;
    const pr = renderer.getPixelRatio(), cv = renderer.domElement, exposure = renderer.toneMappingExposure, clip = renderer.clippingPlanes;
    if (cv.width !== Math.floor(w * pr) || cv.height !== Math.floor(h * pr)) { renderer.setSize(w, h, false); composer.setSize(w, h); }
    const cam = cams[mode], keep = [renderPass.scene, gtao.scene];
    renderer.toneMappingExposure = mode === 3 ? 1.05 : 0.9;
    try {
      panes.forEach(({ canvas }, i) => {
        const side = sides[i];
        renderer.clippingPlanes = side.clip;
        if (ao) { renderPass.scene = gtao.scene = side.scene; renderPass.camera = gtao.camera = cam; composer.render(); }
        else renderer.render(side.scene, cam);
        if (canvas.width !== cv.width || canvas.height !== cv.height) { canvas.width = cv.width; canvas.height = cv.height; }
        canvas.getContext('2d').drawImage(cv, 0, 0); // same task as the render: no preserveDrawingBuffer needed
      });
    } finally {
      [renderPass.scene, gtao.scene] = keep;
      renderer.toneMappingExposure = exposure; renderer.clippingPlanes = clip;
    }
    return true;
  }
  const signature = () => {
    const c = cams[mode], { w, h } = size();
    return [mode, w, h, c.zoom, ...c.position.toArray(), ...c.quaternion.toArray()].map((v) => +v.toFixed(4)).join();
  };
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min((now - prev) / 1000, 0.05); prev = now;
    const { w, h } = size();
    if (!w || !h || !sides.length) return;
    if (anim) {
      const t = Math.min(1, (now - anim.t0) / anim.ms), e = t * t * (3 - 2 * t), cam = cams[mode];
      cam.position.lerpVectors(anim.pos0, anim.pos, e);
      if (mode === 3) cam.quaternion.slerpQuaternions(anim.q0, anim.q, e);
      else { target[mode].lerpVectors(anim.t0v, anim.target, e); cam.zoom = anim.z0 + (anim.zoom - anim.z0) * e; }
      if (t === 1) anim = null;
    }
    if (mode === 3) walk(dt);
    shape(w, h);
    for (const { c, m } of controls) if (m === mode) c.update();
    const sig = signature();
    if (dirty || sig !== last) {
      const moving = !dirty && sig !== last, wantAo = mode !== 1 && host.hq();
      draw(wantAo && !moving);
      aoDue = wantAo && moving; movedAt = now; last = sig; dirty = false;
    } else if (aoDue && now - movedAt > SETTLE && !look) { draw(true); aoDue = false; }
  }

  function flyTo({ pos, tgt, zoom, quat }) {
    const cam = cams[mode];
    anim = { t0: performance.now(), ms: calm.matches ? 1 : EASE, pos0: cam.position.clone(), pos, q0: cam.quaternion.clone(), q: quat, t0v: target[mode]?.clone(), target: tgt, z0: cam.zoom, zoom: zoom ?? cam.zoom };
  }
  const homeBox = () => { const [x0, x1, z0, z1] = host.box; return { centre: new THREE.Vector3((x0 + x1) / 2, 0, (z0 + z1) / 2), w: x1 - x0, d: z1 - z0 }; };
  // The whole home in the pane (plan, 3D); in Gez, back to where the editor stands.
  function fit(animate = true) {
    const { w, h } = size();
    if (!w || !h) return;
    shape(w, h);
    const cam = cams[mode];
    if (mode === 3) {
      const p = start.walkCam.position.clone(), q = start.walkCam.quaternion.clone();
      flyTo({ pos: p, quat: q });
    } else if (mode === 1) {
      const b = homeBox(), zoom = Math.min(w / (b.w + 0.8), h / (b.d + 0.8)) * start.span / h;
      flyTo({ pos: new THREE.Vector3(b.centre.x, cam.position.y, b.centre.z + 0.001), tgt: b.centre, zoom });
    } else {
      const b = homeBox(), dir = cam.position.clone().sub(target[2]).normalize();
      const probe = cam.clone(); probe.position.copy(b.centre).add(dir); probe.lookAt(b.centre); probe.updateMatrixWorld();
      const inv = probe.quaternion.clone().invert(), tanV = Math.tan(cam.fov * Math.PI / 360) / cam.zoom * 0.94, tanH = tanV * cam.aspect;
      let dist = 2;
      for (const x of [-b.w / 2, b.w / 2]) for (const y of [0, host.wallH]) for (const z of [-b.d / 2, b.d / 2]) {
        const v = new THREE.Vector3(x, y, z).applyQuaternion(inv); // camera space: +z comes towards the camera
        dist = Math.max(dist, Math.abs(v.x) / tanH + v.z, Math.abs(v.y) / tanV + v.z);
      }
      flyTo({ pos: b.centre.clone().addScaledVector(dir, dist), tgt: b.centre });
    }
    if (!animate) anim.ms = 1;
  }

  // Marks a difference on both sides and brings the camera to it. item = a diffDesigns row, or null to clear.
  function focus(item) {
    for (const m of marks) { m.removeFromParent(); freeScene(m); }
    marks = []; dirty = true;
    if (!item || (!item.a.length && !item.b.length)) return;
    sides.forEach((side, i) => {
      const own = i ? item.b : item.a, other = i ? item.a : item.b, g = new THREE.Group();
      for (const s of own) g.add(markShape(s, false));
      // dashed: where it is in the other design, when it is not here or has moved
      for (const s of other) if (!own.some((o) => o.poly || Math.hypot(o.x - s.x, o.z - s.z) < 0.1)) g.add(markShape(s, true));
      side.scene.add(g); marks.push(g);
    });
    const box = new THREE.Box3();
    for (const s of [...item.a, ...item.b]) {
      if (s.poly) for (let i = 0; i < s.poly.length; i += 2) box.expandByPoint(new THREE.Vector3(s.poly[i], 0, -s.poly[i + 1]));
      else {
        const r = Math.hypot(s.w, s.d) / 2;
        box.expandByPoint(new THREE.Vector3(s.x - r, s.y, s.z - r)).expandByPoint(new THREE.Vector3(s.x + r, s.y + s.h, s.z + r));
      }
    }
    const c = box.getCenter(new THREE.Vector3()), span = Math.max(box.max.x - box.min.x, box.max.z - box.min.z, 1), cam = cams[mode];
    if (mode === 1) {
      const { w, h } = size();
      flyTo({ pos: new THREE.Vector3(c.x, cam.position.y, c.z + 0.001), tgt: new THREE.Vector3(c.x, 0, c.z), zoom: Math.min(w, h) / (span * 1.8 + 1.5) * start.span / h });
    } else if (mode === 2) {
      // look down steeply enough that the room's own walls do not hide it; keep the side the user looks from
      const dir = cam.position.clone().sub(target[2]).setY(0).normalize().multiplyScalar(0.55).setY(0.84).normalize();
      const tanV = Math.tan(cam.fov * Math.PI / 360) / cam.zoom;
      const dist = Math.max(4, (span * 0.6 + 1.2) / Math.min(tanV, tanV * cam.aspect));
      flyTo({ pos: c.clone().addScaledVector(dir, dist), tgt: c.clone() });
    } else {
      // stand on the room's side of it, at eye height, looking at it
      const [rx, rz] = host.roomCentre(c.x, c.z) ?? [cam.position.x, cam.position.z];
      const away = new THREE.Vector3(rx - c.x, 0, rz - c.z);
      if (away.lengthSq() < 0.04) away.set(cam.position.x - c.x, 0, cam.position.z - c.z);
      away.normalize();
      let dist = Math.min(2.6, span * 0.6 + 1.4);
      while (dist > 0.6 && blocked(c.x + away.x * dist, c.z + away.z * dist)) dist -= 0.2;
      const pos = new THREE.Vector3(c.x + away.x * dist, start.walkCam.position.y, c.z + away.z * dist);
      const probe = new THREE.PerspectiveCamera(); probe.position.copy(pos); probe.lookAt(c);
      flyTo({ pos, quat: probe.quaternion.clone() });
    }
  }

  function setMode(m) {
    mode = m; anim = null; look = null; keys.clear(); dirty = true;
    for (const x of controls) x.c.enabled = x.m === m;
  }
  function drop() { focus(null); sides.forEach((s) => freeScene(s.scene)); sides = []; }
  return {
    keys,
    get mode() { return mode; },
    setMode,
    // sides: [A, B] = { scene, clip, walls }
    show(next) {
      const first = !sides.length && last === '';
      drop(); sides = next; walls = next[0].walls; dirty = true; setMode(mode);
      if (first && start.fitted[mode]) fit(false); // the editor shows the whole home: so does each pane
      if (!raf) { prev = performance.now(); raf = requestAnimationFrame(frame); }
    },
    clear: drop,
    fit, focus,
    redraw: () => (dirty = true),
    zoom(k) { // keyboard + / −
      if (mode === 3) return step(k > 1 ? 0.3 : -0.3);
      const cam = cams[mode];
      if (mode === 1) cam.zoom *= k; else cam.position.sub(target[2]).multiplyScalar(1 / k).add(target[2]);
    },
    nudge(x, y, pan) { // keyboard arrows on the picture: x, y = -1 / 0 / 1
      anim = null;
      const cam = cams[mode];
      if (mode === 2 && !pan) {
        const s = new THREE.Spherical().setFromVector3(cam.position.clone().sub(target[2]));
        s.theta -= x * 0.12; s.phi = Math.max(0.05, Math.min(Math.PI / 2 - 0.05, s.phi + y * 0.08));
        cam.position.setFromSpherical(s).add(target[2]);
      } else {
        const d = mode === 1 ? start.span / cam.zoom * 0.05 : cam.position.distanceTo(target[2]) * 0.05;
        const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).setY(0).normalize(), ahead = new THREE.Vector3(right.z, 0, -right.x);
        const v = right.multiplyScalar(x * d).addScaledVector(ahead, -y * d);
        cam.position.add(v); target[mode].add(v);
      }
    },
    renderNow: () => draw(mode !== 1 && host.hq()),
    close() {
      cancelAnimationFrame(raf); raf = 0;
      controls.forEach(({ c }) => c.dispose());
      drop();
      for (const { canvas } of panes) canvas.width = canvas.height = 0;
    },
  };
}
