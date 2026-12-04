import { getAppBaseUrl } from "../../lib/env/supabase-public.ts";
import { isGuideLocale, isGuideUuid, parseGuide, parseGuideInput, parseGuideLocale, parseGuideLocaleInput, parseGuidePage, parseGuidePublishInput, type GuideLocale } from "./guide-contract.ts";
import { GuideError } from "./guide-error.ts";

type CreateGuide = (input: NonNullable<ReturnType<typeof parseGuideInput>>, key: string) => Promise<unknown>;
type ListGuides = (propertyId: string, cursor: string | null, limit: number) => Promise<unknown>;
type GetLocale = (guideId: string, locale: GuideLocale) => Promise<unknown>;
type SaveLocale = (guideId: string, locale: GuideLocale, input: NonNullable<ReturnType<typeof parseGuideLocaleInput>>, key: string) => Promise<unknown>;
type PublishLocale = (guideId: string, input: NonNullable<ReturnType<typeof parseGuidePublishInput>>, key: string) => Promise<unknown>;
type ListMedia = (guideId: string) => Promise<unknown>;

export async function handleGuideCreatePost(request: Request, create: CreateGuide): Promise<Response> {
  if (!sameOrigin(request)) return error(403, "FORBIDDEN", "Sorğu bu mənbədən qəbul edilmir.");
  if (!isJson(request)) return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil.");
  const key = request.headers.get("idempotency-key") ?? "";
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) return error(400, "VALIDATION_ERROR", "Təkrar sorğu açarı düzgün deyil.");
  const body = await readJson(request);
  if (!body.ok) return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil.");
  const input = parseGuideInput(body.value);
  if (!input) return error(422, "VALIDATION_ERROR", "Təlimat məlumatlarını yoxlayın.");
  try {
    const guide = parseGuide(await create(input, key));
    if (!guide || guide.property_id !== input.property_id || guide.title !== input.title ||
        guide.classification !== input.classification || guide.default_locale !== (input.default_locale ?? "az")) throw new Error("invalid_guide_ack");
    return json(201, { data: guide, meta: { request_id: crypto.randomUUID() } });
  } catch (cause) { return fromError(cause, "Təlimat yaradılmadı."); }
}

export async function handleGuideListGet(request: Request, propertyId: string, list: ListGuides): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const cursor = params.get("cursor");
  const rawLimit = params.get("limit");
  const limit = rawLimit === null ? 30 : Number(rawLimit);
  if (!isGuideUuid(propertyId) || [...params.keys()].some((key) => !["cursor", "limit"].includes(key) || params.getAll(key).length !== 1) ||
      (cursor !== null && !isGuideUuid(cursor)) || (rawLimit !== null && (!/^\d+$/.test(rawLimit) || !Number.isInteger(limit) || limit < 1 || limit > 100))) {
    return error(400, "VALIDATION_ERROR", "Ev və səhifə parametrlərini yoxlayın.");
  }
  try {
    const page = parseGuidePage(await list(propertyId.toLowerCase(), cursor?.toLowerCase() ?? null, limit), limit);
    if (!page || page.items.some((guide) => guide.property_id !== propertyId.toLowerCase())) throw new Error("invalid_guide_page");
    return json(200, { data: page, meta: { request_id: crypto.randomUUID() } });
  } catch (cause) { return fromError(cause, "Təlimatlar yüklənmədi."); }
}

export async function handleGuideLocaleGet(request: Request, guideId: string, locale: string, get: GetLocale): Promise<Response> {
  if (!isGuideUuid(guideId) || !isGuideLocale(locale)) return error(400, "VALIDATION_ERROR", "Təlimat və dil məlumatını yoxlayın.");
  try {
    const result = parseGuideLocale(await get(guideId.toLowerCase(), locale));
    if (!result || result.guide_id !== guideId.toLowerCase() || result.locale !== locale) throw new Error("invalid_guide_locale");
    return json(200, { data: result, meta: { request_id: crypto.randomUUID() } });
  } catch (cause) { return fromError(cause, "Dil versiyası yüklənmədi."); }
}

