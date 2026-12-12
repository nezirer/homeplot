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
  const allowed = { door: DOOR_STYLES, window: WINDOW_STYLES, colour: COLOURS, frame: COLOURS, glass: GLASS, handle: HANDLES, hinge: HINGES, swing: SWINGS };
  return Object.entries(style).every(([key, value]) => Object.hasOwn(allowed, key) && typeof value === 'string' && Object.hasOwn(allowed[key], value));
}
