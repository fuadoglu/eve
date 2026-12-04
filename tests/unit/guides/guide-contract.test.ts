import assert from "node:assert/strict";
import test from "node:test";
import { isGuideYoutubeUrl, parseGuide, parseGuideBlock, parseGuideInput, parseGuideLocale, parseGuideLocaleInput, parseGuidePage } from "../../../src/modules/guides/guide-contract.ts";

const guideId = "a0231000-0000-4000-8000-000000000001";
const propertyId = "a0232000-0000-4000-8000-000000000001";
const mediaId = "a0233000-0000-4000-8000-000000000001";
const blockId = "a0234000-0000-4000-8000-000000000001";
const baseGuide = { id: guideId, property_id: propertyId, stable_slug: "0123456789abcdef0123456789abcdef0123456789abcdef",
  title: "Giriş qaydası", classification: "general_public", locales: ["az"], default_locale: "az", published_version: null,
  version: 1, created_at: "2026-12-04T00:00:00Z", updated_at: "2026-12-04T00:00:00Z" };

test("accepts exact canonical YouTube watch URL and rejects lookalikes without fetching", () => {
  assert.equal(isGuideYoutubeUrl("https://www.youtube.com/watch?v=Abcdef_1234"), true);
  for (const value of [
    "http://www.youtube.com/watch?v=Abcdef_1234", "https://youtube.com/watch?v=Abcdef_1234",
    "https://www.youtube.com.evil.test/watch?v=Abcdef_1234", "https://www.youtube.com/watch?v=Abcdef_1234&autoplay=1",
    "https://www.youtube.com/watch?v=Abcdef_1234#fragment", "https://user@www.youtube.com/watch?v=Abcdef_1234",
    "https://www.youtube.com:443/watch?v=Abcdef_1234", "//www.youtube.com/watch?v=Abcdef_1234",
  ]) assert.equal(isGuideYoutubeUrl(value), false, value);
});

test("parses block DTOs strictly and rejects arbitrary HTML/embed fields", () => {
  assert.deepEqual(parseGuideBlock({ id: blockId, kind: "text", text: "Qonaq məlumatı" }),
    { id: blockId, kind: "text", text: "Qonaq məlumatı" });
  assert.deepEqual(parseGuideBlock({ id: blockId, kind: "image", media_id: mediaId, alt: "Mətbəx", caption: "Açar" }),
    { id: blockId, kind: "image", media_id: mediaId, alt: "Mətbəx", caption: "Açar" });
  assert.deepEqual(parseGuideBlock({ id: blockId, kind: "video", allowed_external_url: "https://www.youtube.com/watch?v=Abcdef_1234" }),
    { id: blockId, kind: "video", allowed_external_url: "https://www.youtube.com/watch?v=Abcdef_1234" });
  assert.deepEqual(parseGuideBlock({ id: blockId, kind: "text", text: "<script>text</script>" }),
    { id: blockId, kind: "text", text: "<script>text</script>" }); // Content stays plain text; renderers must not interpret it as HTML.
  for (const block of [
    { id: blockId, kind: "text", text: "ok", html: "<script>alert(1)</script>" },
    { id: blockId, kind: "image", media_id: mediaId, alt: "x", src: "javascript:alert(1)" },
    { id: blockId, kind: "video", media_id: mediaId, allowed_external_url: "https://www.youtube.com/watch?v=Abcdef_1234" },
    { id: blockId, kind: "video", allowed_external_url: "https://www.youtube.com/watch?v=Abcdef_1234&x=1" },
    { id: blockId, kind: "video", allowed_external_url: "data:text/html,evil" },
    { id: "not-a-uuid", kind: "warning", text: "Xəbərdarlıq" },
  ]) assert.equal(parseGuideBlock(block), null);
});

test("locale save accepts first version zero and validates safe integer bounds, blocks, and duplicate IDs", () => {
  const input = { expected_version: 0, title: "Wi-Fi", blocks: [{ id: blockId, kind: "text", text: "Şəbəkə adı" }] };
  assert.deepEqual(parseGuideLocaleInput(input), input);
  for (const bad of [
    { ...input, expected_version: -1 }, { ...input, expected_version: 2147483647 },
    { ...input, extra: "unexpected" }, { ...input, blocks: [] }, { ...input, blocks: [...input.blocks, ...input.blocks] },
    { ...input, title: "  " },
  ]) assert.equal(parseGuideLocaleInput(bad), null);
});

test("guide DTO and page parser reject wrong tenant, malformed locale/version and over-limit results", () => {
  assert.ok(parseGuide(baseGuide));
  assert.equal(parseGuide({ ...baseGuide, stable_slug: "short" }), null);
  assert.equal(parseGuide({ ...baseGuide, locales: ["az", "az"] }), null);
  const locale = { guide_id: guideId, locale: "az", title: "Giriş qaydası", blocks: [], version: 1, published_at: null };
  assert.deepEqual(parseGuideLocale(locale), locale);
  assert.equal(parseGuideLocale({ ...locale, version: 0 }), null);
  assert.deepEqual(parseGuidePage({ items: [baseGuide], next_cursor: null }, 1)?.items.length, 1);
  assert.equal(parseGuidePage({ items: [baseGuide, baseGuide], next_cursor: null }, 1), null);
});

test("guide creation input accepts only the documented classification and locale", () => {
  assert.deepEqual(parseGuideInput({ property_id: propertyId, title: "Giriş", classification: "safety_public" }),
    { property_id: propertyId, title: "Giriş", classification: "safety_public" });
  assert.equal(parseGuideInput({ property_id: propertyId, title: "Giriş", classification: "private" }), null);
  assert.equal(parseGuideInput({ property_id: propertyId, title: "Giriş", classification: "guest_private", default_locale: "fr" }), null);
});
