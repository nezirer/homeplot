import { CATALOG, loadModels, loadGlb } from './catalog.js';
import { thumb } from './catalog-thumbs.js';
import { loadCatalogProducts, saveCatalogProduct } from './catalog-products.js';
import { isHttpUrl } from './shoplist.js';
import { aiInfo, startJob } from './ai-ui.js';
import { requestInput, RUNNERS, runnerStatus } from './ai-ui-logic.js';
import { parseRequest } from './reqparse.js';

const $ = (selector) => document.querySelector(selector);
const el = (tag, text, attrs) => Object.assign(document.createElement(tag), { textContent: text }, attrs);
const sources = { ai: 'Yapay zekâ', user: 'Modellerim', glb: 'GLB', builtin: 'Yerleşik' };
const source = (model) => model.ai ? 'ai' : model.user ? 'user' : model.glb ? 'glb' : 'builtin';
const dimensions = ({ w, d, h }) => [w, d, h].map((size) => Math.round(size * 100)).join(' × ') + ' cm';
const normalize = (text) => text.toLocaleLowerCase('tr').normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ı', 'i');
const compare = (a, b) => a.localeCompare(b, 'tr', { numeric: true });
const preview = async (id, model) => {
  if (model.glb) await loadGlb(model.glb);
  return thumb(id);
};

export function openCatalogDetail(id, onSave = () => {}) {
  const model = CATALOG[id], dialog = $('#catalogDetail'), form = $('#catalogProductForm');
  const { link, brand, price } = form.elements;
  const status = $('#catalogProductStatus'), go = $('#catalogProductLink');
  const image = $('#catalogDetailImage'), references = $('#catalogReferences');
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
  image.removeAttribute('src');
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

export async function initCatalogStudio() {
  const grid = $('#startCatGrid'), search = $('#startCatSearch'), category = $('#startCatCategory');
  const filter = $('#startCatSource'), sort = $('#startCatSort'), count = $('#startCatCount');
  const addCategoryOptions = () => {
    const selected = category.value;
    const cats = [...new Set(Object.values(CATALOG).map((d) => d.cat))].sort(compare);
    category.replaceChildren(new Option('Tümü', ''), ...cats.map((cat) => new Option(cat, cat)));
    if (cats.includes(selected)) category.value = selected;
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
    const query = normalize(search.value.trim());
    const models = Object.entries(CATALOG).filter(([, d]) =>
      (!category.value || d.cat === category.value) && (!filter.value || source(d) === filter.value) &&
      normalize([d.name, d.cat, d.brand].join(' ')).includes(query));
    models.sort(([, a], [, b]) => (sort.value === 'category' ? compare(a.cat, b.cat) : 0) || compare(a.name, b.name));
    grid.replaceChildren();
    for (const [id, model] of models) {
      const card = el('button', '', { className: 'card', type: 'button' });
      const image = el('img', '', { alt: '' });
      image.dataset.model = id;
      card.append(image, el('b', model.name), el('span', model.brand ? `${model.cat} · ${model.brand}` : model.cat), el('span', dimensions(model)));
      if (model.ai) card.append(el('span', 'AI', { className: 'aib', title: 'Yapay zekâyla çizildi' }));
      card.onclick = () => openCatalogDetail(id, () => {
        render();
        $('#catalogDetail').addEventListener('close', () => {
          const updated = [...grid.children].find((button) => button.firstChild.dataset.model === id);
          (updated || search).focus();
        }, { once: true });
      });
      grid.append(card);
      observer.observe(image);
    }
    count.textContent = models.length ? `${models.length} model` : 'Aramana uyan model yok.';
  }
  try {
    await loadModels();
    loadCatalogProducts(CATALOG);
    addCategoryOptions();
    render();
    search.oninput = render;
    for (const input of [category, filter, sort]) input.onchange = render;
    addEventListener('ai-job', async ({ detail }) => {
      if (detail.kind !== 'model-from-request' || detail.state !== 'done') return;
      await loadModels();
      loadCatalogProducts(CATALOG);
      addCategoryOptions();
      render();
    });
    initBatch();
  } catch (err) {
    console.error(err);
    count.textContent = 'Katalog yüklenemedi.';
  }
}

function initBatch() {
  const open = $('#catalogBatchOpen'), dialog = $('#catalogBatch'), form = $('#catalogBatchForm');
  const input = form.elements.models, submit = form.querySelector('[type="submit"]');
  const status = $('#catalogBatchStatus'), errors = $('#catalogBatchErrors');
  aiInfo().then((info) => { open.hidden = !info; });
  open.onclick = () => dialog.showModal();
  form.onsubmit = async (event) => {
    event.preventDefault();
    const lines = [...new Set(input.value.split('\n').map((line) => line.trim()).filter(Boolean))];
    if (submit.disabled) return;
    if (!lines.length) { status.textContent = 'En az bir model yaz.'; return; }
    submit.disabled = input.readOnly = window.evCatalogSubmitting = true;
    errors.replaceChildren();
    errors.hidden = true;
    status.textContent = 'Kuyruk hazırlanıyor…';
    try {
      const st = runnerStatus(await aiInfo(), 'model-from-request');
      if (!st.usable) throw new Error(st.reason);
      const failed = [];
      let accepted = 0;
      for (const line of lines) {
        try {
          await startJob('model-from-request', requestInput(parseRequest(line)), { project: null, runner: st.runner, showJobs: false });
          accepted++;
        } catch (err) {
          failed.push(line);
          errors.append(el('li', `${line} — ${err.message}`));
        }
        status.textContent = `${accepted}/${lines.length} model sıraya alındı · ${RUNNERS[st.runner]}`;
      }
      input.value = failed.join('\n');
      errors.hidden = !failed.length;
    } catch (err) {
      status.textContent = err.message;
    } finally {
      submit.disabled = input.readOnly = window.evCatalogSubmitting = false;
    }
  };
}
