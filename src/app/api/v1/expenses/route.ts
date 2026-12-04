import { handleExpenseListGet, handleExpenseProposalPost } from "@/modules/finance/expense-proposal-handler.ts";
import { createExpenseProposal, listExpenses } from "@/modules/finance/supabase-expense-proposal-api.ts";

export async function POST(request: Request): Promise<Response> {
  return handleExpenseProposalPost(request, createExpenseProposal);
}

export async function GET(request: Request): Promise<Response> {
  return handleExpenseListGet(request, listExpenses);
}
