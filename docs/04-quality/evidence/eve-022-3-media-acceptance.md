# EVE-022.3 media qəbul xəritəsi

R09/R10/R11 üzrə AT06, AT21 və AT32-nin fayl sərhədləri yoxlanır. İş PR #170-də izlənir.

| Tələb | Faktiki sınaq və qəbul artefaktı |
|---|---|
| Guest media scope və ləğv | `0223_guest_media_lifecycle_smoke.sql` dərc edilmiş, draft və bağlanmamış medianı fərqləndirir. Canlı guest link üçün məhdud oxunuşu təsdiqləyir və müddəti bitmiş/ləğv edilmiş keçidi rədd edir. Handler unit sınağı əvvəl verilmiş URL ilə yeni sorğunu yenidən yoxlayır və ləğvdən sonra Storage-a sorğu göndərmir. |
| EXIF və dərc edilə bilən nüsxə | Node unit sınağı JPEG, PNG və WebP üçün oriyentasiya və metadata təmizlənməsini, pozulmuş baytı, ölçü limitini və artıq yazılmış eyni törəmənin retry-sini yoxlayır. `0223_public_photo_finalize_smoke.sql` xam şəklin köhnə bridge ilə təsdiqlənməsini rədd edir. Lokal Supabase HTTP sınağı private Storage-a törəməni faktiki yazır, formatı oxuyur və DB-nin törəmənin açarını saxladığını yoxlayır. |
| Storage origin və SSRF sərhədi | Media unit sınaqları əvvəlcədən təyin edilmiş private bucket-i, konkret obyekt açarını, konfiqurasiyadakı origin-i, redirect rəddini və `no-store` davranışını yoxlayır. |
| Orphan lifecycle | `0223_media_orphan_cleanup_smoke.sql` drain aralığı, lease, uğursuz cəhdin davamı və köhnə tokenlə nəticə yazmağı yoxlayır. `test-local-media-storage.ts` ayrıca DB bağlantısında kilidlənmiş sətrin ötürüldüyünü, faktiki Storage silinməsini, DB qeydinin son vəziyyətini və təsdiqli törəmənin qorunduğunu yoxlayır. |
| Role və məlumat sızması | RPC allowlist, RLS katalogu və lokal Supabase HTTP sınağı server role yoxlamasını, eləcə də anon birbaşa Storage oxunuşunun rəddini yoxlayır. |

Storage və DB sübutu sintetik lokal mühit üçündür. İctimai proyeksiya EVE-024 və guide dərc axını EVE-023 paketlərində istehlak olunur. Hosted scheduler aktivliyi, canlı Storage və AT06/AT21/AT32-nin media xaricindəki qəbul ssenariləri ayrıca izlənir.
