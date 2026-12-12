# Homeplot incelemesi • 13 Aralık 2026 • main e047b06

## Kayıt güvenilirliği ve doğrulama durumu

01–39 numaralı bulgular `main` dalının `e047b06` sürümüne aittir. 40 yalnızca `fix/save-integrity` dalındaki `4bffbb6` değişikliğinde görüldü. Aşağıdaki düzeltmeler inceleme anında ana dala birleşmemişti.

| Bulgu | Yan daldaki değişiklik | Doğrulama |
| --- | --- | --- |
| 05 | Sekme açtığı varyanta bağlı kalıyor. Aynı varyantın daha yeni kaydına yazma reddediliyor. | Node testleri geçti. |
| 06 | İndeks yazılamazsa yeni kayıt kaldırılıyor. | Node kota testi geçti. |
| 08 | Kayıt hatası gösteriliyor, otomatik yenileme bekliyor ve sekme kapanırken uyarı isteniyor. | Kod incelendi. Tarayıcı testi bekliyor. |
| 09 | Kurtarma kopyası okunarak doğrulanıyor. Başarısızsa normal kayıt yolu eski anahtarı koruyor. | Kod incelendi. Tarayıcı testi bekliyor. |

Yan dalda `node --test tests/variants.test.mjs` ile 12 testin tamamı geçti. Önceki ana dal testinde sunucu grubu 11/11 geçti. Statik bulguların gerçek kullanıcı akışında ayrıca doğrulanması gerekiyor.

## Ana dal bulguları

### 01 · Orta · Kopyalama yarıda kalabiliyor (statik)
`src/start.js:168–171` planı oluşturduktan sonra tasarım kotası veya fotoğraf hatasında erken dönüyor. Render kopyası hiç başlamıyor ve uyarı bu eksikliği saymıyor. Hedef kimliği dolu kaldığı için yeniden deneme yeni kopya oluşturabilir. Her aşamanın sonucunu gösterip eksik aşamaları yeniden denetmek gerekir.

### 02 · Orta · Fotoğraf kopyalama beklemede kalabilir (statik)
`src/start.js:205–220` hedef IndexedDB işlemi yalnız complete ve error olaylarını dinliyor. İstekler başarılıyken commit aşamasında abort olursa Promise sonuçlanmaz. Hata yollarında bağlantılar da kapanmıyor. Abort için reject, bağlantılar için finally eklenmeli.

### 03 · Yüksek · Eksik fotoğraflar yedekte sessizce atlanıyor (statik)
`src/project-backup.js:109–121` yerelde bulunmayan referans için sunucudan 404 veya 401 gelse de dosyayı indiriyor. Kullanıcı tek yedeğin eksik olduğunu fark etmeyebilir. Eksik anahtarları sayıp indirme öncesinde uyarın. Bir notun fotoğrafı iki depoda da yokken test edin.

### 04 · Yüksek · Model kaydı askıda kalırsa geri yükleme temizliği başlamıyor (statik)
`src/usermodels.js:50` işlem abort olayını dinlemiyor. `src/project-backup.js:193–206` planı oluşturduktan sonra model yazımını bekliyor. Commit sırasında yalnız abort gelirse catch çalışmaz. Aynı dosyadaki photos gibi onabort ile reddedin ve kota testi ekleyin.

### 05 · Yüksek · Sekmeler birbirinin tasarımını ezebilir
`src/variants.js:19–21,37–43` aktif varyantı her yazmada ortak depodan okuyor. `src/app.js:1297` kimlik vermiyor. İkinci sekmede B seçildikten sonra A ekranındaki düzenleme B’ye gidebilir. Yüklenen kimliği sekmeye bağlayıp yazma öncesi sürümü denetleyin.

### 06 · Orta · Kota dolunca görünmeyen varyant kalabilir
`src/variants.js:46–51` içerik yazıldıktan sonra indeks yazımı başarısız olursa ilk kayıt silinmiyor. İndekste görünmeden kotayı tüketir. İkinci yazım hatasında yeni anahtarı geri alın.

