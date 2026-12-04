import { handleRecurringExpensePost } from "@/modules/finance/expense-proposal-handler.ts";
import { createRecurringExpense } from "@/modules/finance/supabase-expense-proposal-api.ts";

export async function POST(request: Request): Promise<Response> {
  return handleRecurringExpensePost(request, createRecurringExpense);
}
