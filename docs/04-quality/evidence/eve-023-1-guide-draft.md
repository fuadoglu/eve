# EVE-023.1 dil qaralamalarının qəbulu

R10/AT20 üzrə panel redaktoru və versioned locale draft komponenti.

| Davranış | Sübut |
|---|---|
| Blok və media müqaviləsi | `tests/unit/guides` D52 URL allowlist-i, blok növləri, yalnız təhlükəsiz picker sahələri və qorunan API route cavablarını yoxlayır. `0231_guide_locale_draft_smoke.sql` media kateqoriyasını, tenant sərhədini və dərc edilmiş versiyanın dəyişmədiyini yoxlayır. |
| Qaralama və təkrar sorğu | Lokal SQL smoke AZ/RU/EN locale versiyası, stale yazı, eyni açarla ilkin DTO-nun təkrar oxunması və başqa payload üçün conflict ssenarisini yoxlayır. Abunə bitəndə aid aktorun GET imkanı qalır. |
| Normal panel yolu | `scripts/test-guide-draft-http.mjs` real lokal Supabase session ilə guide create, AZ/RU save, picker, stale version, replay və expired entitlement sınağını icra edir. |

Node unit və lokal PostgreSQL smoke komponent sübutudur. Hosted buraxılış, dərc/locale fallback, safety və guest-private oxunuşu, QR export və real kamera sınağı başqa paketlərdə izlənir.
