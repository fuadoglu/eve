import { listExpensePropertyOptions } from "@/modules/finance/supabase-expense-proposal-api.ts";
import { ExpenseProposalError } from "@/modules/finance/expense-proposal-error.ts";

export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

export async function GET(): Promise<Response> {
  try {
    return Response.json({ properties: await listExpensePropertyOptions() }, { headers });
  } catch (cause) {
    if (cause instanceof ExpenseProposalError && cause.code === "UNAUTHENTICATED") {
      return Response.json({ error: "UNAUTHENTICATED" }, { status: 401, headers });
    }
    return Response.json({ error: "PROVIDER_UNAVAILABLE" }, { status: 503, headers });
  }
}