export async function handleGuideLocalePut(request: Request, guideId: string, locale: string, save: SaveLocale): Promise<Response> {
  if (!sameOrigin(request)) return error(403, "FORBIDDEN", "Sorğu bu mənbədən qəbul edilmir.");
  if (!isJson(request)) return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil.");
  if (!isGuideUuid(guideId) || !isGuideLocale(locale)) return error(400, "VALIDATION_ERROR", "Təlimat və dil məlumatını yoxlayın.");
  const key = request.headers.get("idempotency-key") ?? "";
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) return error(400, "VALIDATION_ERROR", "Təkrar sorğu açarı düzgün deyil.");
  const body = await readJson(request);
  if (!body.ok) return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil.");
  const input = parseGuideLocaleInput(body.value);
  if (!input) return error(422, "VALIDATION_ERROR", "Təlimat bloklarını yoxlayın.");
  try {
    const result = parseGuideLocale(await save(guideId.toLowerCase(), locale, input, key));
    if (!result || result.guide_id !== guideId.toLowerCase() || result.locale !== locale ||
        result.title !== input.title || JSON.stringify(result.blocks) !== JSON.stringify(input.blocks) || result.version !== input.expected_version + 1) {
      // Exact-body replay is valid only when the server returns the version generated by that save.
      // The RPC additionally rejects an old-version replay if the intervening draft body differs.
      throw new Error("invalid_guide_locale_ack");
    }
    return json(200, { data: result, meta: { request_id: crypto.randomUUID() } });
  } catch (cause) { return fromError(cause, "Dil draft-ı saxlanmadı."); }
}

export async function handleGuidePublishPost(request: Request, guideId: string, publish: PublishLocale): Promise<Response> {
  if (!sameOrigin(request)) return error(403, "FORBIDDEN", "Sorğu bu mənbədən qəbul edilmir.");
  if (!isJson(request)) return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil.");
  if (!isGuideUuid(guideId)) return error(400, "VALIDATION_ERROR", "Təlimat identifikatorunu yoxlayın.");
  const key = request.headers.get("idempotency-key") ?? "";
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) return error(400, "VALIDATION_ERROR", "Təkrar sorğu açarı düzgün deyil.");
  const body = await readJson(request);
  if (!body.ok) return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil.");
  const input = parseGuidePublishInput(body.value);
  if (!input) return error(422, "VALIDATION_ERROR", "Dil və qaralama versiyasını yoxlayın.");
  try {
    const result = parseGuideLocale(await publish(guideId.toLowerCase(), input, key));
    if (!result || result.guide_id !== guideId.toLowerCase() || result.locale !== input.locale ||
      result.version !== input.draft_version || !result.published_at) throw new Error("invalid_guide_publication_ack");
    return json(200, { data: result, meta: { request_id: crypto.randomUUID() } });
  } catch (cause) { return fromError(cause, "Təlimatın dərci təsdiqlənmədi."); }
}

export async function handleGuideMediaOptionsGet(guideId: string, list: ListMedia): Promise<Response> {
  if (!isGuideUuid(guideId)) return error(400, "VALIDATION_ERROR", "Təlimat identifikatorunu yoxlayın.");
  try {
    const result = await list(guideId.toLowerCase());
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("invalid_guide_media_options");
    const page = result as Record<string, unknown>;
    if (!Array.isArray(page.items) || page.items.length > 100 || page.next_cursor !== null || page.items.some((row) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) return true;
      const item = row as Record<string, unknown>;
      return !isGuideUuid(item.id) || (item.kind !== "image" && item.kind !== "video") || Object.keys(item).some((key) => !["id", "kind"].includes(key));
    })) throw new Error("invalid_guide_media_options");
    return json(200, { data: page, meta: { request_id: crypto.randomUUID() } });
  } catch (cause) { return fromError(cause, "Uyğun media siyahısı yüklənmədi."); }
}

async function readJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try { return { ok: true, value: await request.json() }; } catch { return { ok: false }; }
}
function isJson(request: Request): boolean {
  return request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() === "application/json";
}
function sameOrigin(request: Request): boolean {
  const app = new URL(getAppBaseUrl().url);
  const host = request.headers.get("host");
  if (!host || host !== app.host || request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (origin) { try { return new URL(origin).origin === app.origin; } catch { return false; } }
  if (request.headers.get("x-eve-same-origin") === "1" || request.headers.get("sec-fetch-site") === "same-origin") return true;
  const referer = request.headers.get("referer");
  try { return referer !== null && new URL(referer).origin === app.origin; } catch { return false; }
}
function fromError(cause: unknown, fallback: string): Response {
  if (!(cause instanceof GuideError)) return error(503, "PROVIDER_UNAVAILABLE", fallback);
  const { code } = cause;
  const status = code === "UNAUTHENTICATED" ? 401 : code === "FORBIDDEN" ? 403 : code === "NOT_FOUND" ? 404 :
    code === "VALIDATION_ERROR" ? 422 : code === "CONFLICT" ? 409 : 503;
  const message = code === "CONFLICT" ? "Məlumat dəyişib. Yenidən yükləyin və yoxlayın." : fallback;
  return error(status, code, message);
}
function error(status: number, code: string, message: string): Response {
  return json(status, { error: { code, message, request_id: crypto.randomUUID() } });
}
function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow",
  } });
}
