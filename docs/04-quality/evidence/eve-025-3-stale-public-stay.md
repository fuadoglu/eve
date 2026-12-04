# EVE-025.3 — Köhnəlmiş seçim və tarix sərhədləri

Scope: #33, AT08 və AT24. `scripts/test-public-stay-stale-http.mjs` disposable native Supabase PostgreSQL 17.11, Auth və PostgREST ilə yığılmış Next tətbiqində 320/360 px Chromium işlədib. Owner əməliyyatları autentifikasiyalı HTTP, ictimai seçimlər cookiesiz brauzer və API sorğuları ilə aparılıb.

| Qəbul | Faktiki nəticə |
|---|---|
| Checkout sərhədi | Mövcud rezervasiyanın başladığı dolu gecə əvvəlki boş aralığın çıxışı kimi seçildi. Eyni gecənin giriş kimi quote-u neytral 409 qaytardı. |
| Köhnəlmiş təklif | Sahib aralığı tutan real rezervasiya yaratdıqdan sonra fokus və kopyalama aktual availability sorğusu göndərdi. Köhnə məbləğ silindi, clipboard dəyişmədi və qısa alternativ aralıq uğurla seçildi. |
| Slug dəyişməsi | Real quote sorğusu başlamazdan əvvəl dayandırıldı. Sahib cari keçidi dəyişdi, həmin sorğu davam edib 404 aldı və kopyalama baş vermədi. |
| Bakı vaxt pəncərəsi | Cari Bakı günü və 12 aylıq son çıxış qəbul edildi. Keçmiş, etibarsız, dublikat və sərhəddən kənar tarix sorğuları rədd edildi. |
| Hold və məlumat bütövlüyü | Vaxtı bitmiş hold mövcud tarixə mane olmadı. Oxular hold-u dəyişmədi, rezervasiya, yerləşdirmə, doluluq və pul qeydi yaratmadı. |
| İctimai məxfilik | Bağlı tarixlər, dayandırılmış nəşr, köhnə slug və expiry neytral nəticə verdi. Cavabda qonaq, tenant və doluluq səbəbi olmadı. |

Sınaq native CI-yə əlavə edilib. Müstəqil integration review race vaxtlanmasını, checkout/arrival sərhədini və təsirsiz oxu sübutunu yoxladı. Hosted buraxılış yoxlamaları ayrıca izlənir.

### Main sübutu

[PR #187](https://github.com/fuadoglu/eve/pull/187) main-a `d42d13bcdd2812f107bd67e3127521ff1e8603f9` commit-i ilə birləşdirilib. [PR-head CI](https://github.com/fuadoglu/eve/actions/runs/47340794076) və [merged-main CI](https://github.com/fuadoglu/eve/actions/runs/47341401083) üzrə `docs`, `sql_schema` və `supabase_local` keçib.
