import type { ExpenseProposalInput } from "./expense-proposal-contract.ts";

export const expenseCategoryLabels: Record<ExpenseProposalInput["category"], string> = {
  utilities: "Kommunal", building_service: "Bina xidməti", cleaning: "Təmizlik",
  repair: "Təmir", purchase: "Alış", consumables: "Sərf materialı", other: "Digər",
};

export type ExpensePropertyOption = {
  id: string;
  owner_account_id: string;
  name: string;
  area: string;
  can_approve: boolean;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function parseExpensePropertyOption(value: unknown): ExpensePropertyOption | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { id, owner_account_id, name, area, can_approve } = value as Record<string, unknown>;
  if (typeof id !== "string" || !uuid.test(id) ||
      typeof owner_account_id !== "string" || !uuid.test(owner_account_id) ||
      typeof name !== "string" || typeof area !== "string" || typeof can_approve !== "boolean") return null;
  return { id, owner_account_id, name, area, can_approve };
}

export type RecurringExpenseInput = {
  property_id: string;
  category: ExpenseProposalInput["category"];
  day_of_month: number;
  fixed_minor: number | null;
  title: string;
};

export function parseRecurringExpenseInput(value: unknown): RecurringExpenseInput | null {
  if (typeof value !== "object" || value === null || Array.isArray(value) ||
      Object.keys(value).some((key) => !["property_id", "category", "day_of_month", "fixed_minor", "title"].includes(key))) return null;
  const { property_id, category, day_of_month, fixed_minor = null, title } = value as Record<string, unknown>;
  if (typeof property_id !== "string" || !uuid.test(property_id.toLowerCase()) ||
      typeof category !== "string" || !Object.hasOwn(expenseCategoryLabels, category) ||
      typeof day_of_month !== "number" || !Number.isInteger(day_of_month) || day_of_month < 1 || day_of_month > 31 ||
      (fixed_minor !== null && (typeof fixed_minor !== "number" || !Number.isSafeInteger(fixed_minor) || fixed_minor < 1)) ||
      typeof title !== "string" || !title.trim() || [...title.trim()].length > 160) return null;
  return { property_id: property_id.toLowerCase(), category: category as RecurringExpenseInput["category"],
    day_of_month, fixed_minor, title: title.trim() };
}

export function parseRecurringExpense(value: unknown) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { id, enabled, version, created_at, updated_at, ...fields } = value as Record<string, unknown>;
  const input = parseRecurringExpenseInput(fields);
  if (!input || typeof id !== "string" || !uuid.test(id) || typeof enabled !== "boolean" ||
      typeof version !== "number" || !Number.isSafeInteger(version) || version < 1 ||
      typeof created_at !== "string" || !Number.isFinite(Date.parse(created_at)) ||
      typeof updated_at !== "string" || !Number.isFinite(Date.parse(updated_at))) return null;
  return { ...input, id, enabled, version, created_at, updated_at };
}

export type RecurringExpense = NonNullable<ReturnType<typeof parseRecurringExpense>>;
export type RecurringExpensePatch = Partial<Omit<RecurringExpenseInput, "property_id">> & {
  expected_version: number;
  enabled?: boolean;
};

export function isExpenseUuid(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value.toLowerCase());
}

export function parseRecurringExpensePatch(value: unknown): RecurringExpensePatch | null {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).length < 2 ||
      Object.keys(value).some((key) => !["expected_version", "category", "day_of_month", "fixed_minor", "title", "enabled"].includes(key))) return null;
  const fields = value as Record<string, unknown>;
  const { expected_version, category, day_of_month, fixed_minor, title, enabled } = fields;
  if (typeof expected_version !== "number" || !Number.isSafeInteger(expected_version) || expected_version < 1 ||
      ("category" in fields && (typeof category !== "string" || !Object.hasOwn(expenseCategoryLabels, category))) ||
      ("day_of_month" in fields && (typeof day_of_month !== "number" || !Number.isInteger(day_of_month) || day_of_month < 1 || day_of_month > 31)) ||
      ("fixed_minor" in fields && fixed_minor !== null &&
        (typeof fixed_minor !== "number" || !Number.isSafeInteger(fixed_minor) || fixed_minor < 1)) ||
      ("title" in fields && (typeof title !== "string" || !title.trim() || [...title.trim()].length > 160)) ||
      ("enabled" in fields && typeof enabled !== "boolean")) return null;
  return { ...(fields as RecurringExpensePatch), ...(typeof title === "string" ? { title: title.trim() } : {}) };
}
