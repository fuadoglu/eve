export type GuideLocale = "az" | "ru" | "en";
export type GuideClassification = "general_public" | "safety_public" | "guest_private";
export type GuideBlock = GuideTextBlock | GuideWarningBlock | GuideImageBlock | GuideVideoBlock;
export type GuideTextBlock = { id: string; kind: "text"; text: string };
export type GuideWarningBlock = { id: string; kind: "warning"; text: string };
export type GuideImageBlock = { id: string; kind: "image"; media_id: string; alt: string; caption?: string };
export type GuideVideoBlock = { id: string; kind: "video"; media_id: string; caption?: string }
  | { id: string; kind: "video"; allowed_external_url: string; caption?: string };
export type GuideLocaleInput = { expected_version: number; title: string; blocks: GuideBlock[] };
export type GuidePublishInput = { expected_version: number; locale: GuideLocale; draft_version: number };
export type GuideLocaleResult = {
  guide_id: string; locale: GuideLocale; title: string; blocks: GuideBlock[]; version: number; published_at?: string | null;
  guide_version?: number; guide_index_slug?: string | null;
};
export type GuideInput = {
  property_id: string; title: string; classification: GuideClassification; default_locale?: GuideLocale;
};
export type GuideResult = {
  id: string; property_id: string; stable_slug: string; title: string; classification: GuideClassification;
  locales: GuideLocale[]; default_locale: GuideLocale; published_version?: number | null;
  version: number; created_at: string; updated_at: string; guide_index_slug?: string | null;
};
export type GuidePage = { items: GuideResult[]; next_cursor: string | null };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const locales = new Set<GuideLocale>(["az", "ru", "en"]);
const classifications = new Set<GuideClassification>(["general_public", "safety_public", "guest_private"]);
const youtubeWatch = /^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/;
const chars = (value: string) => [...value].length;
const exactKeys = (value: Record<string, unknown>, allowed: readonly string[]) => Object.keys(value).every((key) => allowed.includes(key));

export function isGuideUuid(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

export function isGuideSlug(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,80}$/.test(value);
}

export function isGuideLocale(value: unknown): value is GuideLocale {
  return typeof value === "string" && locales.has(value as GuideLocale);
}

export function isGuideYoutubeUrl(value: unknown): value is string {
  if (typeof value !== "string" || !youtubeWatch.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "www.youtube.com" && url.port === "" &&
      url.username === "" && url.password === "" && url.hash === "" && url.search === `?v=${url.searchParams.get("v")}` &&
      url.pathname === "/watch" && /^[A-Za-z0-9_-]{11}$/.test(url.searchParams.get("v") ?? "");
  } catch { return false; }
}

export function parseGuideBlock(value: unknown): GuideBlock | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const block = value as Record<string, unknown>;
  if (!isGuideUuid(block.id) || typeof block.kind !== "string") return null;
  if (block.kind === "text" || block.kind === "warning") {
    const max = block.kind === "text" ? 10000 : 2000;
    if (!exactKeys(block, ["id", "kind", "text"]) || typeof block.text !== "string" ||
      chars(block.text) < 1 || chars(block.text) > max) return null;
    return block.kind === "text" ? { id: block.id, kind: "text", text: block.text } : { id: block.id, kind: "warning", text: block.text };
  }
  if (block.kind === "image") {
    if (!exactKeys(block, ["id", "kind", "media_id", "alt", "caption"]) || !isGuideUuid(block.media_id) ||
      typeof block.alt !== "string" || chars(block.alt) < 1 || chars(block.alt) > 250 ||
      ("caption" in block && (typeof block.caption !== "string" || chars(block.caption) > 500))) return null;
    return { id: block.id, kind: "image", media_id: block.media_id, alt: block.alt, ...(typeof block.caption === "string" ? { caption: block.caption } : {}) };
  }
  if (block.kind === "video") {
    if (!exactKeys(block, ["id", "kind", "media_id", "allowed_external_url", "caption"]) ||
      ("media_id" in block) === ("allowed_external_url" in block) ||
      ("media_id" in block && !isGuideUuid(block.media_id)) ||
      ("allowed_external_url" in block && !isGuideYoutubeUrl(block.allowed_external_url)) ||
      ("caption" in block && (typeof block.caption !== "string" || chars(block.caption) > 500))) return null;
    return { id: block.id, kind: "video", ...(typeof block.media_id === "string"
      ? { media_id: block.media_id } : { allowed_external_url: block.allowed_external_url as string }),
    ...(typeof block.caption === "string" ? { caption: block.caption } : {}) } as GuideVideoBlock;
  }
  return null;
}

