// Writes the window-view preview of every SKIES entry (render studio cards): a 320 × 160 tone-mapped crop of the HDRI
// around the horizon, looking towards the baked sun, to assets/polyhaven/<hdr name>-thumb.jpg. Run once after adding a SKIES entry:
//   node tools/hdri-thumbs.mjs
// shortcut: macOS only, the PNG → JPEG step uses `sips` (no JPEG encoder in Node, no dependency added); the JPEGs are committed.
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readRGBE } from './hdri.mjs';
import { SKIES, skyThumb } from '../src/skies.js';

const W = 320, H = 160, SPAN = 120, EL0 = -15; // 120° wide, 60° tall (elevation -15°..45°)

function crop({ width, height, data }, phi) { // rows top-down, u = 0.5 + phi / 360 (see hdri.mjs)
  const px = new Float32Array(W * H * 3), S = 3; // 3 × 3 samples per output pixel
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 3;
    for (let a = 0; a < S; a++) for (let b = 0; b < S; b++) {
      const az = phi + ((x + (a + 0.5) / S) / W - 0.5) * SPAN, el = EL0 + (1 - (y + (b + 0.5) / S) / H) * (SPAN / 2);
      const u = (((az / 360 + 0.5) % 1) + 1) % 1, v = 0.5 - el / 180;
      const i = (Math.min(height - 1, Math.floor(v * height)) * width + Math.min(width - 1, Math.floor(u * width))) * 3;
      for (let c = 0; c < 3; c++) px[o + c] += Math.min(data[i + c], 30) / (S * S); // clamp: the sun disc is orders brighter
    }
  }
  return px;
}
function toRGB8(px) { // exposure so the log-average sits at mid grey, then Reinhard + sRGB
  let sum = 0;
  for (let i = 0; i < px.length; i += 3) sum += Math.log(1e-4 + 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]);
  const k = 0.3 / Math.exp(sum / (px.length / 3)), out = Buffer.alloc(px.length);
  for (let i = 0; i < px.length; i++) { const v = px[i] * k, t = v / (1 + v); out[i] = Math.round(255 * t ** (1 / 2.2)); }
  return out;
}
function png(rgb) {
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) rgb.copy(raw, y * (W * 3 + 1) + 1, y * W * 3, (y + 1) * W * 3);
  const chunk = (t, d) => { const h = Buffer.alloc(8), c = Buffer.alloc(4); h.writeUInt32BE(d.length); h.write(t, 4); c.writeUInt32BE(crc32(Buffer.concat([h.subarray(4), d]))); return Buffer.concat([h, d, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

for (const s of SKIES) {
  const out = fileURLToPath(new URL('../' + skyThumb(s), import.meta.url)), tmp = out + '.png';
  writeFileSync(tmp, png(toRGB8(crop(readRGBE(readFileSync(new URL('../' + s.file, import.meta.url))), s.sunPhi))));
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', tmp, '--out', out], { stdio: 'ignore' });
  unlinkSync(tmp);
  console.log(skyThumb(s));
}
