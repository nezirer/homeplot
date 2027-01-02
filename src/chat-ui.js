const imageTool = '\n{"type":"image","prompt":"string"} — Send one image action alone. Generate or edit an image using the attached reference if present.';
const actionNames = {
  search: 'Katalogda ara', add: 'Eşya ekle', move: 'Taşı', resize: 'Boyutlandır', rotate: 'Döndür',
  recolor: 'Rengi değiştir', floor: 'Zemini değiştir', paint: 'Duvarı boya', generateModel: '3B model üret',
  wall: 'Duvar ekle', room: 'Oda ekle', opening: 'Açıklık ekle', image: 'Görsel oluştur',
};
const validImage = value => typeof value === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value);
const scope = ({ project, variant }) => JSON.stringify([project?.id ?? project, variant?.id ?? variant]);
const label = value => value?.name ?? value?.id ?? value;
const el = (tag, textContent, className = '') => Object.assign(document.createElement(tag), { textContent, className });

const fields = {
  query: 'Arama', model: 'Model', uid: 'Eşya', x: 'X', y: 'Y', w: 'Genişlik', d: 'Derinlik', h: 'Yükseklik',
  rot: 'Açı', color: 'Renk', room: 'Oda', wall: 'Duvar', face: 'Yüz', name: 'Oda adı', text: 'Model tarifi',
  a: 'Başlangıç', b: 'Bitiş', thickness: 'Kalınlık', points: 'Köşeler', kind: 'Tür', sill: 'Yerden yükseklik', prompt: 'Görsel tarifi',
};
const kinds = { D: 'Kapı', W: 'Pencere', G: 'Balkon kapısı', E: 'Giriş kapısı', P: 'Geçiş' };
const number = n => typeof n === 'number' ? n.toLocaleString('tr-TR') : '–';
const point = p => Array.isArray(p) ? '(' + p.map(number).join(', ') + ') m' : '–';

function fieldValue(key, value, ctx) {
  switch (key) {
    case 'uid': return [ctx.items?.find(it => it.uid === value)?.name, '#' + value].filter(Boolean).join(' ');
    case 'room': return [ctx.rooms?.find(r => r.room === value)?.name, '#' + value].filter(Boolean).join(' ');
    case 'wall': return '#' + value;
    case 'face': return value === 4 ? 'Sağ' : value === 5 ? 'Sol' : '–';
    case 'kind': return Object.hasOwn(kinds, value) ? kinds[value] : '–';
    case 'a': case 'b': return point(value);
    case 'points': return Array.isArray(value) ? value.map(point).join(' → ') : '–';
    case 'rot': return number(value) + '°';
    case 'x': case 'y': case 'w': case 'd': case 'h': case 'thickness': case 'sill': return number(value) + ' m';
    default: return value;
  }
}

function describe(box, action, ctx) {
  const list = el('dl', '');
  for (const key of Object.keys(fields)) {
    if (!Object.hasOwn(action, key)) continue;
    const title = key === 'name' && action.type === 'floor' ? 'Kaplama' : fields[key];
    list.append(el('dt', title), el('dd', fieldValue(key, action[key], ctx)));
  }
  box.append(el('strong', actionNames[action.type]), list);
}

async function post(path, body, signal) {
  const response = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  const data = await response.json().catch(() => null);
  if (response.status === 401) throw new Error('Yetki gerekiyor. Homeplot’u erişim bağlantısıyla aç.');
  if (!response.ok || !data || data.error) throw new Error(data?.error || 'Yanıt alınamadı. Model ayarlarını kontrol et.');
  return data;
}