**05 ve 06 doğrulaması** — Node üzerinde aynı bellek deposuna bağlı iki gerçek variantStore ile B'nin x değeri 2'den 3'e değişti. İndeks yazımında hata simülasyonunda bir fazladan anahtar kaldı. Tarayıcı testi yapılmadı. 05 için normal kayıt yolu da src/app.js:105.

### 07 · Orta · Render kaydı erken onaylanıyor (statik)
`src/render.js:254–277` toBlob ve PUT sonuçlanmadan galeriye kaydedildi diyor. PUT başarısız olursa yalnız indirme deneniyor. Başarıyı yanıt sonrası gösterin. Blob null ise createObjectURL de hata vereceğinden ayrı hata mesajı verin.

### 08 · Yüksek · Tasarım kaydı başarısızlığı gizleniyor (statik)
`src/app.js:102–106,1296–1298` kota hatasını yutuyor, lastSaved değişiyor ve onSaved çalışıyor. Yenilemede düzenleme kaybolabilir. Kalıcı kayıt durumunu geçmişten ayırın ve kullanıcıya dışa aktarma sunun.

### 09 · Yüksek · Okunamayan kayıt için yanlış yedek güvencesi (statik)
`src/app.js:95–99` kurtarma kopyası yazılamasa da yedeklendi diyor. Kota doluyken bozuk kaydın ardından daha küçük varsayılan tasarım yazılırsa tek kopya kaybolabilir. Yedek doğrulanmadan üzerine yazmayı engelleyin.

### 10 · Yüksek · DXF seçiminde önceki çizimle proje oluşturulabilir (statik)
`src/dxf-ui.js:105–113,337–352` geçerli A çiziminden sonra 40 MB üstü B seçilince yalnız sonuç sıfırlanıyor. Oluştur hâlâ A’yı işleyebilir. Okuma hatasında B adı da A verisine yazılabilir. Seçim başında çizimi temizleyip başarıya kadar oluşturmayı kapatın.

### 11 · Orta · Hızlı DXF seçimleri birbirine karışabilir (statik)
`src/dxf-ui.js:105–113,332` büyük A okunurken küçük B seçilip önce tamamlanırsa geç biten A, B adı altında açılabilir. Sıfırlama da bekleyen okumayı iptal etmiyor. Her seçim ve sıfırlamada istek numarasını artırıp eski yanıtları atın.

### 12 · Orta · Gizli kalınlık alanı yeni proje açmayı engelleyebilir (statik)
`src/dxf-ui.js:69,205–206` tek çizgi modunda 4 cm girin, modu kapatın. Alan gizleniyor ama etkin ve min=5 kuralı sürüyor. Tarayıcı form gönderimini görünmeyen alan yüzünden engelleyebilir. DXF ve tek çizgi birlikte etkin değilken alanı devre dışı bırakın.

### 13 · Düşük · Boşluklardan oluşan proje adı sessizce reddediliyor (statik)
`index.html:881, src/start.js:275–276, src/projects.js:6` yalnız boşluk veya <> girildiğinde required geçer, temizleme sonrası gönderim açıklamasız durur. Ad alanına odaklanıp Türkçe doğrulama mesajı gösterin.

### 14 · Yüksek · Kayıt çakışması ekranı otomatik yenilemeyle kapanabilir (statik risk)
`src/structure.js:393–400,414–417, index.html:914–921` iki sekmede farklı plan düzenlenirken 412 alan sekme indirme seçeneğini gösterip evHold değerini kaldırıyor. Sürüm farkı henüz işlenmediyse sonraki yoklama indirme öncesinde sayfayı yenileyebilir. Bekleyen kayıt yerelde korunabilir. Çakışma çözülene dek otomatik yenilemeyi durdurun.

