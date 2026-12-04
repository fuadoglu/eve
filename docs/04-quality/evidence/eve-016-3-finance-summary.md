# EVE-016.3 təsdiqli xərcin maliyyə hesabatında qəbulu

R05, AT14 və D56. Əvvəlki [xərc iş axını PR #169](https://github.com/fuadoglu/eve/pull/169) bölgü, təsdiq və ödəniş yazılarını yoxlayır. Bu inteqrasiya nəticəni canonical FinanceSummary GET və 360 px paneldə oxuyur.

| Davranış | Qəbul sübutu |
|---|---|
| Təsdiqədək yekun | Daily menecer 1001 qəpik təklif edir. Təsdiqli xərc və yekun nəticə dəyişmir. Daily menecerin təsdiq cəhdi rədd edilir. |
| Təsdiq və faktiki ödəniş | Sahib təsdiq etdikdən sonra iki evə 501 və 500 qəpik düşür. 333 qəpik ödəniş 166 və 167 qəpik kimi ayrı ödəniş sütununa düşür. |
| Rol və tenant sərhədi | SQL owner, full, daily, cross-owner, abunə expiry, revoke və sessiyanı yoxlayır. HTTP aktiv rol sərhədini və şəxsi qeyd olmadan report rəqəmlərini təsdiqləyir. |
| Cash, booking və reversals | SQL mövcud evə aid cari rezervasiyanı, hadisə evinə aid tarixi cash, refund/reversal, depozit mənbəyi və saxlanılmış komissiyanı ayrıca yoxlayır. |
| Normal giriş yolu | `test-property-finance-http.mjs` real sintetik Auth ilə xərc POST, approve, payment və finance GET üzərindən hesabatı yoxlayır. Chromium 360 px-də yekun məbləği göstərir. |

Native PostgreSQL 17.12, lokal Supabase PG17.11 və 0163, 0081, 0082, 0086 SQL sınaqları keçdi. Pinned Next build, finance kontrakt sınaqları və normal HTTP/360 px axını keçdi. Müstəqil baxış səlahiyyət, D56 hesablamaları və report DTO üzrə konkret bloklayıcı tapmadı. Hosted migration, export və production qəbulu ayrıca qalır.

## Bağlanış

[PR #180](https://github.com/fuadoglu/eve/pull/180) `465a057f386199dd5cda0a603bdb3e50c50d40cd` commit-ində squash merge edildi. Son baş `b8b272c6a33157c3f8f750d041134bd347497dfd` üçün [PR CI](https://github.com/fuadoglu/eve/actions/runs/47335321330) və [merged-main CI](https://github.com/fuadoglu/eve/actions/runs/47336155487) hər üç işi uğurla bitirdi. Lokal 360 px və CI inteqrasiyasında eyni normal Auth, approve və payment marşrutları sınaqdan keçdi.
