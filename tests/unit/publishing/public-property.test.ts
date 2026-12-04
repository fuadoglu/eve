import assert from "node:assert/strict";
import test from "node:test";
import { parsePublicPreviewContext, projectPublicPreview } from "../../../src/modules/publishing/public-property.ts";

const asset = "24000000-0000-4000-8000-000000000001";
const foreignAsset = "24000000-0000-4000-8000-000000000002";
const origin = "https://eve.example";
const source = {
  public_id: "public-opaque-241", title: "Sahil evi", area_label: "Səbail",
  room_count: 3, bed_count: 2, max_guests: 4, default_check_in: "14:00", default_check_out: "12:00",
  dates_enabled: false, price_enabled: false, show_map: false, nightly_minor: 7000,
  owner_account_id: "owner-private-record", guest_name: "secret-guest", private_address: "secret-address",
  media: [{ id: asset, url: "https://storage.example/raw/fake", object_key: "secret-file", bucket: "secret-bucket" }],
};
const draft = {
  locale: "az", title: "Bakı evi", description: "Dənizə yaxındır. test@example.org və +994 (50) 123-45-67",
  amenities: ["Wi-Fi"], rules: ["Giriş 14:00", "Məlumat üçün 050 123 45 67", "Şəhər telefonu 555-12-34"], media_ids: [asset],
  approximate_lat: 40.362918, approximate_lng: 49.823456,
};

test("preview maps a strict public allowlist, redacts basic contact text and emits only Eve photo URLs", () => {
  const ctx = parsePublicPreviewContext(source);
  assert.ok(ctx);
  const result = projectPublicPreview(ctx, draft, origin);
  assert.equal(result?.contactRedacted, true);
  assert.deepEqual(result?.property, {
    public_id: source.public_id, title: "Bakı evi", area_label: "Səbail",
    description: "Dənizə yaxındır. […] və […]", media: [{
      id: asset, url: `${origin}/properties/public-preview/media/${asset}`, kind: "image", alt: "Bakı evi · şəkil 1",
    }],
    amenities: ["Wi-Fi"], rules: ["Giriş 14:00", "Məlumat üçün […]", "Şəhər telefonu […]"], supported_locales: ["az"],
    locale: "az", dates_enabled: false, price_enabled: false, room_count: 3, bed_count: 2, max_guests: 4,
    default_check_in: "14:00", default_check_out: "12:00",
  });
  assert.doesNotMatch(JSON.stringify(result), /storage\.example|secret-|owner-private|example\.org|123.45.67/);
  assert.equal(ctx.nightly_minor, null);
});

test("preview follows opt-ins and only emits rounded location and a real existing price", () => {
  const ctx = parsePublicPreviewContext({ ...source, dates_enabled: true, price_enabled: true, show_map: true });
  assert.ok(ctx);
  const result = projectPublicPreview(ctx, { ...draft, locale: "ru" }, origin);
  assert.equal(result?.property.dates_enabled, true);
  assert.deepEqual(result?.property.supported_locales, ["ru"]);
  assert.equal(result?.property.nightly_minor, 7000);
  assert.equal(result?.property.currency, "AZN");
  assert.deepEqual(result?.property.map, { latitude: 40.36, longitude: 49.82, precision: "approximate" });
  assert.equal(projectPublicPreview({ ...ctx, nightly_minor: null }, draft, origin)?.property.currency, undefined);
});

test("preview rejects foreign and duplicate images, unknown keys, and malformed draft fields", () => {
  const ctx = parsePublicPreviewContext(source);
  assert.ok(ctx);
  assert.equal(projectPublicPreview(ctx, { ...draft, media_ids: [foreignAsset] }, origin), null);
  assert.equal(projectPublicPreview(ctx, { ...draft, media_ids: [asset, asset] }, origin), null);
  assert.equal(projectPublicPreview(ctx, { ...draft, private_address: "x" }, origin), null);
  assert.equal(projectPublicPreview(ctx, { ...draft, title: "  " }, origin), null);
  assert.equal(projectPublicPreview(ctx, { ...draft, approximate_lng: undefined }, origin), null);
  assert.equal(projectPublicPreview(ctx, { ...draft, amenities: ["a", "a"] }, origin), null);
  assert.equal(parsePublicPreviewContext({ ...source, media: [{ id: "file/path" }] }), null);
  assert.equal(parsePublicPreviewContext({ ...source, public_id: "bad", show_map: true }), null);
});
