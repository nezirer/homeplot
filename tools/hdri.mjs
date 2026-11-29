// Sun direction of an equirectangular Radiance .hdr (e.g. a Poly Haven sky): the brightest texel, in the angles
// render.js needs for skies.js. Pure (no three.js) so tests can run it on the shipped assets.
//   node tools/hdri.mjs assets/polyhaven/<name>_1k.hdr   → prints { sunPhi, sunElev } for a skies.js entry
// sunPhi = atan2(z, x) of the sun in three.js equirect coords (u = 0.5 + phi / 2π), the angle render.js turns the
// sky by so its baked sun stands at the computed sun's azimuth. sunElev = elevation in degrees.
import { readFileSync } from 'node:fs';

// Decodes 32-bit_rle_rgbe (new-style RLE and flat scanlines). Returns { width, height, data: Float32Array rgb },
// rows top-down as stored (header "-Y h +X w").
export function readRGBE(buf) {
  let p = 0;
  const line = () => { let s = ''; while (p < buf.length && buf[p] !== 10) s += String.fromCharCode(buf[p++]); p++; return s; };
  if (!line().startsWith('#?')) throw new Error('not a Radiance file');
  for (let l = line(); l !== ''; l = line()) if (l.startsWith('FORMAT=') && l !== 'FORMAT=32-bit_rle_rgbe') throw new Error('unsupported ' + l);
  const m = /^-Y (\d+) \+X (\d+)$/.exec(line());
  if (!m) throw new Error('unsupported orientation');
  const height = +m[1], width = +m[2], data = new Float32Array(width * height * 3), row = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    if (width >= 8 && width < 32768 && buf[p] === 2 && buf[p + 1] === 2 && ((buf[p + 2] << 8) | buf[p + 3]) === width) {
      p += 4;
      for (let c = 0; c < 4; c++) for (let x = 0; x < width;) { // one channel at a time, runs and literals
        let n = buf[p++];
        if (n > 128) { n -= 128; const v = buf[p++]; while (n--) row[(x++) * 4 + c] = v; } else while (n--) row[(x++) * 4 + c] = buf[p++];
      }
    } else { row.set(buf.subarray(p, p + width * 4)); p += width * 4; } // flat scanline
    for (let x = 0; x < width; x++) {
      const e = row[x * 4 + 3], f = e ? 2 ** (e - 136) : 0, o = (y * width + x) * 3; // (mantissa / 256) * 2^(e - 128)
      data[o] = row[x * 4] * f; data[o + 1] = row[x * 4 + 1] * f; data[o + 2] = row[x * 4 + 2] * f;
    }
  }
  return { width, height, data };
}

// Brightest texel (luminance) as angles. Row 0 is the top of the sky (three.js flips it to v = 1).
export function brightest({ width, height, data }) {
  let best = -1, bi = 0;
  for (let i = 0; i < width * height; i++) {
    const l = 0.2126 * data[i * 3] + 0.7152 * data[i * 3 + 1] + 0.0722 * data[i * 3 + 2];
    if (l > best) { best = l; bi = i; }
  }
  const x = bi % width, y = Math.floor(bi / width), u = (x + 0.5) / width, v = 1 - (y + 0.5) / height;
  return { sunPhi: +((u - 0.5) * 360).toFixed(2), sunElev: +((v - 0.5) * 180).toFixed(1), lum: best };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const f of process.argv.slice(2)) console.log(f, JSON.stringify(brightest(readRGBE(readFileSync(f)))));
}
