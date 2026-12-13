// Product links on items (selection panel) and the shopping list modal (📋 Liste). Logic lives in shoplist.js.
import { PLAN } from './plan.js';
import { downloadBlob } from './project-backup.js';
import { isHttpUrl, productInfo, listRows, totals, toCsv, groupByRoom, usedColumns, linkLabel, parsePrice } from './shoplist.js';

let D = null; // deps from app.js: { items(), selected(), catalog, rooms, save, $, variantName() }
const num = (n) => new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(n);
const money = (n) => num(n) + ' ₺';
// Parsers of the product fields (selection panel and list): '' = undefined = back to the catalog value.
const PARSE = {
  link: (s) => ({ ok: isHttpUrl(s), v: s }),
  price: (s) => { const v = parsePrice(s); return { ok: v !== null, v }; },
  brand: (s) => ({ ok: true, v: s }),
};
const today = () => new Date().toLocaleDateString('sv'); // local YYYY-MM-DD
function el(tag, text, attrs = {}) {
  const e = Object.assign(document.createElement(tag), attrs);
  if (text != null) e.textContent = text;
  return e;
}
const goLink = (href) => el('a', 'Ürüne git ↗', { href, target: '_blank', rel: 'noopener noreferrer', className: 'go' });

// Fill the product fields for the selected item; placeholders show the catalog defaults it falls back to.
export function renderProductFields(it) {
  if (!D || !it) return;
  const { $ } = D, def = D.catalog[it.type] || {}, info = productInfo(it, def);
  const set = (id, v, ph) => { const i = $(id); i.value = v ?? ''; i.placeholder = ph ?? ''; i.classList.remove('bad'); };
  set('#sel-link', it.link, def.link || 'https://…');
  set('#sel-price', it.price != null ? num(it.price) : '', def.price != null ? num(def.price) : '');
  set('#sel-brand', it.brand, def.brand || '');
  const go = $('#sel-go'), ok = isHttpUrl(info.link || '');
  go.hidden = !ok; if (ok) go.href = info.link;
}

// Store a field on the selected item: '' removes it (falls back to the catalog), invalid input turns the field red.
function bindField(id, key, parse) {
  const input = D.$(id);
  const read = () => { if (input.validity.badInput) return { ok: false }; const s = input.value.trim(); return s === '' ? { ok: true, v: undefined } : parse(s); };
  input.oninput = () => input.classList.toggle('bad', !read().ok);
  input.onchange = () => {
    const it = D.selected(), r = read();
    if (!it || !r.ok) return;
    if (r.v === undefined) delete it[key]; else it[key] = r.v;
    D.save(); renderProductFields(it);
  };
}

// Write one product field on every item of a list row; '' clears it. Returns false (field turns red) for invalid input.
function setField(uids, key, raw) {
  const s = raw.trim(), r = s === '' ? { ok: true, v: undefined } : PARSE[key](s);
  if (!r.ok) return false;
  const ids = new Set(uids);
  for (const it of D.items()) if (ids.has(it.uid)) { if (r.v === undefined) delete it[key]; else it[key] = r.v; }
  D.save();
  const sel = D.selected(); if (sel && ids.has(sel.uid)) renderProductFields(sel);
  return true;
}