### 15 · Orta · Eşzamanlı fotoğraf ekleme sınırı aşabiliyor (statik)
`src/ai-ui.js:515–541` ilk grup küçültülürken ikinci grup sürüklendiğinde iki çağrı da aynı boş kapasiteyi görüyor. İlk biten işlem meşgul göstergesini kaldırıyor. Kuyruk kullanın, kapasiteyi iş başında ayırın ve tüm eklemeler bitince gönderime izin verin.

### 16 · Orta · DXF ekranına görsel yapıştırınca iki mod birden açık kalabilir (statik)
`src/ai-ui.js:533–546, src/dxf-ui.js:97–101` yapıştırma radyo seçimini değiştiriyor ama restore yolundaki change olayını göndermiyor. DXF paneli ve genişlik sınıfı eski durumda kalabilir. Mod değişimini ortak işlevden geçirin.

### 17 · Orta · Aynı genişlikte kapı 5 cm kayınca geçiş kayboluyor (Node ile doğrulandı)
`src/passage-route.js:6,18,50–66, src/measure.js:105–114` 4×4 m odada [2,0,2,4,0.1] duvarına x=1.95 konumunda 90 cm kapı koydum. (1,y) ile (3,y) arasında kapı merkezi y=2 iken 23 nokta, y=2.05 iken rota yok. Kasa payından sonra 80 cm açıklık yalnız merkezden geçilebilir ve 10 cm ızgara merkezi kaçırıyor. Kapı merkezlerini arama grafiğine ekleyin.

### 18 · Düşük · Kısa rota da bütün planın boyut sınırına takılıyor (Node ile doğrulandı)
`src/passage-route.js:31–36` blankPlan ile 14×14 m odada (0,0) → (1,1) sorgusu tooLarge döndürdü. Kontrol deneyinde yalnız giriş kapısını kaldırınca 23 noktalı rota çıktı. Kapının dışa uzanan geçiş alanı tarama sınırını büyütüyor. Önce yerel arama veya doğrudan geçiş kontrolü yapılabilir.

### 19 · Yüksek · Kaldırılan fotoğraflar dışa aktarılan yedekte kalıyor (statik)
`src/app.js:2045,2124,2247, src/project-backup.js:109–120` not veya fotoğraf silindiğinde yalnız referans kalkıyor. Yedek tüm IndexedDB fotoğraflarını içeriyor. Paylaşılan dosya kaldırılmış kişisel görselleri taşıyabilir. Geri al için yerel kopyayı koruyup dışa aktarımı mevcut referanslar ve kullanılan gökyüzü fotoğrafıyla sınırlayın.

### 20 · Orta · Fotoğraf ekleme tamamlanmadan işlem kilitlenebilir (statik)
`src/app.js:2004–2006,2014–2027,2197–2199` fotoğraf işlemi abort, FileReader ise hata ve iptal olaylarını karşılamıyor. Bu yollarda bekleyen Promise ve meşgul göstergesi kalabilir. Her başarısızlıkta reject edin ve yeniden deneme sunun.

### 21 · Orta · Son not silinse bile disk kopyası kalabilir (statik)
`src/app.js:1984–1990,2247` localhost üzerinde son notu silip 800 ms içinde sekmeyi kapatınca zamanlayıcı çalışmayabilir. Sonraki açılışta boş liste koruması eski notlar.md dosyasını güncellemez. Silme niyetini projeye özel saklayıp başarı sonrası temizleyin. Başka tarayıcının boş listesini yazmayın.

### 22 · Orta · Not ve istek yazımları sıralanmıyor (statik)
`src/app.js:1980–1990` A metninin PUT isteği sürerken B gönderilebilir. A en son yazılırsa disk eski, mirrored önbelleği güncel kalır. Dosya başına tek yazım kuyruğunda en son metni gönderin, ters tamamlanma testi ekleyin.

### 23 · Orta · Farklı renkler alışverişte tek kaleme dönüşüyor (Node ile doğrulandı)
`src/shoplist.js:23–35,64–67` aynı ölçü ve fiyattaki kırmızı ve mavi koltuk CSV’de renk bilgisi olmadan 2 adet çıktı. Sipariş için renk önemliyse etkin rengi gruplama anahtarına, ekrana ve çıktıya ekleyin.

