// Start screen → Yeni proje → "CAD dosyasından (DXF)": pick a .dxf, preview it (layers with colour, show/hide, role
// Duvar / Kapı / Pencere guessed by name and geometry), "Duvarları çıkar" draws the extracted plan over the drawing,
// Oluştur checks the plan with tools/check-plan.mjs (errors block, warnings are listed) and writes it as a NEW project
// (PUT /projects/<new id>/plan.json) and opens it. When the extraction is poor,
// "Yapay zekâya gönder" rasterises the visible layers to a PNG and starts a plan-from-image job with the exact scale.
// Parsing and extraction are pure: dxf.js, dxf-plan.js. Styles live here so index.html only carries the hook.
import { parseDXF, UNITS } from './dxf.js';
import { extractPlan, guessRoles, poorResult } from './dxf-plan.js';
import { slug } from './projects.js';
import { checkPlan } from '../tools/check-plan.mjs';
import { startJob } from './ai-ui.js';

const $ = (s) => document.querySelector(s);
const MAX_BYTES = 40 * 1024 * 1024;
const ROLES = [['', '—'], ['walls', 'Duvar'], ['centers', 'Duvar (tek çizgi)'], ['doors', 'Kapı'], ['windows', 'Pencere']];
const UNIT_OPTS = [4, 5, 6, 1, 2];
export const ERRORS = {
  dwg: 'Bu bir DWG dosyası; Homeplot DWG okuyamaz. Önce DXF\'e çevir: ücretsiz ODA File Converter (opendesign.com, çıktı türü "ASCII DXF") ya da LibreDWG ile "dwg2dxf plan.dwg". AutoCAD, BricsCAD, DraftSight: Farklı kaydet → DXF.',
  binary: 'İkili (binary) DXF desteklenmiyor. CAD programında ASCII DXF olarak kaydet (ODA File Converter da çevirir).',
  notdxf: 'Bu dosya DXF değil (ASCII DXF bekleniyor).',
  empty: 'Dosya boş.',
  toobig: 'Çizim çok büyük: bloklar (iç içe MINSERT dizileri) 200 000\'den fazla çizgiye açılıyor. CAD programında gereksiz blokları patlatıp sil ya da yalnız kat planını ayrı bir DXF olarak kaydet.',
};

