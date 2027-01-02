// "Nasıl kullanılır": the in-app help window (start screen and editor). Any element with [data-help] opens it; "?" does too.
// Static text only, built with textContent (nothing from a plan or a user ever goes in).
import { MOD, overlayOpen } from './dialogs.js';
import { shortcuts, hintNode } from './hints.js';

// [title, paragraphs, image?]: image = [file in assets/help/, width, height, alt]; the ones that show motion are animated WebP.
const IMG = (file, w, h, alt) => ['assets/help/' + file + '.webp', w, h, alt];
const SECTIONS = [
  ['İlk projen', [
    'Projeler ekranında Yeni proje’yi seç. Tek odayla başlamak için Boş dikdörtgen’i aç ve iç ölçüleri santimetre olarak gir. Kat planın varsa fotoğrafını ya da DXF dosyasını kullanabilirsin.',
    'Plan ve tasarım bu bilgisayarda saklanır. Tüm projeleri Ayarlar → Veri ve Yedekleme bölümünden yedekleyebilirsin. Kopya almak için ⋯ menüsünden Proje yedeğini indir’i seç. Yedeği Projeler ekranında Yedekten aç ile geri yükle.',
  ], IMG('ilk-proje', 640, 350, 'Projeler ekranı: proje kartı, Yeni proje düğmesi ve katalog')],
  ['Plan, 3D Dekor ve Gez', [
    '1 ile Plan’a, 2 ile 3D Dekor’a geç. Tekerlekle yakınlaş, sağ tuşla sürükleyerek kaydır. 3D’de boş alanda sürükleyip evi döndür. H ile duvarları alçalt ve odaların içine bak.',
    '3 ile Gez’i aç. Sahneye tıkla, fareyle bak, W, A, S, D ile yürü. Q ve E ile dön, Shift ile hızlan. Esc fareyi serbest bırakır. Dokunmatik ekranda parmağınla bak, sağ alttaki oklarla yürü.',
    'Kapıyı açıp kapatmak için Gez’de ona bakıp tıkla ya da O’ya bas (dokunmatikte dokun). 3D Dekor’da kapıya tıklamak yeter. Ne kadar açık durduğunu Yapı’da kapıyı seçip ayarlarsın.',
  ], IMG('gorunumler', 640, 488, 'Aynı daire sırayla Plan, 3D Dekor ve Gez görünümünde')],
  ['Duvar çizme ve düzenleme', [
    'Sağdaki Yapı aracını aç, soldaki Elemanlar’dan Dış duvar (25 cm) ya da İç duvar (10 cm) kartını seç. İlk köşeye, sonra sırayla diğer köşelere tıkla. İlk köşeye dönünce oda oluşur. Bitir ile çizimden çık.',
    'Ölçüyle çizmek için ilk köşeyi seç, uzunluğu santimetre olarak yaz ve açıyı gir. 250 cm ve 90° yukarı doğru 2,5 m duvar çizer. Sağ 0°, sol 180°, aşağı 270°. Uygula’ya ya da Enter’a bas. Yönü fareyle göstereceksen açıyı boş bırak.',
    'Duvarı seçip kalınlığını değiştir ya da sürükleyip taşı. Aynı hizadaki duvarlar yerinde kalsın istersen sürüklemeye Shift ile başla. Alt basılıyken duvar ızgaraya bağlı kalmadan taşınır.',
  ], IMG('duvar-surukle', 640, 488, 'Yapı aracıyla bir iç duvarı sürüklemek: duvarın iki yanındaki odaların alanı değişir')],
  ['Kapı, pencere ve oda ekleme', [
    'Elemanlar’da bir kapı ya da pencere kartına, sonra duvara tıkla. Kartı duvara sürüklemek de olur. Açıklığı duvar boyunca kaydırabilir, seçip ölçülerini değiştirebilirsin.',
    'Oda çiz ile köşeleri işaretle, sonra ilk köşeye dön. Yapı aracıyla odaya tıklayıp adını ve zeminini değiştir. Duvarlar zaten çiziliyse Odaları duvarlardan oluştur eksik odaları ekler.',
  ], IMG('yapi-elemanlari', 640, 457, 'Elemanlar sekmesi: kapı kartları solda, plan sağda')],
  ['Eşya yerleştirme ve tasarımları karşılaştırma', [
    'Katalog’dan bir eşyayı plana sürükle. Karta tıklarsan eşya uygun bir boşluğa konur. Taşı aracıyla eşyayı seçip ölçülerini değiştir. R döndürür, L kilitler ya da kilidi açar, ' + MOD + '+D kopyalar.',
    'Başka bir yerleşim denemek için üstteki tasarım menüsünden Yeni varyant (kopya) seç. İki tasarım olunca üstte çıkan Karşılaştır düğmesi ikisini aynı kameradan gezdirir (ayırıcıyla ya da yan yana), farkları ve ürün tutarını listeler; bir farka tıklayınca oraya gider. Görseli indir ile paylaş, Bunu kullan ile beğendiğine geç. Duvarlar, notlar ve katalog istekleri tüm varyantlarda ortaktır.',
  ], IMG('esya-yerlestir', 640, 400, 'Katalogdaki bir karta tıklayınca eşya plana yerleşir ve ölçü paneli açılır')],
  ['Duvar boyama, zemin, ölçüm ve notlar', [
    'Duvar boya ile bir renk seç, duvarın boyanacak yüzüne tıkla. Zemin için kaplamayı seçip odaya tıkla.',
    'Ölç ile iki nokta işaretle. Eşya seçiliyken duvarlara olan uzaklıklar da görünür. Not aracıyla sahnede bir yer seç ve notunu yaz. ' + MOD + '+Enter kaydeder.',
  ], IMG('olc', 640, 488, 'Ölç aracı salonun genişliğini 645 cm olarak gösteriyor')],
  ['Alışveriş listesi ve dosyalar', [
    'Liste’de ürünlerin markasını, birim fiyatını ve bağlantısını düzenle. CSV indir tabloyu verir, Yazdır / PDF listeyi yazdırır.',
    'Dosya menüsünden (⋯) ölçülü planı SVG olarak indirebilir ya da plan, liste ve renderları içeren bir HTML sunumu oluşturabilirsin.',
  ], IMG('liste', 640, 424, 'Ürün listesi: ölçü, adet, marka, birim fiyat ve bağlantı sütunları')],
  ['Görüntü kaydetme ve render', [
    'Sağ alttaki kamerayı aç. Ekranı hemen kaydetmek için Anlık görüntü’yü seç.',
    'Render için önce 3D Dekor ya da Gez’de kadrajı ayarla. Kameradan Render’ı aç, ışığı ve kaliteyi seç, Render al’a bas. Biten görüntüyü stüdyonun galerisinde bulursun.',
    'Stüdyoda Mercek ile ne kadar geniş görüneceğini seçersin: Geniş daha çok yer gösterir ama kenarları gerer, Doğal iç mekâna en yakın görünümdür. Altındaki düğmelerle yürüyebilir, dönebilir ve yüksekliği ayarlayabilirsin. Gez’de gündüz parlaklık kendiliğinden ayarlanır.',
  ], IMG('render', 640, 392, 'Render stüdyosu: kamera önizlemesi, aydınlatma ayarları ve galeri')],
  ['Yapay zekâ', [
    'Ayarlar → Yapay zekâ bölümünde Claude Code, Codex, Gemini ya da API anahtarı seç. Fotoğraftan proje oluşturabilir, katalog isteklerinden model üretebilir, notlarını plana uygulatabilirsin.',
    'İşleri soldaki Yapay zekâ sekmesinden izle. Fotoğraftan oluşturulan plan yeni proje olarak açılır. Ölçüleri kontrol et.',
  ], IMG('yapay-zeka', 640, 569, 'Ayarlar penceresinin Yapay zekâ bölümü: çalıştırıcı seçimi')],
  ['Klavye ve fare kısayolları', [
    'Projeler ekranında / katalog aramasını açar. Diğer kısayollar aşağıda.',
  ]],
];

