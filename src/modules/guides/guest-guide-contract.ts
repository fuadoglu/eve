import { isGuideLocale, parseGuideBlock, type GuideBlock, type GuideLocale } from "./guide-contract.ts";

type GuestGuideEntry<Block> = { title: string; locale: GuideLocale; blocks: Block[] };
type GuestGuide<Block> = {
  property_label: string;
  reservation_dates: { check_in: string; check_out: string };
  locale: GuideLocale;
  supported_locales: GuideLocale[];
  guides: GuestGuideEntry<Block>[];
  expires_at: string;
};
type MediaRef = { id: string; kind: "image" | "video"; url: string };
type WithRenderedMedia<Block> = Block extends { media_id: string } ? Omit<Block, "media_id"> & { media: MediaRef } : Block;
export type RenderedGuestBlock = WithRenderedMedia<GuideBlock>;
export type RenderedGuestGuide = GuestGuide<RenderedGuestBlock>;

export function parseGuestGuide(value: unknown): GuestGuide<GuideBlock> | null {
  if (!object(value)) return null;
  const { property_label, locale, supported_locales, reservation_dates, guides, expires_at } = value;
  if (!label(property_label) || !isGuideLocale(locale) || !Array.isArray(supported_locales) ||
      supported_locales.length > 3 || !supported_locales.every(isGuideLocale) ||
      new Set(supported_locales).size !== supported_locales.length || !supported_locales.includes(locale) ||
      !object(reservation_dates) || !dateOnly(reservation_dates.check_in) || !dateOnly(reservation_dates.check_out) ||
      reservation_dates.check_in >= reservation_dates.check_out || !Array.isArray(guides) || guides.length > 100 ||
      typeof expires_at !== "string" || !Number.isFinite(Date.parse(expires_at))) return null;

  const entries: GuestGuideEntry<GuideBlock>[] = [];
  for (const entry of guides) {
    if (!object(entry) || !label(entry.title) || !isGuideLocale(entry.locale) || !supported_locales.includes(entry.locale) || !Array.isArray(entry.blocks) || entry.blocks.length > 50) return null;
    const blocks: GuideBlock[] = [];
    for (const input of entry.blocks) {
      const block = parseGuestBlock(input);
      if (!block) return null;
      blocks.push(block);
    }
    entries.push({ title: entry.title, locale: entry.locale, blocks });
  }
  return {
    property_label, locale, supported_locales, guides: entries, expires_at,
    reservation_dates: { check_in: reservation_dates.check_in, check_out: reservation_dates.check_out },
  };
}

function parseGuestBlock(value: unknown): GuideBlock | null {
  if (!object(value)) return null;
  if (!("media" in value)) return parseGuideBlock(value);
  const { media, ...fields } = value;
  if (!object(media) || (fields.kind !== "image" && fields.kind !== "video") || media.kind !== fields.kind) return null;
  return parseGuideBlock({ ...fields, media_id: media.id });
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function label(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && Array.from(value).length <= 160;
}

function dateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}
