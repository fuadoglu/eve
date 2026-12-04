import "server-only";

import { createClient } from "@supabase/supabase-js";
import { getAppBaseUrl, getSupabasePublicConfig } from "../../lib/env/supabase-public.ts";
import { getSupabaseSecretKey } from "../../lib/env/supabase-server.ts";
import { streamAuthorizedMedia } from "../media/media-access-handlers.ts";
import type { MediaAccessSource } from "../media/media-proxy-contract.ts";
import { MEDIA_BUCKETS, publicPhotoObjectKey } from "../media/media-storage-contract.ts";
import { fetchPrivateMedia, MediaAccessNotFoundError } from "../media/supabase-media-access.ts";
import {
  isPreviewId, previewPhotoPath, PUBLIC_MEDIA_LIMIT, type PublicLocale, type PublicProperty,
} from "./public-property.ts";

const SLUG = /^[A-Za-z0-9_-]{16,80}$/;
const TIME = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
const EMAIL = /[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/giu;
const PHONE = /(?<![\p{L}\p{N}])(?:\+|00)?(?:\(?\d\)?[\s().-]*){6,14}\d(?![\p{L}\p{N}])/gu;
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const PHOTO_LIMIT_BYTES = 15 * 1024 * 1024;

export const PUBLISHED_HEADERS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "X-Content-Type-Options": "nosniff",
};

export type PublishedProperty = Omit<PublicProperty, "map"> & {
  map?: NonNullable<PublicProperty["map"]> & { address_label?: string };
};

type MediaAccess = "published" | "preview";
type PublicStatus = 400 | 404 | 503;

const PUBLIC_ERRORS = {
  400: { code: "VALIDATION_ERROR", message: "Sorğu parametrlərini yoxlayın." },
  404: { code: "NOT_FOUND", message: "Səhifə mövcud deyil." },
  503: { code: "PROVIDER_UNAVAILABLE", message: "Səhifə hazırda əlçatan deyil. Bir az sonra yenidən cəhd edin." },
} as const;

export function isPublishedSlug(value: unknown): value is string {
  return typeof value === "string" && SLUG.test(value);
}

export function isPublicLocale(value: unknown): value is PublicLocale {
  return value === "az" || value === "ru" || value === "en";
}

function publicPhotoPath(slug: string, mediaId: string): string {
  return `/api/v1/public/properties/${slug}/media/${mediaId}`;
}

export function parsePublishedProperty(
  value: unknown,
  expectedSlug: string,
  appOrigin: string,
  mediaAccess: MediaAccess = "published",
): PublishedProperty | null {
  if (!isRecord(value) || !isPublishedSlug(expectedSlug) || value.public_id !== expectedSlug
    || !validText(value.title, 120) || !value.title.trim() || !validText(value.area_label, 180)
    || !validText(value.description, 5000) || !isPublicLocale(value.locale)
    || !Array.isArray(value.supported_locales) || !value.supported_locales.every(isPublicLocale)
    || new Set(value.supported_locales).size !== value.supported_locales.length
    || !value.supported_locales.includes(value.locale)
    || typeof value.dates_enabled !== "boolean" || typeof value.price_enabled !== "boolean") return null;

  const amenities = publicTextList(value.amenities, 100, 80);
  const rules = publicTextList(value.rules, 30, 500);
  const mediaIds = parseMediaIds(value.media);
  const origin = parseOrigin(appOrigin);
  if (!amenities || !rules || !mediaIds || !origin) return null;

  const locale = value.locale;
  const title = publicText(value.title);
  const imageLabel = { az: "şəkil", ru: "фото", en: "photo" }[locale];
  const property: PublishedProperty = {
    public_id: expectedSlug,
    title,
    area_label: publicText(value.area_label),
    description: publicText(value.description),
    amenities,
    rules,
    media: mediaIds.map((id, index) => ({
      id,
      url: new URL(mediaAccess === "preview" ? previewPhotoPath(id) : publicPhotoPath(expectedSlug, id), origin).href,
      kind: "image",
      alt: `${title} · ${imageLabel} ${index + 1}`,
    })),
    locale,
    supported_locales: [...value.supported_locales],
    dates_enabled: value.dates_enabled,
    price_enabled: value.price_enabled,
  };

  const roomCount = publicInteger(value.room_count, 0, 1_000_000);
  const bedCount = publicInteger(value.bed_count, 0, 1_000_000);
  const maxGuests = publicInteger(value.max_guests, 1, 1000);
  if (roomCount !== undefined) property.room_count = roomCount;
  if (bedCount !== undefined) property.bed_count = bedCount;
  if (maxGuests !== undefined) property.max_guests = maxGuests;
  if (typeof value.default_check_in === "string" && TIME.test(value.default_check_in)) {
    property.default_check_in = value.default_check_in;
  }
  if (typeof value.default_check_out === "string" && TIME.test(value.default_check_out)) {
    property.default_check_out = value.default_check_out;
  }
  if (property.price_enabled) {
    property.nightly_minor = publicInteger(value.nightly_minor, 0, Number.MAX_SAFE_INTEGER) ?? null;
    if (property.nightly_minor !== null) property.currency = "AZN";
  }
  const point = parseMapPoint(value.map);
  if (point) property.map = point;
  return property;
}

