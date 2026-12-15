// "Nasıl kullanılır": the in-app help window (start screen and editor). Any element with [data-help] opens it; "?" does too.
// Static text only, built with textContent (nothing from a plan or a user ever goes in).
import { MOD, overlayOpen } from './dialogs.js';

const SECTIONS = [
  ['İlk projen', [
    'Projeler ekranında Yeni proje’yi seç. Tek bir odayla başlamak için Boş dikdörtgen’i aç ve iç ölçüleri santimetre olarak gir. Bir kat planın varsa fotoğrafını veya DXF dosyasını kullanabilirsin.',
    'Plan bu bilgisayarda, eşya düzeni bu tarayıcıda saklanır. Bir kopya almak için ⋯ menüsünden Proje yedeğini indir’i seç. Yedeği Projeler ekranında Yedekten aç ile geri yükleyebilirsin.',
  ]],
  ['Plan, 3D Dekor ve Gez', [
    '1 ile Plan’a, 2 ile 3D Dekor’a geç. Tekerlekle yakınlaş, sağ tuşla sürükleyerek kaydır. 3D’de boş alanda sürükleyerek evi döndür. H ile duvarları alçaltıp odaların içine bakabilirsin.',
    '3 ile Gez’i aç. Sahneye tıkla, fareyle bak ve W, A, S, D ile yürü. Q ve E ile dön, Shift ile hızlan. Esc fareyi serbest bırakır. Dokunmatik ekranda parmağınla bak, sağ alttaki oklarla yürü.',
  ]],
  ['Duvar çizme ve düzenleme', [
    'Sağdaki Yapı aracını aç ve Duvar çiz’i seç. Dış duvar 25 cm, iç duvar 10 cm kalınlığındadır. İlk köşeyi seçip sırayla diğer köşelere tıkla. İlk köşeye dönünce oda oluşur. Bitir ile çizimden çık.',
    'Ölçüyle çizmek için ilk köşeyi seç, uzunluğu santimetre olarak yaz ve açı gir. Örneğin 250 cm ve 90° ile yukarı doğru 2,5 m duvar çizersin. Sağa 0°, sola 180°, aşağı 270° kullan. Uygula’ya veya Enter’a bas. Fareyle yön göstereceksen açıyı boş bırak.',
    'Bir duvarı seçerek kalınlığını değiştir veya sürükleyerek taşı. Aynı hizadaki diğer duvarları yerinde bırakmak için sürüklemeye Shift ile başla. Alt tuşunu basılı tutarsan duvarı ızgaradan bağımsız taşıyabilirsin.',
  ]],
  ['Kapı, pencere ve oda ekleme', [
    'Yapı’da Kapı ekle veya Pencere ekle’yi seçip duvara tıkla. Farklı türler için Elemanlar sekmesinden bir kartı duvara sürükle. Açıklığı duvar boyunca kaydırabilir, seçip ölçülerini değiştirebilirsin.',
    'Oda çiz ile köşeleri işaretle ve ilk köşeye dön. Yapı aracıyla odanın içine tıklayarak adını ve zeminini değiştir. Duvarlar zaten çiziliyse Odaları duvarlardan oluştur eksik odaları ekler.',
  ]],
  ['Eşya yerleştirme ve tasarımları karşılaştırma', [
    'Katalog’dan bir eşyayı plana sürükle. Karta tıklarsan eşya uygun bir boşluğa yerleşir. Taşı aracıyla eşyayı seçip ölçülerini değiştir. R döndürür, L kilitler veya kilidi açar, ' + MOD + '+D kopyalar.',
    'Başka bir yerleşimi denemek için üstteki tasarım menüsünden Yeni varyant (kopya) seç. Karşılaştır ile iki tasarımı yan yana görebilirsin. Duvarlar, notlar ve katalog istekleri tüm varyantlarda ortaktır.',
  ]],
  ['Duvar boyama, zemin, ölçüm ve notlar', [
    'Duvar boya ile bir renk seç ve duvarın boyanacak yüzüne tıkla. Zemini değiştirmek için Zemin’den kaplamayı seçip odaya tıkla.',
    'Ölç ile iki noktayı işaretle. Eşya seçiliyken duvarlara olan uzaklıklar da görünür. Not aracıyla sahnede bir yer seçip notunu yaz. ' + MOD + '+Enter ile kaydet.',
  ]],
  ['Alışveriş listesi ve dosyalar', [
    'Liste’de ürünlerin markasını, birim fiyatını ve bağlantısını düzenle. CSV indir ile tabloyu al veya Yazdır / PDF ile alışveriş listesini yazdır.',
    'Dosya menüsünden (⋯) ölçülendirilmiş planı SVG olarak indirebilir veya plan, liste ve renderları içeren bir HTML sunumu oluşturabilirsin.',
  ]],
  ['Görüntü kaydetme ve render', [
    'Sağ alttaki kamerayı aç. Ekrandaki görüntüyü hemen almak için Anlık görüntü’yü seç.',
    'Render için önce 3D Dekor veya Gez’de kadrajı ayarla. Kameradan Render’ı aç, ışığı ve kaliteyi seçip Render al’a bas. Tamamlanan görüntüyü stüdyonun galerisinde bulabilirsin.',
  ]],
  ['Yapay zekâ', [
    'Ayarlar → Yapay zekâ bölümünde Claude Code, Codex, Gemini veya API anahtarı seç. Fotoğraftan proje oluşturabilir, katalog isteklerinden model üretebilir veya notlarını plana uygulatabilirsin.',
    'İşleri soldaki Yapay zekâ sekmesinden takip et. Fotoğraftan oluşturulan plan yeni bir proje olarak açılır. Ölçüleri kontrol et.',
  ]],
  ['Klavye kısayolları', [
    '1 / 2 / 3 görünümü değiştirir. R eşyayı döndürür, L kilidi değiştirir, Del seçileni siler. ' + MOD + '+Z geri alır, ' + MOD + '+Shift+Z yineler.',
    'Esc işlemden çıkar. Projeler ekranında / katalog aramasını, ? bu kılavuzu açar.',
  ]],
];

