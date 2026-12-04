# EVE-023.2 təlimat dərcinin qəbulu

R10, AT20–21 və D21/D55 üzrə komponent.

| Davranış | Qəbul sübutu |
|---|---|
| Normal dərc | `test-guide-publication-http.mjs` 360 px paneldə yaratma, save, ön təsdiq, versiya konflikti və dərcdən sonra public oxunu yoxlayır. `0232_guide_publication_smoke.sql` immutable published version və dəqiq idempotent replay ssenarisini yoxlayır. |
| Əsas dil və sabit keçid | İctimai indeks və guide yalnız dərc olunmuş dilləri göstərir. Dərc olunmamış RU qaralaması public DTO-ya çıxmır. Primary fallback və hər item üzrə faktiki dil yoxlanılır. |
| Safety | Ev arxivləşəndə və ya abunə bitəndə safety mətn və təsdiqli şəkil saxlanılır. General guide və safety video bağlanır. Köhnə və ya əlaqəsiz media versiyası route-dan çıxmır. |
| Qonaq məxfiliyi | Qonaq guide yalnız cari yerləşdirmənin qüvvədə olan keçidi və imzalı, müddətli sessiya cookie-si ilə açılır. Public indeksə düşmür. Ləğv və expiry data/media girişini bağlayır. |
| Public təhlükəsizlik | HTML-də noindex, safe DTO, eyni origin canonical foto URL-i və istifadəçi hərəkətinədək sıfır üçüncü tərəf sorğusu yoxlanılıb. |

Fresh PostgreSQL 17, native Supabase PG17.11, API/RLS inventarı, 0231 regression və 0232 SQL smoke keçdi. Next production build və Chromium 360 px sınağı Auth, Storage və guest route ilə keçdi. Stable QR export, çap və kamera yoxlaması EVE-023.3-də qalır. Hosted migration tətbiqi ayrıca izlənir.

Müstəqil baxışdan sonra scope cookie-si vaxtı məhdud server imzası aldı. Qonaq və digər scoped media nəticələri tokeni cavaba qaytarmayan eyni origin marşrutundan verilir. 058 exchange/guide/media üçün eyni checkout qaydasını tətbiq edir. Təzə sintetik zəncir və 360 px brauzer təkrar sınağında yalın hash və dəyişdirilmiş MAC rədd edildi, tokenless media işləyib revoke-dan sonra bağlandı. Checkout sərhədi SQL smoke ilə ayrıca sübut olundu.

Yekun Chromium sınağında qonaq bələdçisinin sessiyadan sonrakı HTTP sorğuları və foto URL-i xam token daşımadı. İmzasız cookie və dəyişdirilmiş imza rədd edildi. Köhnə API marşrutu geriyə uyğunluq üçün işləyir və OpenAPI-də deprecated göstərilir.

### Main sübutu

[PR #182](https://github.com/fuadoglu/eve/pull/182) main-a `86d0356448a377f1707d5ecdcb16f6e668f0f1a4` commit-i ilə birləşdirilib. [PR-head CI](https://github.com/fuadoglu/eve/actions/runs/47338662332) və [merged-main CI](https://github.com/fuadoglu/eve/actions/runs/47339110982) üzrə `docs`, `sql_schema` və `supabase_local` keçib.
