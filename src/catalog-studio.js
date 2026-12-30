import { CATALOG, loadModels, loadGlb } from './catalog.js';
import { thumb } from './catalog-thumbs.js';
import { loadCatalogProducts, saveCatalogProduct } from './catalog-products.js';
import { isHttpUrl } from './shoplist.js';
import { aiInfo, startJob, shrinkFile } from './ai-ui.js';
import { requestInput, RUNNERS, runnerStatus, MAX_IMAGES, MODEL_SIDE } from './ai-ui-logic.js';
import { parseRequest } from './reqparse.js';
import { CATS, matchRange, groupModels, batchRequest } from './catalog-filter.js';

const $ = (selector) => document.querySelector(selector);
const el = (tag, text, attrs) => Object.assign(document.createElement(tag), { textContent: text }, attrs);
const sources = { ai: 'Yapay zekâ', user: 'Modellerim', glb: 'GLB', builtin: 'Yerleşik' };
const source = (model) => model.ai ? 'ai' : model.user ? 'user' : model.glb ? 'glb' : 'builtin';
const dimensions = ({ w, d, h }) => [w, d, h].map((size) => Math.round(size * 100)).join(' × ') + ' cm';
const preview = async (id, model) => {
  if (model.glb) await loadGlb(model.glb);
  return thumb(id);
};

export function openCatalogDetail(id, onSave = () => {}) {
  const model = CATALOG[id], dialog = $('#catalogDetail'), form = $('#catalogProductForm');
  const { link, brand, price } = form.elements;
  const status = $('#catalogProductStatus'), go = $('#catalogProductLink');
  const image = Object.assign(new Image(), { className: 'catalog-preview', id: 'catalogDetailImage', alt: '' }), references = $('#catalogReferences');
  const refStatus = $('#catalogReferenceStatus'), regenerate = $('#catalogRegenerate');
  const showLink = () => {
    go.hidden = !isHttpUrl(model.link);
    if (!go.hidden) go.href = model.link;
  };
  $('#catalogDetailTitle').textContent = model.name;
  $('#catalogDetailInfo').textContent = [model.cat, dimensions(model), sources[source(model)]].join(' · ');
  link.value = model.link ?? '';
  brand.value = model.brand ?? '';
  price.value = model.price ?? '';
  link.setCustomValidity('');
  status.textContent = '';
  showLink();
  $('#catalogDetailImage')?.remove();
  form.prepend(image);
  preview(id, model).then((url) => { if (dialog.dataset.model === id) image.src = url; }, () => {});
  references.replaceChildren();
  refStatus.textContent = '';
  const refBlock = $('#catalogReferenceBlock');
  refBlock.hidden = !model.ai;
  regenerate.disabled = true;
  const base = `/api/catalog/${encodeURIComponent(id)}/references`;
  if (model.ai) {
    aiInfo().then(async (info) => {
      if (dialog.dataset.model !== id || !dialog.open) return;
      if (!info) { refStatus.textContent = 'Referansları görmek için Homeplot bağlantısını kullan.'; return; }
      const response = await fetch(base).catch(() => null);
      if (dialog.dataset.model !== id || !dialog.open) return;
      if (!response?.ok) { refStatus.textContent = 'Bu modelin çizim kaydı bulunamadı.'; return; }
      const { photos } = await response.json();
      if (dialog.dataset.model !== id || !dialog.open) return;
      for (let i = 1; i <= photos; i++) {
        const href = base + '/' + i;
        const a = el('a', '', { href, target: '_blank', rel: 'noopener noreferrer' });
        a.append(el('img', '', { src: href, alt: `Referans fotoğrafı ${i}` }));
        references.append(a);
      }
      refStatus.textContent = photos ? '' : 'Bu çizimde fotoğraf kullanılmadı.';
      regenerate.disabled = false;
    });
  }
  regenerate.onclick = async () => {
    regenerate.disabled = true;
    try {
      await startJob('model-from-request', { referenceModel: id }, { project: null, showJobs: false });
      if (dialog.dataset.model === id) refStatus.textContent = 'Yeni çizim sıraya alındı.';
    } catch (err) {
      if (dialog.dataset.model === id) {
        refStatus.textContent = err.message;
        regenerate.disabled = false;
      }
    }
  };
  link.oninput = () => link.setCustomValidity('');
  form.onsubmit = (event) => {
    event.preventDefault();
    const url = link.value.trim();
    if (url && !isHttpUrl(url)) {
      link.setCustomValidity('HTTP veya HTTPS ile başlayan bir ürün linki gir.');
      link.reportValidity();
      return;
    }
    const product = { link: url, brand: brand.value.trim(), price: price.value === '' ? null : price.valueAsNumber };
    try {
      saveCatalogProduct(id, product);
      Object.assign(model, product);
      showLink();
      onSave();
      status.textContent = 'Ürün bilgileri bu tarayıcıya kaydedildi.';
    } catch {
      status.textContent = 'Ürün bilgileri kaydedilemedi.';
    }
  };
  dialog.dataset.model = id;
  dialog.showModal();
}

