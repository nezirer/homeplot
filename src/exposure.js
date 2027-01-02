// Automatic exposure of the render studio (pure, tested in Node). A room lit only through its windows is several stops
// darker than the sky, so a fixed exposure renders it black. Both the raster preview and the path tracer are metered
// from their own tone-mapped output towards the same target, which is what makes the preview predict the render.
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const LIMIT = [-3, 7], KEEP = 0.85; // EV range; share of the picture that is metered

const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
// Mean linear luminance of RGBA pixels without the brightest 15 % (windows and sun patches would drag a room down).
export function meter(rgba) {
  const l = [];
  for (let i = 0; i < rgba.length; i += 4) l.push(0.2126 * lin(rgba[i]) + 0.7152 * lin(rgba[i + 1]) + 0.0722 * lin(rgba[i + 2]));
  l.sort((a, b) => a - b);
  const n = Math.max(1, Math.floor(l.length * KEEP));
  let sum = 0;
  for (let i = 0; i < n; i++) sum += l[i];
  return sum / n;
}
// One step towards the target. The tone curve is not linear, so callers repeat it until the step is small.
export const nextEV = (ev, luminance, target) => clamp(ev + clamp(Math.log2(target / Math.max(luminance, 0.002)), -2, 2) * 0.8, ...LIMIT);
// The same answer for the path tracer's linear float buffer. Reading its tone-mapped canvas would not do: noise clips
// to white there, which makes a grainy picture look darker than it is. Blocks are averaged while still linear, then the
// tone curve (three.js ACES filmic, on luminance) is applied and the EV found by bisection.
const aces = (v) => clamp(((v /= 0.6) * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081), 0, 1);
export function solveEV(rgba, width, height, target) {
  const cw = Math.min(64, width), ch = Math.min(48, height), sum = new Float64Array(cw * ch), n = new Float64Array(cw * ch);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4, k = Math.floor((y * ch) / height) * cw + Math.floor((x * cw) / width);
      const l = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
      if (Number.isFinite(l)) { sum[k] += l; n[k]++; }
    }
  }
  const blocks = Array.from(sum, (s, k) => s / (n[k] || 1)).sort((a, b) => a - b).slice(0, Math.max(1, Math.floor(cw * ch * KEEP)));
  const at = (ev) => blocks.reduce((a, v) => a + aces(v * 2 ** ev), 0) / blocks.length;
  let [lo, hi] = LIMIT;
  for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (at(mid) < target) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
// How much of the picture is daylight: 0 = night (no metering, night stays night), 1 = full day.
export const dayWeight = (day, daylight) => clamp(day * daylight * 4, 0, 1);
// A low sun and weak daylight aim darker, so a sunset keeps its mood.
export const targetLum = (daylight, elevation) => 0.23 * clamp(daylight, 0.25, 2) ** 0.3 * (0.6 + 0.4 * clamp(elevation / 25, 0, 1));
// Final exposure: metered by day, the saved fixed value at night, the studio slider (trim) on top of both.
export const totalEV = (weight, autoEV, nightEV, trim) => weight * autoEV + (1 - weight) * nightEV + trim;
