import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { SKIES, DEFAULT_SKY, PHOTO, skyThumb, skyOf, setSky, isEvening, isPanorama, photoLayout } from '../src/skies.js';
import { readRGBE, brightest } from '../tools/hdri.mjs';

test('every sky HDRI exists and its sun angles match the brightest texel', () => {
  assert.ok(SKIES.some((s) => s.id === DEFAULT_SKY));
  assert.equal(new Set(SKIES.map((s) => s.id)).size, SKIES.length);
  for (const s of SKIES) {
    assert.ok(existsSync(s.file), s.file);
    assert.ok(s.id !== PHOTO && s.credit);
    const b = brightest(readRGBE(readFileSync(s.file)));
    assert.ok(Math.abs(b.sunPhi - s.sunPhi) < 0.5, `${s.id} sunPhi ${b.sunPhi} vs ${s.sunPhi}`);
    assert.ok(Math.abs(b.sunElev - s.sunElev) < 1, `${s.id} sunElev ${b.sunElev} vs ${s.sunElev}`);
    assert.ok(b.sunElev > 5, `${s.id}: needs a visible sun for daylight`);
  }
});

test('the original sky keeps the azimuth render.js used before (34.28°, elevation 48°)', () => {
  const b = brightest(readRGBE(readFileSync('assets/polyhaven/kloofendal_48d_partly_cloudy_puresky_1k.hdr')));
  assert.deepEqual([b.sunPhi, b.sunElev], [34.28, 48]);
});

test('readRGBE decodes flat and RLE scanlines', () => {
  const head = (w, h) => Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`, 'latin1');
  const flat = readRGBE(Buffer.concat([head(2, 1), Buffer.from([128, 64, 0, 129, 255, 0, 0, 128])]));
  assert.deepEqual([...flat.data], [1, 0.5, 0, 0.99609375, 0, 0]);
  // 8 px wide RLE row: R = run of 8 × 128, G = literal 0..7, B = run of 0, E = run of 129
  const rle = Buffer.from([2, 2, 0, 8, 136, 128, 8, 0, 1, 2, 3, 4, 5, 6, 7, 136, 0, 136, 129]);
  const img = readRGBE(Buffer.concat([head(8, 1), rle]));
  assert.equal(img.width, 8);
  assert.deepEqual([...img.data.slice(0, 6)], [1, 0, 0, 1, 1 / 128, 0]);
  const b = brightest(img);
  assert.deepEqual([b.sunPhi, b.sunElev], [157.5, 0]);
});

test('skyOf normalises, setSky keeps saves without the field untouched', () => {
  assert.deepEqual(skyOf({}), { bg: DEFAULT_SKY, turn: 0, evening: 'auto' });
  assert.deepEqual(skyOf({ sky: { bg: 'gone', turn: -30, evening: 'x' } }), { bg: DEFAULT_SKY, turn: 330, evening: 'auto' });
  assert.deepEqual(skyOf({ sky: { bg: PHOTO, turn: 400, evening: 'on' } }), { bg: PHOTO, turn: 40, evening: 'on' });
  const s = { items: [] };
  setSky(s, 'bg', PHOTO); setSky(s, 'turn', 90);
  assert.deepEqual(s.sky, { bg: PHOTO, turn: 90 });
  setSky(s, 'bg', DEFAULT_SKY); setSky(s, 'turn', 0); setSky(s, 'evening', 'auto');
  assert.deepEqual(s, { items: [] });
});

test('evening: on always, off never, auto only below the horizon with the computed sun', () => {
  assert.equal(isEvening('on', null), true);
  assert.equal(isEvening('off', -20), false);
  assert.equal(isEvening('auto', null), false);
  assert.equal(isEvening('auto', 3), false);
  assert.equal(isEvening('auto', -1), true);
});

test('photo layout: panoramas detected, normal photos tiled round the horizon with mirrored seams', () => {
  assert.ok(isPanorama(4096, 2048) && !isPanorama(4000, 3000) && !isPanorama(3000, 1000));
  const L = photoLayout(1600, 1200, 2048, 1024);
  assert.equal(L.length, 4);
  assert.deepEqual(L.map((r) => r.flip), [false, true, false, true]); // even count: the wrap-around seam matches too
  assert.ok(L.every((r) => r.w === 512 && r.h === 384 && r.y === 320));
  assert.equal(L[3].x + L[3].w, 2048);
  assert.ok(photoLayout(500, 2000, 2048, 1024).every((r) => r.h === 1024 && r.y === 0)); // tall photo: clamped to the canvas
});

test("every sky has a preview JPEG for its studio card", () => {
  for (const s of SKIES) {
    const f = skyThumb(s), b = readFileSync(f);
    assert.ok(f.endsWith("-thumb.jpg") && b[0] === 0xff && b[1] === 0xd8, f); // JPEG signature
  }
});
