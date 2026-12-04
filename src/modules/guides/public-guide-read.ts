import "server-only";

import { createClient } from "@supabase/supabase-js";
import { getAppBaseUrl, getSupabasePublicConfig } from "../../lib/env/supabase-public.ts";
import { getSupabaseSecretKey } from "../../lib/env/supabase-server.ts";
import { streamAuthorizedMedia } from "../media/media-access-handlers.ts";
import type { MediaAccessSource } from "../media/media-proxy-contract.ts";
import { MEDIA_BUCKETS, publicPhotoObjectKey } from "../media/media-storage-contract.ts";
import { MediaAccessNotFoundError, MediaAccessUnavailableError } from "../media/supabase-media-access.ts";
import { isGuideUuid, isGuideYoutubeUrl, type GuideLocale } from "./guide-contract.ts";

const SLUG = /^[A-Za-z0-9_-]{16,100}$/;
const GUIDE_CLASSIFICATIONS = new Set(["general_public", "safety_public"]);
const GUIDE_MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "video/mp4"]);
const GUIDE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const IMAGE_LIMIT = 15 * 1024 * 1024;
const VIDEO_LIMIT = 100 * 1024 * 1024;

export const PUBLIC_GUIDE_HEADERS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "X-Content-Type-Options": "nosniff",
};

export type GuideMediaRef = { id: string; url: string; kind: "image" | "video"; alt?: string };
export type RenderedPublicGuideBlock =
  | { id: string; kind: "text" | "warning"; text: string }
  | { id: string; kind: "image"; media: GuideMediaRef; alt: string; caption?: string }
  | { id: string; kind: "video"; media: GuideMediaRef; caption?: string }
  | { id: string; kind: "video"; allowed_external_url: string; caption?: string };

export type PublicGuide = {
  slug: string;
  title: string;
  classification: "general_public" | "safety_public";
  locale: GuideLocale;
  supported_locales: GuideLocale[];
  blocks: RenderedPublicGuideBlock[];
  version: number;
};

export type PublicGuideIndex = {
  property_label: string;
  guides: { slug: string; title: string; locale: GuideLocale; classification: "general_public" | "safety_public" }[];
};

export class PublicGuideUnavailableError extends Error {}

export function isPublicGuideSlug(value: unknown): value is string {
  return typeof value === "string" && SLUG.test(value);
}

export function isGuideLocale(value: unknown): value is GuideLocale {
  return value === "az" || value === "ru" || value === "en";
}

export async function getPublicGuide(slug: string, locale: GuideLocale | null): Promise<PublicGuide | null> {
  if (!isPublicGuideSlug(slug)) return null;
  const value = await readRpc("read_public_guide", { p_slug: slug, p_locale: locale });
  if (value === null) return null;
  const guide = parsePublicGuide(value, slug);
  if (!guide) throw new PublicGuideUnavailableError("invalid_public_guide_projection");
  return guide;
}

export async function getPublicGuideIndex(slug: string, locale: GuideLocale | null = null): Promise<PublicGuideIndex | null> {
  if (!/^[A-Za-z0-9_-]{32}$/.test(slug)) return null;
  const value = await readRpc("read_public_guide_index", { p_slug: slug, p_locale: locale });
  if (value === null) return null;
  const index = parsePublicGuideIndex(value);
  if (!index) throw new PublicGuideUnavailableError("invalid_public_guide_index_projection");
  return index;
}

export async function getPublicGuideOrIndex(slug: string, locale: GuideLocale | null): Promise<
  { kind: "guide"; data: PublicGuide } | { kind: "index"; data: PublicGuideIndex } | null
> {
  const guide = await getPublicGuide(slug, locale);
  if (guide) return { kind: "guide", data: guide };
  const index = await getPublicGuideIndex(slug, locale);
  return index ? { kind: "index", data: index } : null;
}

export async function getPublicGuideMediaSource(slug: string, locale: GuideLocale, mediaId: string): Promise<MediaAccessSource> {
  if (!isPublicGuideSlug(slug) || !isGuideLocale(locale) || !isGuideUuid(mediaId)) throw new MediaAccessNotFoundError();
  const value = await readRpc("get_public_guide_media_for_server", {
    p_slug: slug, p_locale: locale, p_media_id: mediaId.toLowerCase(),
  });
  const source = parsePublicGuideMedia(value, mediaId.toLowerCase());
  if (!source) throw new MediaAccessNotFoundError();
  return source;
}