export function initChat({ context, tools, apply }) {
  const $ = id => document.getElementById('chat' + id);
  const panel = $('Panel'), toggle = $('Toggle'), input = $('Text'), log = $('Log'), scroll = $('Scroll');
  const threads = new Map();
  let thread;

  function bottom() { scroll.scrollTop = scroll.scrollHeight; }
  function update() {
    const { busy, proposal, image, status } = thread;
    $('Intro').hidden = !!thread.nodes.length;
    $('Status').textContent = status || '';
    $('Send').disabled = !!(busy || proposal || (!input.value.trim() && !image));
    $('Attach').disabled = $('Remove').disabled = !!busy;
    $('Preview').hidden = !image;
    const preview = $('Preview').querySelector('img');
    if (!image) preview.removeAttribute('src');
    else if (preview.src !== image) preview.src = image;
  }

  function sync(ctx = context()) {
    const key = scope(ctx);
    const variantName = document.getElementById('varBtn')?.textContent.replace(/ ▾$/, '');
    $('Scope').textContent = [label(ctx.project), variantName || label(ctx.variant)].join(' · ');
    if (thread?.key === key) return true;
    if (thread) {
      thread.draft = input.value;
      thread.controller?.abort();
      if (thread.proposal) dismiss(thread, 'Varyant değişti. Öneri iptal edildi.');
    }
    if (!threads.has(key)) threads.set(key, { key, nodes: [], messages: [] });
    thread = threads.get(key);
    input.value = thread.draft || '';
    log.replaceChildren(...thread.nodes);
    update();
    bottom();
    return false;
  }

  function show(open) {
    if (open && !document.getElementById('notesPanel').hidden) document.getElementById('notesBtn').click();
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (!open) return toggle.focus();
    sync();
    bottom();
    input.focus();
  }
  for (const id of ['ptBtn', 'notesBtn']) {
    document.getElementById(id).addEventListener('click', () => {
      panel.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
    });
  }
  toggle.hidden = false;
  toggle.onclick = () => show(panel.hidden);
  $('Close').onclick = () => show(false);
  $('Settings').onclick = () => document.getElementById('aiSetup').click();
  new MutationObserver(() => { if (thread) sync(); }).observe(document.getElementById('variants'), { childList: true, subtree: true });
  panel.onkeydown = e => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Escape') show(false);
    if (e.target === input && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!$('Send').disabled) $('Form').requestSubmit();
    }
  };
  input.oninput = update;
  $('Intro').onclick = e => {
    if (e.target.tagName !== 'BUTTON') return;
    input.value = e.target.textContent;
    input.focus();
    update();
  };

  function attach(t, image) {
    if (!sync() || thread !== t || t.busy) return;
    t.image = image;
    t.status = '';
    update();
    input.focus();
  }
  $('Remove').onclick = () => attach(thread, null);
  $('Attach').onclick = () => $('File').click();
  $('File').onchange = e => {
    const file = e.target.files[0], t = thread;
    e.target.value = '';
    if (!file || !sync() || t.busy) return;
    run(t, 'Görsel okunuyor…', async signal => {
      if (file.size > 8 * 1024 * 1024) throw new Error('En fazla 8 MB boyutunda görsel ekle.');
      const reader = new FileReader();
      const image = await new Promise((resolve, reject) => {
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Görsel okunamadı.'));
        reader.readAsDataURL(file);
      });
      if (!validImage(image)) throw new Error('PNG, JPEG veya WebP görseli seç.');
      if (!signal.aborted) t.image = image;
    });
  };

  function line(t, kind, text) {
    const row = el('div', text, 'chat-' + kind);
    if (kind === 'user' || kind === 'assistant') row.prepend(el('span', kind === 'user' ? 'Sen: ' : 'Homeplot: ', 'sr-only'));
    t.nodes.push(row);
    if (thread === t) { log.append(row); update(); bottom(); }
    return row;
  }
  function picture(t, row, image, alt) {
    const img = Object.assign(el('img', ''), { src: image, alt });
    img.onload = () => { if (thread === t) bottom(); };
    const link = Object.assign(el('a', 'İndir'), { href: image, download: 'homeplot.' + image.split(/[\/;]/)[1] });
    const reuse = el('button', 'Yeniden kullan');
    reuse.onclick = () => attach(t, image);
    row.append(img, link, reuse);
  }

  async function run(t, status, task) {
    if (t.busy) return;
    t.controller = new AbortController();
    t.busy = true;
    t.status = status;
    update();
    try { await task(t.controller.signal); }
    catch (err) {
      const message = t.controller.signal.aborted ? 'Varyant değişti. İstek durduruldu.' :
        err instanceof TypeError ? 'Bağlantı kurulamadı. Tekrar dene.' : err.message;
      line(t, 'error', message).setAttribute('role', 'alert');
    } finally {
      t.busy = false;
      t.status = '';
      t.controller = null;
      if (thread === t) { update(); bottom(); }
    }
  }

  function check(t, snapshot, signal) {
    const now = context();
    if (!sync(now) || signal.aborted || t !== thread || JSON.stringify(now) !== snapshot)
      throw new Error('Tasarım değişti. Güncel tasarımla tekrar dene.');
  }

  function dismiss(t, text) {
    t.proposal.replaceChildren(text);
    t.proposal = null;
    t.messages.push({ role: 'user', content: text });
    if (thread === t) update();
  }

  async function ask(t, ctx, image, signal, autoSearches = 0) {
    const snapshot = JSON.stringify(ctx);
    const { reply, actions = [] } = await post('/api/chat', {
      messages: t.messages.slice(-30), context: ctx, tools: tools + imageTool, image: image || undefined,
    }, signal);
    check(t, snapshot, signal);
    if (typeof reply !== 'string' || !Array.isArray(actions) || (!actions.length && !reply.trim()) ||
        actions.some(a => !a || typeof a.type !== 'string' || !Object.hasOwn(actionNames, a.type) || (a.type === 'image' && (typeof a.prompt !== 'string' || !a.prompt.trim()))))
      throw new Error('Modelin yanıtı anlaşılamadı. Tekrar dene.');
    const hasImage = actions.some(a => a.type === 'image');
    if (hasImage && actions.length !== 1)
      throw new Error('Her onayda yalnızca bir görsel oluşturabilirsin. Görselleri ve diğer işlemleri ayrı ayrı iste.');
    if (reply.trim()) line(t, 'assistant', reply);
    t.messages.push({ role: 'assistant', content: actions.length ? reply + '\n' + JSON.stringify(actions) : reply });
    if (!actions.length) return;

    // Only a single read-only lookup may continue without a click. Bound repeated model requests.
    const search = actions.length === 1 && actions[0].type === 'search';
    if (search && autoSearches < 2) {
      const result = await apply(actions);
      check(t, snapshot, signal);
      line(t, 'tool', 'Katalogda arandı · ' + actions[0].query);
      t.messages.push({ role: 'user', content: 'Katalog sonucu: ' + result });
      return ask(t, ctx, image, signal, autoSearches + 1);
    }
    const box = t.proposal = line(t, 'tool', 'Onayını bekliyor');
    if (actions.some(a => ['wall', 'room', 'opening'].includes(a.type)))
      box.append(el('p', 'Bu plan değişikliği tüm tasarımları etkiler.'));
    for (const action of actions) describe(box, action, ctx);
    const buttons = el('div', '', 'chat-row');
    const accept = el('button', hasImage ? 'Görsel oluştur' : 'Onayla ve uygula', 'chat-accept');
    const cancel = el('button', 'Vazgeç');
    buttons.append(accept, cancel);
    box.append(buttons);
    cancel.onclick = () => { dismiss(t, 'Öneri reddedildi.'); input.focus(); };
    accept.onclick = () => {
      if (!sync() || t !== thread || t.proposal !== box || t.busy) return;
      t.proposal = null;
      buttons.remove();
      box.firstChild.textContent = 'Onay verildi';
      input.focus();
      run(t, 'İşleniyor…', async nextSignal => {
        check(t, snapshot, nextSignal);
        if (hasImage) {
          const { prompt } = actions[0];
          t.status = 'Görsel oluşturuluyor…';
          update();
          const data = await post('/api/chat/image', { prompt, image: image || undefined }, nextSignal);
          check(t, snapshot, nextSignal);
          if (!validImage(data.image)) throw new Error('Geçerli bir görsel alınamadı.');
          picture(t, line(t, 'assistant', 'Görsel hazır.'), data.image, prompt);
          t.messages.push({ role: 'assistant', content: 'Görsel oluşturuldu: ' + prompt });
          return;
        }
        const result = await apply(actions);
        line(t, 'tool', search && !result.startsWith('Hata:') ? 'Katalogda arandı · ' + actions[0].query : result);
        t.messages.push({ role: 'user', content: 'İşlem sonucu: ' + result });
        const after = context();
        if (!sync(after) || nextSignal.aborted || thread !== t) return;
        t.status = 'Sonuç değerlendiriliyor…';
        update();
        await ask(t, after, search ? image : null, nextSignal);
      });
    };
  }

  $('Form').onsubmit = e => {
    e.preventDefault();
    const ctx = context();
    if (!sync(ctx) || thread.busy || thread.proposal || $('Send').disabled) return;
    const t = thread, image = t.image;
    const content = input.value.trim() || 'Bu görseli değerlendir.';
    input.value = '';
    t.image = null;
    t.messages.push({ role: 'user', content });
    const row = line(t, 'user', content);
    if (image) picture(t, row, image, 'Eklediğin görsel');
    input.focus();
    run(t, 'Yanıt hazırlanıyor…', signal => ask(t, ctx, image, signal));
  };
}