const CSS = `
#newBox.wide { width: min(980px, calc(100vw - 32px)); }
#dxfFields[hidden] { display: none; }
#dxfDrop.bad { border-color: #b3261e; background: #fdecea; } #dxfErr { margin: -2px 0 6px; }
#dxfFields .dxfhead { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; color: var(--mute); margin: 2px 0 6px; }
#dxfFields .dxfhead b { color: var(--ink); font-weight: 600; }
#dxfFields select { font: inherit; padding: 3px 6px; border: 1px solid var(--line); border-radius: 6px; background: var(--soft); }
#dxfFields .dxfwrap { display: grid; grid-template-columns: minmax(0, 1fr) 250px; gap: 8px; }
#dxfFields .dxfwrap[hidden] { display: none; }
#dxfCanvas { width: 100%; height: 380px; display: block; background: #fbfaf7; border: 1px solid var(--line); border-radius: 8px; cursor: grab; touch-action: none; }
#dxfCanvas.drag { cursor: grabbing; }
#dxfLayers { max-height: 380px; overflow: auto; border: 1px solid var(--line); border-radius: 8px; padding: 4px; }
#dxfLayers .lrow { display: grid; grid-template-columns: auto 12px minmax(0, 1fr) auto; gap: 6px; align-items: center; padding: 3px 4px; border-radius: 6px; }
#dxfLayers .lrow:hover { background: var(--soft); }
#dxfLayers .lrow i { width: 12px; height: 12px; border-radius: 3px; border: 1px solid rgba(0,0,0,.25); }
#dxfLayers .lrow span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#dxfLayers .lrow small { color: var(--mute); }
#dxfLayers .lrow select { padding: 1px 2px; font-size: 12px; }
#dxfFields .dxfbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 8px; }
#dxfStats { color: var(--mute); }
#dxfSteps { display: flex; flex-wrap: wrap; gap: 4px 14px; list-style: none; margin: 0 0 8px; padding: 0; color: var(--mute); font-size: 13px; counter-reset: st; }
#dxfSteps[hidden] { display: none; }
#dxfSteps li { counter-increment: st; display: flex; align-items: center; gap: 6px; }
#dxfSteps li::before { content: counter(st); width: 20px; height: 20px; border-radius: 50%; border: 1px solid var(--line); display: grid; place-items: center; font-size: 12px; }
#dxfSteps li[aria-current=step] { color: var(--ink); font-weight: 600; }
#dxfSteps li[aria-current=step]::before { background: var(--acc); border-color: var(--acc); color: #fff; }
#dxfSteps li.done::before { content: '✓'; border-color: var(--acc); color: var(--acc); }
#dxfDrop svg { width: 40px; height: 40px; }
#dxfPoor { margin: 8px 0 0; padding: 8px 10px; border-radius: 8px; background: #fdf0e6; color: #8a4b00; } #dxfPoor[hidden] { display: none; }
#dxfPoor .dxfbar { margin-top: 6px; }
#dxfAiMore { margin-top: 8px; color: var(--mute); } #dxfAiMore[hidden] { display: none; } #dxfAiMore summary { cursor: pointer; }
#dxfCheck { margin: 6px 0 0; font-size: 12px; } #dxfCheck[hidden] { display: none; }
#dxfCheck b { font-weight: 600; } #dxfCheck.bad b { color: #b00020; } #dxfCheck.warn b { color: #8a4b00; }
#dxfCheck ul { margin: 2px 0 0; padding-left: 18px; max-height: 120px; overflow: auto; color: var(--mute); }
@media (max-width: 760px) { #dxfFields .dxfwrap { grid-template-columns: 1fr; } #dxfCanvas { height: 260px; } #dxfLayers { max-height: 200px; } }
`;

const HTML = `
<ol id="dxfSteps" aria-label="Adımlar" hidden><li aria-current="step">Katmanları kontrol et</li><li>Duvarları çıkar</li><li>Oluştur ve aç</li></ol>
<label class="drop big" id="dxfDrop" tabindex="0"><svg viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 27V8M13 14l7-7 7 7M6 26v6h28v-6"/></svg><b>DXF dosyası seç</b><small>Tıkla ya da sürükle · DWG ise önce DXF'e çevir (ODA File Converter, ücretsiz)</small><input type="file" id="dxfFile" accept=".dxf,.dwg,application/dxf,image/vnd.dxf" hidden></label>
<small id="dxfErr" class="err" role="alert"></small>
<div class="dxfhead" id="dxfHead" hidden><span id="dxfName"></span><label>Birim <select id="dxfUnits"></select></label><small id="dxfUnitSrc"></small><span id="dxfSize"></span></div>
<small id="dxfHatchWarning" role="status"></small>
<div class="dxfwrap" id="dxfWrap" hidden><canvas id="dxfCanvas" aria-label="DXF çizimi önizleme (tekerlek: yakınlaştır, sürükle: kaydır)"></canvas><div id="dxfLayers" aria-label="Katmanlar"></div></div>
<div class="dxfbar" id="dxfBar" hidden><button type="button" class="on" id="dxfExtract">Duvarları çıkar</button><label class="chk" style="margin:0"><input type="checkbox" id="dxfSingle"> Tüm duvar katmanları tek çizgi</label><label id="dxfWidthLabel" hidden>Kalınlık <input id="dxfWidth" type="number" min="5" max="60" step="1" value="10" style="width:52px"> cm</label><label class="chk" style="margin:0"><input type="checkbox" id="dxfShowPlan" checked disabled> Çıkarılan planı göster</label><button type="button" id="dxfFit">Sığdır</button><span id="dxfStats" role="status"></span></div>
<div id="dxfPoor" hidden><span id="dxfPoorTxt"></span></div>
<div id="dxfCheck" role="status" hidden></div>
<details id="dxfAiMore" hidden><summary>Sonuç kötüyse: yapay zekâya gönder</summary><div class="dxfbar" id="dxfAiBar"><button type="button" id="dxfAI" title="Görünen katmanları görsel olarak yapay zekâya gönderir; ölçek çizimden bilinir">Yapay zekâya gönder</button><small style="color:var(--mute)">Çıkarma zayıfsa: görünen katmanlar ölçekli bir görsel olarak gider.</small></div></details>
`;

