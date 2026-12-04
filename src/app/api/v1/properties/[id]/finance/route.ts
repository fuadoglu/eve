import { isFinancePropertyId, parseFinancePeriod, parseFinanceSummary } from "@/modules/finance/finance-summary-contract";
import { createRequestScopedSupabaseClient } from "@/modules/identity/supabase-auth-provider";
import { SessionRateLimitError, SessionUnauthorizedError } from "@/modules/identity/session-contract";
import { requireActiveSession } from "@/modules/identity/session-handlers";
import { createSessionProvider, type SessionProviderClient } from "@/modules/identity/session-provider";

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const query = new URL(request.url).searchParams;
  if (!isFinancePropertyId(id) || [...query.keys()].some((name) => name !== "from" && name !== "to") ||
      query.getAll("from").length !== 1 || query.getAll("to").length !== 1) return error(400);
  const period = parseFinancePeriod(query.get("from"), query.get("to"));
  if (!period) return error(422);
  try {
    const client = await createRequestScopedSupabaseClient();
    await requireActiveSession(createSessionProvider(client as unknown as SessionProviderClient));
    const { data, error: rpcError } = await client.schema("api").rpc("get_property_finance_summary", {
      p_property_id: id.toLowerCase(), p_from: period.from, p_to: period.to,
    });
    if (rpcError) {
      if (rpcError.code === "28000") return error(401);
      if (rpcError.code === "42501") return error(403);
      if (rpcError.code === "P0002") return error(404);
      if (["22023", "22007", "22008"].includes(rpcError.code)) return error(422);
      return error(503);
    }
    const summary = parseFinanceSummary(data, id, period);
    if (!summary) return error(503);
    return Response.json({ data: summary, meta: { request_id: crypto.randomUUID() } }, { headers });
  } catch (cause) {
    return error(cause instanceof SessionUnauthorizedError ? 401 : cause instanceof SessionRateLimitError ? 429 : 503);
  }
}

function error(status: 400 | 401 | 403 | 404 | 422 | 429 | 503): Response {
  const [code, message] = {
    400: ["VALIDATION_ERROR", "Ev və tarix parametrlərini yoxlayın."],
    401: ["UNAUTHENTICATED", "Hesabat üçün hesabınıza daxil olun."],
    403: ["FORBIDDEN", "Bu evin maliyyə hesabatına giriş icazəniz yoxdur."],
    404: ["NOT_FOUND", "Ev tapılmadı və ya giriş icazəniz yoxdur."],
    422: ["VALIDATION_ERROR", "Bitmə tarixi başlanğıcdan sonra olmalıdır."],
    429: ["RATE_LIMITED", "Bir az gözləyib yenidən yoxlayın."],
    503: ["PROVIDER_UNAVAILABLE", "Hesabatı hesablamaq mümkün olmadı. Yenidən yoxlayın."],
  }[status];
  return Response.json({ error: { code, message, request_id: crypto.randomUUID() } }, { status, headers });
}