export async function getPublishedProperty(slug: string, locale: PublicLocale | null): Promise<PublishedProperty | null> {
  if (!isPublishedSlug(slug)) return null;
  const data = await readPublicRpc("get_published_property_for_server", { p_slug: slug, p_locale: locale });
  if (data === null) return null;
  const property = parsePublishedProperty(data, slug, getAppBaseUrl().url);
  if (!property) throw new Error("invalid_published_property_projection");
  return property;
}

export async function publishedPropertyJson(
  request: Request, { params }: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await params;
  if (!isPublishedSlug(slug)) return publishedError(404);
  const locales = new URL(request.url).searchParams.getAll("locale");
  const locale = locales[0] ?? null;
  if (locales.length > 1 || (locale !== null && !isPublicLocale(locale))) return publishedError(400);
  try {
    const property = await getPublishedProperty(slug, locale);
    if (!property) return publishedError(404);
    return Response.json({
      data: property, meta: { request_id: crypto.randomUUID() },
    }, { headers: PUBLISHED_HEADERS });
  } catch {
    return publishedError(503);
  }
}

export async function publishedPropertyPhoto(
  _request: Request, { params }: { params: Promise<{ slug: string; mediaId: string }> },
): Promise<Response> {
  const { slug, mediaId } = await params;
  if (!isPublishedSlug(slug) || !isPreviewId(mediaId)) return publishedError(404);
  const id = mediaId.toLowerCase();
  try {
    const data = await readPublicRpc("get_published_property_photo_for_server", { p_slug: slug, p_media_id: id });
    if (data === null) return publishedError(404);
    const source = parsePublishedPhoto(data, id);
    if (!source) return publishedError(503);
    const response = streamAuthorizedMedia(source, await fetchPrivateMedia(source));
    for (const [header, value] of Object.entries(PUBLISHED_HEADERS)) response.headers.set(header, value);
    return response;
  } catch (error) {
    return publishedError(error instanceof MediaAccessNotFoundError ? 404 : 503);
  }
}

function publishedError(status: PublicStatus): Response {
  return Response.json({
    error: { ...PUBLIC_ERRORS[status], request_id: crypto.randomUUID() },
  }, { status, headers: PUBLISHED_HEADERS });
}

async function readPublicRpc(name: string, args: Record<string, unknown>): Promise<unknown> {
  const client = createClient(getSupabasePublicConfig().url, getSupabaseSecretKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store", redirect: "error" }) },
  });
  const { data, error } = await client.schema("api").rpc(name, args);
  if (error) throw new Error("published_property_read_unavailable");
  return data;
}

function parsePublishedPhoto(value: unknown, id: string): MediaAccessSource | null {
  if (!isRecord(value) || value.id !== id || typeof value.mime !== "string" || !PHOTO_TYPES.has(value.mime)) return null;
  const bytes = publicInteger(value.size_bytes, 1, PHOTO_LIMIT_BYTES);
  if (bytes === undefined) return null;
  return {
    id, classification: "public_property", bucket: MEDIA_BUCKETS.public_property,
    object_key: publicPhotoObjectKey(id), mime: value.mime, size_bytes: bytes,
  };
}

function parseMediaIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > PUBLIC_MEDIA_LIMIT) return null;
  const ids = new Set<string>();
  for (const item of value) {
    if (!isRecord(item) || !isPreviewId(item.id)) return null;
    const id = item.id.toLowerCase();
    if (ids.has(id)) return null;
    ids.add(id);
  }
  return [...ids];
}

function parseMapPoint(value: unknown): PublishedProperty["map"] {
  if (!isRecord(value) || value.precision !== "approximate") return undefined;
  const latitude = approximateCoordinate(value.latitude, 90);
  const longitude = approximateCoordinate(value.longitude, 180);
  if (latitude === undefined || longitude === undefined) return undefined;
  return {
    latitude, longitude, precision: "approximate",
    ...(validText(value.address_label, 500) && value.address_label.trim()
      ? { address_label: publicText(value.address_label) }
      : {}),
  };
}

function approximateCoordinate(value: unknown, maximum: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > maximum) return undefined;
  return Number(value.toFixed(2));
}

function publicInteger(value: unknown, min: number, max: number): number | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max) return value;
}

function parseOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password
      && url.pathname === "/" && !url.search && !url.hash) return url.origin;
  } catch { /* invalid origin */ }
  return null;
}

function publicTextList(value: unknown, maxItems: number, maxLength: number): string[] | null {
  if (!Array.isArray(value) || value.length > maxItems || !value.every((item) => validText(item, maxLength))) return null;
  return value.map(publicText);
}

function validText(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && Array.from(value).length <= maxLength;
}

function publicText(value: string): string {
  return value.replace(EMAIL, "[…]").replace(PHONE, "[…]");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
