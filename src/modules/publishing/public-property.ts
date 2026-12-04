export const PUBLIC_MEDIA_LIMIT = 40;
const LOCALES = ["az", "ru", "en"] as const;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SLUG = /^[A-Za-z0-9_-]{16,80}$/;
const HH_MM = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
const EMAIL = /[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/giu;
const PHONE = /(?<![\p{L}\p{N}])(?:\+|00)?(?:\(?\d\)?[\s().-]*){6,14}\d(?![\p{L}\p{N}])/gu;

export type PublicLocale = (typeof LOCALES)[number];

export type PublicPreviewContext = {
  public_id: string;
  title: string;
  area_label: string;
  room_count?: number;
  bed_count?: number;
  max_guests?: number;
  default_check_in?: string;
  default_check_out?: string;
  nightly_minor: number | null;
  dates_enabled: boolean;
  price_enabled: boolean;
  show_map: boolean;
  media: { id: string }[];
};

type PublicDraft = {
  locale: PublicLocale;
  title: string;
  description: string;
  amenities: string[];
  rules: string[];
  media_ids: string[];
  approximate_lat?: number;
  approximate_lng?: number;
};

export type PublicProperty = {
  public_id: string;
  title: string;
  area_label: string;
  description: string;
  media: { id: string; url: string; kind: "image"; alt: string }[];
  amenities: string[];
  rules: string[];
  supported_locales: PublicLocale[];
  locale: PublicLocale;
  dates_enabled: boolean;
  price_enabled: boolean;
  room_count?: number;
  bed_count?: number;
  max_guests?: number;
  default_check_in?: string;
  default_check_out?: string;
  nightly_minor?: number | null;
  currency?: "AZN";
  map?: { latitude: number; longitude: number; precision: "approximate" };
};

export function isPreviewId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export function previewPhotoPath(mediaId: string): string {
  return `/properties/public-preview/media/${mediaId}`;
}

export function parsePublicPreviewContext(value: unknown): PublicPreviewContext | null {
  if (!isRecord(value)) return null;
  const { public_id, title, area_label, dates_enabled, price_enabled, show_map, media } = value;
  if (typeof public_id !== "string" || !SLUG.test(public_id) || !validText(title, 120) || !title.trim()
    || !validText(area_label, 180) || typeof dates_enabled !== "boolean" || typeof price_enabled !== "boolean"
    || typeof show_map !== "boolean" || !Array.isArray(media) || media.length > PUBLIC_MEDIA_LIMIT) return null;

  const ids = new Set<string>();
  for (const item of media) {
    if (!isRecord(item) || !isPreviewId(item.id) || ids.has(item.id)) return null;
    ids.add(item.id);
  }
  const roomCount = optionalInteger(value.room_count, 0, 1_000_000);
  const bedCount = optionalInteger(value.bed_count, 0, 1_000_000);
  const maxGuests = optionalInteger(value.max_guests, 1, 1000);
  return {
    public_id, title, area_label, dates_enabled, price_enabled, show_map,
    nightly_minor: price_enabled ? optionalInteger(value.nightly_minor, 0, Number.MAX_SAFE_INTEGER) ?? null : null,
    media: [...ids].map((id) => ({ id })),
    ...(roomCount === undefined ? {} : { room_count: roomCount }),
    ...(bedCount === undefined ? {} : { bed_count: bedCount }),
    ...(maxGuests === undefined ? {} : { max_guests: maxGuests }),
    ...(typeof value.default_check_in === "string" && HH_MM.test(value.default_check_in) ? { default_check_in: value.default_check_in } : {}),
    ...(typeof value.default_check_out === "string" && HH_MM.test(value.default_check_out) ? { default_check_out: value.default_check_out } : {}),
  };
}

export function projectPublicPreview(
  context: PublicPreviewContext,
  candidate: unknown,
  appOrigin: string,
): { property: PublicProperty; contactRedacted: boolean } | null {
  const draft = parseDraft(candidate);
  if (!draft) return null;
  const available = new Set(context.media.map(({ id }) => id));
  if (draft.media_ids.some((id) => !available.has(id))) return null;
  let base: URL;
  try { base = new URL(appOrigin); } catch { return null; }
  if (!["https:", "http:"].includes(base.protocol) || base.username || base.password) return null;

  let contactRedacted = false;
  function publicText(value: string): string {
    const result = value.replace(EMAIL, "[…]").replace(PHONE, "[…]");
    if (result !== value) contactRedacted = true;
    return result;
  }

  const title = publicText(draft.title);
  const property: PublicProperty = {
    public_id: context.public_id,
    title,
    area_label: publicText(context.area_label),
    description: publicText(draft.description),
    media: draft.media_ids.map((id, index) => ({
      id, url: new URL(previewPhotoPath(id), base.origin).href, kind: "image",
      alt: `${title} · şəkil ${index + 1}`,
    })),
    amenities: draft.amenities.map(publicText),
    rules: draft.rules.map(publicText),
    supported_locales: [draft.locale],
    locale: draft.locale,
    dates_enabled: context.dates_enabled,
    price_enabled: context.price_enabled,
    ...(context.room_count === undefined ? {} : { room_count: context.room_count }),
    ...(context.bed_count === undefined ? {} : { bed_count: context.bed_count }),
    ...(context.max_guests === undefined ? {} : { max_guests: context.max_guests }),
    ...(context.default_check_in ? { default_check_in: context.default_check_in } : {}),
    ...(context.default_check_out ? { default_check_out: context.default_check_out } : {}),
  };
  if (context.price_enabled) {
    property.nightly_minor = context.nightly_minor;
    if (context.nightly_minor !== null) property.currency = "AZN";
  }
  if (context.show_map && draft.approximate_lat !== undefined && draft.approximate_lng !== undefined) {
    property.map = {
      latitude: Number(draft.approximate_lat.toFixed(2)),
      longitude: Number(draft.approximate_lng.toFixed(2)),
      precision: "approximate",
    };
  }
  return { property, contactRedacted };
}

function parseDraft(value: unknown): PublicDraft | null {
  if (!isRecord(value)) return null;
  const { locale, title, description, amenities, rules, media_ids, approximate_lat, approximate_lng } = value;
  if (Object.keys(value).some((key) => !["locale", "title", "description", "amenities", "rules", "media_ids",
    "approximate_lat", "approximate_lng"].includes(key))) return null;
  if (typeof locale !== "string" || !LOCALES.some((item) => item === locale) || !validText(title, 120)
    || !title.trim() || !validText(description, 5000) || !validList(amenities, 100, 80) || !validList(rules, 30, 500)
    || new Set(amenities).size !== amenities.length || !Array.isArray(media_ids) || media_ids.length > PUBLIC_MEDIA_LIMIT
    || !media_ids.every(isPreviewId) || new Set(media_ids).size !== media_ids.length) return null;
  if ((approximate_lat === undefined) !== (approximate_lng === undefined)) return null;
  if (approximate_lat !== undefined && (!coordinate(approximate_lat, 90) || !coordinate(approximate_lng, 180))) return null;
  return {
    locale: locale as PublicLocale, title: title.trim(), description, amenities, rules, media_ids,
    ...(typeof approximate_lat === "number" && typeof approximate_lng === "number" ? { approximate_lat, approximate_lng } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validText(value: unknown, limit: number): value is string {
  return typeof value === "string" && Array.from(value).length <= limit;
}

function validList(value: unknown, limit: number, textLimit: number): value is string[] {
  return Array.isArray(value) && value.length <= limit && value.every((item) => validText(item, textLimit));
}

function optionalInteger(value: unknown, min: number, max: number): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max ? value : undefined;
}

function coordinate(value: unknown, limit: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;
}
