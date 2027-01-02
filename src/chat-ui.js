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

async function providerScope(signal) {
  const response = await fetch('/api/chat/scope', { signal, cache: 'no-store' });
  const data = await response.json();
  if (!response.ok || !data.scope) throw new Error(data.error || 'Model ayarları doğrulanamadı.');
  return data.scope;
}

export function initChat({ context, tools, apply, revision = () => null, preview = actions => actions }) {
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
    $('Attach').disabled = $('Remove').disabled = !!(busy || proposal);
    for (const button of log.querySelectorAll('.chat-reuse')) button.disabled = !!(busy || proposal);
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
      if (!thread.generating) thread.controller?.abort();
      if (thread.proposal) dismiss(thread, 'Varyant değişti. Öneri iptal edildi.');
    }
    if (!threads.has(key)) threads.set(key, { key, nodes: [], messages: [] });
    thread = threads.get(key);
    threads.delete(key);
    threads.set(key, thread);
    trimThreads();
    input.value = thread.draft || '';
    log.replaceChildren(...thread.nodes);
    update();
    bottom();
    return false;
  }

  function trimThreads() {
    for (const [key, t] of threads) {
      if (threads.size <= 6) break;
      if (t !== thread && !t.busy) threads.delete(key);
    }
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
    if (e.key === 'Tab' && matchMedia('(max-width: 760px), (max-height: 510px)').matches) {
      const stops = [...panel.querySelectorAll('button:enabled, textarea, a[href], [tabindex="0"]')]
        .filter(node => node.getClientRects().length);
      if (e.target === (e.shiftKey ? stops[0] : stops.at(-1))) {
        e.preventDefault();
        (e.shiftKey ? stops.at(-1) : stops[0]).focus();
      }
    }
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
    if (!sync() || thread !== t || t.busy || t.proposal) return;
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
    if (!file || !sync() || t.busy || t.proposal) return;
    run(t, 'Görsel okunuyor…', async signal => {
      if (file.size > 7 * 1024 * 1024) throw new Error('En fazla 7 MB boyutunda görsel ekle.');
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
    if (t.nodes.length > 60) t.nodes.shift().remove();
    if (thread === t) { log.append(row); update(); bottom(); }
    return row;
  }
  function picture(t, row, image, alt) {
    const img = Object.assign(el('img', ''), { src: image, alt });
    img.onload = () => { if (thread === t) bottom(); };
    const link = Object.assign(el('a', 'İndir'), { href: image, download: 'homeplot.' + image.split(/[\/;]/)[1] });
    const reuse = el('button', 'Yeniden kullan', 'chat-reuse');
    reuse.onclick = () => attach(t, image);
    row.append(img, link, reuse);
    const pictures = t.nodes.filter(node => node.querySelector('.chat-reuse'));
    if (pictures.length > 3) pictures[0].replaceChildren('Önceki görsel bellekten kaldırıldı.');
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
      t.generating = false;
      t.messages = t.messages.slice(-30);
      t.busy = false;
      trimThreads();
      t.status = '';
      t.controller = null;
      if (thread === t) { update(); bottom(); }
    }
  }

  function check(t, snapshot, signal) {
    const now = context();
    if (!sync(now) || signal.aborted || t !== thread || JSON.stringify(now) !== snapshot.summary || revision() !== snapshot.revision)
      throw new Error('Tasarım değişti. Güncel tasarımla tekrar dene.');
  }

  function dismiss(t, text) {
    t.proposal.replaceChildren(text);
    t.proposal = null;
    t.messages.push({ role: 'user', content: text });
    if (thread === t) update();
  }

  async function ask(t, ctx, image, signal, autoSearches = 0) {
    const snapshot = { summary: JSON.stringify(ctx), revision: revision() };
    const { reply, actions = [] } = await post('/api/chat', {
      scope: t.provider, messages: t.messages.slice(-30), context: ctx, tools: tools + imageTool, image: image || undefined,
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
    const displayed = preview(actions);
    const box = t.proposal = line(t, 'tool', 'Onayını bekliyor');
    if (actions.some(a => ['wall', 'room', 'opening'].includes(a.type)))
      box.append(el('p', 'Bu plan değişikliği tüm tasarımları etkiler.'));
    if (hasImage && image) box.append(Object.assign(el('img', ''), { src: image, alt: 'Kullanılacak görsel' }));
    for (const action of displayed) describe(box, action, ctx);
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
      box.querySelector('img')?.remove();
      input.focus();
      run(t, 'İşleniyor…', async nextSignal => {
        if (await providerScope(nextSignal) !== t.provider) throw new Error('Model değişti. İsteğini yeniden gönder.');
        check(t, snapshot, nextSignal);
        if (hasImage) {
          const { prompt } = actions[0];
          t.status = 'Görsel oluşturuluyor…';
          update();
          // Keep the paid result in its originating thread even after a variant switch.
          t.generating = true;
          const data = await post('/api/chat/image', { scope: t.provider, prompt, image: image || undefined }, nextSignal);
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
    const version = revision();
    const row = line(t, 'user', content);
    if (image) picture(t, row, image, 'Eklediğin görsel');
    input.focus();
    run(t, 'Yanıt hazırlanıyor…', async signal => {
      const provider = await providerScope(signal);
      if (signal.aborted || thread !== t || version !== revision()) throw new Error('Tasarım değişti. Tekrar dene.');
      if (t.provider && provider !== t.provider) {
        t.messages = [];
        line(t, 'tool', 'Model ayarları değişti. Önceki mesajlar yeni modele gönderilmeyecek.');
      }
      t.provider = provider;
      t.messages.push({ role: 'user', content });
      await ask(t, ctx, image, signal);
    });
  };
}
