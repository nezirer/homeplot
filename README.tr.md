# Homeplot

[English](README.md) · **Türkçe** · [简体中文](README.zh-CN.md) · [Français](README.fr.md)

[homeplot.nezirer.com](https://homeplot.nezirer.com) (yakında) · [35 saniyelik tanıtımı izle](#homeplot-tour)

**160 cm genişliğinde bir yatak koyunca kapı rahatça açılır mı? Satın almadan önce Homeplot’ta deneyin.**

![Planda 160 cm’lik yatak sürükleniyor: balkon kapısının önünde kızarıyor, sığdığı yerde uyarı kalkıyor](docs/img/readme-fit.webp)

Yatağı balkon kapısının önüne sürükleyince kızarır, geri çekince uyarı kalkar. Duvarlara olan mesafe siz taşıdıkça güncellenir.

Homeplot, macOS’ta tarayıcınızda çalışan açık kaynaklı bir ev tasarım uygulamasıdır. Evinizi gerçek ölçüleriyle çizebilir, mobilyaları yerleştirebilir ve odaların içinde gezebilirsiniz. Projeleriniz Mac’inizde kalır. Tasarım yapmak için hesap açmanız veya yapay zekâ kullanmanız gerekmez.

![Oda adları ve metrekareleriyle bütün evin 3D görünümü](docs/img/readme-home.webp)

## Bir odayı adım adım tasarlayın

1. **Planı oluşturun.** Duvarları çizin, DXF dosyası aktarın veya kat planı fotoğrafını yapay zekâya çizdirin. Ölçeği doğrulayıp kapı ve pencereleri yerleştirin.

   ![Salonu ikiye bölen bir duvar çiziliyor, ardından kapı ekleniyor](docs/img/readme-wall.webp)

2. **Mobilyaları deneyin.** Katalogdan seçim yapın, GLB dosyası ekleyin veya fotoğraf ve ölçülerden kendi mobilyanızı yapay zekâya modelletin.
3. **Geçişleri kontrol edin.** Yatağın yanında kalan boşluğu ölçün, kapının açılışını kontrol edin ve odada göz hizasında gezinin.

   ![Döşenmiş yatak odasında göz hizasında gezinti](docs/img/readme-walk.webp)

4. **Seçenekleri karşılaştırın.** Tasarımı kopyalayın, zemini veya yatağın yerini değiştirin. Ayırıcıyı kaydırarak iki tasarımı aynı açıdan inceleyin.
5. **Sonucu paylaşın.** Render’ları kaydedin, ölçülü planı SVG olarak indirin veya fiyat ve ürün bağlantılarını içeren alışveriş listesini yazdırın.

   ![Odalara göre gruplanmış, ölçülü alışveriş listesi](docs/img/readme-list.webp)

## Tek yatak odası, beş farklı açı

[![3D yatak odasından yapay zekâ render’ına geçişi izleyin](docs/img/homeplot-tour.webp)](#homeplot-tour)

**Tutarlı yapay zekâ render’larının temelinde aynı 3D oda var.** Render stüdyosunda kadrajı seçip *AI ile fotoğraf* düğmesine basın. Homeplot o açıdaki 3D görünümü görsel üreten modele referans olarak verir. Kapıdan pencereye doğru ilerlerken ışığın aynı yatak başlığına, örtüye ve komodinlere nasıl düştüğünü görebilirsiniz.

Videoda beş farklı açıdan 3D görünümü ve yapay zekâ sonucunu karşılaştırabilirsiniz. Küçük ayrıntılar değişebilir. Sipariş vermeden önce ölçüleri plandan kontrol edin.

## Başka neler var?

- **Yapay zekânın uygulayabildiği notlar.** Plana fotoğraflı not iğneleyin. Claude Code, Codex veya Gemini nota göre planı düzenlesin, beğenmezseniz geri alın.
- **Yüzeyler.** Her duvarı ayrı boyayın, her odaya ayrı zemin seçin. Beş mermer ve traverten seçeneğinde plaka boyutunu ve damarları ayarlayın.
- **Priz ve anahtarlar.** Gerçek yüksekliklerine yerleştirin. Alışveriş listesi oda oda sayar.
- **Işık ve manzara.** Güneşi, lambaları ve pencere manzarasını ayarlayıp yerleşik path tracer ile render alın. Bunun için yapay zekâ gerekmez.

**Kendi yapay zekânızı kullanın.** Claude Code, Codex veya Gemini’yi komut satırı araçlarıyla, Anthropic ya da OpenAI uyumlu bir API’yi veya Ollama ve LM Studio üzerinden yerel bir modeli bağlayın. Kullanılabilen özellikler sağlayıcıya göre değişir.

## Örnek daireyi açın

1. [macOS için Homeplot’u indirin](https://github.com/nezirer/homeplot/archive/refs/heads/main.zip) ve ZIP dosyasını açın.
2. `Homeplot.command` dosyasına çift tıklayın. macOS engellerse Control tuşuna basarak tıklayın ve *Aç* seçeneğini seçin. Başlatıcı Python 3.9 veya üzerini kontrol eder.
3. Tarayıcıda *Örnek daire* projesini açın. **1** ile plana, **2** ile 3D görünüme, **3** ile gezinti moduna geçin.

Uygulama arayüzü Türkçe, yapay zekâ render videosundaki etiketler İngilizce.

Görsellerdeki döşenmiş ev kişisel bir projedir, özel mobilyaları indirmeye dahil değildir. Örnek daire daha sadedir ve yerleşik katalogda henüz yatak yoktur. GLB modeli ekleyebilir veya yapay zekâya modelletebilirsiniz.

## Veriler ve isteğe bağlı yapay zekâ

Yerel Python sunucusu projeleri `~/.homeplot/` altında SQLite veritabanında ve dosyalarda saklar. Yedekleri *Ayarlar → Veri ve Yedekleme* bölümünden yönetebilirsiniz. Geri yükleme tüm projeleri değiştirir.

Yapay zekâ render’ı için görsel üretebilen bir CLI veya API gerekir. Bulut hizmeti kullanırsanız ilgili referanslar seçtiğiniz sağlayıcıya gönderilir. Tarayıcı 3D kütüphanelerini jsDelivr üzerinden yükler.

<a id="homeplot-tour"></a>

## Video

**Seslendirmeli 35 saniyelik tanıtımı izleyin**

https://github.com/user-attachments/assets/068cae8e-ed51-48f7-9e0a-7e111bfb0585

Aşağıdaki oynatıcıda 40 saniyelik yapay zekâ render videosu var.

https://github.com/user-attachments/assets/1405913c-5f67-469d-acc3-445669e2fd41

[Sesli ve Full HD izle](https://cdn.jsdelivr.net/gh/nezirer/homeplot@be29423/docs/img/homeplot-tour.mp4)

---

[Ayrıntılı rehber (İngilizce)](docs/GUIDE.md) · [Mimari](ARCHITECTURE.md) · [Yerel API](docs/API.md) · [Yol haritası](ROADMAP.md) · [MIT lisansı](LICENSE)
