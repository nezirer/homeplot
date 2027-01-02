// The hint bar's content: a few [keys, label] items for what can be done right now, and the full shortcut list that the
// Yardım window shows (the bar's "?" button). Keys are drawn as key caps; mouse and touch gestures count as keys.
// Kept short (about four), in priority order: the bar drops them from the end when the view is too narrow. The rest is in shortcuts().

const combo = (mod, key) => (mod === '⌘' ? mod + key : `${mod}+${key}`);
const DEL = [['Del'], 'sil'];
const ESC_STOP = [['Esc'], 'vazgeç'];

// c = { mode: 1|2|3, tool, touch, mod, locked (Gez pointer lock),
//       sel: null | { locked, electrical }, struct: null|'draw'|'room'|'place'|'wall'|'opening' }
export function hintItems(c) {
  const t = c.touch;
  if (c.mode === 3) {
    if (t) return [[['Sürükle'], 'etrafa bak'], [['Oklar'], 'yürü']];
    return [
      !c.locked && [['Tıkla'], 'fareyle bak'],
      [['W', 'A', 'S', 'D'], 'yürü'],
      c.locked && [['Esc'], 'fareyi bırak'],
      [['R', 'F'], 'yükseklik'],
      [['Q', 'E'], 'dön'],
      [['Shift'], 'koş'],
    ].filter(Boolean);
  }
  const click = t ? 'Dokun' : 'Tıkla';
  switch (c.tool) {
    case 'paint': return [[[click], c.mode === 1 ? 'duvarın bir yüzünü boya' : 'duvar yüzünü boya']];
    case 'floor': return [[[click], 'odanın zeminini kapla']];
    case 'note': return [[[click], 'not bırak'], !t && [[combo(c.mod, 'Enter')], 'kaydet']].filter(Boolean);
    case 'measure': return [[[click], 'iki nokta ölç'], !t && ESC_STOP].filter(Boolean);
    case 'struct': return structItems(c, click);
  }
  if (!c.sel) {
    if (t) return [[['Dokun'], 'eşya seç'], [['Sürükle'], c.mode === 1 ? 'kaydır' : 'döndür'], [['İki parmak'], 'yakınlaş']];
    return c.mode === 1
      ? [[['Tıkla'], 'eşya seç'], [['Sağ sürükle'], 'kaydır'], [['Tekerlek'], 'yakınlaş']]
      : [[['Sürükle'], 'döndür'], [['Sağ sürükle'], 'kaydır'], [['Tekerlek'], 'yakınlaş'], [['H'], 'duvar yüksekliği']];
  }
  if (c.sel.locked) return t ? [[['Kilit'], 'paneldeki düğmeyle aç']] : [[['L'], 'kilidi aç'], [['Esc'], 'seçimi bırak']];
  if (t) return [[['Sürükle'], 'taşı']];
  return [
    [['Sürükle'], 'taşı'],
    !c.sel.electrical && [['R'], 'döndür'],
    DEL,
    [[combo(c.mod, 'D')], 'kopyala'],
  ].filter(Boolean);
}

function structItems(c, click) {
  const t = c.touch;
  const items = {
    draw: [[[click], 'köşe ekle'], [['Sayı', 'Enter'], 'ölçüyle çiz'], [['Esc'], 'bitir'], [['Alt'], 'serbest']],
    room: [[[click], 'köşe ekle, ilk köşede biter'], ESC_STOP],
    place: [[[click], 'duvara yerleştir'], ESC_STOP],
    wall: [[['Sürükle'], 'duvarı taşı'], [['Shift'], 'yalnız bu duvar'], DEL, [['Alt'], 'serbest']],
    opening: [[['Sürükle'], 'duvarda kaydır'], DEL],
  }[c.struct] || [[[click], 'duvar, kapı, oda seç'], [['Sürükle'], 'taşı'], [[combo(c.mod, 'Z')], 'geri al']];
  // on touch only gestures remain: there is no keyboard
  return t ? items.filter(([k]) => k[0] === click || k[0] === 'Sürükle') : items;
}

// The whole list, shown in Yardım → Klavye ve fare kısayolları.
export const shortcuts = (mod) => [
  ['Her yerde', [
    [['1', '2', '3'], 'Plan, 3D Dekor, Gez'], [[mod, 'Z'], 'geri al'], [[mod, 'Shift', 'Z'], 'ileri al'],
    [['Esc'], 'işlemden çık'], [['?'], 'yardım'],
  ]],
  ['Plan ve 3D: görünüm', [
    [['Sağ sürükle'], 'kaydır'], [['Tekerlek'], 'yakınlaş'], [['Sürükle'], '3D’de boş alanda: evi döndür'], [['H'], '3D’de yarım duvar'],
  ]],
  ['Eşyalar', [
    [['Sürükle'], 'taşı (duvara yaslanır)'], [['Alt'], 'taşırken duvara yapışmasın'], [['Shift'], 'köşeden oranlı büyüt'],
    [['R'], '90° döndür (Shift ile 15°)'], [['L'], 'kilitle, kilidi aç'], [[mod, 'D'], 'kopyala'], [['Del'], 'sil'],
    [['←', '↑', '→', '↓'], '5 cm kaydır (Shift ile 1 cm)'],
  ]],
  ['Gez', [
    [['Tıkla'], 'fareyle bak'], [['W', 'A', 'S', 'D'], 'yürü'], [['Q', 'E'], 'dön'], [['Shift'], 'koş'], [['Esc'], 'fareyi bırak'],
    [['R', 'F'], 'kamerayı yükselt, alçalt'], [['G'], 'normal göz yüksekliği'], [['O'], 'baktığın kapıyı aç, kapat'],
    [['1', '2'], 'Gez’den çık'], [['Dokunmatik'], 'parmakla sürükleyip bak, sağ alttaki oklarla yürü'],
  ]],
  ['Araçlar', [
    [['Duvar boya'], 'renk seç, duvarın bir yüzüne tıkla (planda boyanacak yüze yakın). “Tüm duvarlar” hepsini boyar'],
    [['Zemin'], 'kaplama seç, odaya tıkla'],
    [['Not'], `plana ya da 3D’de duvara, eşyaya, zemine tıkla ve yaz; ${mod}+Enter kaydeder`],
    [['Ölç'], 'iki noktaya tıkla (duvar ve eşya köşelerine yapışır); Esc iptal'],
  ]],
  ['Yapı', [
    [['Sürükle'], 'duvarı taşı; kapıyı, pencereyi duvarda kaydır'], [['Shift'], 'yalnız bu duvarı taşı'], [['Alt'], 'ızgaraya bağlı kalma'],
    [['Del'], 'duvarı ya da açıklığı sil'], [['Duvar çiz'], 'başlangıç noktasına tıklayınca kapanır, odalar oluşur'],
    [['Sayı', 'Enter'], 'çizerken duvar uzunluğu (cm)'],
  ]],
];

// <span class="hi"><kbd>…</kbd>label</span>
export function hintNode([keys, label]) {
  const el = (tag, props) => Object.assign(document.createElement(tag), props);
  const n = el('span', { className: 'hi' });
  n.append(...keys.map((k) => el('kbd', { textContent: k })), el('span', { textContent: label }));
  return n;
}
