# EVE-024.2 ictimai səhifə və görünürlük

R11 və AT22–24 üzrə sahib ayarları, dərc, noindex və OG komponent qəbulu.

| Davranış | Sübut |
|---|---|
| İlkin OFF və səlahiyyət | `0242_public_page_visibility_smoke.sql` yeni evin səhifəsini bağlı saxlayır, snapshot olmadıqda dərcə icazə vermir və daily menecerin sahib ayarını oxuma/yazma/rotate cəhdini rədd edir. |
| Dərc olunmuş proyeksiya | SQL smoke snapshot və canlı ev məlumatı sərhədini, opt-in, 24 saatlıq eyni açarlı təkrar nəticəni, versiya konfliktini, expiry, archive, söndürmə və rotation davranışını yoxlayır. |
| HTTP və media | `test-public-preview-http.mjs` lokal sintetik Auth və Storage ilə 360 px panel, 320 px ictimai ekran, HTTP 404, noindex, OG, foto baytları, köhnə slug və expiry yoxlamalarını icra edir. |
| Minimum DB qrantı | API və FORCE RLS kataloq sınaqları iki ictimai oxumanı server credential ilə məhdudlaşdırır. Ayrı reader rolu dərc proyeksiyasına aid sütunları oxuyur. |

Tam PII auditinin ayrıca fixture matrisi EVE-024.3-dədir. Boş gecələr və qiymət təklifi EVE-025-dədir. Hosted migration və production sübutu ayrıca izlənir.

## Bağlanış

- [PR #176](https://github.com/fuadoglu/eve/pull/176) `603521d0eec76df62d1da54796599d4fb70c39f4` commit-ində squash merge edildi. Son baş `ab1ba936006ca4fc9442d589742b5ac9aaebef14` üçün [PR CI](https://github.com/fuadoglu/eve/actions/runs/47331583572) və [merged-main CI](https://github.com/fuadoglu/eve/actions/runs/47332002079) hər üç işi uğurla bitirdi.
- Pinned Node və Next.js build, 6 publishing unit sınağı, native Supabase PG17 ACL/RLS, guide və preview regression, 053 SQL smoke və 360/320 px Chromium axını keçdi. Suite sahib dərcini, eyni origin foto baytlarını, noindex/OG-ni və köhnə slug/expiry 404 davranışını faktiki Auth və Storage ilə təsdiqlədi.
- İlk CI keçidi auto-created public settings sətrini silməyən köhnə sintetik fixture-lərdə FK xətası aşkarladı. Fixture cleanup yeniləndikdən sonra tam plain PostgreSQL 17 CI workflow-u lokalda və GitHub-da keçdi. Müstəqil oxu baxışı səlahiyyət, DTO və public HTML/OG üzrə konkret bloklayıcı tapmadı.
- Scope lokal komponent qəbuludur. Tam AT23/24 məxfilik matrisi, hosted migration və EVE-025 availability/quote ayrıca qalır.