// Readable stroke for a layer colour on the light canvas (white / yellow / cyan layers are darkened).
const ink = (hex) => {
  const v = parseInt(hex.slice(1), 16), r = v >> 16, g = (v >> 8) & 255, b = v & 255;
  const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return l > 0.72 ? `rgb(${r * 0.55 | 0},${g * 0.55 | 0},${b * 0.55 | 0})` : hex;
};
const fmt = (v) => (Math.round(v * 100) / 100).toLocaleString('tr-TR');

export function initNewDxf(form, { list, put, go }) {
  if (!document.getElementById('dxfCss')) { const st = document.createElement('style'); st.id = 'dxfCss'; st.textContent = CSS; document.head.append(st); }
  const box = $('#dxfFields'); box.innerHTML = HTML;
  const file = $('#dxfFile'), drop = $('#dxfDrop'), cv = $('#dxfCanvas'), err = (t) => { $('#dxfErr').textContent = t || ''; };
  let seq = 0, bytes = null, fname = '', dxf = null, roles = new Map(), hidden = new Set(), res = null, view = null, unitsOver = null;

  // current step of the strip; the AI bar sits in the red callout when the result is poor, else folded in a details
  const setStep = (n) => [...$('#dxfSteps').children].forEach((li, i) => { li.classList.toggle('done', i + 1 < n); if (i + 1 === n) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current'); });
  function setPoor(t) {
    $('#dxfPoorTxt').textContent = t; $('#dxfPoor').hidden = !t;
    (t ? $('#dxfPoor') : $('#dxfAiMore')).append($('#dxfAiBar'));
    $('#dxfAiMore').hidden = !!t || !dxf; if (t) $('#dxfAiMore').open = false;
  }
  const on = () => form.elements.kind.value === 'dxf';
  const usesWidth = () => $('#dxfSingle').checked || [...roles.values()].includes('centers');
  const sync = () => {
    const d = on(); box.hidden = !d; form.classList.toggle('dxf', d); form.classList.toggle('wide', d && !!dxf); if (d && dxf) requestAnimationFrame(draw);
    $('#dxfWidthLabel').hidden = !usesWidth();
    $('#dxfWidth').disabled = !(d && usesWidth()); // hidden fields must not block the form's validation
    if (d) { const go_ = $('#newGo'); go_.disabled = !dxf; go_.title = dxf ? '' : 'Önce bir DXF dosyası seç'; } // nothing to create before a file
  };
  form.addEventListener('change', (e) => { if (e.target.name === 'kind') sync(); });
  $('#dxfUnits').innerHTML = UNIT_OPTS.map((c) => `<option value="${c}">${UNITS[c][0]}</option>`).join('');

  // ---- file ----
  async function load(f) {
    if (!f) return;
    const my = reset(); // drops the previous drawing at once: Oluştur stays off until this file is read; a late read of an older file is ignored
    if (f.size > MAX_BYTES) return err(`Dosya çok büyük (${fmt(f.size / 1048576)} MB; en çok 40 MB).`);
    fname = f.name || 'çizim.dxf';
    let buf; try { buf = new Uint8Array(await f.arrayBuffer()); } catch { return my === seq && err('Dosya okunamadı.'); }
    if (my !== seq) return;
    bytes = buf;
    unitsOver = null;
    if (!parse(true)) return;
    if (!form.elements.name.value.trim()) form.elements.name.value = fname.replace(/\.(dxf|dwg)$/i, '').slice(0, 80);
  }
  function reset() {
    seq++; bytes = dxf = res = null; fname = ''; roles = new Map(); hidden = new Set(); err(''); drop.classList.remove('bad'); setPoor(''); setStep(1); $('#dxfStats').textContent = ''; showCheck(null);
    $('#dxfHatchWarning').textContent = '';
    $('#dxfSingle').checked = false; $('#dxfWidth').value = '10'; $('#dxfWidthLabel').hidden = true;
    ['#dxfHead', '#dxfWrap', '#dxfBar', '#dxfAiMore', '#dxfSteps'].forEach((s) => { $(s).hidden = true; }); sync();
    return seq;
  }
  function parse(fresh) {
    try { dxf = parseDXF(bytes, unitsOver ? { units: unitsOver } : {}); }
    catch (e) {
      dxf = null; $('#dxfHatchWarning').textContent = ''; ['#dxfHead', '#dxfWrap', '#dxfBar', '#dxfAiMore', '#dxfSteps'].forEach((s) => { $(s).hidden = true; }); form.classList.remove('wide'); sync();
      err(ERRORS[e.code] || 'DXF okunamadı: ' + e.message); drop.classList.add('bad'); return false; // DWG / binary: said at the drop zone
    }
    if (!dxf.segments.length) { err('Çizimde okunabilen çizgi yok (yalnız model alanı okunur).'); }
    const messages = dxf.notes.slice(0, 6).map((n) => {
      if (n.code === 'paper') return `${n.n} pafta öğesi atlandı. Yalnızca model alanı okunur.`;
      if (n.code === 'xref') return `Dış referans dosyası yüklenmedi (${n.name}).`;
      if (n.code === 'missing-block') return `Blok bulunamadı (${n.name}).`;
      if (n.type === 'HATCH boundary') return `${n.n} açık, bozuk veya desteklenmeyen HATCH sınırı atlandı.`;
      return `${n.n} adet ${n.type} öğesi atlandı.`;
    });
    $('#dxfHatchWarning').textContent = messages.join(' ');
    if (fresh) {
      const g = guessRoles(dxf);
      roles = new Map(); hidden = new Set(dxf.layers.filter((l) => l.off || l.frozen).map((l) => l.name));
      for (const k of ['walls', 'doors', 'windows']) for (const n of g[k]) roles.set(n, k);
      $('#dxfStats').textContent = g.walls.length ? `Duvar katmanı ${g.by === 'name' ? 'adından' : 'çizgilerinden'} tahmin edildi: ${g.walls.join(', ')}` : 'Duvar katmanı bulunamadı: listeden seç.';
    }
    $('#dxfName').innerHTML = ''; $('#dxfName').append(Object.assign(document.createElement('b'), { textContent: fname }));
    $('#dxfUnits').value = String(dxf.units.code);
    $('#dxfUnitSrc').textContent = { header: '(dosyadan)', guess: '(dosyada yok: boyuttan tahmin)', user: '(senin seçimin)' }[dxf.units.source];
    const bb = dxf.bbox;
    $('#dxfSize').textContent = bb ? `Çizim ${fmt(bb[2] - bb[0])} × ${fmt(bb[3] - bb[1])} m` : '';
    ['#dxfHead', '#dxfWrap', '#dxfBar', '#dxfAiMore', '#dxfSteps'].forEach((s) => { $(s).hidden = false; });
    $('#dxfShowPlan').disabled = true;
    layersList(); sync(); view = null; if (!res) setStep(1); requestAnimationFrame(draw);
    if (res) extract();
    return true;
  }
  file.onchange = () => { load(file.files[0]); file.value = ''; };
  drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click(); } };
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); load(e.dataTransfer.files[0]); };
  $('#dxfUnits').onchange = (e) => { unitsOver = +e.target.value; parse(false); };

  // ---- layers ----
  function layersList() {
    const el = $('#dxfLayers'); el.replaceChildren();
    const ls = dxf.layers.filter((l) => l.n > 0).sort((a, b) => (roles.has(b.name) - roles.has(a.name)) || b.n - a.n || a.name.localeCompare(b.name));
    for (const l of ls) {
      const row = document.createElement('div'); row.className = 'lrow';
      const cb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !hidden.has(l.name), title: 'Göster / gizle' });
      cb.setAttribute('aria-label', `${l.name} katmanını göster`);
      cb.onchange = () => { if (cb.checked) hidden.delete(l.name); else hidden.add(l.name); draw(); };
      const sw = document.createElement('i'); sw.style.background = l.color;
      const nm = document.createElement('span'); nm.textContent = l.name; nm.title = `${l.name} · ${l.n} öğe`;
      const sel = document.createElement('select'); sel.setAttribute('aria-label', `${l.name} katmanı ne çiziyor`);
      sel.innerHTML = ROLES.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
      sel.value = roles.get(l.name) || '';
      sel.onchange = () => { if (sel.value) roles.set(l.name, sel.value); else roles.delete(l.name); sync(); if (res) extract(); else draw(); };
      row.append(cb, sw, nm, sel); el.append(row);
    }
  }
  const pick = (k) => [...roles].filter(([, v]) => v === k).map(([n]) => n);

  // ---- plan check (tools/check-plan.mjs; its messages stay English, the heading is Turkish) ----
  const MAX_SHOWN = 8;
  function showCheck(r) {
    const box = $('#dxfCheck');
    box.hidden = !r || (r.ok && !r.warnings.length);
    if (box.hidden) { box.textContent = ''; return; }
    const list = r.ok ? r.warnings : r.errors;
    box.className = r.ok ? 'warn' : 'bad';
    box.textContent = '';
    box.append(Object.assign(document.createElement('b'), { textContent: r.ok
      ? `Plan denetimi: ${r.warnings.length} uyarı (proje yine de oluşturulabilir).`
      : `Plan denetimden geçmedi (${r.errors.length} hata): bu haliyle kaydedilmez. Katmanları değiştir ya da yapay zekâya gönder.` }));
    const ul = document.createElement('ul');
    for (const m of list.slice(0, MAX_SHOWN)) ul.append(Object.assign(document.createElement('li'), { textContent: m }));
    if (list.length > MAX_SHOWN) ul.append(Object.assign(document.createElement('li'), { textContent: `… ve ${list.length - MAX_SHOWN} tane daha` }));
    box.append(ul);
  }

  // ---- extraction ----
  function extract() {
    err('');
    const width = +$('#dxfWidth').value;
    if (usesWidth() && (width < 5 || width > 60 || !Number.isFinite(width))) {
      res = null; $('#dxfShowPlan').disabled = true; draw(); err('Duvar kalınlığı 5–60 cm olmalı.'); return;
    }
    res = extractPlan(dxf, { walls: pick('walls'), centers: pick('centers'), centerWidth: width / 100, doors: pick('doors'), windows: pick('windows'),
      singleWidth: $('#dxfSingle').checked ? width / 100 : null, name: form.elements.name.value.trim() || fname });
    const s = res.stats;
    $('#dxfStats').textContent = res.plan ? `${s.walls} duvar · ${s.doors} kapı · ${s.windows} pencere${s.passages ? ` · ${s.passages} geçiş` : ''} · ${s.rooms} oda` : 'Duvar bulunamadı.';
    const poor = res.plan ? poorResult(s)
      : !pick('walls').length && !pick('centers').length ? 'Bir duvar katmanı seç.'
      : usesWidth() ? 'Seçilen katmanlarda uygun duvar bulunamadı. Çizim birimini ve çizgi türünü kontrol et.'
      : 'Çift çizgili duvar bulunamadı. Merkez çizgileri için “Duvar (tek çizgi)” seç.';
    setPoor(poor ? `Sonuç zayıf: ${poor} Katmanları değiştir ya da yapay zekâya gönder.` : '');
    $('#dxfAI').classList.toggle('on', !!poor);
    $('#dxfShowPlan').disabled = !res.plan; $('#dxfShowPlan').checked = true;
    const chk = res.plan ? checkPlan(res.plan, { types: null }) : null; showCheck(chk); setStep(chk?.ok ? 3 : 2);
    draw();
  }
  $('#dxfExtract').onclick = extract;
  $('#dxfSingle').onchange = () => { sync(); if (res) extract(); };
  $('#dxfWidth').onchange = () => { if (dxf && usesWidth()) extract(); };
  $('#dxfShowPlan').onchange = draw;
  $('#dxfFit').onclick = () => { view = null; draw(); };

  // ---- preview canvas: plan y up, wheel = zoom at the cursor, drag = pan ----
  function fit(w, h) {
    const bb = dxf.bbox || [0, 0, 1, 1], pad = 16, sx = (w - 2 * pad) / Math.max(1e-6, bb[2] - bb[0]), sy = (h - 2 * pad) / Math.max(1e-6, bb[3] - bb[1]);
    const k = Math.min(sx, sy);
    return { k, ox: w / 2 - k * (bb[0] + bb[2]) / 2, oy: h / 2 + k * (bb[1] + bb[3]) / 2 };
  }
  function draw() {
    if (!dxf || box.hidden || cv.closest('[hidden]')) return;
    const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    if (!view) view = fit(w, h);
    const c = cv.getContext('2d'), { k, ox, oy } = view, X = (x) => ox + x * k, Y = (y) => oy - y * k;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
    const colors = new Map(dxf.layers.map((l) => [l.name, ink(l.color)]));
    const showPlan = res?.plan && $('#dxfShowPlan').checked;
    // drawing: role layers stronger, the rest thin
    const byLayer = new Map();
    for (const s of dxf.segments) if (!hidden.has(s.layer)) (byLayer.get(s.layer) || byLayer.set(s.layer, []).get(s.layer)).push(s);
    for (const [layer, ss] of byLayer) {
      c.beginPath();
      for (const s of ss) { c.moveTo(X(s.x1), Y(s.y1)); c.lineTo(X(s.x2), Y(s.y2)); }
      c.strokeStyle = colors.get(layer) || '#333'; c.globalAlpha = showPlan ? 0.45 : 1; c.lineWidth = ['walls', 'centers'].includes(roles.get(layer)) ? 1.4 : 1; c.stroke();
    }
    c.globalAlpha = showPlan ? 0.5 : 1; c.textBaseline = 'bottom';
    for (const t of dxf.texts) {
      if (hidden.has(t.layer)) continue;
      const px = t.h * k; if (px < 6) continue;
      c.save(); c.translate(X(t.x), Y(t.y)); c.rotate(-t.rot * Math.PI / 180); if (t.mirrored) c.scale(1, -1);
      c.font = `${Math.min(px, 40)}px system-ui, sans-serif`; c.fillStyle = colors.get(t.layer) || '#333';
      t.text.split('\n').forEach((ln, i, a) => c.fillText(ln, 0, -(a.length - 1 - i) * px * 1.2));
      c.restore();
    }
    c.globalAlpha = 1;
    if (!showPlan) return;
    const [dx, dy] = res.stats.offset, P = (x, y) => [X(x + dx), Y(y + dy)];
    for (const [name, , pts] of res.plan.rooms) {
      c.beginPath();
      for (let i = 0; i < pts.length; i += 2) c[i ? 'lineTo' : 'moveTo'](...P(pts[i], pts[i + 1]));
      c.closePath(); c.fillStyle = 'rgba(64,140,90,.13)'; c.fill();
      let sx = 0, sy = 0; for (let i = 0; i < pts.length; i += 2) { sx += pts[i]; sy += pts[i + 1]; }
      const [lx, ly] = P(sx / (pts.length / 2), sy / (pts.length / 2));
      c.font = '600 12px system-ui, sans-serif'; c.fillStyle = '#245c3a'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(name, lx, ly); c.textAlign = 'start';
    }
    for (const [x1, y1, x2, y2, t] of res.plan.faceWalls) { // body on the left of the face line
      const L = Math.hypot(x2 - x1, y2 - y1), nx = -(y2 - y1) / L * t, ny = (x2 - x1) / L * t;
      c.beginPath(); c.moveTo(...P(x1, y1)); c.lineTo(...P(x2, y2)); c.lineTo(...P(x2 + nx, y2 + ny)); c.lineTo(...P(x1 + nx, y1 + ny)); c.closePath();
      c.fillStyle = 'rgba(176,85,26,.55)'; c.fill(); c.strokeStyle = '#8a3f10'; c.lineWidth = 1; c.stroke();
    }
    for (const [kind, x, y, , ow, , rot] of res.plan.openings) {
      const a = rot * Math.PI / 180, ux = Math.cos(a) * ow / 2, uy = Math.sin(a) * ow / 2;
      c.beginPath(); c.moveTo(...P(x - ux, y - uy)); c.lineTo(...P(x + ux, y + uy));
      c.strokeStyle = kind === 'W' ? '#1f6fd1' : kind === 'P' ? '#777' : '#1d8a3a'; c.lineWidth = Math.max(4, 0.25 * k); c.lineCap = 'butt'; c.stroke();
      if (kind === 'E') { const [px, py] = P(x, y); c.fillStyle = '#1d8a3a'; c.font = '700 11px system-ui, sans-serif'; c.fillText('Giriş', px + 4, py - 6); }
    }
  }
  cv.addEventListener('wheel', (e) => {
    if (!view) return; e.preventDefault();
    const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, f = Math.exp(-e.deltaY * 0.0015);
    view = { k: view.k * f, ox: mx - (mx - view.ox) * f, oy: my - (my - view.oy) * f }; draw();
  }, { passive: false });
  let drag = null;
  cv.onpointerdown = (e) => { if (!view) return; drag = { x: e.clientX, y: e.clientY, ox: view.ox, oy: view.oy }; cv.setPointerCapture(e.pointerId); cv.classList.add('drag'); };
  cv.onpointermove = (e) => { if (!drag) return; view = { ...view, ox: drag.ox + e.clientX - drag.x, oy: drag.oy + e.clientY - drag.y }; draw(); };
  cv.onpointerup = cv.onpointercancel = () => { drag = null; cv.classList.remove('drag'); };
  addEventListener('resize', () => { if (dxf && on()) { view = null; draw(); } });

  // ---- AI fallback: visible layers as a PNG with the exact pixel → metre scale ----
  function raster() {
    const vis = dxf.segments.filter((s) => !hidden.has(s.layer));
    if (!vis.length) throw new Error('Görünen katman yok.');
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of vis) { x0 = Math.min(x0, s.x1, s.x2); y0 = Math.min(y0, s.y1, s.y2); x1 = Math.max(x1, s.x1, s.x2); y1 = Math.max(y1, s.y1, s.y2); }
    const M = 40, long = 1800, k = (long - 2 * M) / Math.max(x1 - x0, y1 - y0, 1e-6);
    const W = Math.ceil((x1 - x0) * k + 2 * M), H = Math.ceil((y1 - y0) * k + 2 * M);
    const px = (x, y) => [+(M + (x - x0) * k).toFixed(1), +(M + (y1 - y) * k).toFixed(1)];
    const c = Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
    c.beginPath(); for (const s of vis) { c.moveTo(...px(s.x1, s.y1)); c.lineTo(...px(s.x2, s.y2)); }
    c.strokeStyle = '#000'; c.lineWidth = 2; c.lineCap = 'round'; c.stroke();
    c.fillStyle = '#000'; c.textBaseline = 'bottom';
    for (const t of dxf.texts) {
      if (hidden.has(t.layer)) continue;
      const h = Math.max(12, Math.min(48, t.h * k)); const [tx, ty] = px(t.x, t.y);
      c.save(); c.translate(tx, ty); c.rotate(-t.rot * Math.PI / 180); if (t.mirrored) c.scale(1, -1); c.font = `${h}px sans-serif`;
      t.text.split('\n').forEach((ln, i, a) => c.fillText(ln, 0, -(a.length - 1 - i) * h * 1.2)); c.restore();
    }
    // two known lengths: the longest near-horizontal and near-vertical lines of the wall layers (else the drawing's box)
    const walls = vis.filter((s) => ['walls', 'centers'].includes(roles.get(s.layer)));
    const longest = (horiz) => (walls.length ? walls : vis).filter((s) => (Math.abs(s.x2 - s.x1) > Math.abs(s.y2 - s.y1)) === horiz)
      .reduce((b, s) => (!b || Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > Math.hypot(b.x2 - b.x1, b.y2 - b.y1) ? s : b), null);
    const scale = [true, false].map((hz) => {
      let s = longest(hz);
      if (!s || Math.hypot(s.x2 - s.x1, s.y2 - s.y1) * k < 10) s = hz ? { x1: x0, y1: y0, x2: x1, y2: y0 } : { x1: x0, y1: y0, x2: x0, y2: y1 };
      const a = px(s.x1, s.y1), b = px(s.x2, s.y2);
      // m from the rounded pixels and the one mapping k, so both entries give the same m/px (the server allows 3 %)
      return { image: 0, a, b, m: +(Math.hypot(b[0] - a[0], b[1] - a[1]) / k).toFixed(4) };
    }).filter((e) => Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]) >= 10 && e.m >= 0.05 && e.m <= 100);
    return { png: c.canvas.toDataURL('image/png'), scale, k, W: x1 - x0, H: y1 - y0 };
  }
  function hint(r) {
    const dims = [...new Set(dxf.dims.map((d) => fmt(d.value) + ' m' + (d.text && d.text !== fmt(d.value) ? ` (yazı "${d.text}")` : '')))].slice(0, 20);
    const s = res?.stats;
    return [`CAD çiziminden (DXF, ${fname}); dosya birimi ${dxf.units.name}${dxf.units.source === 'guess' ? ' (tahmin)' : ''}.`,
      `Görsel tam ölçekli: 1 m = ${fmt(r.k)} piksel, çizim ${fmt(r.W)} × ${fmt(r.H)} m.`,
      dims.length ? `Ölçüler: ${dims.join(', ')}.` : '',
      s?.walls ? `Otomatik çıkarma: ${s.walls} duvar, ${s.doors} kapı, ${s.windows} pencere, ${s.rooms} oda (eksik olabilir).` : '',
      pick('centers').length ? `Tek çizgili duvarlar: ${pick('centers').join(', ')}.` : '',
      usesWidth() ? `Tek çizgi kalınlığı: ${$('#dxfWidth').value} cm.` : '',
      pick('walls').length ? `Duvar katmanları: ${pick('walls').join(', ')}.` : ''].filter(Boolean).join(' ').slice(0, 2000);
  }
  $('#dxfAI').onclick = async () => {
    err('');
    const name = form.elements.name.value.trim().slice(0, 80);
    if (!name) { form.elements.name.focus(); return err('Önce projeye bir ad ver.'); }
    const btn = $('#dxfAI'); btn.disabled = true;
    try {
      const r = raster();
      await startJob('plan-from-image', { name, images: [r.png], hint: hint(r), ...(r.scale.length ? { scale: r.scale } : {}) }, { project: null });
      $('#newModal').hidden = true;
    } catch (e) { err(e.message); } finally { btn.disabled = false; }
  };

  return {
    reset,
    // Oluştur: writes the extracted plan as a new project and opens it. Errors stay in the dialog.
    async submit(name) {
      err('');
      if (!dxf) { drop.focus(); return err('Önce bir DXF dosyası seç.'); }
      const fresh = !res;
      if (fresh) extract();
      if (!res?.plan) return err('Plan çıkarılamadı: duvar katmanlarını ve kalınlığı kontrol et ya da yapay zekâya gönder.');
      const plan = { ...res.plan, name, notes: [`DXF'ten içe aktarıldı: ${fname} (${dxf.units.name}), ${new Date().toISOString().slice(0, 10)}`] };
      const chk = checkPlan(plan, { types: null }); // the exact plan that would be written
      showCheck(chk);
      if (!chk.ok) return err('Plan geçersiz, proje oluşturulmadı (ayrıntılar yukarıda).');
      // warnings the user has not seen yet (extracted just now): show them first, the next Oluştur goes ahead
      if (fresh && chk.warnings.length) return err('Plan denetiminin uyarılarına bak; uygunsa yeniden "Oluştur ve aç"a bas.');
      const go_ = $('#newGo'); go_.disabled = true;
      try {
        const id = slug(name, (await list()).map((x) => x.id)); // a fresh id: never an existing project
        await put(id, plan, { create: true });
        go(id);
      } catch (e) { err(e.message); } finally { sync(); }
    },
  };
}