function renderList() {
  const { $ } = D, rows = listRows(D.items(), D.catalog, D.rooms), groups = groupByRoom(rows), cols = usedColumns(rows), t = totals(rows);
  const table = $('#listTable'), n = rows.reduce((k, r) => k + r.qty, 0), vn = D.variantName?.();
  // keep the focused field across the re-render (rows regroup when a price makes two rows equal)
  const fa = document.activeElement, keep = table.contains(fa) && fa.dataset.k ? { k: fa.dataset.k, uid: fa.dataset.uid } : null;
  for (const c of ['brand', 'price', 'link']) table.classList.toggle('no-' + c, !cols[c]); // print hides empty columns
  $('#listTitle').textContent = `${PLAN.name || 'Ev'} · Ürün listesi`;
  $('#listSub').textContent = [vn, new Date().toLocaleDateString('tr-TR')].filter(Boolean).join(' · ');
  const rooms = groups.filter((g) => g.room !== 'Oda dışı').length;
  $('#listSummary').textContent = rows.length
    ? `${n} ürün · ${rooms} oda` + (cols.price ? ` · Toplam ${money(t.sum)}` + (t.unpriced ? ` (${t.unpriced} ürünün fiyatı yok)` : '') : '')
    : '';
  const head = el('tr');
  head.append(el('th', '', { className: 'c-chk', ariaLabel: 'Alındı' }), el('th', 'Ürün'), el('th', 'Ölçü (cm)', { className: 'num' }), el('th', 'Adet', { className: 'num' }),
    el('th', 'Marka / not', { className: 'c-brand' }), el('th', 'Birim fiyat (₺)', { className: 'num c-price' }), el('th', 'Tutar', { className: 'num c-price' }), el('th', 'Link', { className: 'c-link' }));
  table.tHead.replaceChildren(head);
  table.querySelectorAll('tbody').forEach((b) => b.remove());
  const field = (r, k, value, attrs) => {
    const i = el('input', null, { value: value ?? '', autocomplete: 'off', spellcheck: false, ...attrs });
    i.dataset.k = k; i.dataset.uid = r.uids[0];
    i.oninput = () => i.classList.remove('bad');
    i.onchange = () => { if (setField(r.uids, k, i.value)) setTimeout(renderList); else i.classList.add('bad'); };
    i.onkeydown = (e) => { if (e.key === 'Enter') i.blur(); };
    return i;
  };
  for (const g of groups) {
    const body = el('tbody');
    const rh = el('tr', null, { className: 'room' });
    const rt = el('th', g.room, { colSpan: 8 });
    rt.append(el('span', `${g.qty} ürün` + (g.anyPrice ? ` · ${money(g.sum)}` : ''), { className: 'cnt' }));
    rh.append(rt);
    body.append(rh);
    for (const r of g.rows) {
      const tr = el('tr');
      const name = el('td', r.name);
      if (r.color) name.append(el('span', null, { className: 'sw', title: r.color, style: `background:${/^#[0-9a-f]{3,8}$/i.test(r.color) ? r.color : 'none'}` }));
      const brand = el('td', null, { className: 'c-brand' });
      brand.append(field(r, 'brand', r.brand, { placeholder: 'marka, model…', ariaLabel: `${r.name} marka / not` }), el('span', r.brand, { className: 'pv' }));
      const unit = el('td', null, { className: 'num c-price' });
      unit.append(field(r, 'price', r.price == null ? '' : num(r.price), { inputMode: 'decimal', placeholder: '—', ariaLabel: `${r.name} birim fiyat (₺)` }), el('span', r.price == null ? '' : num(r.price), { className: 'pv' }));
      const total = el('td', r.price == null ? '' : money(r.price * r.qty), { className: 'num c-price' });
      const link = el('td', null, { className: 'c-link' });
      const ok = isHttpUrl(r.link);
      const li = field(r, 'link', r.link, { type: 'url', inputMode: 'url', placeholder: 'https://…', ariaLabel: `${r.name} ürün linki` });
      const lk = el('div', null, { className: 'lk' });
      link.append(lk); lk.append(li);
      if (ok) lk.append(el('a', '↗', { href: r.link, target: '_blank', rel: 'noopener noreferrer', className: 'go', title: 'Ürüne git', ariaLabel: 'Ürüne git' }), el('span', linkLabel(r.link), { className: 'pv' }));
      tr.append(el('td', '', { className: 'c-chk' }), name, el('td', `${r.w} × ${r.d} × ${r.h}`, { className: 'num' }), el('td', r.qty, { className: 'num' }), brand, unit, total, link);
      ['', '', 'Ölçü (cm)', 'Adet', 'Marka', 'Birim fiyat', 'Tutar', 'Link'].forEach((l, i) => { if (l) tr.cells[i].dataset.l = l; }); // phone: cards with these labels
      body.append(tr);
    }
    table.tFoot.before(body);
  }
  const sum = el('tr');
  table.tFoot.replaceChildren(sum);
  sum.append(el('td', rows.length ? `Toplam (${n} ürün)` : 'Henüz yerleştirilmiş ürün yok.', { colSpan: 6 }), el('td', cols.price ? money(t.sum) : '', { className: 'num c-price' }),
    el('td', t.unpriced && cols.price ? `${t.unpriced} ürünün fiyatı yok` : '', { className: 'c-link unp' }));
  if (keep) {
    const f = [...table.querySelectorAll('input')].find((i) => i.dataset.k === keep.k && rows.find((r) => r.uids.includes(keep.uid))?.uids[0] === i.dataset.uid);
    f?.focus();
  }
}

export function initProducts(deps) {
  D = deps;
  const { $ } = D;
  bindField('#sel-link', 'link', PARSE.link);
  bindField('#sel-price', 'price', PARSE.price);
  bindField('#sel-brand', 'brand', PARSE.brand);
  $('#listBtn').onclick = () => { renderList(); $('#listModal').hidden = false; };
  $('#listModal').onclick = (e) => { if (e.target.id === 'listModal' || e.target.classList.contains('x')) $('#listModal').hidden = true; };
  addEventListener('keydown', (e) => { if (e.code === 'Escape') $('#listModal').hidden = true; });
  $('#listPrint').onclick = () => { // the title becomes the PDF's file name and the browser's page header
    const t = document.title; document.title = `${PLAN.name || 'Ev'} - Ürün listesi`;
    renderList(); print(); document.title = t;
  };
  $('#listCsv').onclick = () => {
    downloadBlob(`urun-listesi-${today()}.csv`, new Blob([toCsv(listRows(D.items(), D.catalog, D.rooms))], { type: 'text/csv;charset=utf-8' }));
  };
}
