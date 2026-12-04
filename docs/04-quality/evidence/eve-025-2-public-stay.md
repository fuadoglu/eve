# EVE-025.2 — İctimai tarix seçimi və qiymət

Scope: #33, D58, AT08 və AT24. Migration 057, ictimai quote route-u və tarix seçimi eyni dəyişiklikdə yoxlanılıb.

| Qəbul | Faktiki nəticə |
|---|---|
| Giriş və çıxış | 320 px Chromium-da boş gecə seçildi. Rezervasiyanın başladığı gün əvvəlki gecə üçün çıxış kimi göstərildi. |
| Server qiyməti | Native Supabase PostgreSQL 17 üzrə quote qüvvədə olan nəşri və boş aralığı yenidən yoxladı. Tam AZN qəpikləri və sıfır qiymət SQL fixture-də təsdiqləndi. |
| Mətn və kopyalama | Giriş, çıxış, gecə sayı və cari ictimai URL clipboard-a yazıldı. AZ, RU və EN qiymət görünüşü faktiki brauzerdə yoxlandı. |
| Yenidən yoxlama | Quote cari nəşrə aid 404 qaytaranda qiymət silinir və kopyalama düyməsi bağlı qalır. |
| Yazısız davranış | Seçim və quote rezervasiya, hold, ödəniş və yerləşdirmə yaratmır. |

`0252_public_stay_quote_smoke.sql`, API/RLS inventarı və `node scripts/test-public-property-pii-http.mjs` keçdi. Müstəqil baxış qəpik dəqiqliyini, locale formatını, neytral xəta və kopyalama şərtlərini yoxladı. Canlı rəqabət edən rezervasiya, quote zamanı slug dəyişməsi və 12 aylıq sərhədin tam qəbul matrisi EVE-025.3-də ayrıca izlənir.

### Main sübutu

[PR #184](https://github.com/fuadoglu/eve/pull/184) main-a `a9ad391f2732b18df3525aaa4fd602bd08c6c16d` commit-i ilə birləşdirilib. [PR-head CI](https://github.com/fuadoglu/eve/actions/runs/47339707015) və [merged-main CI](https://github.com/fuadoglu/eve/actions/runs/47340204505) üzrə `docs`, `sql_schema` və `supabase_local` keçib.
