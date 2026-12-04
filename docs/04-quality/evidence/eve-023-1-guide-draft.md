# EVE-023.1 dil qaralamalarının qəbulu

R10/AT20 üzrə panel redaktoru və versioned locale draft komponenti.

| Davranış | Sübut |
|---|---|
| Blok və media müqaviləsi | `tests/unit/guides` D52 URL allowlist-i, blok növləri, yalnız təhlükəsiz picker sahələri və qorunan API route cavablarını yoxlayır. `0231_guide_locale_draft_smoke.sql` media kateqoriyasını, tenant sərhədini və dərc edilmiş versiyanın dəyişmədiyini yoxlayır. |
| Qaralama və təkrar sorğu | Lokal SQL smoke AZ/RU/EN locale versiyası, stale yazı, eyni açarla ilkin DTO-nun təkrar oxunması və başqa payload üçün conflict ssenarisini yoxlayır. Abunə bitəndə aid aktorun GET imkanı qalır. |
| Normal panel yolu | `scripts/test-guide-draft-http.mjs` real lokal Supabase session ilə guide create, AZ/RU save, picker, stale version, replay və expired entitlement sınağını icra edir. |

Node unit və lokal PostgreSQL smoke komponent sübutudur. Hosted buraxılış, dərc/locale fallback, safety və guest-private oxunuşu, QR export və real kamera sınağı başqa paketlərdə izlənir.

## Bağlanış

- [PR #174](https://github.com/fuadoglu/eve/pull/174) `5b48216aab49c24f3fa6a475bd1fcf81024e2a6c` commit-ində squash merge edildi. Son baş commit `43ccbcccd16405185ee6bcddef720f634ef2a0b8` üçün [PR CI](https://github.com/fuadoglu/eve/actions/runs/47329565384) və [merged-main CI](https://github.com/fuadoglu/eve/actions/runs/47329981897) `docs`, `sql_schema` və `supabase_local` yoxlamalarını uğurla bitirdi.
- Node 24.22.2 ilə 9 guide unit sınağı, typecheck və production build keçdi. Lokal Supabase PostgreSQL 17-də təzə migration zənciri, API/RLS allowlist və `0231_guide_locale_draft_smoke.sql` keçdi. 360 px Chromium sınağı real lokal Auth sessiyası və Storage ilə normal panel yolunu təsdiqlədi.
- Müstəqil baxış versiya limitləri və revoked-manager replay sınağını təkrar yoxladı. Son dəyişiklik OpenAPI limitini SQL `integer` sərhədinə bağladı və eyni açarla əvvəlki cavabın keçmiş menecerə qaytarılmadığını yoxladı.
- Migration 052 lokal sintetik mühitdə yoxlanıb. Hosted migration, guide dərc, safety/guest-private oxuma, QR və kamera qəbulu ayrıca açıqdır.
