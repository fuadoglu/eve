# EVE-024.3 ictimai səthdə məxfilik sınağı

R11, AT22–24 üzrə `scripts/test-public-property-pii-http.mjs` sintetik qəbul matrisi.

| Ssenari | Yoxlama |
|---|---|
| AT22 görünürlük və səlahiyyət | İlkin beş switch OFF, snapshot-dan əvvəl dərc rəddi, daily manager məzmun yazısı və sahib ayarlarının rəddi, sahib üçün qiymət/xəritə/dəqiq ünvan seçimləri və razılığın geri götürülməsi. |
| AT23 şəxsi məlumat və metadata | Sintetik sahib, menecer, qonaq, əlaqə, blok səbəbi, token və occupancy sətrləri HTML, JSON, RSC, crawler cavabı və OG-də görünmür. Yazılmış telefon/email gizlədilir. OG üç icazəli sahəyə bağlıdır. |
| AT23 foto | Normal HTTP finalize marşrutu oriyentasiyanı düzəldib private Storage-da metadata-sız canonical JPEG yaradır. Public HTTP eyni baytları verir; EXIF, IPTC, XMP və ICC yoxlanılır. Anonim Storage URL-i qapalıdır. |
| AT24 public HTTP | Naməlum, bağlı, rotate edilmiş və müddəti bitmiş keçid eyni neytral 404 qaytarır. Robots meta/header, sitemap, referrer və cache yoxlanılır. GET public row-u dəyişmir. |

Disposable Supabase CLI 3.1.0, PostgreSQL 17, faktiki lokal Auth və Storage, Next.js production build və 320 px Chromium ilə matris keçdi. Origin regression sınağı normal lokal host və başqa hostu ayırdı. 25 media unit sınağı keçdi. Real hosted konfiqurasiya, şəkil içindəki mətnin OCR yoxlaması və EVE-025 tarix/qiymət təklifi qəbulu ayrıca qalır.

## Bağlanış

- [PR #178](https://github.com/fuadoglu/eve/pull/178) `c3b787305e5e2cd2fb009bb7a2cd59b2e4eb0b62` commit-ində squash merge edildi. Son baş `d38c0f694ffc2fec84d91b9a2e188ebf0decd262` üçün [PR CI](https://github.com/fuadoglu/eve/actions/runs/47333452894) və [merged-main CI](https://github.com/fuadoglu/eve/actions/runs/47333930190) hər üç işi tamamladı.
- Müstəqil QA real lokal Supabase, build və Chromium ilə privacy matrisini işlətdi. Adi finalize HTTP yolunda origin uyğunsuzluğu ayrıca aşkarlandı. İnteqrasiya configured origin və host yoxlamasını düzəldib eyni matrisi normal finalize marşrutu ilə yenidən uğurla işlətdi.
- Bu sübut public metadata, saxlanmış şəxsi məlumat sərhədi və naviqasiyanın neytral cavablarını əhatə edir. Boş tarix/qiymət təklifinin dəyişməsi, real hosted provider və release qəbulu ayrıca izlənir.