// Name with the search match wrapped in <mark> (DOM nodes only: names are untrusted).
function nameNode(name, query) {
  const b = el('b', ''), at = matchRange(name, query);
  if (!at) b.textContent = name;
  else b.append(name.slice(0, at[0]), el('mark', name.slice(at[0], at[1])), name.slice(at[1]));
  return b;
}

export async function initCatalogStudio() {
  const grid = $('#startCatGrid'), search = $('#startCatSearch'), chips = $('#startCatCategory');
  const seg = $('#startCatSource'), count = $('#startCatCount');
  const f = { cat: '', source: '' }, folded = new Set();
  const radios = (box, options, value, pick) => {
    box.replaceChildren(...options.map(([v, label, n]) => {
      const b = el('button', label, { type: 'button' });
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(v === value));
      b.tabIndex = v === value ? 0 : -1;
      if (n != null) b.append(' ', el('i', String(n)));
      b.onclick = () => { pick(v); render(); box.querySelector('[aria-checked="true"]')?.focus(); };
      return b;
    }));
    box.onkeydown = (e) => {
      const list = [...box.children], i = list.indexOf(document.activeElement);
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (i < 0 || !step) return;
      e.preventDefault();
      list[(i + step + list.length) % list.length].click();
    };
  };
  let observer;
  function render() {
    observer?.disconnect();
    observer = new IntersectionObserver((entries, io) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        io.unobserve(target);
        const id = target.dataset.model;
        preview(id, CATALOG[id]).then((url) => { target.src = url; }, () => {});
      }
    }, { rootMargin: '200px' });
    const all = Object.entries(CATALOG), query = search.value;
    // Sources that exist at all; categories with a match under the other filters (the picked one always stays).
    const srcCount = (k) => all.filter(([, d]) => source(d) === k).length;
    const srcs = Object.keys(sources).filter(srcCount);
    if (f.source && !srcs.includes(f.source)) f.source = '';
    radios(seg, srcs.length > 1 ? [['', 'Tümü'], ...srcs.map((k) => [k, sources[k]])] : [], f.source, (v) => { f.source = v; });
    const byCat = groupModels(all, { query, source: f.source, sourceOf: source });
    const total = byCat.reduce((n, [, l]) => n + l.length, 0);
    const catList = byCat.map(([c, l]) => [c, c, l.length]);
    if (f.cat && !catList.some(([c]) => c === f.cat)) catList.push([f.cat, f.cat, 0]);
    radios(chips, [['', 'Tümü', total], ...catList], f.cat, (v) => { f.cat = v; });
    const groups = f.cat ? byCat.filter(([c]) => c === f.cat) : byCat;
    const shown = groups.reduce((n, [, l]) => n + l.length, 0);
    grid.replaceChildren();
    for (const [cat, models] of groups) {
      const sec = el('section', '', { className: 'cat-sec' }), list = el('div', '', { className: 'sc-grid', id: 'catsec-' + normalizeId(cat) });
      const head = el('button', '', { type: 'button' });
      head.append(el('span', cat), el('small', `${models.length} model`));
      // A search or a picked category always shows its results.
      const open = !folded.has(cat) || !!query.trim() || !!f.cat;
      head.setAttribute('aria-expanded', String(open));
      head.setAttribute('aria-controls', list.id);
      list.hidden = !open;
      head.onclick = () => {
        const now = head.getAttribute('aria-expanded') !== 'true';
        head.setAttribute('aria-expanded', String(now));
        list.hidden = !now;
        if (now) folded.delete(cat); else folded.add(cat);
      };
      sec.append(el('h3', ''), list);
      sec.firstChild.append(head);
      for (const [id, model] of models) {
        const card = el('button', '', { className: 'card', type: 'button' });
        const image = el('img', '', { alt: '' });
        image.dataset.model = id;
        card.append(image, nameNode(model.name, query), el('span', dimensions(model))); // the section heading names the category
        if (model.brand) card.append(el('span', model.brand));
        if (model.ai) card.append(el('span', 'AI', { className: 'aib', title: 'Yapay zekâyla çizildi' }));
        card.onclick = () => openCatalogDetail(id, () => {
          render();
          $('#catalogDetail').addEventListener('close', () => {
            const updated = grid.querySelector(`img[data-model="${CSS.escape(id)}"]`)?.closest('button');
            (updated || search).focus();
          }, { once: true });
        });
        list.append(card);
        observer.observe(image);
      }
      grid.append(sec);
    }
    if (!shown) {
      const empty = el('div', '', { className: 'cat-empty' });
      empty.append(el('p', query.trim() ? `“${query.trim()}” için model bulunamadı.` : 'Bu filtrelerle model yok.'));
      const clear = el('button', 'Filtreleri temizle', { type: 'button' });
      clear.onclick = () => { search.value = ''; f.cat = f.source = ''; render(); search.focus(); };
      empty.append(clear);
      if (!$('#catalogBatchOpen').hidden) empty.append(el('small', 'Aradığın yoksa “Toplu model üret” ile fotoğrafından çizdirebilirsin.'));
      grid.append(empty);
    }
    count.textContent = shown === all.length ? `${all.length} model · ${byCat.length} kategori` : `${shown} / ${all.length} model gösteriliyor`;
  }
  const normalizeId = (cat) => [...cat].map((c) => c.codePointAt(0).toString(36)).join('');
  addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || !document.body.classList.contains('start')) return;
    if (document.querySelector('dialog[open], #newModal:not([hidden]), #setModal:not([hidden])')) return;
    if (document.activeElement?.matches('input, textarea, select, [contenteditable]')) return;
    e.preventDefault();
    search.focus();
  });
  try {
    await loadModels();
    loadCatalogProducts(CATALOG);
    render();
    search.oninput = render;
    addEventListener('ai-job', async ({ detail }) => {
      if (detail.kind !== 'model-from-request' || detail.state !== 'done') return;
      await loadModels();
      loadCatalogProducts(CATALOG);
      render();
    });
    initBatch();
  } catch (err) {
    console.error(err);
    count.textContent = 'Katalog yüklenemedi.';
  }
}

