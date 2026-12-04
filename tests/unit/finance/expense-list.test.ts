import assert from "node:assert/strict";
import test from "node:test";
import { handleExpenseListGet } from "../../../src/modules/finance/expense-proposal-handler.ts";
import { ExpenseProposalError } from "../../../src/modules/finance/expense-proposal-error.ts";

const propertyId = "6902fd74-d399-46c1-a620-03f068601655";
const expenseId = "7ef4644b-21c7-4dab-8feb-99122133c70f";
const base = `http://localhost:3000/api/v1/expenses?property_id=${propertyId}`;
const expense = {
  id: expenseId, category: "repair", amount_minor: 501, currency: "AZN",
  allocations: [{ property_id: propertyId, amount_minor: 501 }],
  approval: "approved", payment_status: "partial", paid_minor: 100,
  occurred_on: "2026-12-01", version: 1,
  created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
};

test("expense GET returns the documented private page and passes a bounded cursor", async () => {
  const result = await handleExpenseListGet(new Request(base + "&limit=1"), async (query) => {
    assert.deepEqual(query, { propertyId, limit: 1, beforeDate: null, beforeId: null });
    return { items: [expense], next_cursor: `2026-12-01_${expenseId}` };
  });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  assert.deepEqual((await result.json()).data.items, [expense]);

  for (const suffix of ["&limit=0", "&limit=1&limit=2", "&cursor=2026-02-31_" + expenseId]) {
    const response = await handleExpenseListGet(new Request(base + suffix), async () => assert.fail("invalid query reached RPC"));
    assert.equal(response.status, 400);
  }
});

test("expense GET rejects financial inconsistencies and fields beyond the contract", async () => {
  for (const override of [{ paid_minor: 0 }, { approved_by: propertyId }, { allocations: [] }]) {
    const result = await handleExpenseListGet(new Request(base),
      async () => ({ items: [{ ...expense, ...override }], next_cursor: null }));
    assert.equal(result.status, 503);
  }
  const denied = await handleExpenseListGet(new Request(base), async () => { throw new ExpenseProposalError("FORBIDDEN"); });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("cache-control"), "private, no-store");
});
