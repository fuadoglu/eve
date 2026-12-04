# EVE-024.2 ictimai səhifə və görünürlük

R11 və AT22–24 üzrə sahib ayarları, dərc, noindex və OG komponent qəbulu.

| Davranış | Sübut |
|---|---|
| İlkin OFF və səlahiyyət | `0242_public_page_visibility_smoke.sql` yeni evin səhifəsini bağlı saxlayır, snapshot olmadıqda dərcə icazə vermir və daily menecerin sahib ayarını oxuma/yazma/rotate cəhdini rədd edir. |
| Dərc olunmuş proyeksiya | SQL smoke snapshot və canlı ev məlumatı sərhədini, opt-in, 24 saatlıq eyni açarlı təkrar nəticəni, versiya konfliktini, expiry, archive, söndürmə və rotation davranışını yoxlayır. |
| HTTP və media | `test-public-preview-http.mjs` lokal sintetik Auth və Storage ilə 360 px panel, 320 px ictimai ekran, HTTP 404, noindex, OG, foto baytları, köhnə slug və expiry yoxlamalarını icra edir. |
| Minimum DB qrantı | API və FORCE RLS kataloq sınaqları iki ictimai oxumanı server credential ilə məhdudlaşdırır. Ayrı reader rolu dərc proyeksiyasına aid sütunları oxuyur. |

Tam PII auditinin ayrıca fixture matrisi EVE-024.3-dədir. Boş gecələr və qiymət təklifi EVE-025-dədir. Hosted migration və production sübutu ayrıca izlənir.
