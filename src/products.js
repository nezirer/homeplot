// Product links on items (selection panel) and the shopping list modal (📋 Liste). Logic lives in shoplist.js.
import { PLAN } from './plan.js';
import { isHttpUrl, productInfo, listRows, totals, toCsv, groupByRoom, usedColumns, linkLabel } from './shoplist.js';

let D = null; // deps from app.js: { items(), selected(), catalog, rooms, save, edit(uid), $ }
const money = (n) => new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(n) + ' ₺';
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
  set('#sel-price', it.price, def.price != null ? String(def.price) : '');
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

function renderList() {
  const { $ } = D, rows = listRows(D.items(), D.catalog, D.rooms), groups = groupByRoom(rows), cols = usedColumns(rows), t = totals(rows);
  const table = $('#listTable'), n = rows.reduce((k, r) => k + r.qty, 0), vn = D.variantName?.();
  for (const c of ['brand', 'price', 'link']) table.classList.toggle('no-' + c, !cols[c]); // print hides empty columns
  $('#listTitle').textContent = `${PLAN.name || 'Ev'} · Ürün listesi`;
  $('#listSub').textContent = [vn, new Date().toLocaleDateString('tr-TR')].filter(Boolean).join(' · ');
  $('#listSummary').textContent = rows.length
    ? `${n} ürün, ${groups.filter((g) => g.room !== 'Oda dışı').length} oda · ` + (cols.price ? `Toplam ${money(t.sum)}` + (t.unpriced ? ` (fiyatı girilmemiş ${t.unpriced} ürün hariç)` : '') : `fiyatı girilmemiş ${t.unpriced} ürün`)
    : '';
  const head = el('tr');
  head.append(el('th', 'Ürün'), el('th', 'Ölçü (cm)', { className: 'num' }), el('th', 'Adet', { className: 'num' }), el('th', 'Marka / not', { className: 'c-brand' }), el('th', 'Fiyat', { className: 'num c-price' }), el('th', 'Link', { className: 'c-link' }));
  table.tHead.replaceChildren(head);
  table.querySelectorAll('tbody').forEach((b) => b.remove());
  for (const g of groups) {
    const body = el('tbody');
    const rh = el('tr', null, { className: 'room' });
    const rt = el('th', g.room, { colSpan: 6 });
    rt.append(el('span', `${g.qty} ürün`, { className: 'cnt' }));
    rh.append(rt);
    body.append(rh);
    for (const r of g.rows) {
      const tr = el('tr');
      const price = el('td', r.price == null ? '—' : money(r.price * r.qty), { className: 'num c-price' });
      if (r.price != null && r.qty > 1) price.append(el('small', ` (${r.qty} × ${money(r.price)})`));
      const link = el('td', null, { className: 'c-link' });
      if (isHttpUrl(r.link)) link.append(el('a', linkLabel(r.link) + ' ↗', { href: r.link, target: '_blank', rel: 'noopener noreferrer', className: 'go' }));
      else {
        const b = el('button', 'link ekle', { className: 'lnk-add', title: 'Bu ürünü seç, linkini yaz' });
        b.onclick = () => { $('#listModal').hidden = true; D.edit(r.uids[0]); };
        link.append(b);
      }
      const name = el('td', r.name);
      if (r.color) name.append(el('span', null, { className: 'sw', title: r.color, style: `display:inline-block;width:.8em;height:.8em;margin-left:.4em;border:1px solid #888;border-radius:50%;background:${/^#[0-9a-f]{3,8}$/i.test(r.color) ? r.color : 'none'}` }));
      tr.append(name, el('td', `${r.w} × ${r.d} × ${r.h}`, { className: 'num' }), el('td', r.qty, { className: 'num' }), el('td', r.brand, { className: 'c-brand' }), price, link);
      ['', 'Ölçü (cm)', 'Adet', 'Marka', 'Fiyat', ''].forEach((l, i) => { if (l) tr.cells[i].dataset.l = l; }); // phone: cards with these labels
      body.append(tr);
    }
    if (g.anyPrice) {
      const st = el('tr', null, { className: 'sub' });
      st.append(el('td', `${g.room} ara toplam` + (g.unpriced ? ` (${g.unpriced} üründe fiyat yok)` : ''), { colSpan: 4 }), el('td', money(g.sum), { className: 'num c-price' }), el('td', null, { className: 'c-link' }));
      body.append(st);
    }
    table.tFoot.before(body);
  }
  const sum = el('tr');
  table.tFoot.replaceChildren(sum);
  sum.append(el('td', rows.length ? `Toplam (${n} ürün)` : 'Henüz yerleştirilmiş ürün yok.', { colSpan: 4 }), el('td', cols.price ? money(t.sum) : '', { className: 'num c-price' }), el('td', t.unpriced && cols.price ? `${t.unpriced} üründe fiyat yok` : '', { className: 'c-link' }));
}

export function initProducts(deps) {
  D = deps;
  const { $ } = D;
  bindField('#sel-link', 'link', (s) => ({ ok: isHttpUrl(s), v: s }));
  bindField('#sel-price', 'price', (s) => { const n = Number(s.replace(',', '.')); return { ok: Number.isFinite(n) && n >= 0, v: n }; });
  bindField('#sel-brand', 'brand', (s) => ({ ok: true, v: s }));
  $('#listBtn').onclick = () => { renderList(); $('#listModal').hidden = false; };
  $('#listModal').onclick = (e) => { if (e.target.id === 'listModal' || e.target.classList.contains('x')) $('#listModal').hidden = true; };
  addEventListener('keydown', (e) => { if (e.code === 'Escape') $('#listModal').hidden = true; });
  $('#listPrint').onclick = () => print();
  $('#listCsv').onclick = () => {
    const a = el('a', null, { href: URL.createObjectURL(new Blob([toCsv(listRows(D.items(), D.catalog, D.rooms))], { type: 'text/csv;charset=utf-8' })), download: `urun-listesi-${today()}.csv` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
}
