# EVE-024.3 ictimai səthdə məxfilik sınağı

R11, AT22–24 üzrə `scripts/test-public-property-pii-http.mjs` sintetik qəbul matrisi.

| Ssenari | Yoxlama |
|---|---|
| AT22 görünürlük və səlahiyyət | İlkin beş switch OFF, snapshot-dan əvvəl dərc rəddi, daily manager məzmun yazısı və sahib ayarlarının rəddi, sahib üçün qiymət/xəritə/dəqiq ünvan seçimləri və razılığın geri götürülməsi. |
| AT23 şəxsi məlumat və metadata | Sintetik sahib, menecer, qonaq, əlaqə, blok səbəbi, token və occupancy sətrləri HTML, JSON, RSC, crawler cavabı və OG-də görünmür. Yazılmış telefon/email gizlədilir. OG üç icazəli sahəyə bağlıdır. |
| AT23 foto | Normal HTTP finalize marşrutu oriyentasiyanı düzəldib private Storage-da metadata-sız canonical JPEG yaradır. Public HTTP eyni baytları verir; EXIF, IPTC, XMP və ICC yoxlanılır. Anonim Storage URL-i qapalıdır. |
| AT24 public HTTP | Naməlum, bağlı, rotate edilmiş və müddəti bitmiş keçid eyni neytral 404 qaytarır. Robots meta/header, sitemap, referrer və cache yoxlanılır. GET public row-u dəyişmir. |

Disposable Supabase CLI 3.1.0, PostgreSQL 17, faktiki lokal Auth və Storage, Next.js production build və 320 px Chromium ilə matris keçdi. Origin regression sınağı normal lokal host və başqa hostu ayırdı. 25 media unit sınağı keçdi. Real hosted konfiqurasiya, şəkil içindəki mətnin OCR yoxlaması və EVE-025 tarix/qiymət təklifi qəbulu ayrıca qalır.
