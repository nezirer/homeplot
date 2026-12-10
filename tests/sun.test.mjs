import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sunPosition, sunVector, ISTANBUL } from '../src/sun.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} ±${tol}`);
const day = (date) => { // sample every minute: [{ t, azimuth, elevation }]
  const out = [];
  for (let m = 0; m < 1440; m++) out.push({ t: m / 60, ...sunPosition(date, m / 60) });
  return out;
};

test('March equinox: noon elevation ≈ 90° − latitude, due south', () => {
  const top = day('2026-03-20').reduce((a, b) => (b.elevation > a.elevation ? b : a));
  near(top.elevation, 90 - ISTANBUL.lat, 0.6, 'elevation');
  near(top.azimuth, 180, 1, 'azimuth');
  near(top.t, 12 + 3 - ISTANBUL.lon / 15 + 0.12, 0.15, 'solar noon (UTC+3, +7 min equation of time)'); // ≈ 13:10
});

test('June solstice: noon elevation ≈ 90° − lat + 23.44°', () => {
  const top = day('2026-06-21').reduce((a, b) => (b.elevation > a.elevation ? b : a));
  near(top.elevation, 90 - ISTANBUL.lat + 23.44, 0.3, 'elevation');
});

test('equinox sunrise is roughly east, sunset roughly west', () => {
  const d = day('2026-03-20');
  const rise = d.find((p, i) => i && d[i - 1].elevation < 0 && p.elevation >= 0);
  const set = d.find((p, i) => i && d[i - 1].elevation >= 0 && p.elevation < 0);
  near(rise.azimuth, 90, 2, 'sunrise azimuth');
  near(set.azimuth, 270, 2, 'sunset azimuth');
  near(rise.t, 7.1, 0.3, 'sunrise time'); // İstanbul ≈ 07:09 on 20 March
});

test('night is below the horizon', () => {
  assert.ok(sunPosition('2026-12-21', 1).elevation < -30);
});

test('sunVector: north offset rotates the plan direction', () => {
  const [x, y, z] = sunVector({ azimuth: 180, elevation: 0 }); // south with north = plan +y → plan −y → three +z
  near(x, 0, 1e-9, 'x'); near(y, 0, 1e-9, 'y'); near(z, 1, 1e-9, 'z');
  const [x2] = sunVector({ azimuth: 0, elevation: 0 }, 90); // north points to plan +x
  near(x2, 1, 1e-9, 'x');
});
