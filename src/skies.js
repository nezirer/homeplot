// Backgrounds seen through the windows in a render (path tracer only) and the evening lamp setting.
// Pure (no DOM, no three.js), tested in Node. Choice per design variant: state.sky (optional, absent = defaults):
//   { bg?: <SKIES id> | 'photo', turn?: degrees (photo only), evening?: 'auto' | 'on' | 'off' }
// SKIES: equirectangular HDRIs in assets/. sunPhi / sunElev = the baked sun found by `node tools/hdri.mjs <file>`
// (brightest texel; sunPhi = atan2(z, x) in three.js equirect coords). Adding one: drop the 1k .hdr into
// assets/polyhaven/, run the tool, add a line here (tests/skies.test.mjs checks the numbers against the file).
export const SKIES = [
  { id: 'sky', name: 'Bulutlu gökyüzü', file: 'assets/polyhaven/kloofendal_48d_partly_cloudy_puresky_1k.hdr', sunPhi: 34.28, sunElev: 48, credit: 'Poly Haven (Greg Zaal, Jarod Guest), CC0' },
  { id: 'city', name: 'Şehir (çatı katı)', file: 'assets/polyhaven/homecoming_center_rooftop_1k.hdr', sunPhi: 36.04, sunElev: 68.7, credit: 'Poly Haven “Homecoming Center Rooftop” (Dario Barresi), CC0' },
  { id: 'sea', name: 'Deniz (kıyı)', file: 'assets/polyhaven/white_cliff_top_1k.hdr', sunPhi: 44.82, sunElev: 23, credit: 'Poly Haven “White Cliff Top” (Greg Zaal, Rico Cilliers), CC0' },
  { id: 'garden', name: 'Bahçe', file: 'assets/polyhaven/symmetrical_garden_02_1k.hdr', sunPhi: 36.04, sunElev: 65.9, credit: 'Poly Haven “Symmetrical Garden 02” (Dimitrios Savva, Jarod Guest), CC0' },
];
// Preview card image of an entry: assets/polyhaven/<hdr name>-thumb.jpg, made by `node tools/hdri-thumbs.mjs`.
export const skyThumb = (s) => s.file.replace(/\.hdr$/, '-thumb.jpg');
export const DEFAULT_SKY = 'sky';
export const PHOTO = 'photo'; // the user's own picture: IndexedDB (project photos DB, key PHOTO_KEY)
export const PHOTO_KEY = 'sky-photo';
export const EVENING = ['auto', 'on', 'off'];

// Normalised choice; unknown ids (an HDRI removed later, an import from elsewhere) fall back to the default sky.
export function skyOf(state) {
  const s = state?.sky || {};
  const bg = s.bg === PHOTO || SKIES.some((k) => k.id === s.bg) ? s.bg : DEFAULT_SKY;
  return { bg, turn: Number.isFinite(s.turn) ? ((s.turn % 360) + 360) % 360 : 0, evening: EVENING.includes(s.evening) ? s.evening : 'auto' };
}
// Writes one field; drops fields equal to the default and the whole object when empty, so old saves stay as they were.
export function setSky(state, key, val) {
  const s = { ...(state.sky || {}), [key]: val };
  if (s.bg === DEFAULT_SKY) delete s.bg;
  if (!s.turn) delete s.turn;
  if (s.evening === 'auto') delete s.evening;
  if (Object.keys(s).length) state.sky = s; else delete state.sky;
  return state;
}
// Lamps light up in the evening: always for 'on' (Akşam: sun and sky off too), never for 'off', and for 'auto' once
// the computed sun (state.site) is below the horizon. elevation = null when the fixed default sun is used.
export const isEvening = (evening, elevation) => evening === 'on' || (evening === 'auto' && elevation != null && elevation < 0);

// A photo with a panorama's aspect (≈ 2:1) is used as the equirectangular sky directly; any other photo is laid out
// by photoLayout() on a 2:1 canvas.
export const isPanorama = (w, h) => w / h >= 1.8 && w / h <= 2.2;
// A normal photo spans `span` degrees of the horizon (keeping its aspect, centred on the horizon) and is repeated,
// every other copy mirrored so the seams match, all the way round; above and below it the canvas is filled with
// the photo's top / bottom edge colour. Returns the copies' rectangles on a W × H canvas: [{ x, y, w, h, flip }].
export function photoLayout(pw, ph, W, H, span = 90) {
  const n = Math.max(1, Math.round(360 / span)), w = W / n, h = Math.min(H, (w * ph) / pw), y = (H - h) / 2;
  return Array.from({ length: n }, (_, i) => ({ x: i * w, y, w, h, flip: i % 2 === 1 }));
}
