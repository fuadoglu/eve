import { handleRecurringExpenseList } from "@/modules/finance/expense-proposal-handler.ts";
import { listRecurringExpensePlans } from "@/modules/finance/supabase-expense-proposal-api.ts";

export async function GET(request: Request): Promise<Response> {
  return handleRecurringExpenseList(request, listRecurringExpensePlans);
}
