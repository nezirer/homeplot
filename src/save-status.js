// What the user reads when a save fails, and how often it is retried. Pure (tested in Node).
export const retryDelay = (fails) => Math.min(1000 * 2 ** (fails - 1), 5000); // a refused local request costs nothing

const FILE = '“Değişiklikleri indir” bir .json dosyası verir; ⋯ → İçe aktar ile geri yüklersin.';

// state: 'offline' | 'conflict' | 'full' | 'auth' | 'server' | 'nocopy'. copy: the browser holds the unsent design.
// -> { title, lines, action: 'retry' | 'reload' | null }
export function describeSave(state, copy, code) {
  const safe = copy ? 'Değişikliklerin bu tarayıcıda yedekli.'
    : 'DİKKAT: Tarayıcıya yedek yazılamadı; değişiklikler yalnız bu sekmede. Sekmeyi kapatma, önce indir.';
  const out = (title, text, action = 'retry') => ({ title, lines: [text, safe + ' ' + FILE], action });
  if (state === 'offline') return out('Kaydedilemiyor: Homeplot sunucusuna ulaşılamıyor',
    'Bu Mac’te çalışan Homeplot kapanmış olabilir; internetle ilgisi yok. Homeplot.command’i yeniden çalıştır ve bu sekmeyi yenilemeden açık bırak: kendiliğinden kaydedilir.');
  if (state === 'conflict') return out('Kaydedilmedi: tasarım başka bir yerde değişti',
    'Bu proje başka bir sekme ya da pencerede kaydedilmiş; onun üstüne yazılmadı. Buradaki değişiklikleri istiyorsan önce indir, sonra yeniden yükle.', 'reload');
  if (state === 'full') return out('Kaydedilemiyor: diskte yer kalmadı',
    'Bu Mac’in diskinde yer aç. Bu sekmeyi açık bırak: yer açılınca kendiliğinden kaydedilir.');
  if (state === 'auth') return out('Kaydedilemiyor: bu sekmenin kaydetme izni yok',
    'Homeplot.command’i yeniden çalıştır; açtığı yeni sekme izni verir. Sonra bu sekme kendiliğinden kaydeder.');
  if (state === 'nocopy') return { title: 'Tarayıcıya yedek kopya yazılamadı', lines: ['“Kaydedildi” görünene kadar bu sekmeyi kapatma.'], action: null };
  return out(`Kaydedilemiyor: Homeplot sunucusu hata verdi (${code})`,
    'Sunucu çalışıyor ama kaydı kabul etmedi; yeniden denenecek. Sürerse değişiklikleri indir, sonra Homeplot’u kapatıp yeniden aç.');
}

// One line for the Yapı tool's plan save (shown in the hint bar).
export function planProblem(err) {
  if (err instanceof TypeError) return 'Homeplot sunucusuna ulaşılamıyor. Homeplot.command’i çalıştır; sekme açık kalsın, kendiliğinden kaydedilir.';
  if (err.message === 'HTTP 507') return 'diskte yer kalmadı. Yer açınca kendiliğinden kaydedilir.';
  if (err.message === 'HTTP 401') return 'bu sekmenin izni yok. Homeplot.command’i yeniden çalıştır.';
  return err.message;
}
