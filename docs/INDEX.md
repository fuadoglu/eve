# Eve — sənədlər xəritəsi

Sənəd bazası: 2026-11-10, Asia/Baku. Dil: Azərbaycan dili. Status: **icra üçün normativ spesifikasiya; tətbiq tamamlanmayıb**.

## Oxuma qaydası

Əvvəl AGENTS və qərar reyestri, sonra aid olduğunuz modulun tələbləri, texniki müqaviləsi və qəbul testləri oxunur. Tapşırıqda tələb ID-si və test ID-si göstərilir. Mübahisədə cari istifadəçi göstərişi, sonra qərar reyestri, sonra modul spesifikasiyası əsasdır; ziddiyyət səssiz həll edilmir.

| Sənəd | Cavablandırdığı sual |
|---|---|
| [Qərar reyestri](01-product/DECISIONS.md) | Nə razılaşdırılıb, nə texniki seçimdir, nə xaricdən asılıdır? |
| [Mənbə və tələb inventarı](01-product/SOURCE-INVENTORY.md) | Rəsmi məhsul mənbələri və R01–R16 xəritəsi haradadır? |
| [Tələb və sərhəd auditi](04-quality/REQUIREMENT-AUDIT.md) | PRD/trace fərqləri və kritik sərhədlər necə yoxlanılıb? |
| [Traceability bağlanması](04-quality/TRACE-CLOSURE.md) | Qərar və acceptance xəritəsinin təkrar və mənfi yoxlaması necə aparılıb? |
| [PRD](01-product/PRD.md) | Məhsulun sərhədi və normativ tələbləri nədir? |
| [Əməliyyat qaydaları](01-product/OPERATIONS.md) | Rezervasiya, tapşırıq, inventar necə işləyir? |
| [Abunə və maliyyə](01-product/BILLING-FINANCE.md) | Hansı pul nəyin uçotudur, abunə necə uzanır? |
| [Paylaşım və təlimat](01-product/SHARING-GUIDES.md) | Public səhifə, QR və məxfi keçid fərqi nədir? |
| [Mobil UX](02-design/MOBILE-UX.md) | Sürət və sadəlik necə ölçülür? |
| [Ekran müqavilələri](02-design/SCREENS.md) | Ekranın sahələri, düymələri, boş və xəta vəziyyətləri nədir? |
| [Arxitektura](03-engineering/ARCHITECTURE.md) | Texnologiya və modul sərhədləri necədir? |
| [Data modeli](03-engineering/DATA-MODEL.md) | Cədvəllər, əlaqələr və invariantlar nədir? |
| [API müqaviləsi](03-engineering/API-CONTRACT.md) | Sorğu/cavab, səhv və idempotentlik necədir? |
| [Əməliyyat/payload auditi](03-engineering/OPERATION-PAYLOAD-AUDIT.md) | EVE-004.1 üçün mövcud API əməliyyatları necə yoxlanıb? |
| [State/capability auditi](03-engineering/STATE-CAPABILITY-AUDIT.md) | EVE-004.2 üçün DB enum, keçid və API icazə sərhədləri necə tutuşdurulub? |
| [Təhlükəsizlik](03-engineering/SECURITY.md) | Kim hansı resursa daxil ola bilər? |
| [İnteqrasiyalar](03-engineering/INTEGRATIONS.md) | Auth, Payriff, WhatsApp və media necə yoxlanılır? |
| [Email giriş feasibility](03-engineering/AUTH-FEASIBILITY.md) | EVE-003.1 üçün rəsmi mənbə, namizəd axın və açıq SMTP/scanner sınağı |
| [Payriff feasibility](03-engineering/PAYRIFF-FEASIBILITY.md) | EVE-003.2 üçün hosted checkout faktları və təsdiqsiz merchant/API sərhədi |
| [Qəbul sınaqları](04-quality/ACCEPTANCE.md) | İşin düzgünlüyü necə sübut edilir? |
| [OpenAPI/schema qəbulu](04-quality/OPENAPI-SCHEMA-CLOSURE.md) | EVE-004.3 contract və mənfi sınaq sübutu nədir? |
| [Red-team](04-quality/RED-TEAM.md) | Hansı səhvlər buraxılışı dayandırır? |
| [X10 düşüncə çərçivəsi](04-quality/X10-REVIEW.md) | Qərar hansı on baxışdan yoxlanılıb? |
| [Yol xəritəsi](05-delivery/ROADMAP.md) | İcra asılılıqları və milestone çıxışları |
| [Backlog](05-delivery/BACKLOG.md) | Konkret task və qəbul meyarları |
| [GitHub qaydası](05-delivery/GITHUB-WORKFLOW.md) | Branch, commit, PR, issue, milestone |
| [Codex başlanğıcı](05-delivery/CODEX-START.md) | İcra edən agentə hazır giriş tapşırığı |
| [Xarici asılılıqlar](05-delivery/EXTERNAL-DEPENDENCIES.md) | Production üçün nə hələ təmin edilməyib? |
| [İstismar](05-delivery/RUNBOOK.md) | Deploy, rollback, backup və hadisə |
| [GitHub task xəritəsi](05-delivery/GITHUB-TRACKING.md) | 8 epik və 30 issue-nun dəqiq keçidləri |
| [İcra statusu](05-delivery/STATUS.md) | Faktiki nə edilib, sübutu haradadır? |
| [Provider spike sübutu](04-quality/evidence/eve-003-feasibility.md) | EVE-003.3 mənbə/fərziyyə/bloklayıcı və sonrakı gate xəritəsi |
| [Status keçidləri](01-product/STATE-MACHINES.md) | Hər action-un şərti və atomik yan təsiri |
| [Konfiqurasiya](01-product/CONFIGURATION.md) | Limit, vahid, dəyişmə səlahiyyəti və əsaslandırma |
| [Kliklənən mobil prototip](02-design/PROTOTYPE.md) | UI01–19 demo və istifadə qaydası |
| [Lokal Supabase giriş sınağı](04-quality/evidence/eve-006-2-local-supabase-attempt.md) | EVE-006.2 image/GRANT crash və Data API/Storage açıq qapısı |
| [AT29 lokal a11y/keyboard sübutu](04-quality/evidence/eve-009-at29-local.md) | EVE-009.3 qismən browser audit; real cihaz/reader açıq |
| [Mobil shell/AT29 qismən sübut](04-quality/evidence/eve-009-mobile-shell.md) | EVE-009.1/.2 UI və browser matrix; EVE-009.3 qapısı açıq |
| [Ev yaradılması və ilk trial sübutu](04-quality/evidence/eve-008-1-property-trial.md) | EVE-008.1 local RPC/migration, trial race və açıq acceptance sərhədləri |
| [Supabase PKCE callback uyğunluğu](04-quality/evidence/eve-007-3-default-confirmation.md) | EVE-007.3 üçün `code` callback local sübutu və açıq SMTP/scanner gate-ləri |
| [Email dəvət və ev icazəsi sübutu](04-quality/evidence/eve-008-2-manager-invite.md) | EVE-008.2 manager invite DB/RLS, email-match, expiry və açıq provider gate-ləri |
| [Revoke və cross-owner mənfi sınaq sübutu](04-quality/evidence/eve-008-3-membership-revoke.md) | EVE-008.3 revoke sonrası authorization, qalan üzvlük və cross-owner rollback |
| [Inventar otaq/əşya/şablon sübutu](04-quality/evidence/eve-019-1-inventory.md) | EVE-019.1 inventar RPC, private media binding, şablon və açıq gate-lər |
| [Upload intent/quota component sübutu](04-quality/evidence/eve-022-1-upload-intent.md) | EVE-022.1 DB reservation, quota, idempotency və server adapter sərhədi |
| [Hosted migration-history yoxlaması](04-quality/evidence/eve-hosted-migration-check-2026-11-14.md) | Təzə Supabase test layihəsində 001–021 migration apply və remote history uyğunluğu; production sübutu deyil |
| [Prototip brauzer sübutu](04-quality/evidence/eve-002-1-2-browser.md) | EVE-002.1/.2 üçün 360 px Chrome, klaviatura və flow yoxlaması |
| [Rent/deposit/refund ledger sübutu](04-quality/evidence/eve-014-1-rent-ledger.md) | EVE-014.1 immutable ledger, CI PostgreSQL/Supabase və review nəticəsi |
| [Pul sheet sübutu](04-quality/evidence/eve-014-2-money-sheet.md) | EVE-014.2 F05 UI, server balance, refund source limit və test sərhədləri |
| [Refund/depozit acceptance sübutu](04-quality/evidence/eve-014-3-refund-acceptance.md) | EVE-014.3 AT11–12 refund replay/limit, integer qəpik və deposit/inspection sərhədi |
| [Payriff adapter sərhədi sübutu](04-quality/evidence/eve-027-1-payriff-adapter.md) | EVE-027.1 daxili checkout adapteri; provider wire contract və sandbox açıq qalır |
| [AT13 realtor settlement race sübutu](04-quality/evidence/eve-015-3-at13-race.md) | EVE-015.3 istiqamət, double-income və paralel settlement acceptance |
| [Verified billing inbox sübutu](04-quality/evidence/eve-027-2-verified-inbox.md) | EVE-027.2 internal normalized event dedupe, atomic entitlement və review boundary |
| [Realtor settlement contract sübutu](04-quality/evidence/eve-015-2-settlement-contract.md) | EVE-015.2 D44 due/offset formulas, aggregate version və idempotency contract; runtime acceptance açıqdır |
| [Komissiya basis/rounding sübutu](04-quality/evidence/eve-015-1-commission-basis-rounding.md) | EVE-015.1 rent basis və qəpik half-up hesabı; settlement scope-u ayrıca qalır |
| [Dəqiq form axınları](02-design/FLOW-SPEC.md) | Sahə, default, düymə, xəta və fallback |
| [OpenAPI 3.1 JSON](03-engineering/openapi.json) | Tam request/response müqaviləsi |
| [Maşın data lüğəti](03-engineering/data-dictionary.json) | Sütun-sütun schema və invariantlar |
| [DB giriş sərhədi](03-engineering/ACCESS-BOUNDARY.md) | Base cədvəl grant və RPC qaydaları |
| [API→DB sahə xəritəsi](03-engineering/field-bindings.json) | Ad/limit/enum uyğunluğu |
| [İzləmə matrisi](04-quality/TRACEABILITY.md) | Tələb–ekran–API–data–task–test əlaqələri |
| [Test protokolu](04-quality/TEST-PROTOCOL.md) | Təkrar edilən Given/When/Then və sübut |
| [Atomik iş paketləri](05-delivery/WORK-PACKAGES.md) | 30 issue daxilində 90 bounded vahid |
| [Yekun sənəd auditi](04-quality/DOCUMENTATION-AUDIT.md) | Tapıntı, düzəliş, həqiqi yoxlama və açıq qapılar |
| [Mənbələr](REFERENCES.md) | Texniki qərarların rəsmi istinadları |

## Terminlər

**Ev / əmlak:** abunə olunan vahid; UI əsas naviqasiyası “Mənzillər” adlanır, bağ evi də qəbul edir. **Tenant:** bir sahibin təşkilati məlumat sərhədi. **Menecer təyinatı:** istifadəçi + konkret ev + icazə səviyyəsi. **Pul qeydi:** Eve-nin qəbul etmədiyi kirayə əməliyyatının uçotu. **Abunə ödənişi:** Payriff ilə Eve-yə ödənilən xidmət haqqı. **Təhvil yoxlaması:** inventarın dəyişməz nüsxəsi üzrə müəyyən hadisənin cavabları. **Public:** keçidi olan şəxsə açıqdır; məxfi deyil.
