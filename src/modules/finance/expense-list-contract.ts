import { parseExpenseProposalInput, type ExpenseProposalInput } from "./expense-proposal-contract.ts";

export type Expense = Omit<ExpenseProposalInput, "receipt_media_ids" | "mark_paid"> & {
  id: string;
  currency: "AZN";
  approval: "proposed" | "approved" | "rejected";
  payment_status: "unpaid" | "partial" | "paid";
  paid_minor: number;
  receipt_media_ids?: string[];
  version: number;
  created_at: string;
  updated_at: string;
};

export type ExpensePage = { items: Expense[]; next_cursor: string | null };
export type ExpenseListQuery = { propertyId: string; beforeDate: string | null; beforeId: string | null; limit: number };

const fields = new Set([
  "id", "category", "amount_minor", "currency", "allocations", "approval", "payment_status",
  "paid_minor", "occurred_on", "due_on", "contact_id", "task_id", "note", "receipt_media_ids",
  "version", "created_at", "updated_at",
]);

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function parseExpenseListQuery(params: URLSearchParams): ExpenseListQuery | null {
  const propertyId = params.get("property_id");
  const size = params.get("limit") ?? "30";
  const cursor = params.get("cursor");
  for (const key of params.keys()) {
    if (!["property_id", "limit", "cursor"].includes(key) || params.getAll(key).length !== 1) return null;
  }
  if (!propertyId || !uuid.test(propertyId) || !/^(?:[1-9][0-9]?|100)$/.test(size)) return null;
  const before = cursor === null ? null : parseCursor(cursor);
  if (cursor !== null && !before) return null;
  return { propertyId, beforeDate: before?.date ?? null, beforeId: before?.id ?? null, limit: Number(size) };
}

export function parseExpensePage(value: unknown, query: ExpenseListQuery): ExpensePage | null {
  if (!isRecord(value) || Object.keys(value).some((key) => !["items", "next_cursor"].includes(key))
      || !Array.isArray(value.items) || value.items.length > query.limit) return null;
  const items: Expense[] = [];
  let previous = query.beforeDate && query.beforeId ? `${query.beforeDate}_${query.beforeId.toLowerCase()}` : null;
  for (const item of value.items) {
    const parsed = parseExpense(item);
    if (!parsed || !parsed.allocations.some(({ property_id }) => property_id.toLowerCase() === query.propertyId.toLowerCase())) return null;
    const key = `${parsed.occurred_on}_${parsed.id.toLowerCase()}`;
    if (previous !== null && key >= previous) return null;
    items.push(parsed);
    previous = key;
  }
  if (value.next_cursor !== null &&
      (typeof value.next_cursor !== "string" || !parseCursor(value.next_cursor)
       || items.length !== query.limit || value.next_cursor.toLowerCase() !== previous)) return null;
  return { items, next_cursor: value.next_cursor };
}

export function parseExpense(value: unknown): Expense | null {
  if (!isRecord(value) || Object.keys(value).some((key) => !fields.has(key))) return null;
  const { id, category, amount_minor, allocations, occurred_on, due_on, contact_id, task_id,
    note, currency, approval, payment_status, paid_minor, receipt_media_ids, version, created_at, updated_at } = value;
  const input = parseExpenseProposalInput({
    category, amount_minor, allocations, occurred_on,
    ...(due_on != null ? { due_on } : {}), ...(contact_id != null ? { contact_id } : {}),
    ...(task_id != null ? { task_id } : {}), ...(note !== undefined ? { note } : {}),
  });
  if (!input || typeof id !== "string" || !uuid.test(id) || currency !== "AZN"
    || (approval !== "proposed" && approval !== "approved" && approval !== "rejected")
    || typeof paid_minor !== "number" || !Number.isSafeInteger(paid_minor)
    || paid_minor < 0 || paid_minor > input.amount_minor
    || (approval !== "approved" && paid_minor !== 0)
    || typeof version !== "number" || !Number.isSafeInteger(version) || version < 1
    || !dateTime(created_at) || !dateTime(updated_at)
    || (receipt_media_ids !== undefined &&
        (!Array.isArray(receipt_media_ids) || receipt_media_ids.length > 10 ||
          !receipt_media_ids.every((entry) => typeof entry === "string" && uuid.test(entry))))) return null;
  const ledgerStatus = paid_minor === 0 ? "unpaid" : paid_minor === input.amount_minor ? "paid" : "partial";
  if (payment_status !== ledgerStatus) return null;
  return {
    id, currency, approval, payment_status: ledgerStatus, paid_minor, version, created_at, updated_at,
    category: input.category, amount_minor: input.amount_minor, allocations: input.allocations,
    occurred_on: input.occurred_on, ...optionalDetails(input),
    ...(receipt_media_ids ? { receipt_media_ids } : {}),
  };
}

function optionalDetails(input: ExpenseProposalInput) {
  return {
    ...(input.due_on !== undefined ? { due_on: input.due_on } : {}),
    ...(input.contact_id !== undefined ? { contact_id: input.contact_id } : {}),
    ...(input.task_id !== undefined ? { task_id: input.task_id } : {}),
    ...(input.note !== undefined ? { note: input.note } : {}),
  };
}

function parseCursor(cursor: string) {
  if (cursor.length !== 47) return null;
  const [date, id, extra] = cursor.split("_");
  if (extra !== undefined || !id || !uuid.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const instant = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(instant.valueOf()) && instant.toISOString().slice(0, 10) === date ? { date, id } : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function dateTime(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}
