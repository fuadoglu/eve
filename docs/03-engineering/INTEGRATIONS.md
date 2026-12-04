# İnteqrasiyalar və doğrulama

## Supabase Auth / email

Rəsmi passwordless və session sənədləri REFERENCES-dədir. EVE-007.1 local implementation email link request, scanner üçün GET-də token sərf etməyən `/auth/confirm` landing və istifadəçinin explicit POST addımını qurur. Email input-u yalnız trim edilir; email normallaşdırılması provider kimliyini uydurmur. Provider 4xx cavabları hesabın giriş növünü açıqlamamaq üçün neytral cavaba normallaşdırılır. SMTP delivery təsdiqlənmədən “email uğurla çatdı” deyil, “keçid üçün sorğu qəbul edildi” davranışı.

EVE-007.2 local implementation `auth.getUser()` ilə cookie session-ı serverdə təsdiqləyib refresh etməyə çalışır. Protected API əməliyyatları shared guard vasitəsilə JWT `session_id` dəyərinin `auth.sessions` cədvəlindəki sessiya ilə uyğunluğunu və həmin sətrin `created_at` vaxtını `profiles.session_revoked_before` cutoff-u ilə müqayisə edir; JWT `iat` refresh zamanı dəyişə bildiyindən revocation qərarı üçün istifadə edilmir. Supabase `auth` schema-da custom role üçün `USAGE` grant-i hosted mühitdə qüvvəsiz qala bildiyindən Auth lookup private schema-dakı parametrsiz helper-də saxlanır: helper yalnız sorğunun JWT actor/session ID-sinə uyğun `created_at` qaytarır, execute hüququ yalnız `app_session_reader`-ə verilir və guard profili ayrıca actor-scoped RLS ilə yoxlayır. `app_session_reader`-ə Auth schema və cədvəl grant verilmir, RLS bypass etmir. Logout route-ları guard-dan istifadə edir; gələcək protected routes də qoşulmalıdır. Cari cihazdan çıxış `signOut({scope:"local"})`, bütün cihazlardan çıxış isə əvvəl app cutoff-u yazıb sonra `signOut({scope:"global"})` çağırır. İkinci addım uğursuz olarsa cutoff tətbiq edilir, cari cookie-ni təmizləməyə cəhd edilir və API uğur cavabı vermir. Bu, local adapter/DB sınağıdır; hosted JWT TTL, remote refresh-token revocation və real çox-cihaz AT02 sübutu deyil. Supabase session identity və sign-out sərhədləri [rəsmi session guide-da](https://supabase.com/docs/guides/auth/sessions), [custom role və Auth schema izahında](https://supabase.com/kb/troubleshooting/permission-errors-when-granting-custom-roles-access-to-the-auth-schema-9e32e7) və [sign-out API sənədində](https://supabase.com/docs/reference/javascript/auth-signout) təsvir edilib.

Giriş linki üçün ilkin 15 dəqiqə TTL, resend 60 saniyə; IP+email limit serverdədir və staging load ilə tənzimlənir. Local code bu TTL/resend dəyərlərini müqavilə cavabında qaytarır, amma provider parametrlərinin tətbiq olunduğunu və rate-limit enforcement-u təsdiqləmir. Email template-in token_hash formatı, custom SMTP, IP+email limitləri, scanner və eyni/fərqli cihaz davranışı EVE-007.3-də real provider sübutu tələb edir. Cross-device token_hash verify axını providerin cari təhlükəsizlik sənədi ilə seçilir; PKCE verifier-in yoxluğu xəta kimi istifadəçiyə aydın göstərilir.

Custom SMTP, SPF/DKIM/DMARC və sender domain production asılılığıdır. Telefon yalnız opsional kontakt/WhatsApp üçündür, login vasitəsi deyil.

## Payriff

Yalnız Eve SaaS. Hosted checkout serverdən yaradılır; kart data tətbiqə daxil olmur. Dəqiq API versiyası, auth header, event key, webhook verification formatı və status enum-u sandbox zamanı provider sənədi ilə yazılır. Bu spec təsdiqlənməmiş signature field uydurmur.

Adapter kontraktı: createOrder(order,returnUrl), getOrderStatus(providerId), normalizeVerifiedEvent(payload), reconcile(order). İnternal billing state provider label-dan ayrıdır. Məbləğ/currency/merchant/order yoxlanmayan cavab paid sayılmır.

Axın: server order+line yaradır → provider checkout URL → istifadəçi checkout → return page pending → webhook inbox və ya reconcile → server status verify → idempotent transaction entitlement → UI status polling dayanır.

EVE-027.2-də daxili `api.reconcile_verified_billing_event_for_server` bridge-i yalnız server `service_role` ilə çağırıla bilər və Eve tərəfindən artıq normalized/verified sayılmış input qəbul edir. O, provider raw payload/signature saxlamır; order məbləği/currency-ni yoxlayır, `payment_events(provider,event_key)` dedupe edir və mövcud entitlement transaction-ını eyni DB transaction-da çağırır. Client/browser üçün route yoxdur. `event_key` və transaction reference Eve kontraktındakı opaque dəyərlərdir; Payriff wire field formatı kimi iddia edilmir. Closed/expired order event-i entitlement vermədən manual review tələb edir. Provider verification/status lookup, route, sandbox və real merchant konfiqurasiyası açıq EXT04/EXT05 gate-ləridir.

Webhook üçün:
- Raw body yalnız verification ehtiyacı qədər saxlanır, PII redacted audit ayrıdır.
- Rəsmi signature varsa constant-time verification; yoxdursa provider status lookup mandatory.
- Duplicate, out-of-order, delayed event və forged success sandbox/contract test edilir.
- Retry safe; entitlement transaction və order_line unique.
- Browser return və user POST “paid” edə bilməz.
- Reconcile pending order-ları schedule ilə yoxlayır; limitsiz polling yoxdur.
- Provider outage zamanı pending göstərilir; ikiqat checkout təşviq edilmir.

Recurring aylıq/illik intervalı və merchant hesabında aktivləşməsi xarici gate-dir. İlkin manual monthly/yearly checkout işlək qalmalıdır. Provider dəstəyi yoxdursa recurring disabled flag altında qalır, abunə müddəti sistemi işləyir. Refund və invoice/tax mətnləri provayder/hüquqi təsdiqlə bağlanır.

## WhatsApp

Dərin keçid və ya platform share istifadə edilir. Nömrə E.164 formatına normallaşdırılır; mətn URL encode edilir. Mesaj: evin paylaşılması təhlükəsiz adı, iş, vaxt, qısa qeyd və scoped keçid. Guest telefon/giriş kodu ehtiyac yoxdursa daxil deyil.

WhatsApp quraşdırılmayıbsa “Mətni və keçidi kopyala” fallback. Kopyalama yalnız clipboard uğur cavabından sonra bildirilir. Automatic outbound Business API scope xaricidir; delivered/read event yoxdur.

## Media və QR

Şəkil client compression və server validation ilə işlənir. Public property və guide fotolarının EXIF oriyentasiyası serverdə tətbiq olunur. Metadata-sız törəmə yalnız private bucket-də `public-photo/{media_id}` açarına yazıldıqdan sonra finalize edilir (D49). İctimai proyeksiya bu törəməni istifadə edir. Video max 100 MiB/5 dəqiqə, unsupported format üçün aydın xəta. Browser-compatible MP4 tövsiyə edilir. Ev kvotası 1024 MiB-dir və upload intent reserve/finalize ilə idarə olunur.

`pnpm media:cleanup` server job-u müddəti bitmiş yükləməni Storage API ilə təmizləyir. App-in 15 dəqiqəlik rezervi ilə provider upload URL-nin real TTL-i fərqli ola bilər. Worker rezerv bitəndən sonra 24 saat gözləyir, cari lease ilə işi tamamlayır və uğursuz sorğunu növbəti cəhdə saxlayır (D50).

Səsli qeyd max 60 saniyə, mikrofon icazəsi könüllü; format unsupported olduqda foto/mətn fallback. Private audio və inspection foto public bucket-də deyil.

QR generated URL sabitdir, PNG/SVG/PDF export; çap nümunəsi 25 mm və 35 mm ölçülərdə normal telefonla yoxlanır. Domain dəyişməsi köhnə QR-lər üçün redirect planı tələb edir; production domen seçimi buna görə release dependency-dir.

## Bildiriş

Email transactional fallback; Web Push istifadəçi icazəsi və cihaz dəstəyi ilə. Permission ilk ekranda soruşulmur, fayda izahından sonra istifadəçi seçir. Push uğursuzluqda kritik məlumat “Bu gün”də qalır.

Outbox producer dedupe-si hazırkı komponentdə qlobal event `dedupe_key`-i ilədir və biznes yazısı ilə eyni transaction-da commit olunur; bu, gələcək kanal/alıcı səviyyəli `recipient+kind+resource+scheduled_time` dedupe-sini əvəz etmir. Trusted scheduler `jobs.outbox_tick_minutes` intervalında `jobs.outbox_batch_size` limitli server-only claim RPC-ni çağırır; row `jobs.outbox_lease_seconds` müddətinə lease edilir. Recipient-i olan row quiet window-da növbədə qalır; default 22:00–08:00 `Asia/Baku`, quiet end-də yenidən due olur. Səhər xülasəsi və kanal göndərişi ayrıca worker davranışıdır, bu DB primitive-i onları göndərmir. Sahib/menecer öz notification seçimlərini idarə edir, hər sahiblə bağlı data paylaşılmır.

## Provider dəyişmə sərhədi

Domain modulları Payriff/Supabase label-larını UI-a daşımır. Adapter müqaviləsi və sandbox fixture-ləri var. Real provider hesabı yoxdur deyə saxta production uğuru göstərmək olmaz; mock yalnız test mühitində açıq işarə ilə işləyir.


Private scoped media direct signed Storage URL deyil, hər fetch-də linkin cari scope/expiry/revoke/cari placement vəziyyətini yoxlayan proxy vasitəsilə verilir. Upload üçün qısaömürlü signed upload URL başqa məqsəddir; read revoke zəmanəti kimi təqdim edilmir.
