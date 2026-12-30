// Product info and the shopping list: pure logic (no three, no DOM) so Node tests can load it.
import { roomAt as planRoomAt } from './measure-geo.js';

export const isHttpUrl = (s) => { try { return /^https?:$/.test(new URL(s).protocol); } catch { return false; } };

// Item x/z are three.js coords; plan y = -z.
export const roomAt = (rooms, x, z) => planRoomAt(rooms, x, -z) ?? 'Oda dışı';

// The item's own value wins, else its catalog entry's.
export const productInfo = (it, def = {}) => ({ link: it.link ?? def.link, price: it.price ?? def.price, brand: it.brand ?? def.brand });

// One row per group of identical items in the same room (type, size, colour, link, price, brand), sorted by room then name.
export function listRows(items, catalog, rooms) {
  const groups = new Map();
  for (const it of items) {
    const def = catalog[it.type];
    if (!def) continue;
    const cm = (k) => Math.round((it[k] ?? def[k]) * 100);
    const { link = '', price, brand = '' } = productInfo(it, def);
    const row = { room: roomAt(rooms, it.x, it.z), name: def.name, w: cm('w'), d: cm('d'), h: cm('h'), brand, color: it.color ?? def.color ?? '', price: Number.isFinite(price) ? price : null, link };
    const key = JSON.stringify([row.room, it.type, row.w, row.d, row.h, row.color, row.link, row.price, row.brand]);
    const g = groups.get(key);
    if (g) { g.qty++; g.uids.push(it.uid); } else groups.set(key, { ...row, qty: 1, uids: [it.uid] });
  }
  return [...groups.values()].sort((a, b) => a.room.localeCompare(b.room, 'tr') || a.name.localeCompare(b.name, 'tr'));
}

export function totals(rows) {
  let sum = 0, unpriced = 0;
  for (const r of rows) r.price == null ? (unpriced += r.qty) : (sum += r.price * r.qty);
  return { sum: Math.round(sum * 100) / 100, unpriced };
}

// Rows are already sorted by room: split into one group per room with its count, subtotal and unpriced count.
export function groupByRoom(rows) {
  const groups = [];
  for (const r of rows) {
    let g = groups[groups.length - 1];
    if (!g || g.room !== r.room) groups.push(g = { room: r.room, rows: [] });
    g.rows.push(r);
  }
  return groups.map((g) => ({ ...g, qty: g.rows.reduce((n, r) => n + r.qty, 0), ...totals(g.rows), anyPrice: g.rows.some((r) => r.price != null) }));
}

// Which optional columns have a value in any row (the printout drops the empty ones).
// The data-uid of the row that now holds an item (a string, as dataset gives it), or undefined.
export const rowKey = (rows, uid) => rows.find((r) => r.uids.includes(Number(uid)))?.uids[0].toString();
export const usedColumns = (rows) => ({ brand: rows.some((r) => r.brand), price: rows.some((r) => r.price != null), link: rows.some((r) => isHttpUrl(r.link)) });

// A typed price: "12500", "12.500", "12.500,50", "1250,5", "₺ 3 400" (Turkish thousands dot, decimal comma).
// '' = no price (undefined); anything else that is not a number >= 0 = null (invalid).
export function parsePrice(s) {
  let t = String(s).replace(/[\s₺]|TL/gi, '');
  if (t === '') return undefined;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
  return Number.isFinite(n) ? n : null;
}

// Short link text: the host without "www.".
export const linkLabel = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

const cell = (v) => { const s = v == null ? '' : String(v); return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
// UTF-8 BOM + ';' so Turkish Excel opens it as columns; prices as numbers with a decimal comma.
const num = (n) => (n == null ? null : String(n).replace('.', ','));
export function toCsv(rows) {
  const head = ['Oda', 'Ürün', 'Ölçü (cm)', 'Renk', 'Adet', 'Marka / not', 'Birim fiyat (₺)', 'Tutar (₺)', 'Link'];
  const lines = rows.map((r) => [r.room, r.name, `${r.w} × ${r.d} × ${r.h}`, r.color, r.qty, r.brand, num(r.price), r.price == null ? null : num(Math.round(r.price * r.qty * 100) / 100), r.link]);
  return '﻿' + [head, ...lines].map((l) => l.map(cell).join(';')).join('\r\n') + '\r\n';
}
