# Təhlükəsizlik və səlahiyyət modeli

## Matris

| Əməliyyat | Sahib | Daily manager | Full manager | Scoped link | Public |
|---|---|---|---|---|---|
| Həvalə edilmiş evin rezervasiya/qiymət/qonaq pulu | Bəli | Bəli | Bəli | Xeyr | Xeyr |
| Ümumi gəlir, xərc, mənfəət və maliyyə export | Bəli | Xeyr | Yalnız təyinli ev | Xeyr | Xeyr |
| Xərc təqdim etmək | Bəli | Bəli | Bəli | Öz işində | Xeyr |
| Xərc təsdiqi | Bəli | Xeyr | Bəli | Xeyr | Xeyr |
| Task və daimi inventar idarəsi | Bəli | Bəli | Bəli | Yalnız öz forması | Xeyr |
| Guide/public məzmun redaktəsi | Bəli | Bəli | Bəli | Xeyr | Xeyr |
| Public visibility və link rotation | Bəli | Xeyr | Xeyr | Xeyr | Xeyr |
| Üzvlük, abunə, arxiv, owner settings | Bəli | Xeyr | Xeyr | Xeyr | Xeyr |
| Kontaktlar | Öz tenant-ı | Təyinli evə lazım olan | Təyinli evə lazım olan | Öz işinin məhdud məlumatı | Xeyr |
| Dərc olunmuş təqdimat | Bəli | Bəli | Bəli | Ayrı keçid | Bəli |

Gündəlik menecerin rezervasiya pulu görməsi tenant üzrə mənfəəti görməsi demək deyil. Full bütün sahiblərin hesabatı deyil, verilmiş evlərdir.

## Server və DB

Hər request current user + property + capability + active entitlement yoxlayır; read-only istisnalar expiry qaydasına uyğun. Membership DB-dən gəlir; access JWT-də köhnə rol authoritative deyil. RLS bütün tenant cədvəllərində aktiv və mənfi testlidir. Elevated service key yalnız serverdə, minimal əməliyyat və explicit tenant yoxlaması ilə. Bypass edən admin query user route-da istifadə edilmir.

Cross-tenant FK, composite constraint və server derive birlikdədir. UI gizlətməsi security deyil. İcazəsiz ID-lərə neytral 404 cavabı object enumeration-u azaldır.

## Auth və sessiya

Manager invite bearer token serverdə yüksək entropiyalı təsadüfi dəyər kimi yaranır; PostgreSQL-ə yalnız SHA-256 hex hash ötürülür. Token request body, exception, access log, audit payload və DTO-lara yazılmır. Qəbul JWT email-ini cari `auth.users.email` və `email_confirmed_at` ilə tutuşdurur; hər ikisi uyğun və təsdiqli olmalıdır. Sonra normalized dəvət email-i, pending state və maksimum 24 saat expiry yoxlanır. Yalnız kilidlənmiş, təsdiqli və müddəti keçməmiş dəvət üçün transaction ID, backend PID və actor-a bağlı DB context sətri yaradılır; RLS property/subscription read və membership write-ı həmin dəvətə bağlayır. Sətr qəbul əməliyyatı bitəndə silinir və xətalı transaction-da rollback olur; klient tərəfindən yazıla bilən custom setting authorization context kimi işlədilmir. Token hash üzərində row lock concurrent acceptance-i seriallaşdırır; property permission-ları yalnız eyni owner-a aid seçilmiş property-lərə atomik tətbiq olunur.

Password sign-in/sign-up və set-password UI/API yoxdur; provider password grant konfiqurasiyası imkan daxilində söndürülür və endpoint negative test olunur. Magic link qısaömürlü/birdəfəlik, sərt redirect allowlist; open redirect yoxdur. İstifadəçi enumeration-a neytral cavab.

Token-hash email template-i ilə Eve confirm landing-in `GET` sorğusu tokeni istehlak etmir; verification yalnız açıq istifadəçi `POST`-unda edilir. Supabase-in standart `{{ .ConfirmationURL }}` template-i isə əvvəlcə Auth `/verify` `GET` endpoint-inə gedir və həmin endpoint redirect-dən əvvəl birdəfəlik tokeni istehlak edə bilər. Buna görə default template ilə landing düyməsi scanner/prefetch riskini aradan qaldırmır; `{{ .TokenHash }}` template və provider/scanner acceptance tələb olunur. PKCE `code` exchange başlanğıc brauzerin verifier cookie-sinə bağlıdır; cross-device dəstəyi təsdiqsiz iddia edilmir. [Auth feasibility və qalan gate-lər](AUTH-FEASIBILITY.md).

