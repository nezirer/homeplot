// Duvar çiz state for the Yapı tool (structure.js): chain start and closing, outer / inner wall thickness, a typed
// segment length. Pure (no DOM, no three.js), tested in Node (tests/rooms-geo.test.mjs).
// A drawing is { a: last point or null, b: cursor point, start: first point of the chain, n: walls drawn in this
// chain, t: thickness (m), typed: digits typed for the next segment (cm), outline: drawing a new home's outer walls }.
export const OUTER_T = 0.25, INNER_T = 0.1, CLOSE_REACH = 0.3; // m
export const OUTLINE_HINT = 'Dış duvar için ilk köşeyi seç. Planı kapatmak için ilk köşeye dön.';
export const pref = { t: null }; // last thickness picked in this tab

// outline = an empty plan: outer walls first (25 cm); otherwise the last pick, inner walls (10 cm) by default.
export const newDrawing = (outline) => ({ a: null, b: null, start: null, n: 0, typed: '', angle: null, outline: !!outline, t: outline ? OUTER_T : pref.t || INNER_T });

// The chain can close: at least two walls drawn and the point within reach of its start.
export const nearStart = (d, [x, y]) => !!(d?.a && d.start && d.n >= 2 && Math.hypot(x - d.start[0], y - d.start[1]) < CLOSE_REACH);
export const closes = (d, [x, y]) => !!(d.start && d.n >= 2 && Math.hypot(x - d.start[0], y - d.start[1]) < 1e-6);
// After a closed chain: a new chain; after the outline, inner walls.
export function afterClose(d) {
  if (d.outline) pref.t = INNER_T;
  return { ...newDrawing(false), t: d.outline ? INNER_T : d.t, inner: d.outline || d.inner };
}

// A key while a segment is being drawn: digits / , . build the length, Backspace edits, Enter = 'go', Escape clears.
// Returns 'edit', 'go' or null (key not used).
export function typeKey(d, key) {
  if (/^[0-9]$/.test(key) || ((key === '.' || key === ',') && !/[.,]/.test(d.typed))) { if (d.typed.length < 7) d.typed += key; return 'edit'; }
  if (!d.typed) return null;
  if (key === 'Backspace') { d.typed = d.typed.slice(0, -1); return 'edit'; }
  if (key === 'Escape') { d.typed = ''; return 'edit'; }
  if (key === 'Enter') return 'go';
  return null;
}
export const validLengthInput = (value) => /^\d{0,6}([.,]\d{0,2})?$/.test(value);
export const typedLength = (d) => { const v = parseFloat(d.typed.replace(',', '.')); return v > 0 ? v / 100 : null; }; // m
// End point of a typed segment: `typed` cm from a towards the cursor b (mm rounded), or null.
export function typedPoint(d) {
  const L = typedLength(d), { a, b } = d;
  if (!L || !a || !b) return null;
  let dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy);
  if (d.angle != null && Number.isFinite(d.angle)) { const r = d.angle * Math.PI / 180; dx = Math.cos(r); dy = Math.sin(r); n = 1; }
  if (n < 0.01) return null;
  const r = (v) => Math.round(v * 1000) / 1000;
  return [r(a[0] + dx / n * L), r(a[1] + dy / n * L)];
}
// Where the preview segment ends: the typed length if any, else the cursor.
export function target(d) {
  if (!d.typed && d.b && nearStart(d, d.b)) return d.start;
  if (d.typed && typedPoint(d)) return typedPoint(d);
  if (d.angle == null || !d.a || !d.b) return d.b;
  const len = Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]), r = d.angle * Math.PI / 180;
  return [d.a[0] + len * Math.cos(r), d.a[1] + len * Math.sin(r)];
}

export function lengthText(d) {
  const b = target(d), live = d.a && b ? Math.hypot(b[0] - d.a[0], b[1] - d.a[1]) : null;
  return d.typed ? `${d.typed} cm` : live == null ? '— cm' : `${(live * 100).toFixed(0)} cm`;
}
export function panelHTML(d) {
  const tb = (t, name) => `<button type="button" data-t="${t}" class="${Math.abs(d.t - t) < 1e-9 ? 'on' : ''}" aria-pressed="${Math.abs(d.t - t) < 1e-9}">${name} ${Math.round(t * 100)} cm</button>`;
  return `<span class="draw-types" role="group" aria-label="Duvar türü">${tb(OUTER_T, 'Dış')}${tb(INNER_T, 'İç')}</span><span data-a="length" aria-label="Anlık duvar uzunluğu">${lengthText(d)}</span><button type="button" data-a="stop">Bitir <kbd>Esc</kbd></button><label>Uzunluk <input inputmode="decimal" enterkeyhint="done" data-a="lengthInput" aria-label="Duvar uzunluğu (cm)" ${d.a ? '' : 'disabled'}> cm</label><label title="Sağa 0°, yukarı 90°">Açı <input type="number" data-a="angle" value="${d.angle ?? ''}" placeholder="serbest" step="any">°</label><button type="button" data-a="apply" ${d.a && typedLength(d) ? '' : 'disabled'}>Uygula</button>`;
}