export async function fetchPublicGuideMedia(source: MediaAccessSource): Promise<Response> {
  const max = source.mime.startsWith("image/") ? IMAGE_LIMIT : VIDEO_LIMIT;
  const expectedKey = source.mime.startsWith("image/") ? publicPhotoObjectKey(source.id) : source.id;
  if (!isGuideUuid(source.id) || source.classification !== "public_guide" || source.bucket !== MEDIA_BUCKETS.public_guide
      || source.object_key !== expectedKey || !GUIDE_MEDIA_TYPES.has(source.mime)
      || !Number.isSafeInteger(source.size_bytes) || source.size_bytes < 1 || source.size_bytes > max) {
    throw new MediaAccessNotFoundError();
  }

  const { url } = getSupabasePublicConfig();
  const secret = getSupabaseSecretKey();
  const objectKey = source.object_key.split("/").map(encodeURIComponent).join("/");
  const objectUrl = new URL(`/storage/v1/object/${encodeURIComponent(source.bucket)}/${objectKey}`, url);
  let response: Response;
  try {
    response = await fetch(objectUrl, {
      method: "GET", headers: { apikey: secret, Authorization: `Bearer ${secret}` },
      cache: "no-store", redirect: "error",
    });
  } catch { throw new MediaAccessUnavailableError(); }
  if (response.status === 404) throw new MediaAccessNotFoundError();
  if (response.status !== 200 || !response.body) {
    try { await response.body?.cancel(); } catch { /* upstream may already be closed */ }
    throw new MediaAccessUnavailableError();
  }
  const length = response.headers.get("content-length");
  if (!length || !/^\d+$/.test(length) || Number(length) !== source.size_bytes) {
    try { await response.body.cancel(); } catch { /* fail closed if the body cannot be canceled */ }
    throw new MediaAccessUnavailableError();
  }
  return response;
}

export function parsePublicGuide(value: unknown, expectedSlug: string): PublicGuide | null {
  const version = isRecord(value) ? integer(value.version, 1, 2147483647) : null;
  if (!isRecord(value) || !onlyKeys(value, ["slug", "title", "classification", "locale", "supported_locales", "blocks", "version"])
      || value.slug !== expectedSlug || !isPublicGuideSlug(value.slug)
      || !text(value.title, 160) || !value.title.trim()
      || typeof value.classification !== "string" || !GUIDE_CLASSIFICATIONS.has(value.classification)
      || !isGuideLocale(value.locale) || !Array.isArray(value.supported_locales)
      || value.supported_locales.length < 1 || value.supported_locales.length > 3
      || !value.supported_locales.every(isGuideLocale) || new Set(value.supported_locales).size !== value.supported_locales.length
      || !value.supported_locales.includes(value.locale)
      || !Array.isArray(value.blocks) || value.blocks.length > 50 || version === null) return null;
  const blocks = value.blocks.map((block) => parseRenderedBlock(block, expectedSlug, value.locale as GuideLocale));
  if (blocks.some((block) => block === null) || new Set(blocks.map((block) => block?.id.toLowerCase())).size !== blocks.length) return null;
  return {
    slug: value.slug, title: value.title, classification: value.classification as PublicGuide["classification"],
    locale: value.locale, supported_locales: [...value.supported_locales], blocks: blocks as RenderedPublicGuideBlock[], version,
  };
}

export function parsePublicGuideIndex(value: unknown): PublicGuideIndex | null {
  if (!isRecord(value) || !onlyKeys(value, ["property_label", "guides"])
      || !text(value.property_label, 160) || !value.property_label.trim()
      || !Array.isArray(value.guides) || value.guides.length < 1 || value.guides.length > 100) return null;
  const guides: PublicGuideIndex["guides"] = [];
  const slugs = new Set<string>();
  for (const item of value.guides) {
    if (!isRecord(item) || !onlyKeys(item, ["slug", "title", "locale", "classification"])
        || !isPublicGuideSlug(item.slug) || !isGuideLocale(item.locale) || !text(item.title, 160) || !item.title.trim()
        || typeof item.classification !== "string" || !GUIDE_CLASSIFICATIONS.has(item.classification)
        || slugs.has(item.slug)) return null;
    slugs.add(item.slug);
    guides.push({ slug: item.slug, title: item.title, locale: item.locale, classification: item.classification as PublicGuideIndex["guides"][number]["classification"] });
  }
  return { property_label: value.property_label, guides };
}

