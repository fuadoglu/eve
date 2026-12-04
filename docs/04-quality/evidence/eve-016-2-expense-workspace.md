# EVE-016.2 — Xərc təsdiqi, ödəniş və aylıq plan

## Qəbul hüdudu

Paket F06 üzrə təsdiq, rədd, faktiki ödəniş və aylıq planın UI və API inteqrasiyasını əhatə edir. Aylıq planın vaxtı gələndə “Bu gün” ekranında xatırlatma görünür. Xatırlatma ödəniş yaratmır və plan məbləği borc cəminə daxil edilmir.

| Sübut | Ssenari | Artefakt |
|---|---|---|
| Təsdiq və rədd | Bütün paylar üzrə sahib/full icazəsi, cari versiya, audit səbəbi, təkrar yazının olmaması | [PR #163](https://github.com/fuadoglu/eve/pull/163), SQL 0081, [main CI](https://github.com/fuadoglu/eve/actions/runs/47235699004) |
| Faktiki ödəniş | Qismən və tam ödəniş, qalıq limiti, eyni versiyada iki sessiyadan yalnız bir yazı, itmiş cavabdan sonra təkrar | [PR #164](https://github.com/fuadoglu/eve/pull/164), SQL 0082 və test-db-concurrency, [main CI](https://github.com/fuadoglu/eve/actions/runs/47314399298) |
| Aylıq plan | Sabit və dəyişən məbləğ, aktiv ev üzrə yaradılma, siyahı, köhnə versiyanın rəddi və planın dayandırılması | [PR #165](https://github.com/fuadoglu/eve/pull/165), [PR #166](https://github.com/fuadoglu/eve/pull/166), SQL 0083/0084, [yaradılma CI](https://github.com/fuadoglu/eve/actions/runs/47315565310), [dəyişiklik CI](https://github.com/fuadoglu/eve/actions/runs/47317071360) |
| Aylıq xatırlatma | Bakı təqvimi, qısa ay və sıçrayış ili, owner/full görünüşü, daily/foreign/expired/disabled filtri, plan ekranına keçid | [PR #167](https://github.com/fuadoglu/eve/pull/167), SQL 0085, [PR CI](https://github.com/fuadoglu/eve/actions/runs/47317956926), [main CI](https://github.com/fuadoglu/eve/actions/runs/47318362438) |

Yekun tətbiq commit-i `cb5a35cb784250cc5594b6d0cbb5f90a492e5c03`-dür. Sübutlar sintetik PostgreSQL 17 və lokal Supabase/Chromium mühitlərindən gəlir. Fixture-lər CI-də eyni repo migration zəncirindən, iki ayrı tenantdan, owner/full/daily rollarından və müəyyən plan tarixlərindən istifadə edir. Müstəqil, oxuma rejimində baxış nəticələri tətbiq PR-larında qeyd olunub.

## Açıq qalan qəbul

EVE-016.3 üzrə tam AT14 hesabat ssenarisi ayrıca açıqdır. Təsdiqsiz xərcin maliyyə yekunundan çıxarılması həmin ssenarinin bir hissəsidir. Hosted qəbul, bildiriş provayderi və production yoxlamaları bu paket sübutuna daxil deyil. Migration 048 və həmin kartı tanıyan tətbiq versiyası birlikdə buraxılmalıdır.
