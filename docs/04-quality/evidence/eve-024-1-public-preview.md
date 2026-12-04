# EVE-024.1 ictimai səhifə önbaxışının qəbulu

R11, AT22–24 üzrə paneldə strict DTO və content preview komponenti.

| Davranış | Sübut |
|---|---|
| Məzmunun dar proyeksiyası | `tests/unit/publishing/public-property.test.ts` əlaqə məlumatının önbaxışdan çıxmasını, private sahələrin kənarda qalmasını, qiymət/xəritə opt-in və təsdiqli foto seçimini yoxlayır. |
| İcazə və dəyişməz DB | `0241_public_property_preview_smoke.sql` owner və aid daily/full menecer, digər ev, müddəti bitmiş abunə, archived ev, canonical media və yazısız GET ssenarilərini yoxlayır. |
| Normal giriş yolu | `scripts/test-public-preview-http.mjs` 360 px Chromium-da real lokal sessiya ilə paneli açır, şəkli Supabase Storage-dan proxy vasitəsilə oxuyur, kontaktın nəticədə görünmədiyini və preview-un public page yaratmadığını yoxlayır. Abunə bitdikdən sonra kontekst və şəkil sorğuları rədd olunur. |

Lokal Node 24.22.2/pnpm 12.18.0 build, unit testləri, PostgreSQL 17 lokal Supabase SQL/RPC/RLS sınaqları və sintetik Chromium/Storage sınağı keçib. Önizləmə ictimai yayımı açmır. Saytın ictimai visibility, OG/crawl və tam sızma sınaqları EVE-024.2/.3 paketlərində qalır.

## İcra sübutu

- Tətbiq `77ac949f569114ca1403696705c31cd8d92b3693` commit-ində birləşdirilib. PR final head `121c2b1e56d569bb2af2aabbed8ef23f50f3e314` üzrə üç yoxlama keçib. [PR #172](https://github.com/fuadoglu/eve/pull/172) · [PR CI](https://github.com/fuadoglu/eve/actions/runs/47326601482) · [Main CI](https://github.com/fuadoglu/eve/actions/runs/47327048897)
- Müstəqil read-only QA strict DTO, authorization, private Storage və yazısız sorğu sərhədlərini təsdiqlədi. Yerli yeddi rəqəmli telefon forması unit və browser sınağına əlavə edildi. SQL smoke-un DB bütövlüyü yoxlaması yalnız sınağın media qeydlərinə daraldıldı.
- Final PR CI-də `Local authenticated public preview browser and Storage acceptance` ayrıca keçib. Sınaq sintetik lokal Supabase üçündür. EVE-024.2/.3 və production buraxılış qapıları açıqdır.
