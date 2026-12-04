import { handleExpensePaymentPost } from "@/modules/finance/expense-proposal-handler.ts";
import { recordExpensePayment } from "@/modules/finance/supabase-expense-proposal-api.ts";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await context.params;
  return handleExpensePaymentPost(request, id, recordExpensePayment);
}
