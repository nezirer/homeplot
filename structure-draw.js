// Duvar çiz state for the Yapı tool (structure.js): chain start and closing, outer / inner wall thickness, a typed
// segment length. Pure (no DOM, no three.js), tested in Node (tests/rooms-geo.test.mjs).
// A drawing is { a: last point or null, b: cursor point, start: first point of the chain, n: walls drawn in this
// chain, t: thickness (m), typed: digits typed for the next segment (cm), outline: drawing a new home's outer walls }.
export const OUTER_T = 0.25, INNER_T = 0.1, CLOSE_REACH = 0.3; // m
export const OUTLINE_HINT = 'Dış duvarları çiz: tıkla, tıkla… başlangıca tıklayınca kapanır';
export const pref = { t: null }; // last thickness picked in this tab

// outline = an empty plan: outer walls first (25 cm); otherwise the last pick, inner walls (10 cm) by default.
export const newDrawing = (outline) => ({ a: null, b: null, start: null, n: 0, typed: '', outline: !!outline, t: outline ? OUTER_T : pref.t || INNER_T });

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
export const typedLength = (d) => { const v = parseFloat(d.typed.replace(',', '.')); return v > 0 ? v / 100 : null; }; // m
// End point of a typed segment: `typed` cm from a towards the cursor b (mm rounded), or null.
export function typedPoint(d) {
  const L = typedLength(d), { a, b } = d;
  if (!L || !a || !b) return null;
  const dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy);
  if (n < 0.01) return null;
  const r = (v) => Math.round(v * 1000) / 1000;
  return [r(a[0] + dx / n * L), r(a[1] + dy / n * L)];
}
// Where the preview segment ends: the typed length if any, else the cursor.
export const target = (d) => (d.typed && typedPoint(d)) || d.b;

export function panelHTML(d) {
  const what = d.outline && d.n < 2 && !d.typed ? OUTLINE_HINT
    : !d.a ? (d.inner ? 'İç duvarları çiz: başlangıç noktasına tıkla' : 'Başlangıç noktasına tıkla')
    : d.n >= 2 ? 'Sonraki noktaya tıkla · başlangıca tıkla = kapat' : 'Bitiş noktasına tıkla';
  const len = d.typed ? ` · <b>${d.typed} cm</b> Enter` : d.a ? ' · uzunluk yaz + Enter (cm)' : '';
  const tb = (t, name) => `<button type="button" data-t="${t}" class="${Math.abs(d.t - t) < 1e-9 ? 'on' : ''}" aria-pressed="${Math.abs(d.t - t) < 1e-9}">${name} ${Math.round(t * 100)} cm</button>`;
  return `<span>${what}${len} · Alt = serbest açı · Esc = bitir</span><span class="br"></span>${tb(OUTER_T, 'Dış duvar')}${tb(INNER_T, 'İç duvar')}<button type="button" data-a="stop">Bitir</button>`;
}