// ---------- Toplu model üret: one card per model (photos, name, optional category / size / details) ----------
function initBatch() {
  const open = $('#catalogBatchOpen'), dialog = $('#catalogBatch'), form = $('#catalogBatchForm');
  const list = $('#catalogBatchList'), drop = $('#catalogBatchDrop'), files = $('#catalogBatchFiles');
  const submit = form.querySelector('[type="submit"]'), status = $('#catalogBatchStatus');
  const paste = $('#catalogBatchPaste'), pasteAdd = $('#catalogBatchPasteAdd');
  const pastePanel = $('#catalogBatchPastePanel'), pasteToggle = $('#catalogBatchPasteToggle');
  const items = new Set();
  const images = (fileList) => [...fileList].filter((file) => file.type.startsWith('image/'));
  const field = (label, control, cls) => {
    const l = el('label', label, cls ? { className: cls } : undefined);
    l.append(control);
    return l;
  };
  const sync = () => {
    const open = [...items].filter((it) => !it.done);
    submit.textContent = `Sıraya al (${open.length})`;
    if (!items.size) status.textContent = 'Henüz model eklemedin.';
    submit.disabled = !open.length || window.evCatalogSubmitting;
  };

  function addItem({ name = '', details = '', w = '', d = '', h = '', photos = [] } = {}) {
    status.textContent = '';
    const li = el('li', '', { className: 'batch-item' });
    const it = { li, photos: [], busy: 0, done: false };
    const pics = el('div', '', { className: 'batch-pics' });
    const nameIn = el('input', '', { value: name, maxLength: 120, placeholder: 'Ör. Meşe TV ünitesi', autocomplete: 'off', required: true });
    const cat = el('select', '');
    cat.append(new Option('Belirtilmedi', ''), ...CATS.map((c) => new Option(c, c)));
    const num = (v, label) => Object.assign(el('input', '', { type: 'number', min: 1, max: 600, step: 1, inputMode: 'numeric', value: v }), { ariaLabel: `${label} (cm)` });
    const w_ = num(w, 'En'), d_ = num(d, 'Derinlik'), h_ = num(h, 'Yükseklik');
    const dims = el('div', '', { className: 'dims' });
    dims.append(field('En', w_), field('Derinlik', d_), field('Yükseklik', h_));
    const det = el('textarea', '', { value: details, rows: 2, maxLength: 3000, placeholder: 'Ör. Krem keten döşeme, meşe ayaklar' });
    const msg = el('small', '', { className: 'msg', role: 'status' });
    const fields = el('div', '', { className: 'batch-fields' });
    const opt = () => el('small', ' · isteğe bağlı', { className: 'opt' });
    const optLabel = (text, control) => {
      const l = el(control === dims ? 'div' : 'label', '', { className: 'wide' }), t = el('span', text);
      if (control === dims) { l.setAttribute('role', 'group'); l.setAttribute('aria-label', text); }
      t.append(opt());
      l.append(t, control);
      return l;
    };
    const sizeLbl = optLabel('Ölçü (cm)', dims), detLbl = optLabel('Ayrıntılar', det);
    fields.append(field('Model adı', nameIn), field('Kategori', cat), sizeLbl, detLbl);
    const rm = el('button', '✕', { type: 'button', className: 'rm', title: 'Bu modeli çıkar' });
    rm.ariaLabel = 'Bu modeli çıkar';
    rm.onclick = () => {
      const next = li.nextElementSibling || li.previousElementSibling;
      items.delete(it); li.remove(); status.textContent = ''; sync();
      (next?.querySelector('input[required]:enabled') || $('#catalogBatchAdd')).focus();
    };
    li.append(pics, fields, rm, msg);
    it.read = () => batchRequest({ name: nameIn.value, cat: cat.value, details: det.value, w: w_.value, d: d_.value, h: h_.value });
    it.name = nameIn;
    it.msg = msg;
    it.lock = (on) => { for (const c of li.querySelectorAll('input, select, textarea, button')) c.disabled = on; };
    nameIn.oninput = () => { li.classList.remove('bad'); if (!it.done) msg.textContent = ''; };

    function drawPics() {
      pics.replaceChildren(...it.photos.map((src, i) => {
        const fig = el('figure', '');
        const x = el('button', '✕', { type: 'button', title: 'Fotoğrafı çıkar' });
        x.ariaLabel = `Fotoğraf ${i + 1}'i çıkar`;
        x.onclick = () => { it.photos.splice(i, 1); drawPics(); };
        x.disabled = it.done;
        fig.append(el('img', '', { src, alt: `Fotoğraf ${i + 1}` }), x);
        return fig;
      }));
      if (it.photos.length + it.busy < MAX_IMAGES && !it.done) {
        const add = el('label', it.photos.length ? '+ Foto' : '+ Fotoğraf ekle', { className: 'add' });
        const input = el('input', '', { type: 'file', accept: 'image/*', multiple: true });
        input.onchange = () => { addPhotos(images(input.files)); input.value = ''; };
        add.append(input);
        pics.append(add);
      } else if (it.busy) pics.append(el('span', 'Hazırlanıyor…', { className: 'add' }));
    }
    async function addPhotos(fileList) {
      const room = MAX_IMAGES - it.photos.length - it.busy;
      if (fileList.length > room) msg.textContent = `Bir model için en çok ${MAX_IMAGES} fotoğraf; fazlası alınmadı.`;
      const take = fileList.slice(0, Math.max(0, room));
      it.busy += take.length; drawPics(); sync();
      for (const file of take) {
        try { it.photos.push(await shrinkFile(file, MODEL_SIDE)); } catch { msg.textContent = `${file.name} okunamadı.`; }
        it.busy--; drawPics();
      }
      sync();
    }
    it.addPhotos = addPhotos;
    li.ondragover = (e) => { if (it.done) return; e.preventDefault(); e.stopPropagation(); li.classList.add('over'); };
    li.ondragleave = () => li.classList.remove('over');
    li.ondrop = (e) => { e.preventDefault(); e.stopPropagation(); li.classList.remove('over'); if (!it.done) addPhotos(images(e.dataTransfer.files)); };
    drawPics();
    items.add(it);
    list.append(li);
    if (photos.length) addPhotos(photos);
    sync();
    return it;
  }

  // Each dropped or picked photo starts its own model; the first new name field gets the focus.
  const fromFiles = (fileList) => {
    const pics = images(fileList);
    if (!pics.length) return;
    const first = pics.map((file) => addItem({ photos: [file] }))[0];
    first.name.focus();
    first.li.scrollIntoView({ block: 'nearest' });
  };
  files.onchange = () => { fromFiles(files.files); files.value = ''; };
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); fromFiles(e.dataTransfer.files); };
  dialog.addEventListener('dragover', (e) => e.preventDefault()); // a photo dropped beside a card must not open as a page
  dialog.addEventListener('drop', (e) => e.preventDefault());
  $('#catalogBatchAdd').onclick = () => addItem().name.focus();
  const showPaste = (show) => {
    pastePanel.hidden = !show;
    pasteToggle.setAttribute('aria-expanded', String(show));
    if (show) paste.focus();
  };
  pasteToggle.onclick = () => showPaste(pastePanel.hidden);
  paste.oninput = () => { pasteAdd.disabled = !paste.value.trim(); };
  pasteAdd.onclick = () => {
    const lines = [...new Set(paste.value.split('\n').map((line) => line.trim()).filter(Boolean))];
    if (!lines.length) return;
    const first = list.children.length;
    for (const line of lines) {
      const r = parseRequest(line);
      addItem({ name: r.name.replace(/[,;]?\s*\d+(?:[.,]\d+)?\s*[x×*]\s*\d+(?:[.,]\d+)?(?:\s*[x×*]\s*\d+(?:[.,]\d+)?)?\s*(?:mm|cm|m)?\s*$/iu, '').trim() || r.name, details: r.text, w: r.w ?? '', d: r.d ?? '', h: r.h ?? '' });
    }
    paste.value = '';
    pasteAdd.disabled = true;
    showPaste(false);
    status.textContent = `${lines.length} model eklendi.`;
    list.children[first].querySelector('input[required]').focus();
  };
  aiInfo().then((info) => { open.hidden = !info; });
  open.onclick = () => { status.textContent = ''; sync(); dialog.showModal(); };
  dialog.addEventListener('close', () => {
    for (const it of items) if (it.done) { items.delete(it); it.li.remove(); }
    sync();
  });

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (window.evCatalogSubmitting) return;
    const todo = [...items].filter((it) => !it.done);
    if (!todo.length) return;
    if (todo.some((it) => it.busy)) { status.textContent = 'Fotoğraflar hazırlanıyor, birazdan tekrar dene.'; return; }
    const missing = todo.filter((it) => !it.read().name);
    for (const it of missing) { it.li.classList.add('bad'); it.msg.textContent = 'Modelin adını yaz (ör. “Rattan sandalye”).'; }
    if (missing.length) { missing[0].name.focus(); status.textContent = `${missing.length} modelin adı eksik.`; return; }
    window.evCatalogSubmitting = true;
    sync();
    status.textContent = 'Kuyruk hazırlanıyor…';
    try {
      const st = runnerStatus(await aiInfo(), 'model-from-request');
      if (!st.usable) throw new Error(st.reason);
      let accepted = 0;
      for (const it of todo) {
        it.lock(true);
        try {
          await startJob('model-from-request', requestInput(it.read(), it.photos), { project: null, runner: st.runner, showJobs: false });
          accepted++;
          it.done = true;
          sync();
          it.li.classList.add('done');
          it.li.classList.remove('bad');
          it.msg.textContent = 'Sıraya alındı';
        } catch (err) {
          it.lock(false);
          it.li.classList.add('bad');
          it.msg.textContent = err.message;
        }
        status.textContent = `${accepted}/${todo.length} model sıraya alındı · ${RUNNERS[st.runner]}`;
      }
      if (accepted === todo.length) status.textContent += ' · İlerlemeyi sol alttaki “Yapay zekâ” düğmesinden izle.';
    } catch (err) {
      status.textContent = err.message;
    } finally {
      window.evCatalogSubmitting = false;
      sync();
    }
  };
  sync();
}
