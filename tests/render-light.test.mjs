import test from 'node:test';
import assert from 'node:assert/strict';
import { LIGHT_PRESETS, renderLight, setRenderLight } from '../src/render-light.js';

test('legacy solar settings are read without changing the save', () => {
  const state = { site: { north: 103, date: '2026-12-10', time: 16.25 } };
  const copy = structuredClone(state);
  const light = renderLight(state);
  assert.equal(light.direction, Math.floor(light.legacySun.azimuth));
  assert.equal(light.elevation, Math.round(light.legacySun.elevation));
  assert.deepEqual(state, copy);
  setRenderLight(state, { exposure: 0.5 });
  assert.equal(renderLight(state).direction, light.direction);
  assert.equal(renderLight(state).legacySun, null);
});

test('legacy evening becomes a dark scene while lamp controls remain independent', () => {
  const state = { sky: { bg: 'sea', evening: 'on' } };
  assert.equal(renderLight(state).legacyNight, true);
  setRenderLight(state, { power: 200, temperature: 'cool' });
  assert.equal(renderLight(state).elevation, -12);
  setRenderLight(state, { elevation: 40 });
  assert.equal(renderLight(state).lamps, 'on');
  assert.equal(renderLight(state).power, 200);
  setRenderLight(state, LIGHT_PRESETS.sun);
  assert.equal(renderLight(state).lamps, 'off');
  assert.equal(renderLight(state).temperature, 'cool');
  assert.equal(state.sky.bg, 'sea');
});

test('invalid imported controls fall back to safe values and finite values are clamped', () => {
  const light = renderLight({ renderLight: { exposure: 10, power: -5, daylight: Infinity, temperature: 'bad', lamps: 'bad' } });
  assert.equal(light.exposure, 2);
  assert.equal(light.power, 25);
  assert.equal(light.daylight, 1);
  assert.equal(light.temperature, 'warm');
  assert.equal(light.lamps, 'auto');
});
