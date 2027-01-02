// Render lighting choices are per design variant. Existing daylight and evening choices remain readable.
import { ISTANBUL, sunPosition } from './sun.js';
import { EVENING, skyOf } from './skies.js';

export const LIGHT_PRESETS = {
  soft: { direction: 135, elevation: 43, daylight: 0.65, lamps: 'off', exposure: 0.35, trim: 0 },
  sun: { direction: 135, elevation: 48, daylight: 1, lamps: 'off', exposure: 0, trim: 0 },
  sunset: { direction: 250, elevation: 9, daylight: 1, lamps: 'on', exposure: 0.25, trim: 0 },
  night: { direction: 250, elevation: -12, daylight: 1, lamps: 'on', exposure: 0.5, trim: 0 },
};

const clamp = (value, min, max, fallback) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

export function renderLight(state) {
  const light = state.renderLight || {};
  const site = !state.renderLight && state.site ? state.site : null;
  const sun = site ? sunPosition(site.date, site.time, ISTANBUL) : null;
  const direction = sun ? ((sun.azimuth + site.north) % 360 + 360) % 360 : 130;
  return {
    direction: clamp(light.direction, 0, 359, Math.floor(direction)),
    elevation: clamp(light.elevation, -18, 90, sun ? Math.max(-18, Math.round(sun.elevation)) : 61),
    daylight: clamp(light.daylight, 0, 2, 1),
    lamps: EVENING.includes(light.lamps) ? light.lamps : skyOf(state).evening,
    power: clamp(light.power, 25, 300, 100),
    temperature: ['warm', 'neutral', 'cool'].includes(light.temperature) ? light.temperature : 'warm',
    exposure: clamp(light.exposure, -2, 2, 0), // night scenes; daylight is metered (exposure.js)
    trim: clamp(light.trim, -2, 2, 0), // the studio's Pozlama slider, on top of both
    legacySun: sun && { azimuth: direction, elevation: sun.elevation },
    legacyNight: !state.renderLight && state.sky?.evening === 'on',
  };
}

export function setRenderLight(state, changes) {
  const { legacySun, legacyNight, ...light } = renderLight(state);
  if (legacyNight) light.elevation = -12;
  state.renderLight = { ...light, ...changes };
}
