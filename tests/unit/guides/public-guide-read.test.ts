import assert from "node:assert/strict";
import test from "node:test";
import { parsePublicGuide, parsePublicGuideIndex } from "../../../src/modules/guides/public-guide-read.ts";
import { renderPublicGuide, renderPublicGuideIndex, renderPublicGuideStatus } from "../../../src/app/g/[slug]/guide-document.ts";

const slug = "0123456789abcdef0123456789abcdef0123456789abcdef";
const guideId = "a0231000-0000-4000-8000-000000000001";
const mediaId = "a0233000-0000-4000-8000-000000000001";
const origin = "https://eve.example";
const guide = {
  slug, title: "Giriş qaydası", classification: "safety_public", locale: "az", supported_locales: ["az", "en"], version: 2,
  blocks: [
    { id: guideId, kind: "text", text: "Şifrəni <strong>heç kimlə</strong> paylaşmayın." },
    { id: "a0231000-0000-4000-8000-000000000002", kind: "image",
      media: { id: mediaId, url: `/api/v1/public/guides/${slug}/media/${mediaId}?locale=az`, kind: "image" }, alt: "Elektrik paneli" },
    { id: "a0231000-0000-4000-8000-000000000003", kind: "video",
      allowed_external_url: "https://www.youtube.com/watch?v=Abcdef_1234", caption: "Su kranını bağlamaq" },
  ],
};

function withBaseUrl<T>(run: () => T): T {
  const before = process.env.APP_BASE_URL;
  process.env.APP_BASE_URL = origin;
  try { return run(); }
  finally {
    if (before === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = before;
  }
}

test("public guide parser returns only exact DTO and derives same-origin media URL", () => {
  withBaseUrl(() => {
    const parsed = parsePublicGuide(guide, slug);
    assert.ok(parsed);
    assert.equal(parsed.blocks[1]?.kind, "image");
    if (parsed.blocks[1]?.kind === "image") {
      assert.equal(parsed.blocks[1].media.url, `${origin}/api/v1/public/guides/${slug}/media/${mediaId}?locale=az`);
    }
    assert.equal(parsePublicGuide({ ...guide, owner_id: "private-owner-id" }, slug), null);
    assert.equal(parsePublicGuide({ ...guide, slug: "other-stable-slug-1234" }, slug), null);
    assert.equal(parsePublicGuide({ ...guide, classification: "guest_private" }, slug), null);
    assert.equal(parsePublicGuide({ ...guide, locale: "ru" }, slug), null);
    assert.equal(parsePublicGuide({ ...guide, blocks: [{ ...guide.blocks[2], allowed_external_url: "https://www.youtube.com/watch?v=Abcdef_1234&autoplay=1" }] }, slug), null);
    assert.equal(parsePublicGuide({ ...guide, blocks: [{ ...guide.blocks[1], media: {
      id: mediaId, url: "https://attacker.example/steal", kind: "image",
    } }] }, slug), null);
  });
});

test("guide index allowlist excludes private guide classes and extra fields", () => {
  const index = { property_label: "Nümunə ev", guides: [
    { slug, title: "Təhlükəsizlik", locale: "az", classification: "safety_public" },
  ] };
  assert.deepEqual(parsePublicGuideIndex(index), index);
  assert.equal(parsePublicGuideIndex({ ...index, property_id: "private-property-id" }), null);
  assert.equal(parsePublicGuideIndex({ ...index, guides: [{ ...index.guides[0], classification: "guest_private" }] }), null);
  assert.equal(parsePublicGuideIndex({ ...index, guides: [] }), null);
});

test("guide HTML escapes user text and waits for explicit video navigation", () => {
  const parsed = withBaseUrl(() => parsePublicGuide(guide, slug));
  assert.ok(parsed);
  const html = renderPublicGuide(parsed);
  assert.match(html, /<html lang="az">/);
  assert.match(html, /name="robots" content="noindex, nofollow, noarchive"/);
  assert.match(html, /Şifrəni &lt;strong&gt;heç kimlə&lt;\/strong&gt; paylaşmayın/);
  assert.match(html, /<img src="\/api\/v1\/public\/guides\//);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(html, /<script|<iframe|autoplay|youtube\.com\/embed/);
  const indexHtml = renderPublicGuideIndex({ property_label: "Nümunə ev", guides: [
    { slug, title: "Təhlükəsizlik", locale: "az", classification: "safety_public" },
  ] }, "en");
  assert.match(indexHtml, new RegExp(`/g/${slug}\\?locale=az" lang="az"`));
  assert.match(renderPublicGuideStatus("az", "Yoxdur", "Məzmun yoxdur"), /name="robots"/);
});
