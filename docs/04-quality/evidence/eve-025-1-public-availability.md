# EVE-025.1 ictimai boş gecə və çıxış günü

R03/R11, AT08/AT24 və D57 komponent qəbulu.

- `0251_public_availability_smoke.sql` Bakı 12 aylıq pəncərəsini, `[from,to)` intervalını, dolu gecə ilə çıxışın ayrılığını, vaxtı bitmiş hold-un read-only istisnasını və owner opt-in/slug/expiry şərtlərini yoxlayır.
- PostgreSQL 17 bare chain və native Supabase API/RLS kataloq sınaqları service-only RPC, yalnız lazım olan sütunların icazəsi və FORCE RLS sərhədlərini təsdiqlədi.
- İctimai HTTP privacy smoke faktiki anonim GET ilə açıq gecələri və ayrıca çıxış günlərini yoxladı. Naməlum, bağlı, rotate edilmiş və müddəti bitmiş keçid tarix qaytarmır. Gecənin səbəbi və qonaq məlumatı DTO-ya daxil edilmir.
- Next production build, 8 publishing unit sınağı və müstəqil mənbə baxışı keçdi. Qiymət quote, kopyalama, fokusda stale refresh və hosted qəbul ayrı paketlərdədir.

### Main sübutu

[PR #183](https://github.com/fuadoglu/eve/pull/183) main-a `6d2df36d4918aa4aa3e4aa6853ddb1065995d6f1` commit-i ilə birləşdirilib. [PR-head CI](https://github.com/fuadoglu/eve/actions/runs/47337928091) və [merged-main CI](https://github.com/fuadoglu/eve/actions/runs/47338428925) üzrə `docs`, `sql_schema` və `supabase_local` keçib.
