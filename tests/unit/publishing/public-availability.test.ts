import assert from "node:assert/strict";
import test from "node:test";
import { parseAvailabilityRange, parsePublicAvailability } from "../../../src/modules/publishing/public-availability.ts";

const period = { from: "2028-02-28", to: "2028-03-03" };
const availability = {
  ...period,
  available_nights: ["2028-02-28", "2028-03-02"],
  valid_departures: ["2028-02-29", "2028-03-03"],
  generated_at: "2028-02-28T06:01:00.000Z",
};

test("availability accepts exact ISO range and rejects duplicate or malformed query values", () => {
  assert.deepEqual(parseAvailabilityRange(new URLSearchParams(period)), period);
  assert.equal(parseAvailabilityRange(new URLSearchParams("from=2028-02-28&from=2028-03-02")), null);
  assert.equal(parseAvailabilityRange(new URLSearchParams("from=2027-02-29&to=2027-03-03")), null);
});

test("availability separates leap-day departures from nights and only returns the public DTO", () => {
  assert.deepEqual(parsePublicAvailability({ ...availability, block_reason: "private" }, period), availability);
  assert.equal(parsePublicAvailability({ ...availability, valid_departures: ["2028-03-01", "2028-03-03"] }, period), null);
  assert.equal(parsePublicAvailability({ ...availability, available_nights: ["2028-02-28", "2028-03-03"] }, period), null);
  assert.equal(parsePublicAvailability({ ...availability, available_nights: ["2028-02-28", "2028-02-28"] }, period), null);
});