let dlg;
function build() {
  const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  dlg = el('dialog', { className: 'ask-dialog help-dialog' });
  dlg.setAttribute('aria-labelledby', 'helpTitle');
  const head = el('div', { className: 'help-head' }, el('h2', { id: 'helpTitle', textContent: 'Nasıl kullanılır?' }));
  const close = el('button', { type: 'button', textContent: '✕' }); close.setAttribute('aria-label', 'Kapat'); close.onclick = () => dlg.close();
  head.append(close);
  const body = el('div', { className: 'help-body' });
  SECTIONS.forEach(([title, paras], i) => {
    const d = el('details', {}, el('summary', { textContent: title }), ...paras.map((t) => el('p', { textContent: t })));
    d.open = i < 2;
    body.append(d);
  });
  if (!document.body.classList.contains('start')) { // the tour points at the editor's UI
    const tour = el('button', { type: 'button', className: 'on', textContent: 'Turu başlat' });
    tour.onclick = () => { dlg.close(); import('./tour.js').then((m) => m.startTour()); };
    head.insertBefore(tour, close);
  }
  dlg.append(head, body);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // backdrop
  document.body.append(dlg);
}

export function openHelp() {
  if (dlg?.open || overlayOpen()) return;
  if (!dlg) build();
  dlg.showModal();
}

// While open, dialogs.js (capture listener, `.ask-dialog[open]`) keeps every keydown away from the app's shortcuts; Esc, Tab and scrolling stay native.
addEventListener('click', (e) => { if (e.target.closest?.('[data-help]')) { e.preventDefault(); openHelp(); } });
addEventListener('keydown', (e) => {
  if (e.key !== '?' || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable]') || overlayOpen()) return;
  e.preventDefault(); openHelp();
});