function parseRenderedBlock(value: unknown, slug: string, locale: GuideLocale): RenderedPublicGuideBlock | null {
  if (!isRecord(value) || !isGuideUuid(value.id) || typeof value.kind !== "string") return null;
  if (value.kind === "text" || value.kind === "warning") {
    const limit = value.kind === "text" ? 10000 : 2000;
    if (!onlyKeys(value, ["id", "kind", "text"]) || !text(value.text, limit) || !value.text.trim()) return null;
    return { id: value.id, kind: value.kind, text: value.text };
  }
  if (value.kind === "image") {
    if (!onlyKeys(value, ["id", "kind", "media", "alt", "caption"]) || !text(value.alt, 250) || !value.alt.trim()
        || ("caption" in value && !text(value.caption, 500))) return null;
    const media = parseMediaRef(value.media, slug, locale, "image");
    if (!media) return null;
    return { id: value.id, kind: "image", media, alt: value.alt,
      ...(typeof value.caption === "string" ? { caption: value.caption } : {}) };
  }
  if (value.kind === "video") {
    if (!onlyKeys(value, ["id", "kind", "media", "allowed_external_url", "caption"])
        || ("caption" in value && !text(value.caption, 500))
        || ("media" in value) === ("allowed_external_url" in value)) return null;
    if ("media" in value) {
      const media = parseMediaRef(value.media, slug, locale, "video");
      if (!media) return null;
      return { id: value.id, kind: "video", media,
        ...(typeof value.caption === "string" ? { caption: value.caption } : {}) };
    }
    if (!isGuideYoutubeUrl(value.allowed_external_url)) return null;
    return { id: value.id, kind: "video", allowed_external_url: value.allowed_external_url,
      ...(typeof value.caption === "string" ? { caption: value.caption } : {}) };
  }
  return null;
}

function parseMediaRef(value: unknown, slug: string, locale: GuideLocale, expectedKind: "image" | "video"): GuideMediaRef | null {
  if (!isRecord(value) || !onlyKeys(value, ["id", "url", "kind", "alt"]) || !isGuideUuid(value.id)
      || value.kind !== expectedKind || typeof value.url !== "string"
      || value.url !== `/api/v1/public/guides/${slug}/media/${value.id}?locale=${locale}`
      || ("alt" in value && !text(value.alt, 250))) return null;
  const origin = parseOrigin(getAppBaseUrl().url);
  if (!origin) return null;
  return { id: value.id.toLowerCase(), url: new URL(value.url, origin).href, kind: expectedKind,
    ...(typeof value.alt === "string" ? { alt: value.alt } : {}) };
}

function parsePublicGuideMedia(value: unknown, expectedId: string): MediaAccessSource | null {
  if (!isRecord(value) || value.id !== expectedId || typeof value.mime !== "string" || !GUIDE_MEDIA_TYPES.has(value.mime)) return null;
  const bytes = integer(value.size_bytes, 1, value.mime.startsWith("image/") ? IMAGE_LIMIT : VIDEO_LIMIT);
  if (bytes === null) return null;
  return { id: expectedId, classification: "public_guide", bucket: MEDIA_BUCKETS.public_guide,
    object_key: value.mime.startsWith("image/") ? publicPhotoObjectKey(expectedId) : expectedId,
    mime: value.mime, size_bytes: bytes };
}

async function readRpc(name: "read_public_guide" | "read_public_guide_index" | "get_public_guide_media_for_server",
  args: Record<string, unknown>): Promise<unknown> {
  let result: { data: unknown; error: { code?: string } | null };
  try { result = await getApiClient().schema("api").rpc(name, args); }
  catch { throw new PublicGuideUnavailableError("public_guide_read_unavailable"); }
  if (result.error) {
    if (result.error.code === "P0002" ||
        (name === "get_public_guide_media_for_server" && result.error.code === "42501")) return null;
    throw new PublicGuideUnavailableError("public_guide_read_unavailable");
  }
  return result.data;
}

function getApiClient() {
  return createClient(getSupabasePublicConfig().url, getSupabaseSecretKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function parseOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password
        && url.pathname === "/" && !url.search && !url.hash) return url.origin;
  } catch { /* invalid origin */ }
  return null;
}

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function text(value: unknown, max: number): value is string {
  return typeof value === "string" && Array.from(value).length <= max;
}

function integer(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