### 24 · Düşük · CSV kuruş ayracı Türkçe içe aktarımla uyumsuz olabilir
`src/shoplist.js:62–67` Node çıktısında 12,50 TL için 12.5 yazıldı. Türkçe Excel’de sayı olarak tanınması ayrıca doğrulanmalı. Türkçe dışa aktarımda ondalık virgül seçeneği sunun.

### 25 · Orta · Başarısız katalog önizlemesi yeniden denenmiyor (statik)
`src/catalog-thumbs.js:15–24,31–49` geçici WebGL hatasında reddedilen Promise veya boş görsel aynı anahtarda kalıyor. Aynı açıyla kart yeniden açıldığında çizim kuyruğuna girmez. Hata ve boş sonuçta anahtarı silin, kullanıcıya tekrar deneme sunun.

### 26 · Orta · Karşılaştırma eski görselleri yanlış adla gösterebiliyor (statik)
`src/variants-ui.js:63–68,85–90,101–108` A/B karşılaştırmasında iki seçimi B yapın. Erken dönüş eski görüntüyü korur. Yan yana moda geçince eski A/B görselleri B/B etiketleriyle çizilir. Aynı seçimde görüntüyü temizleyin veya seçimi geri alın. Etiketleri çekilen kimliklerle saklayın.

### 27 · Orta · Karşılaştırma sürgüsü klavyeyle kullanılamıyor (statik)
`src/variants-ui.js:71–79` sürgü div ve yalnız pointer olaylarıyla çalışıyor. Klavye odağı, yön tuşu ve değer bildirimi yok. Erişilebilir range kullanın. pointercancel ve lostpointercapture durumlarında da sürüklemeyi bitirin.

### 28 · Yüksek · Geç biten karşılaştırma aktif tasarımı geri çevirebilir (statik risk)
`src/app.js:2278–2287, src/variants-ui.js:85–106` GLB beklenirken karşılaştırmayı kapatıp varyant değiştirin. Eski görev finally içinde önceki state nesnesini geri koyuyor. Aktif kimlik yeni kalırsa sonraki kayıt yanlış içeriği yazabilir. Bekleme sonrasında işlem kimliğini ve etkin varyantı doğrulayın, kapatmada geçersiz kılın.

### 29 · Orta · Karşılaştırmada eksik model uyarısı yok (statik)
`src/app.js:2281–2285` GLB yükleme hataları göz ardı ediliyor. Eksik veya geçici modelle alınan görüntü normal karşılaştırma olarak sunulabilir. Başarısız modelleri listeleyip yeniden deneme verin.

### 30 · Yüksek · Yerel model deposu okunamazsa eksik yedek başarılı görünebilir (statik)
`src/usermodels.js:54, src/project-backup.js:94–107, src/app.js:1576–1578` allModels okuma hatasını boş listeye çeviriyor. Kullanıcı modeli için katalog alternatifi de atlandığından eşya kimliği mevcut ama GLB verisi eksik kalabilir. Yedekleme yolunda hatayı iletip gömülmeyen model kimliklerini bildirin.

### 31 · Orta · Silinen proje klasörü render yüklemesiyle geri gelebilir (statik)
`serve.py:477–499` plan varlığı gövde okunmadan ve kilit alınmadan kontrol ediliyor. Bu arada proje silinirse makedirs klasörü yeniden oluşturup plansız render bırakabilir. Aynı kilit içinde varlığı yeniden denetleyin.

### 32 · Orta · Render ve kamera dosyaları birlikte güncellenmiyor (statik)
`serve.py:494–500` görsel yazıldıktan sonra kamera dosyası yazılamazsa istemci hata alırken görsel kalır. Aynı ada kamerasız PUT yapılırsa önceki kamera kalabilir. İki dosyayı beraber geri alınabilir şekilde kaydedin ve kamerasız değişim davranışını test edin.

