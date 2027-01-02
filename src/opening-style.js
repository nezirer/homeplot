import { SWING_LIMIT } from './door-geo.js';

// Optional per-opening appearance. Missing fields retain the original Homeplot appearance.
export const DOOR_STYLES = { default: 'Varsayılan', flat: 'Düz', panel: 'Panelli', glazed: 'Camlı', sliding: 'Sürgülü', pocket: 'Cep sürgülü', double: 'Çift kanat', barn: 'Ahır kapısı' };
export const WINDOW_STYLES = { default: 'Varsayılan', fixed: 'Sabit', multi: 'Çok bölmeli', tilt: 'Çift açılımlı', sliding: 'Sürgülü' };
export const COLOURS = { default: 'Varsayılan', white: 'Beyaz', black: 'Siyah', grey: 'Antrasit', wood: 'Ahşap' };
export const GLASS = { clear: 'Şeffaf', frosted: 'Buzlu', tinted: 'Füme' };
export const HANDLES = { default: 'Varsayılan', black: 'Siyah', silver: 'Gümüş', brass: 'Pirinç' };
export const COLOUR_HEX = { white: '#f4f3ef', black: '#202124', grey: '#45484c', wood: '#9a704c' };
export const HINGES = { default: 'Otomatik', start: 'A ucu', end: 'B ucu' };
export const SWINGS = { default: 'Otomatik', left: 'Duvarın sol yüzü', right: 'Duvarın sağ yüzü' };
export const HANDLE_HEX = { black: '#202124', silver: '#c3c6c8', brass: '#bb9651' };
export function validOpeningStyle(style) {
  if (!style || typeof style !== 'object' || Array.isArray(style)) return false;
  const allowed = { sash: { closed: true, open: true, tilt: true }, door: DOOR_STYLES, window: WINDOW_STYLES, colour: COLOURS, frame: COLOURS, glass: GLASS, handle: HANDLES, hinge: HINGES, swing: SWINGS };
  // open: how far a door stands open (degrees for a swinging leaf, percent for a sliding one)
  return Object.entries(style).every(([key, value]) => (key === 'open' ? Number.isFinite(value) && value >= 0 && value <= SWING_LIMIT
    : Object.hasOwn(allowed, key) && typeof value === 'string' && Object.hasOwn(allowed[key], value)));
}

// Reserve space between consecutive openings. Two leaves cannot share a pocket.
// A short return limits travel instead of slicing through a neighbouring opening.
export function pocketLayout(cuts, length, thickness) {
  const reserved = new Map();
  return cuts.map((c, i) => {
    if (!['D', 'E'].includes(c.kind) || c.style?.door !== 'pocket') return null;
    const width = c.e - c.s - 0.1;
    const left = c.s - (cuts[i - 1]?.e ?? 0) - (reserved.get(i) || 0);
    const right = (cuts[i + 1]?.s ?? length) - c.e;
    const side = left >= width || left >= right ? -1 : 1;
    const depth = Math.min(thickness * 0.6, 0.055);
    const travel = Math.max(0, Math.min(width - 0.025, (side < 0 ? left : right) - 0.05));
    const recess = travel > 0 ? travel + 0.01 : 0;
    if (side > 0) reserved.set(i + 1, recess);
    const start = c.s + 0.05 + side * travel;
    return { side, depth, start, end: start + width, recess };
  });
}

// Separate tracks allow the sliding panels to overlap. A tilt-and-turn sash
// pivots about either the bottom rail or the vertical hinge stile.
export function sashLayout(a, b, model, position) {
  if (model === 'sliding') {
    const half = (b - a) / 2, lap = Math.min(0.02, half / 5);
    const slide = position === 'open' ? half - lap : 0;
    return [{ a, b: a + half + lap, track: -1 }, { a: a + half - lap - slide, b: b - slide, track: 1, handle: true }];
  }
  return [{ a, b, track: 0, handle: true, tilt: position === 'tilt', turn: position === 'open' }];
}