let dlg, keysBox;
function build() {
  const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  dlg = el('dialog', { className: 'ask-dialog help-dialog' });
  dlg.setAttribute('aria-labelledby', 'helpTitle');
  const head = el('div', { className: 'help-head' }, el('h2', { id: 'helpTitle', textContent: 'Nasıl kullanılır?' }));
  const close = el('button', { type: 'button', textContent: '✕' }); close.setAttribute('aria-label', 'Kapat'); close.onclick = () => dlg.close();
  head.append(close);
  const body = el('div', { className: 'help-body' });
  SECTIONS.forEach(([title, paras, img], i) => {
    const pic = img && el('img', { src: img[0], width: img[1], height: img[2], alt: img[3], loading: 'lazy' });
    const d = el('details', {}, el('summary', { textContent: title }), ...(pic ? [pic] : []), ...paras.map((t) => el('p', { textContent: t })));
    d.open = i < 2;
    body.append(d);
  });
  keysBox = body.lastChild;
  for (const [group, items] of shortcuts(MOD)) keysBox.append(el('h3', { textContent: group }), el('ul', { className: 'keys' }, ...items.map((it) => el('li', {}, hintNode(it)))));
  if (!document.body.classList.contains('start')) { // the tour points at the editor's UI
    const tour = el('button', { type: 'button', className: 'on', textContent: 'Turu başlat' });
    tour.onclick = () => { dlg.close(); import('./tour.js').then((m) => m.startTour()); };
    head.insertBefore(tour, close);
  }
  dlg.append(head, body);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // backdrop
  document.body.append(dlg);
}

export function openHelp(section) {
  if (dlg?.open || overlayOpen()) return;
  if (!dlg) build();
  dlg.showModal();
  if (section === 'keys') { keysBox.open = true; keysBox.scrollIntoView(); keysBox.querySelector('summary').focus({ preventScroll: true }); }
}

// While open, dialogs.js (capture listener, `.ask-dialog[open]`) keeps every keydown away from the app's shortcuts; Esc, Tab and scrolling stay native.
addEventListener('click', (e) => { if (e.target.closest?.('[data-help]')) { e.preventDefault(); openHelp(); } });
addEventListener('keydown', (e) => {
  if (e.key !== '?' || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable]') || overlayOpen()) return;
  e.preventDefault(); openHelp();
});
