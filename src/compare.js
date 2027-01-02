// The Karşılaştır overlay: two designs of the home side by side or behind a before/after divider, explored together
// (compare-view.js), with the list of differences (compare-diff.js). It only reads designs; "Bunu kullan" switches.
// api = { host (app.js compareHost), switchTo(id), copy(), flash(msg) }
import { PLAN } from './plan.js';
import { downloadBlob } from './project-backup.js';
import { slug } from './projects.js';
import { modal } from './dialogs.js';
import { compareView, freeScene } from './compare-view.js';
import { diffDesigns, money, signedMoney } from './compare-diff.js';

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const ROLE = ['Öncesi', 'Sonrası'];
const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); // let "hazırlanıyor" paint

export function initCompare(store, api) {
  const { host, flash } = api;
  const ov = document.getElementById('cmp'), $ = (s) => ov.querySelector(s), $$ = (s) => [...ov.querySelectorAll(s)];
  const stage = $('.cmp-stage'), msg = $('.cmp-msg'), list = $('#cmpDiff'), listBtn = $('#cmpList'), grip = $('.cmp-grip');
  const panes = $$('.cmp-pane').map((e) => ({ el: e, canvas: e.querySelector('canvas') }));
  const selects = $$('.cmp-name select'), uses = $$('.cmp-name .use');
  const coarse = matchMedia('(pointer: coarse)');
  let view = null, ids = [], layout = 'slide', pos = 0.5, mode = 2, diff = null, current = null, token = 0, ready = false;
  const nameOf = (id) => store.index().list.find((v) => v.id === id)?.name ?? '?';

  const say = (text, ...kids) => { msg.replaceChildren(...(text ? [el('p', { textContent: text }), ...kids] : [])); msg.hidden = !text; };
  const setReady = (on) => { ready = on; for (const b of ['#cmpSave', '#cmpFit']) $(b).disabled = !on; };

  function setPos(p) {
    pos = Math.min(1, Math.max(0, p));
    stage.style.setProperty('--cmp-pos', pos * 100 + '%');
    grip.setAttribute('aria-valuenow', Math.round(pos * 100));
  }
  function sync() {
    stage.classList.toggle('slide', layout === 'slide');
    $$('#cmpLayout button').forEach((b) => { b.classList.toggle('on', b.dataset.m === layout); b.setAttribute('aria-pressed', b.dataset.m === layout); });
    $$('#cmpView button').forEach((b) => { b.classList.toggle('on', +b.dataset.v === mode); b.setAttribute('aria-pressed', +b.dataset.v === mode); });
    ids.forEach((id, i) => {
      const active = id === store.active();
      selects[i].value = id;
      uses[i].textContent = active ? '✓ Kullanılan' : 'Bunu kullan';
      uses[i].disabled = active;
      uses[i].setAttribute('aria-label', active ? `${nameOf(id)}: şu an kullanılan tasarım` : `${nameOf(id)} tasarımını kullan`);
      panes[i].canvas.setAttribute('aria-label', `${ROLE[i]}: ${nameOf(id)}`);
    });
    if (ids.length) grip.setAttribute('aria-label', `${nameOf(ids[0])} ve ${nameOf(ids[1])} arasındaki ayırıcı`);
    $('.cmp-walk').hidden = !(mode === 3 && coarse.matches && ids.length);
    const drag = coarse.matches
      ? { 1: 'Parmakla kaydır · iki parmakla yakınlaş', 2: 'Parmakla döndür · iki parmakla yakınlaş ve kaydır', 3: 'Parmakla sürükle: bak · oklarla yürü' }
      : { 1: 'Sürükle: kaydır · tekerlek: yakınlaş · 0: tüm ev', 2: 'Sürükle: döndür · sağ sürükle: kaydır · tekerlek: yakınlaş · 0: tüm ev', 3: 'Sürükle: bak · WASD: yürü · Q/E: dön · 0: başa dön' };
    $('.cmp-hint').textContent = ids.length ? (layout === 'slide' ? 'Ortadaki tutamaç: ayırıcı · ' : '') + drag[mode] : '';
  }

  // ---------- the list of differences ----------
  const swatch = (f) => f.color ? el('i', { className: 'sw', title: f.color, style: `background:${f.color}` }) : el('span', { textContent: f.text });
  function row(r) {
    const head = el('span', { className: 'h' }, el('b', { textContent: r.title }), ...(r.price ? [el('em', { textContent: signedMoney(r.price) })] : []));
    const sub = el('span', { className: 'd' }, ...(r.detail ? [el('span', { textContent: r.detail })] : []));
    const pair = r.finishes || (r.colors && r.colors.map((color) => ({ color })));
    if (pair) sub.append(el('span', { className: 'fin' }, swatch(pair[0]), el('span', { textContent: '→', ariaLabel: 'yerine' }), swatch(pair[1])));
    if (!r.a.length && !r.b.length) return el('div', { className: 'diff ' + r.status }, head, sub);
    const b = el('button', { type: 'button', className: 'diff ' + r.status }, head, sub);
    b.setAttribute('aria-pressed', 'false');
    b.onclick = () => {
      current = current === r ? null : r;
      list.querySelectorAll('button.diff').forEach((x) => x.setAttribute('aria-pressed', String(x === b && current === r)));
      view.focus(current);
    };
    return b;
  }
  function renderList() {
    current = null;
    listBtn.textContent = diff ? `Farklar (${diff.rows.length})` : 'Farklar';
    const out = [];
    if (diff) {
      const { cost, rows } = diff;
      if (cost.any) {
        const line = (i, sum, unpriced) => el('p', {}, el('span', { textContent: nameOf(ids[i]) }), el('b', { textContent: money(sum) }),
          ...(unpriced ? [el('small', { textContent: `${unpriced} ürünün fiyatı yok` })] : []));
        out.push(el('div', { className: 'cost' }, el('h3', { textContent: 'Ürün tutarı' }), line(0, cost.a, cost.unpricedA), line(1, cost.b, cost.unpricedB),
          el('p', { className: 'delta' }, el('span', { textContent: 'Fark' }), el('b', { textContent: cost.delta ? signedMoney(cost.delta) : 'yok' }))));
      }
      out.push(el('h3', { textContent: rows.length ? `${ROLE[0]}ne göre değişenler` : 'Fark yok' }));
      if (!rows.length) out.push(el('p', { className: 'none', textContent: 'İki tasarımın eşyaları, duvar boyaları, zeminleri ve ışığı aynı.' }));
      let room = null;
      for (const r of rows) {
        if (r.room !== room) out.push(el('h4', { textContent: (room = r.room) }));
        out.push(row(r));
      }
    }
    list.replaceChildren(...out);
    view?.focus(null);
  }
  const showList = (on) => { list.hidden = !on; listBtn.setAttribute('aria-expanded', String(on)); listBtn.classList.toggle('on', on); };

  // ---------- loading ----------
  function compute(sides) {
    try { diff = diffDesigns(sides[0].state, sides[1].state, host); } catch (err) { console.error(err); diff = null; }
    renderList();
    if (!diff) list.replaceChildren(el('p', { className: 'none', textContent: 'Farklar çıkarılamadı.' }));
  }
  let shown = null; // the sides on screen
  async function load() {
    const my = ++token;
    setReady(false); sync();
    say('Görüntüler hazırlanıyor…');
    await frames();
    if (my !== token) return;
    try {
      const r = await host.scenes(ids, mode);
      if (my !== token) return r.sides.forEach((s) => freeScene(s.scene));
      view.setMode(mode);
      view.show(r.sides);
      shown = r.sides; setReady(true); compute(shown);
      say('');
      if (r.failed.length) {
        $('.cmp-warn').textContent = `Yüklenemeyen modeller: ${r.failed.join(', ')}. Görüntü eksik olabilir. `;
        $('.cmp-warn').append(el('button', { textContent: 'Tekrar dene', onclick: load }));
      }
      $('.cmp-warn').hidden = !r.failed.length;
    } catch (err) {
      console.error(err);
      if (my !== token) return;
      view.clear(); shown = null; diff = null; renderList();
      say('Görüntü alınamadı: ' + (err.message || err), el('button', { textContent: 'Tekrar dene', onclick: load }));
    }
  }

  function close() {
    if (ov.hidden) return;
    token++;
    ov.hidden = true;
    if (view) { view.close(); view = null; host.restore(); }
    shown = diff = current = null; ids = [];
    list.replaceChildren(); say('');
  }

  function open() {
    if (!ov.hidden) return;
    const { list: all, active, prev } = store.index();
    ov.hidden = false;
    ov.classList.toggle('single', all.length < 2);
    $('.cmp-warn').hidden = true;
    mode = host.view().mode; setPos(0.5);
    if (all.length < 2) {
      ids = []; setReady(false); showList(false); sync();
      say('Karşılaştırmak için ikinci bir tasarım gerekli. Bir kopya oluştur, onda eşyaları, boyayı ya da zemini değiştir; sonra buradan yan yana gör.',
        el('button', { textContent: 'Bu tasarımın kopyasını oluştur', onclick: () => { close(); api.copy(); } }));
      return;
    }
    const opts = () => all.map((v) => el('option', { value: v.id, textContent: v.name }));
    selects.forEach((s) => s.replaceChildren(...opts()));
    const i = all.findIndex((v) => v.id === active);
    ids = [all.some((v) => v.id === prev) ? prev : all[i ? i - 1 : 1].id, active]; // öncesi: the previous variant, sonrası: the active one
    view = compareView(host, panes);
    showList(innerWidth > 1000);
    load();
  }

  // ---------- one labelled image ----------
  function exportImage() {
    if (!ready || !view.renderNow()) return;
    const [a, b] = panes.map((p) => p.canvas), k = a.width / a.clientWidth, head = Math.round(52 * k), foot = Math.round(34 * k), gap = Math.round(8 * k);
    const slide = layout === 'slide', stacked = !slide && panes[0].el.offsetTop !== panes[1].el.offsetTop;
    const out = document.createElement('canvas');
    out.width = slide || stacked ? a.width : a.width * 2 + gap;
    out.height = (stacked ? 2 * (a.height + head) : a.height + head) + foot;
    const g = out.getContext('2d'), font = (px, bold) => (g.font = `${bold ? 600 : 400} ${Math.round(px * k)}px system-ui, sans-serif`);
    g.fillStyle = '#1b1d21'; g.fillRect(0, 0, out.width, out.height);
    const label = (i, x, y, width, right) => {
      g.textAlign = right ? 'right' : 'left';
      const tx = right ? x + width - 14 * k : x + 14 * k;
      font(11); g.fillStyle = '#b9bdc4'; g.fillText(ROLE[i], tx, y + 20 * k);
      font(16, true); g.fillStyle = '#ffffff'; g.fillText(nameOf(ids[i]), tx, y + 41 * k, (slide ? width / 2 : width) - 28 * k);
    };
    if (slide) {
      const x = Math.round(a.width * pos);
      g.drawImage(b, 0, head);
      if (x > 0) g.drawImage(a, 0, 0, x, a.height, 0, head, x, a.height);
      g.fillStyle = '#ffffff'; g.fillRect(x - k, head, 2 * k, a.height);
      label(0, 0, 0, a.width); label(1, 0, 0, a.width, true);
    } else [a, b].forEach((c, i) => {
      const x = stacked ? 0 : i * (a.width + gap), y = stacked ? i * (a.height + head) : 0;
      label(i, x, y, a.width); g.drawImage(c, x, y + head);
    });
    const y = out.height - 12 * k;
    font(12); g.fillStyle = '#b9bdc4'; g.textAlign = 'left'; g.fillText(`${PLAN.name || 'Ev'} · Homeplot`, 14 * k, y, out.width * 0.4);
    if (diff?.cost.any) {
      g.textAlign = 'right';
      g.fillText(`Ürün tutarı: ${money(diff.cost.a)} → ${money(diff.cost.b)}` + (diff.cost.delta ? ` (${signedMoney(diff.cost.delta)})` : ''), out.width - 14 * k, y, out.width * 0.55);
    }
    const file = `karsilastirma-${slug(nameOf(ids[0]))}-${slug(nameOf(ids[1]))}.jpg`;
    out.toBlob((blob) => { if (!blob) return flash('Görsel oluşturulamadı.'); downloadBlob(file, blob); flash('Karşılaştırma görseli indirildi.'); }, 'image/jpeg', 0.92);
  }

  // ---------- controls ----------
  selects.forEach((s, i) => (s.onchange = () => {
    if (s.value === ids[1 - i]) ids[1 - i] = ids[i]; // picking the other side's design swaps them
    ids[i] = s.value; load();
  }));
  uses.forEach((b, i) => (b.onclick = () => {
    const id = ids[i], name = nameOf(id);
    close(); api.switchTo(id);
    flash(`"${name}" açıldı. Geri al geçmişi temizlendi.`);
  }));
  $('.cmp-swap').onclick = () => {
    if (!ready) return;
    ids.reverse(); shown.reverse(); view.redraw(); sync(); compute(shown); // shown is the array the view draws
  };
  $$('#cmpLayout button').forEach((b) => (b.onclick = () => { layout = b.dataset.m; sync(); view?.redraw(); }));
  const setMode = (m) => { if (m !== mode && view) { mode = m; load(); } };
  $$('#cmpView button').forEach((b) => (b.onclick = () => setMode(+b.dataset.v)));
  $('#cmpFit').onclick = () => view.fit();
  $('#cmpSave').onclick = exportImage;
  listBtn.onclick = () => showList(list.hidden);
  $('.x').onclick = close;
  modal(ov);

  const dragTo = (e) => { const r = panes[1].el.getBoundingClientRect(); setPos((e.clientX - r.left) / r.width); };
  grip.onpointerdown = (e) => { e.preventDefault(); grip.focus(); grip.setPointerCapture(e.pointerId); };
  grip.onpointermove = (e) => { if (grip.hasPointerCapture(e.pointerId)) dragTo(e); };
  grip.onkeydown = (e) => {
    const d = { ArrowLeft: -0.05, ArrowDown: -0.05, ArrowRight: 0.05, ArrowUp: 0.05 }[e.key];
    if (e.key === 'Home') setPos(0); else if (e.key === 'End') setPos(1); else if (d) setPos(pos + d); else return;
    e.preventDefault(); e.stopPropagation();
  };
  for (const b of $$('.cmp-walk button')) {
    b.onpointerdown = (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); view?.keys.add(b.dataset.k); };
    b.onpointerup = b.onpointercancel = b.onlostpointercapture = () => view?.keys.delete(b.dataset.k);
    b.oncontextmenu = (e) => e.preventDefault();
  }
  addEventListener('keydown', (e) => {
    if (ov.hidden || document.querySelector('.ask-dialog[open]')) return;
    if (e.code === 'Escape') { e.preventDefault(); return close(); }
    if (!view || e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('select')) return;
    const digit = { Digit1: 1, Digit2: 2, Digit3: 3 }[e.code];
    if (digit) return setMode(digit);
    if (!ready) return;
    if (e.code === 'Digit0') return view.fit();
    if (['Equal', 'NumpadAdd'].includes(e.code)) return view.zoom(1.2);
    if (['Minus', 'NumpadSubtract'].includes(e.code)) return view.zoom(1 / 1.2);
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.code];
    const onPicture = e.target === document.body || e.target === ov || e.target.tagName === 'CANVAS';
    if (mode === 3 && (/^(Key[WASDQE]|Shift(Left|Right))$/.test(e.code) || (arrow && onPicture))) { e.preventDefault(); view.keys.add(e.code); }
    else if (arrow && onPicture) { e.preventDefault(); view.nudge(...arrow, e.shiftKey); }
  });
  addEventListener('keyup', (e) => view?.keys.delete(e.code));
  addEventListener('blur', () => view?.keys.clear());
  addEventListener('resize', () => { if (!ov.hidden) sync(); });

  return { open };
}
