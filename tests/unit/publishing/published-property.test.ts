import assert from "node:assert/strict";
import test from "node:test";

import { renderPublishedProperty, renderPublicStatus } from "../../../src/app/p/[slug]/property-document.ts";
import { parsePublishedProperty } from "../../../src/modules/publishing/published-property.ts";

const slug = "AbCdEf-secret-route-1234";
const otherSlug = "other-current-route-5678";
const origin = "https://eve.example";
const photo = "c4d70cf5-98da-4b4f-8b19-a499bf012345";
const snapshot = {
  public_id: slug, locale: "en", supported_locales: ["az", "en"], title: "Seaside house",
  area_label: "Bakı", description: "Steps from the shore.", amenities: ["Wi-Fi"], rules: ["No smoking"],
  dates_enabled: false, price_enabled: false, media: [{ id: photo }],
};

test("public DTO uses only allowed fields and derives current-slug photo URLs", () => {
  const property = parsePublishedProperty({
    ...snapshot, description: "Welcome guest@example.invalid +994 50 123 45 67",
    rules: ["No smoking", "manager@example.invalid"], nightly_minor: 50000, currency: "USD",
    owner_account_id: "owner-secret", guest_id: "guest-secret", block_reason: "repair",
    private_address: "Private street", storage_url: "https://storage.example",
    media: [{ id: photo, url: "https://storage.example/object", object_key: "raw-object" }],
  }, slug, origin);
  assert.deepEqual(property, {
    ...snapshot, description: "Welcome […] […]", rules: ["No smoking", "[…]"],
    media: [{
      id: photo, kind: "image", alt: "Seaside house · photo 1",
      url: `${origin}/api/v1/public/properties/${slug}/media/${photo}`,
    }],
  });
  assert.equal(parsePublishedProperty(snapshot, otherSlug, origin), null);
  const newVersion = parsePublishedProperty({ ...snapshot, public_id: otherSlug }, otherSlug, origin);
  assert.equal(newVersion?.media[0]?.url, `${origin}/api/v1/public/properties/${otherSlug}/media/${photo}`);
  const draft = parsePublishedProperty(snapshot, slug, origin, "preview");
  assert.equal(draft?.media[0]?.url, `${origin}/properties/public-preview/media/${photo}`);
});

test("invalid projections fail closed and accepted map pins stay approximate", () => {
  assert.equal(parsePublishedProperty({ ...snapshot, locale: "ru" }, slug, origin), null);
  assert.equal(parsePublishedProperty({ ...snapshot, media: [{ id: photo }, { id: photo.toUpperCase() }] }, slug, origin), null);
  assert.equal(parsePublishedProperty(snapshot, slug, "https://eve.example@storage.example"), null);
  const property = parsePublishedProperty({
    ...snapshot, price_enabled: true, nightly_minor: 12550,
    map: { latitude: 40.4199, longitude: 49.8799, precision: "approximate", address_label: "Approved address 12",
      private_address: "Private street", owner_account_id: "owner-secret" },
  }, slug, origin);
  assert.equal(property?.nightly_minor, 12550);
  assert.equal(property?.currency, "AZN");
  assert.deepEqual(property?.map, {
    latitude: 40.42, longitude: 49.88, precision: "approximate", address_label: "Approved address 12",
  });
  assert.equal(parsePublishedProperty({
    ...snapshot, map: { latitude: 40, longitude: 50, precision: "exact", address_label: "Private street" },
  }, slug, origin)?.map, undefined);
});

test("standalone HTML escapes public text and contains only localized listing material", () => {
  const property = parsePublishedProperty({
    ...snapshot, title: 'House <script>alert("x")</script>', description: 'Open & safe <img src="name">',
    rules: ["'Booked' rarely"], price_enabled: true, nightly_minor: 9_007_199_254_740_991,
  }, slug, origin);
  assert.ok(property);
  const html = renderPublishedProperty(property);
  assert.match(html, /<html lang="en">/);
  assert.match(html, /name="robots" content="noindex, nofollow, noarchive"/);
  assert.match(html, /<a href="\?locale=az" lang="az" hreflang="az">Azərbaycan dili<\/a>/);
  assert.match(html, /House &lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
  assert.match(html, /Open &amp; safe &lt;img src=&quot;name&quot;&gt;/);
  assert.match(html, /<img src="\/api\/v1\/public\/properties\//);
  assert.match(html, /90,071,992,547,409\.91/);
  assert.match(html, /<meta property="og:title" content="House &lt;script&gt;/);
  assert.match(html, /<meta property="og:description" content="Open &amp; safe &lt;img/);
  assert.ok(html.includes(`<meta property="og:image" content="${origin}/api/v1/public/properties/${slug}/media/${photo}">`));
  assert.doesNotMatch(html, /<script|<link|<form|mailto:|tel:|app-shell/);
  const missing = renderPublicStatus("Səhifə mövcud deyil", "Bu keçid üzrə ictimai təqdimat tapılmadı.");
  assert.match(missing, /name="robots" content="noindex, nofollow, noarchive"/);
  assert.doesNotMatch(missing, /Seaside house|photo|api\/v1|og:|<form/);
});
