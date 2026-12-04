import "server-only";

import { getAppBaseUrl } from "@/lib/env/supabase-public";
import { createRequestScopedSupabaseClient } from "@/modules/identity/supabase-auth-provider";
import { SessionRateLimitError, SessionUnauthorizedError } from "@/modules/identity/session-contract";
import { requireActiveSession } from "@/modules/identity/session-handlers";
import { createSessionProvider, type SessionProviderClient } from "@/modules/identity/session-provider";
import { isPreviewId } from "./public-property";
import { isPublishedSlug, parsePublishedProperty } from "./published-property";
import { PREVIEW_HEADERS } from "./supabase-public-preview";

const failures = {
  400: ["VALIDATION_ERROR", "Sorğunun formatı düzgün deyil."],
  401: ["UNAUTHENTICATED", "Hesabınıza yenidən daxil olun."],
  403: ["FORBIDDEN", "Bu əməliyyat üçün icazəniz və evin aktiv abunəsi olmalıdır."],
  404: ["NOT_FOUND", "Ev tapılmadı və ya giriş icazəniz yoxdur."],
  409: ["CONFLICT", "İctimai səhifə dəyişib. Ayarları yeniləyib təkrar yoxlayın."],
  422: ["VALIDATION_ERROR", "İctimai məzmunu və görünürlük seçimlərini yoxlayın."],
  429: ["RATE_LIMITED", "Bir az gözləyib yenidən cəhd edin."],
  503: ["PROVIDER_UNAVAILABLE", "Əməliyyat təsdiqlənmədi. Yenidən cəhd edin."],
} as const;

type Operation = "settings" | "contentContext" | "update" | "rotate" | "save";
type Failure = keyof typeof failures;

export async function publicPageManagement(request: Request, id: string, op: Operation): Promise<Response> {
  try {
    if (!isPreviewId(id)) return error(404);
    const writing = op === "update" || op === "rotate" || op === "save";
    let key = "";
    let input: Record<string, unknown> = {};
    if (writing) {
      const base = new URL(getAppBaseUrl().url);
      if (request.headers.get("origin") !== base.origin || request.headers.get("host") !== base.host) return error(403);
      key = request.headers.get("idempotency-key") ?? "";
      if (!/^[A-Za-z0-9_-]{16,128}$/.test(key) ||
          request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return error(400);
      let body: unknown;
      try { body = await request.json(); } catch { return error(400); }
      if (!record(body) || !isVersion(body.expected_version) || (op === "rotate" && Object.keys(body).length !== 1)) {
        return error(422);
      }
      input = body;
    }

    const client = await createRequestScopedSupabaseClient();
    await requireActiveSession(createSessionProvider(client as unknown as SessionProviderClient));
    const api = client.schema("api");
    const property = { p_property_id: id };
    const mutation = { ...property, p_idempotency_key: key };
    const result = await (op === "settings" ? api.rpc("get_public_page_settings", property)
      : op === "contentContext" ? api.rpc("get_public_page_content_context", property)
      : op === "update" ? api.rpc("update_public_page_settings", { ...mutation, p_patch: input })
      : op === "rotate" ? api.rpc("rotate_public_page_slug", { ...mutation, p_expected_version: input.expected_version })
      : api.rpc("update_public_page_content", { ...mutation, p_content: input }));

    if (result.error) {
      const statuses: Record<string, Failure> = {
        "28000": 401, "42501": 403, P0002: 404, "23505": 409, "40001": 409, "22023": 422,
      };
      return error(statuses[result.error.code] ?? 503);
    }

    const value: unknown = result.data;
    const data = op === "save" ?
      (record(value) && isPublishedSlug(value.public_id)
        ? parsePublishedProperty(value, value.public_id, getAppBaseUrl().url, "preview") : null)
      : op === "contentContext" ? parseContentContext(value) : parseSettings(value);
    if (!data) return error(503);
    return Response.json({ data, meta: { request_id: crypto.randomUUID() } }, { headers: PREVIEW_HEADERS });
  } catch (cause) {
    return error(cause instanceof SessionUnauthorizedError ? 401 : cause instanceof SessionRateLimitError ? 429 : 503);
  }
}

export type PageSettings = {
  enabled: boolean;
  show_dates: boolean;
  show_price: boolean;
  show_map: boolean;
  show_exact_address: boolean;
  exact_address_label?: string;
  slug: string;
  version: number;
};

type LocaleContent = { title: string; description: string; rules: string[] };
export type ContentContext = {
  version: number;
  enabled: boolean;
  content: null | {
    default_locale: "az" | "ru" | "en";
    locales: Partial<Record<"az" | "ru" | "en", LocaleContent>>;
    amenities: string[];
    media_ids: string[];
    approximate_lat: number | null;
    approximate_lng: number | null;
  };
};

function parseSettings(value: unknown): PageSettings | null {
  if (!record(value)) return null;
  const { enabled, show_dates, show_price, show_map, show_exact_address, exact_address_label, slug, version } = value;
  if (typeof enabled !== "boolean" || typeof show_dates !== "boolean" || typeof show_price !== "boolean" ||
      typeof show_map !== "boolean" || typeof show_exact_address !== "boolean" ||
      !isPublishedSlug(slug) || !isVersion(version)) return null;
  return {
    enabled, show_dates, show_price, show_map, show_exact_address, slug, version,
    ...(show_map && show_exact_address && text(exact_address_label, 500) ? { exact_address_label } : {}),
  };
}

function parseContentContext(value: unknown): ContentContext | null {
  if (!record(value) || !isVersion(value.version) || typeof value.enabled !== "boolean") return null;
  const { version, enabled, content } = value;
  if (content === null) return { version, enabled, content };
  if (!record(content) || !record(content.locales)) return null;
  const { default_locale, amenities, media_ids, approximate_lat, approximate_lng } = content;
  if ((default_locale !== "az" && default_locale !== "ru" && default_locale !== "en") ||
      !list(amenities, 100, 80) || !Array.isArray(media_ids) || media_ids.length > 40 || !media_ids.every(isPreviewId) ||
      !((approximate_lat === null && approximate_lng === null) ||
        (coordinate(approximate_lat, 90) && coordinate(approximate_lng, 180)))) return null;
  const locales: NonNullable<ContentContext["content"]>["locales"] = {};
  for (const locale of ["az", "ru", "en"] as const) {
    const entry = content.locales[locale];
    if (entry === undefined) continue;
    if (!record(entry) || !text(entry.title, 120) || !text(entry.description, 5000) || !list(entry.rules, 30, 500)) return null;
    locales[locale] = { title: entry.title, description: entry.description, rules: entry.rules };
  }
  if (!locales[default_locale]) return null;
  return { version, enabled, content: { default_locale, locales, amenities, media_ids, approximate_lat, approximate_lng } } as ContentContext;
}

function error(status: Failure): Response {
  const [code, message] = failures[status];
  return Response.json({ error: { code, message, request_id: crypto.randomUUID() } }, { status, headers: PREVIEW_HEADERS });
}

function isVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, limit: number): value is string {
  return typeof value === "string" && Array.from(value).length <= limit;
}

function list(value: unknown, limit: number, textLimit: number): value is string[] {
  return Array.isArray(value) && value.length <= limit && value.every((item) => text(item, textLimit));
}

function coordinate(value: unknown, limit: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;
}