Session server-side cookie qoruması və providerin dəstəklədiyi refresh mexanizmi ilə qurulur; JS əlçatan token varsa XSS təsiri ayrıca nəzərə alınır, HttpOnly olmayan cookie HttpOnly kimi sənədləşdirilmir. Secure/SameSite, CSRF/origin, rotation və logout test edilir. Long session default-un sonsuz təhlükəsiz olduğu iddia edilmir. Üzvlük revoke növbəti request-də tətbiq edilir; logout-all mövcud access token TTL davranışı ilə sınaqdan keçirilir.

## Keçid və məzmun

256-bit bearer tokenin yalnız hash-i saxlanılır, expiry/revoke resurs və media scope-da yoxlanır. Task linki üçün server-only ayrıca HMAC açarı, actor/task/idempotency key və domain separator 256-bit token derivasiya edir; DB-də yalnız token, idempotency key və canonical request hash-ləri qalır. Eyni key və payload retry-də eyni aktiv linki qaytarır, fərqli payload və ləğv/expiry conflict-dir. Açar rotasiyası əvvəlki idempotency key ilə URL replay-ni dayandıra bilər, lakin artıq verilmiş link hash/expiry ilə yoxlanmağa davam edir. GET-də side effect yoxdur. Private token route no-referrer, no-store, üçüncü tərəf tracker yoxdur. Token analytics/log/error context-ə düşmür. Token landing-də POST /api/v1/link-session ilə doğrulanıb dar scope cookie-sinə dəyişdirilir; bu məcburi bootstrap URL təmizlənməsi və CSRF ilə eyni scope-u qoruyur, domain state-ni dəyişmir.

Public kateqoriyalı, guest-private, receipt, inspection, task və inventory media D33/D34-də ayrı private bucket-lərdədir; Storage public download açılmır. MIME magic-byte, ölçü, extension və quota yoxlanılır; HTML/JS/SVG upload aktiv məzmun kimi bloklanır və ya təhlükəsiz sanitization tələb edir. QR generated SVG upload deyil. EXIF public fotolardan təmizlənir. Arbitrary remote URL server fetch-i SSRF-ə çevrilmir; video allowlist.

## Audit və privacy

Audit: actor, operation, resource, request_id, redacted diff. Guest email linki, token, qapı kodu, card data və tam provider payload loglanmır. DB backup private media backup-ını avtomatik əvəz etmir; ayrıca restore planı var.

Operator giriş minimal və allowlisted server authorization-dır. İstifadəçi kimi səssiz impersonation yoxdur. Həssas müdaxilə səbəb və audit tələb edir; payment müddəti manual düzəldilirsə original verification/event saxlanır.

Privacy terms, data retention və silinmə siyasəti hüquqi təsdiqə açıqdır. Hesab silinməsi arxivlə qarışdırılmır. Production üçün təsdiq olmadığı halda implementasiya bu mətnləri qanuni rəy kimi təqdim etmir.

## Məcburi hücum testləri

IDOR, owner/property dəyişmə, manager revoke, daily→full escalation, storage path traversal, token replay, CSRF, XSS safe blocks, SSRF remote media, CSV formula injection, upload abuse, webhook forgery/replay, enumeration/rate-limit, cache cross-user və audit secret scan. Sübutlar ACCEPTANCE və RED-TEAM ID-lərinə bağlanır.

## DB grant sərhədi

[ACCESS-BOUNDARY](ACCESS-BOUNDARY.md) normativdir: base table authenticated/anon üçün açılmır; yalnız safe typed RPC. Private scoped media signed Storage URL deyil, hər request-də revoke/expiry/cari placement yoxlayan proxy-dən verilir. İstifadəçinin əvvəl yüklədiyi baytları geri almaq vədi yoxdur. Access URL-i 5 dəqiqəlik server HMAC imzası daşıyır, amma imzanın yoxlanması authorization-u əvəz etmir: hər content GET-də session/link scope, binding, media state və cari placement yenidən yoxlanır. HttpOnly scope cookie-si token hash-ini, vaxt sərhədini və server HMAC imzasını saxlayır. Scoped media URL-i həmin imzalı scope ilə işləyir; raw token body-dən sonra cavab/DTO/log-a qaytarılmır.
