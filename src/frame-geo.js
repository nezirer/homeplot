// Pure camera-framing maths for the render studio preview (no three.js, tested in Node).
// A pose is { pos: [x,y,z], target: [x,y,z], fov }. Mode 2 = 3D orbit (pos circles target), mode 3 = Gez (target circles pos).
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const ELEV = { 2: [0.02, 1.5], 3: [-1.4, 1.4] }; // radians above the horizon
export const FOV = [30, 110], DIST = [0.5, 60];

// dx / dy in radians: dragging right turns the scene with the cursor, dragging down looks up (OrbitControls feel).
export function orbit(p, mode, dx, dy) {
  const o = mode === 3 ? p.pos : p.target, v = sub(mode === 3 ? p.target : p.pos, o), d = len(v) || 1;
  const sign = mode === 3 ? 1 : -1;
  const th = Math.atan2(v[0], v[2]) + sign * dx;
  const el = clamp(Math.asin(v[1] / d) + dy, ...ELEV[mode]);
  const w = [d * Math.cos(el) * Math.sin(th), d * Math.sin(el), d * Math.cos(el) * Math.cos(th)];
  return mode === 3 ? { ...p, target: add(o, w) } : { ...p, pos: add(o, w) };
}

// Pan by metres along the camera's right / up (both ends move, so the view direction is kept).
export function pan(p, right, up) {
  const f = sub(p.target, p.pos), fl = len(f) || 1;
  let r = [-f[2], 0, f[0]]; const rl = Math.hypot(r[0], r[2]) || 1; r = [r[0] / rl, 0, r[2] / rl];
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]].map((x) => x / fl);
  const m = [0, 1, 2].map((i) => r[i] * right + u[i] * up);
  return { ...p, pos: add(p.pos, m), target: add(p.target, m) };
}

// factor > 1 = closer: orbit dollies towards the target, Gez narrows the field of view.
export function zoom(p, mode, factor) {
  if (mode === 3) return { ...p, fov: clamp(p.fov / factor, ...FOV) };
  const v = sub(p.pos, p.target), d = len(v) || 1, k = clamp(d / factor, ...DIST) / d;
  return { ...p, pos: add(p.target, v.map((x) => x * k)) };
}

// metres per screen pixel at the target's distance (for pan)
export const mPerPx = (p, heightPx) => 2 * Math.tan((p.fov * Math.PI) / 360) * (len(sub(p.target, p.pos)) || 1) / Math.max(1, heightPx);

// ---------- lens: 35 mm equivalents of the longer picture side, so a mm value means the same in any window shape ----------
export const LENS_MM = [14, 50];
const DEG = Math.PI / 180;
export const fovFromMm = (mm, aspect) => (2 * Math.atan(18 / mm / Math.max(1, aspect))) / DEG; // vertical fov, degrees
export const mmFromFov = (fov, aspect) => 18 / (Math.tan((fov * DEG) / 2) * Math.max(1, aspect));

// New field of view. 3D (mode 2) keeps the subject's size by moving the camera (dolly zoom); Gez keeps the position, so
// the camera never ends up behind a wall.
export function lens(p, mode, fov) {
  if (mode !== 2) return { ...p, fov };
  const v = sub(p.pos, p.target), d = len(v) || 1;
  const k = clamp(d * Math.tan((p.fov * DEG) / 2) / Math.tan((fov * DEG) / 2), ...DIST) / d;
  return { ...p, fov, pos: add(p.target, v.map((x) => x * k)) };
}

// Gez walking: metres forward / right on the floor plane, height untouched.
export function walk(p, forward, right) {
  const f = sub(p.target, p.pos), l = Math.hypot(f[0], f[2]) || 1, x = f[0] / l, z = f[2] / l;
  const m = [x * forward - z * right, 0, z * forward + x * right];
  return { ...p, pos: add(p.pos, m), target: add(p.target, m) };
}

// Stop a move at walls: small steps, sliding along x / z like walking. A start inside an obstacle may leave it.
export function collide(from, to, blocked) {
  if (blocked(from.pos[0], from.pos[2])) return to;
  const dx = to.pos[0] - from.pos[0], dz = to.pos[2] - from.pos[2], n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.05));
  let [x, , z] = from.pos;
  for (let i = 0; i < n; i++) {
    if (!blocked(x + dx / n, z)) x += dx / n;
    if (!blocked(x, z + dz / n)) z += dz / n;
  }
  const off = [x - to.pos[0], 0, z - to.pos[2]];
  return { ...to, pos: add(to.pos, off), target: add(to.target, off) };
}
