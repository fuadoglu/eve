import { handleRecurringExpensePatch } from "@/modules/finance/expense-proposal-handler.ts";
import { updateRecurringExpense } from "@/modules/finance/supabase-expense-proposal-api.ts";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRecurringExpensePatch(request, (await context.params).id, updateRecurringExpense);
}
