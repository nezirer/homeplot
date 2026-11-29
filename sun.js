// Solar position (NOAA spreadsheet formulas, ~0.1° for 1800–2100). Pure maths, no three, tested in Node.
// date 'YYYY-MM-DD', time = local clock hours (13.5 = 13:30), tz = UTC offset in hours, lat/lon in degrees (E +).
// Returns { azimuth: degrees clockwise from north, elevation: degrees above the horizon (no refraction) }.
export const ISTANBUL = { lat: 41.01, lon: 28.98, tz: 3 };
const R = Math.PI / 180, sin = (d) => Math.sin(d * R), cos = (d) => Math.cos(d * R);

export function sunPosition(date, time, { lat, lon, tz } = ISTANBUL) {
  const [y, m, d] = date.split('-').map(Number);
  const jd = Date.UTC(y, m - 1, d) / 864e5 + 2440587.5 + (time - tz) / 24;
  const T = (jd - 2451545) / 36525;
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T)) + sin(2 * M) * (0.019993 - 0.000101 * T) + sin(3 * M) * 0.000289;
  const om = 125.04 - 1934.136 * T;
  const lambda = L0 + C - 0.00569 - 0.00478 * sin(om);
  const eps = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * cos(om);
  const decl = Math.asin(sin(eps) * sin(lambda)) / R;
  const v = Math.tan((eps / 2) * R) ** 2;
  const eot = 4 / R * (v * sin(2 * L0) - 2 * e * sin(M) + 4 * e * v * sin(M) * cos(2 * L0) - 0.5 * v * v * sin(4 * L0) - 1.25 * e * e * sin(2 * M));
  const tst = (((time * 60 + eot + 4 * lon - 60 * tz) % 1440) + 1440) % 1440; // true solar time, minutes
  const ha = tst / 4 - 180; // hour angle: 0 at solar noon, + in the afternoon
  const cz = Math.min(1, Math.max(-1, sin(lat) * sin(decl) + cos(lat) * cos(decl) * cos(ha)));
  const zen = Math.acos(cz) / R;
  const ca = Math.min(1, Math.max(-1, (sin(lat) * cz - sin(decl)) / (cos(lat) * sin(zen) || 1e-9)));
  const a = Math.acos(ca) / R;
  return { azimuth: ha > 0 ? (a + 180) % 360 : (540 - a) % 360, elevation: 90 - zen };
}

// Unit vector towards the sun in three.js coords (x, up, -planY). north = compass direction of north in plan
// coordinates, degrees clockwise from plan +y (0 = north is plan +y, i.e. up on the plan).
export function sunVector({ azimuth, elevation }, north = 0) {
  const a = north + azimuth, ce = cos(elevation);
  return [ce * sin(a), sin(elevation), -ce * cos(a)];
}
