import assert from "node:assert/strict";
import test from "node:test";
import { parseGuestGuide } from "../../../src/modules/guides/guest-guide-contract.ts";

const draftMedia = "a0234000-0000-4000-8000-000000000001";
const entry = {
  property_label: "Evin adı",
  locale: "az",
  supported_locales: ["az", "en"],
  reservation_dates: { check_in: "2027-01-10", check_out: "2027-01-12" },
  expires_at: "2027-01-13T00:00:00Z",
  guides: [{ title: "Giriş", locale: "en", blocks: [{
    id: "a0233000-0000-4000-8000-000000000001", kind: "image", alt: "Qapı paneli",
    media: { id: draftMedia, kind: "image", url: "https://wrong.example", object_key: "private-key" },
  }] }],
};

test("scoped guide serializes approved fields and ignores provider URLs before proxy signing", () => {
  const result = parseGuestGuide({ ...entry, secret: "guest-identity", guest_id: "private" });
  assert.ok(result);
  assert.equal(result.guides[0]?.locale, "en");
  assert.deepEqual(result.guides[0]?.blocks[0], {
    id: "a0233000-0000-4000-8000-000000000001", kind: "image", alt: "Qapı paneli", media_id: draftMedia,
  });
  assert.doesNotMatch(JSON.stringify(result), /guest-identity|private-key|wrong\.example|guest_id/);
});

test("scoped guide rejects unavailable locale and malformed calendar dates", () => {
  assert.equal(parseGuestGuide({ ...entry, locale: "ru" }), null);
  assert.equal(parseGuestGuide({ ...entry, reservation_dates: { check_in: "2027-02-30", check_out: "2027-03-01" } }), null);
});
