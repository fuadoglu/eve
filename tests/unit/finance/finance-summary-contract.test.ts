import assert from "node:assert/strict";
import test from "node:test";
import { parseFinancePeriod, parseFinanceSummary } from "../../../src/modules/finance/finance-summary-contract.ts";

const propertyId = "a0163000-0000-4000-8000-000000000001";
const period = { from: "2026-11-01", to: "2026-12-01" };
const summary = {
  property_id: propertyId, ...period, currency: "AZN",
  reservation_value_minor: 0, approved_expenses_minor: 501, commission_minor: 0,
  rent_collected_minor: -333, refunds_minor: 333, expense_paid_minor: 0, deposit_held_minor: 100,
  net_result_minor: -501,
};

test("finance periods reject malformed and empty intervals", () => {
  assert.deepEqual(parseFinancePeriod(period.from, period.to), period);
  assert.equal(parseFinancePeriod("2026-02-29", "2026-03-01"), null);
  assert.equal(parseFinancePeriod("0000-01-01", period.to), null);
  assert.equal(parseFinancePeriod(period.to, period.from), null);
  assert.equal(parseFinancePeriod(period.to, period.to), null);
});

test("finance projection preserves signed movements and verifies property, interval and net", () => {
  assert.deepEqual(parseFinanceSummary({ ...summary, private_guest: "secret" }, propertyId, period), summary);
  assert.equal(parseFinanceSummary({ ...summary, net_result_minor: 0 }, propertyId, period), null);
  assert.equal(parseFinanceSummary({ ...summary, property_id: "foreign" }, propertyId, period), null);
  assert.equal(parseFinanceSummary({ ...summary, expense_paid_minor: -1 }, propertyId, period), null);
  assert.equal(parseFinanceSummary({ ...summary, refunds_minor: Number.MAX_SAFE_INTEGER + 1 }, propertyId, period), null);
});
