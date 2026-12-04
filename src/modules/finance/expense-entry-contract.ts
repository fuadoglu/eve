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
