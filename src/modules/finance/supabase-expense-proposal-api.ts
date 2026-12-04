import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabasePublicConfig } from "../../lib/env/supabase-public.ts";
import { parseExpensePropertyOption, type ExpensePropertyOption, type RecurringExpenseInput, type RecurringExpensePatch } from "./expense-entry-contract.ts";
import type { ExpenseListQuery } from "./expense-list-contract.ts";
import { ExpenseProposalError } from "./expense-proposal-error.ts";

type Client = {
  auth: { getUser(): Promise<{ data: { user: { id: string } | null }; error: { status?: number; name?: string } | null }> };
  schema(name: "api"): { rpc(name: string, args?: Record<string, unknown>): Promise<{ data: unknown; error: { code?: string } | null }> };
};

export async function createExpenseProposal(input: unknown, key: string): Promise<unknown> {
  const client = await getActiveClient();
  return rpc(client, "create_expense_proposal", { p_input: input, p_idempotency_key: key });
}

export async function listExpenses(query: ExpenseListQuery): Promise<unknown> {
  const client = await getActiveClient();
  return rpc(client, "list_expenses", {
    p_property_id: query.propertyId, p_before_date: query.beforeDate,
    p_before_id: query.beforeId, p_limit: query.limit,
  });
}

export async function decideExpense(
  id: string, version: number, decision: "approved" | "rejected", reason: string | null, key: string,
): Promise<unknown> {
  const client = await getActiveClient();
  return rpc(client, "decide_expense", {
    p_expense_id: id, p_expected_version: version, p_decision: decision, p_reason: reason, p_idempotency_key: key,
  });
}

export async function recordExpensePayment(
  id: string, version: number, amount: number, occurredOn: string, note: string | null, key: string,
): Promise<unknown> {
  const client = await getActiveClient();
  return rpc(client, "record_expense_payment", {
    p_expense_id: id, p_expected_version: version, p_amount_minor: amount,
    p_occurred_on: occurredOn, p_note: note, p_idempotency_key: key,
  });
}

export async function createRecurringExpense(input: RecurringExpenseInput, key: string): Promise<unknown> {
  const client = await getActiveClient();
  return rpc(client, "create_recurring_expense", {
    p_property_id: input.property_id, p_category: input.category, p_day_of_month: input.day_of_month,
    p_fixed_minor: input.fixed_minor, p_title: input.title, p_idempotency_key: key,
  });
}

export async function updateRecurringExpense(id: string, patch: RecurringExpensePatch, key: string): Promise<unknown> {
  const client = await getActiveClient();
  return rpc(client, "update_recurring_expense", { p_id: id, p_patch: patch, p_idempotency_key: key });
}

export async function listRecurringExpensePlans(propertyId: string, afterId: string | null): Promise<unknown> {
  const client = await getActiveClient();
  return rpc(client, "list_recurring_expense_plans", { p_property_id: propertyId, p_after_id: afterId });
}

export async function listExpensePropertyOptions(): Promise<ExpensePropertyOption[]> {
  const client = await getActiveClient();
  const properties: ExpensePropertyOption[] = [];
  let after: string | null = null;
  for (let page = 0; page < 100; page += 1) {
    const rows = await rpc(client, "list_expense_property_options", { p_after_id: after });
    if (!Array.isArray(rows) || rows.length > 100) throw new ExpenseProposalError("PROVIDER_UNAVAILABLE");
    for (const row of rows) {
      const option = parseExpensePropertyOption(row);
      if (!option || (after !== null && option.id <= after)) throw new ExpenseProposalError("PROVIDER_UNAVAILABLE");
      properties.push(option);
      after = option.id;
    }
    if (rows.length < 100) return properties;
  }
  throw new ExpenseProposalError("PROVIDER_UNAVAILABLE");
}

async function getActiveClient(): Promise<Client> {
  const { url, publishableKey } = getSupabasePublicConfig();
  const store = await cookies();
  const secure = process.env.NODE_ENV === "production";
  const client = createServerClient(url, publishableKey, {
    auth: { flowType: "pkce", detectSessionInUrl: false, persistSession: true, autoRefreshToken: false },
    cookieOptions: { path: "/", sameSite: "lax", secure, httpOnly: true },
    cookies: { getAll: () => store.getAll(), setAll: (items) => {
      for (const { name, value, options } of items) store.set(name, value, { ...options, path: "/", sameSite: "lax", secure, httpOnly: true });
    } },
  }) as unknown as Client;
  let user;
  try { user = await client.auth.getUser(); } catch { throw new ExpenseProposalError("PROVIDER_UNAVAILABLE"); }
  if (user.error && user.error.name !== "AuthSessionMissingError" &&
      ![401, 403].includes(user.error.status ?? 0)) throw new ExpenseProposalError("PROVIDER_UNAVAILABLE");
  if (user.error || !user.data.user) throw new ExpenseProposalError("UNAUTHENTICATED");
  const active = await rpc(client, "is_my_session_active");
  if (active !== true) throw new ExpenseProposalError("UNAUTHENTICATED");
  return client;
}

async function rpc(client: Client, name: string, args?: Record<string, unknown>): Promise<unknown> {
  let result;
  try { result = await client.schema("api").rpc(name, args); } catch { throw new ExpenseProposalError("PROVIDER_UNAVAILABLE"); }
  if (result.error) {
    const code = result.error.code;
    if (code === "28000") throw new ExpenseProposalError("UNAUTHENTICATED");
    if (code === "42501") throw new ExpenseProposalError("FORBIDDEN");
    if (code === "P0002") throw new ExpenseProposalError("NOT_FOUND");
    if (["22023", "23514"].includes(code ?? "")) throw new ExpenseProposalError("VALIDATION_ERROR");
    if (["23505", "40001"].includes(code ?? "")) throw new ExpenseProposalError("CONFLICT");
    throw new ExpenseProposalError("PROVIDER_UNAVAILABLE");
  }
  return result.data;
}