### 33 · Yüksek · Proje silme ile koşullu kayıt aynı kilidi paylaşmıyor (statik)
`serve.py:460–472,559–569` DELETE, If-Match kontrolü ile klasör oluşturma arasına girebilir. Silinmiş proje tekrar oluşabilir veya kaydedildi denilen değişiklik silinebilir. 31 için de yalnız PUT kontrolü yetmez. DELETE işlemini ortak proje kilidine alın ve eşzamanlı yazma/silme testi ekleyin.

### 34 · Orta · İki render kopyalama işi aynı geçici dizini kullanıyor (statik)
`serve.py:195–224,540` hedefe iki POST gelirse ikinci işlem ilk işlemin .renders.tmp klasörünü kaldırabilir. Kaynak ve hedefi sabit sırada kilitleyin, her iş için ayrı geçici dizin kullanın ve hedef doluluğunu kilit altında doğrulayın.

### 35 · Yüksek · AI güncel not yerine eski disk metnini uygulayabilir (statik)
`src/app.js:1990,2298–2301, src/ai-ui.js:320–327, ai/jobs.py:1237–1246` tarayıcı güncel notları gönderse bile boş olmayan notlar.md öncelikli. 800 ms gecikme, başarısız eşitleme veya farklı tarayıcı yüzünden eski talimat plana uygulanabilir. İş başlatılırken onaylanan metni sabitleyin, fark varsa gösterin.

### 36 · Yüksek · Kaldırılmış not fotoğrafları AI işine dahil olabilir (statik)
`ai/jobs.py:1266–1277, src/app.js:2045,2247` disk yolu güncel referanslar yerine dizindeki ilk 40 eşleşen fotoğrafı çalışma alanına kopyalıyor ve çalıştırıcıya iletiyor. Kaldırılmış ve tamamlanmış not görselleri de seçilebilir. Yalnız açık notların onaylı eklerini alın. Gerçek bir aktarım gözlenmedi.

### 37 · Orta · Tarayıcıdan AI işine giden içerik sessiz kesiliyor (statik)
`src/app.js:2298–2301` disk kopyası yoksa ilk 12 fotoğraf ve 50.000 karakter sınırı sonraki notları eksik bırakabilir. Gönderim öncesi dışarıda kalacak ekleri sayın ve not bazında seçim sunun.

### 38 · Yüksek · Onay metni açık notları söylüyor, tamamlanan not metinleri de gidiyor (statik)
`src/ai-ui.js:324–327, src/app.js:1964–1967,2298–2301` açık not filtresi fotoğraflara ve sayaca uygulanıyor. notesText tüm notları konum ve görünümle serileştiriyor. Kullanıcıya gösterilen kapsam ile gönderilen metni aynı filtrelenmiş listeden üretin.

### 39 · Orta · Not hazırlama hatası kullanıcıdan gizleniyor (statik)
`src/ai-ui.js:320–327` bir fotoğraf okuma hatası tüm girdiyi null yapıyor. Açık not kontrolü atlanıp boş istekle disk içeriği kullanılabiliyor. Hazırlama hatasını gösterip işlemi durdurun veya kullanıcıya açıkça kaynak seçtirin.

### 40 · Yüksek · Kayıt başarısızken eski tasarımla proje yedeği alınabiliyor (yalnız fix/save-integrity, statik)
`4bffbb6` sürümünde `src/app.js:1601–1603` içindeki proje dışa aktarma işlemi persist() dönüşünü kontrol etmiyor. `src/project-backup.js:49–55,91–94` tasarımı tarayıcı deposundan okuyor. Kota veya sekme çakışması nedeniyle son düzenleme yazılamadığında yedek eski ya da başka sekmedeki tasarımı içerebilir. Başarı mesajından önce kaydı doğrulayın veya bellekteki tasarımı açıkça yedekleyin. Testte son düzenlemenin indirilen dosyadaki etkin varyantta bulunduğunu kontrol edin.