export function parseGuideLocaleInput(value: unknown): GuideLocaleInput | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (!exactKeys(input, ["expected_version", "title", "blocks"]) ||
      typeof input.expected_version !== "number" || !Number.isSafeInteger(input.expected_version) || input.expected_version < 0 || input.expected_version > 2147483646 ||
      typeof input.title !== "string" || chars(input.title.trim()) < 1 || chars(input.title.trim()) > 160 ||
      !Array.isArray(input.blocks) || input.blocks.length < 1 || input.blocks.length > 50) return null;
  const blocks = input.blocks.map(parseGuideBlock);
  if (blocks.some((block) => block === null) || new Set(blocks.map((block) => block?.id.toLowerCase())).size !== blocks.length) return null;
  return { expected_version: input.expected_version, title: input.title.trim(), blocks: blocks as GuideBlock[] };
}

export function parseGuideInput(value: unknown): GuideInput | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (!exactKeys(input, ["property_id", "title", "classification", "default_locale"]) || !isGuideUuid(input.property_id) ||
      typeof input.title !== "string" || chars(input.title.trim()) < 1 || chars(input.title.trim()) > 160 ||
      typeof input.classification !== "string" || !classifications.has(input.classification as GuideClassification) ||
      ("default_locale" in input && !isGuideLocale(input.default_locale))) return null;
  return { property_id: input.property_id.toLowerCase(), title: input.title.trim(), classification: input.classification as GuideClassification,
    ...(isGuideLocale(input.default_locale) ? { default_locale: input.default_locale } : {}) };
}

export function parseGuidePublishInput(value: unknown): GuidePublishInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (!exactKeys(input, ["expected_version", "locale", "draft_version"]) ||
      !positiveVersion(input.expected_version) || input.expected_version > 2147483646 || !isGuideLocale(input.locale) ||
      !positiveVersion(input.draft_version) || input.draft_version > 2147483646) return null;
  return { expected_version: input.expected_version, locale: input.locale, draft_version: input.draft_version };
}

function positiveVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

export function parseGuideLocale(value: unknown): GuideLocaleResult | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isGuideUuid(row.guide_id) || !isGuideLocale(row.locale) || typeof row.title !== "string" ||
      chars(row.title) < 1 || chars(row.title) > 160 || !Array.isArray(row.blocks) || row.blocks.length > 50 ||
      typeof row.version !== "number" || !Number.isSafeInteger(row.version) || row.version < 1 || row.version > 2147483647 ||
      (row.published_at !== undefined && row.published_at !== null &&
        (typeof row.published_at !== "string" || !Number.isFinite(Date.parse(row.published_at))))) return null;
  const blocks = row.blocks.map(parseGuideBlock);
  if (blocks.some((block) => block === null) || new Set(blocks.map((block) => block?.id.toLowerCase())).size !== blocks.length) return null;
  return { guide_id: row.guide_id, locale: row.locale, title: row.title, blocks: blocks as GuideBlock[], version: row.version,
    published_at: typeof row.published_at === "string" ? row.published_at : null,
    ...(positiveVersion(row.guide_version) ? { guide_version: row.guide_version } : {}),
    ...(isGuideSlug(row.guide_index_slug) ? { guide_index_slug: row.guide_index_slug } : {}),
  };
}

export function parseGuide(value: unknown): GuideResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isGuideUuid(row.id) || !isGuideUuid(row.property_id) || !isGuideSlug(row.stable_slug) || typeof row.title !== "string" || chars(row.title) < 1 || chars(row.title) > 160 ||
      typeof row.classification !== "string" || !classifications.has(row.classification as GuideClassification) ||
      !Array.isArray(row.locales) || row.locales.length > 3 || !row.locales.every(isGuideLocale) || new Set(row.locales).size !== row.locales.length ||
      !isGuideLocale(row.default_locale) || typeof row.version !== "number" || !Number.isSafeInteger(row.version) || row.version < 1 ||
      ![row.created_at, row.updated_at].every((date) => typeof date === "string" && Number.isFinite(Date.parse(date))) ||
      (row.published_version !== undefined && row.published_version !== null &&
        (typeof row.published_version !== "number" || !Number.isSafeInteger(row.published_version) || row.published_version < 1))) return null;
  return { id: row.id, property_id: row.property_id, stable_slug: row.stable_slug, title: row.title,
    classification: row.classification as GuideClassification, locales: row.locales, default_locale: row.default_locale,
    published_version: typeof row.published_version === "number" ? row.published_version : null, version: row.version,
    created_at: row.created_at as string, updated_at: row.updated_at as string,
    ...(row.classification !== "guest_private" && isGuideSlug(row.guide_index_slug) ? { guide_index_slug: row.guide_index_slug } : {}),
  };
}

export function parseGuidePage(value: unknown, limit: number): GuidePage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const page = value as Record<string, unknown>;
  if (!Array.isArray(page.items) || page.items.length > limit ||
      (page.next_cursor !== null && !isGuideUuid(page.next_cursor))) return null;
  const items = page.items.map(parseGuide);
  if (items.some((item) => !item)) return null;
  return { items: items as GuideResult[], next_cursor: page.next_cursor as string | null };
}
