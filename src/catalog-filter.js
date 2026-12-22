// Pure helpers for the start screen catalog (catalog-studio.js): search, grouping and batch model requests; tested in Node.
import { parseSize } from './reqparse.js';

export const CATS = ['Salon', 'Hol', 'Yatak odası', 'Mutfak', 'Banyo']; // = models/meta.mjs CATS
export const normalize = (text) => String(text ?? '').toLocaleLowerCase('tr').normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ı', 'i');
export const matchesSearch = (d, q) => normalize([d.name, d.cat, d.brand].join(' ')).includes(q); // q: normalized
export const compare = (a, b) => a.localeCompare(b, 'tr', { numeric: true });

// [start, end) of the first match of query in text, in text's own characters (normalize may change lengths), or null.
export function matchRange(text, query) {
  const q = normalize(query.trim());
  if (!q) return null;
  const chars = [...String(text)], ends = [];
  let flat = '';
  for (const c of chars) { flat += normalize(c); ends.push(flat.length); }
  const at = flat.indexOf(q);
  if (at < 0) return null;
  const start = ends.findIndex((e) => e > at), end = ends.findIndex((e) => e >= at + q.length);
  const off = (i) => chars.slice(0, i).join('').length;
  return [off(start), off(end + 1)];
}

// Models matching the filters, grouped by category ([[cat, [[id, model]…]]…], both sorted).
export function groupModels(entries, { query = '', cat = '', source = '', sourceOf }) {
  const q = normalize(query.trim());
  const groups = new Map();
  for (const [id, d] of entries) {
    if (cat && d.cat !== cat) continue;
    if (source && sourceOf(d) !== source) continue;
    if (q && !matchesSearch(d, q)) continue;
    if (!groups.has(d.cat)) groups.set(d.cat, []);
    groups.get(d.cat).push([id, d]);
  }
  for (const list of groups.values()) list.sort(([, a], [, b]) => compare(a.name, b.name));
  return [...groups].sort(([a], [b]) => compare(a, b));
}

// One batch card → the request shape requestInput() takes: { name, text, w?, d?, h? } (cm). Empty size fields fall back
// to a size written in the name or the details ("Kitaplık 80 × 30 × 190").
export function batchRequest({ name, cat, details, w, d, h }) {
  name = String(name ?? '').trim();
  details = String(details ?? '').trim();
  const typed = { w: +w || null, d: +d || null, h: +h || null }, found = parseSize(`${name}\n${details}`);
  const r = { name, text: details };
  if (cat) r.category = cat;
  for (const k of ['w', 'd', 'h']) { const v = typed[k] || found[k]; if (v > 0) r[k] = v; }
  return r;
}
