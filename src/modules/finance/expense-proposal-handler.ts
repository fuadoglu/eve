import { isExpenseUuid, parseRecurringExpense, parseRecurringExpenseInput, parseRecurringExpensePatch, type RecurringExpenseInput, type RecurringExpensePatch } from "./expense-entry-contract.ts";
import { getAppBaseUrl } from "../../lib/env/supabase-public.ts";
import { parseExpenseProposal, parseExpenseProposalInput } from "./expense-proposal-contract.ts";
import { parseExpense, parseExpenseListQuery, parseExpensePage, type ExpenseListQuery } from "./expense-list-contract.ts";
import { ExpenseProposalError } from "./expense-proposal-error.ts";

export type CreateExpenseProposal = (input: unknown, key: string) => Promise<unknown>;

export async function handleExpenseListGet(
  request: Request, list: (query: ExpenseListQuery) => Promise<unknown>,
): Promise<Response> {
  const query = parseExpenseListQuery(new URL(request.url).searchParams);
  if (!query) return error(400, "VALIDATION_ERROR", "Ev və səhifə parametrlərini yoxlayın.");
  try {
    const data = parseExpensePage(await list(query), query);
    if (!data) throw new Error("invalid_expense_page");
    return json(200, { data, meta: { request_id: crypto.randomUUID() } });
  } catch (cause) {
    const code = cause instanceof ExpenseProposalError ? cause.code : "PROVIDER_UNAVAILABLE";
    if (code === "UNAUTHENTICATED") return error(401, code, "Xərclərə baxmaq üçün daxil olun.");
    if (code === "FORBIDDEN") return error(403, code, "Bu evin xərclərinə baxmağa icazəniz yoxdur.");
    return error(503, "PROVIDER_UNAVAILABLE", "Xərc siyahısı yüklənmədi.");
  }
}

export async function handleExpenseProposalPost(request: Request, create: CreateExpenseProposal): Promise<Response> {
  if (!sameOrigin(request)) return error(403, "FORBIDDEN", "Sorğu bu mənbədən qəbul edilmir.");
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
    return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil.");
  const key = request.headers.get("idempotency-key") ?? "";
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(key))
    return error(400, "VALIDATION_ERROR", "Təkrar sorğu açarı düzgün deyil.");
  let body: unknown;
  try { body = await request.json(); } catch { return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil."); }
  const input = parseExpenseProposalInput(body);
  if (!input) return error(422, "VALIDATION_ERROR", "Xərc təklifi və paylama məlumatlarını yoxlayın.");
  try {
    const result = parseExpenseProposal(await create(input, key));
    if (!result) throw new ExpenseProposalError("PROVIDER_UNAVAILABLE");
    return json(201, { data: result, meta: { request_id: crypto.randomUUID() } });
  } catch (cause) {
    const code = cause instanceof ExpenseProposalError ? cause.code : "PROVIDER_UNAVAILABLE";
    const status = code === "UNAUTHENTICATED" ? 401 : code === "FORBIDDEN" ? 403
      : code === "NOT_FOUND" ? 404 : code === "VALIDATION_ERROR" ? 422
        : code === "CONFLICT" ? 409 : 503;
    return error(status, code, status === 503 ? "Xərc xidməti hazırda əlçatan deyil." : "Xərc təklifi qəbul edilmədi.");
  }
}

export type ExpenseDecision = "approved" | "rejected";
type DecideExpense = (id: string, version: number, decision: ExpenseDecision, reason: string | null, key: string) => Promise<unknown>;

export async function handleExpenseDecisionPost(
  request: Request, id: string, decision: ExpenseDecision, decide: DecideExpense,
): Promise<Response> {
  try {
    if (!sameOrigin(request)) return error(403, "FORBIDDEN", "Sorğu bu mənbədən qəbul edilmir.");
    const key = request.headers.get("idempotency-key");
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
        !key || !/^[A-Za-z0-9_-]{16,128}$/.test(key) ||
        request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil.");
    }
    let body: unknown;
    try { body = await request.json(); }
    catch { return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return error(422, "VALIDATION_ERROR", "Qərar məlumatını yoxlayın.");
    }
    const fields = body as Record<string, unknown>;
    const version = fields.expected_version;
    const reason = typeof fields.reason === "string" ? fields.reason.trim() : "";
    if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1 ||
        Object.keys(fields).some((field) => field !== "expected_version" && (decision !== "rejected" || field !== "reason")) ||
        (decision === "rejected" && (reason.length === 0 || [...reason].length > 500))) {
      return error(422, "VALIDATION_ERROR", "Qərar məlumatını yoxlayın.");
    }
    const data = parseExpense(await decide(id, version, decision, decision === "rejected" ? reason : null, key));
    if (!data || data.id.toLowerCase() !== id.toLowerCase() || data.approval !== decision || data.version <= version) {
      throw new Error("invalid_expense_decision");
    }
    return json(200, { data, meta: { request_id: crypto.randomUUID() } });
  } catch (cause) {
    const code = cause instanceof ExpenseProposalError ? cause.code : "PROVIDER_UNAVAILABLE";
    if (code === "UNAUTHENTICATED") return error(401, code, "Davam etmək üçün daxil olun.");
    if (code === "FORBIDDEN") return error(403, code, "Bu xərc üzrə qərar vermək icazəniz yoxdur.");
    if (code === "CONFLICT") return error(409, code, "Xərc dəyişib. Siyahını yeniləyin və yenidən yoxlayın.");
    if (code === "VALIDATION_ERROR") return error(422, code, "Qərar məlumatını yoxlayın.");
    return error(503, "PROVIDER_UNAVAILABLE", "Xərc üzrə qərar təsdiqlənmədi.");
  }
}

type RecordExpensePayment = (
  id: string, version: number, amount: number, occurredOn: string, note: string | null, key: string,
) => Promise<unknown>;

export async function handleExpensePaymentPost(request: Request, id: string, record: RecordExpensePayment): Promise<Response> {
  try {
    if (!sameOrigin(request)) return error(403, "FORBIDDEN", "Sorğu bu mənbədən qəbul edilmir.");
    const key = request.headers.get("idempotency-key");
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
        !key || !/^[A-Za-z0-9_-]{16,128}$/.test(key) ||
        request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil.");
    }
    let body: unknown;
    try { body = await request.json(); }
    catch { return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return error(422, "VALIDATION_ERROR", "Ödəniş məlumatını yoxlayın.");
    }
    const fields = body as Record<string, unknown>;
    const { expected_version: version, amount_minor: amount, occurred_on: date, note } = fields;
    if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1 ||
        typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 1 ||
        typeof date !== "string" || !validPaymentDate(date) ||
        ("note" in fields && (typeof note !== "string" || [...note].length > 2000)) ||
        Object.keys(fields).some((field) => !["expected_version", "amount_minor", "occurred_on", "note"].includes(field))) {
      return error(422, "VALIDATION_ERROR", "Ödəniş məlumatını yoxlayın.");
    }
    const data = parseExpense(await record(id, version, amount, date, typeof note === "string" ? note.trim() || null : null, key));
    if (!data || data.id.toLowerCase() !== id.toLowerCase() || data.version <= version ||
        data.approval !== "approved" || data.paid_minor < amount) throw new Error("invalid_expense_payment");
    return json(201, { data, meta: { request_id: crypto.randomUUID() } });
  } catch (cause) {
    const code = cause instanceof ExpenseProposalError ? cause.code : "PROVIDER_UNAVAILABLE";
    if (code === "UNAUTHENTICATED") return error(401, code, "Davam etmək üçün daxil olun.");
    if (code === "FORBIDDEN") return error(403, code, "Bu xərc üzrə ödəniş qeydi aparmaq icazəniz yoxdur.");
    if (code === "CONFLICT") return error(409, code, "Xərc dəyişib. Siyahını yeniləyin və qalığı yoxlayın.");
    if (code === "VALIDATION_ERROR") return error(422, code, "Ödəniş məbləğini, qalığı və tarixi yoxlayın.");
    return error(503, "PROVIDER_UNAVAILABLE", "Ödəniş qeydi təsdiqlənmədi.");
  }
}

function validPaymentDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith("0000")) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date;
}

export async function handleRecurringExpensePost(
  request: Request, create: (input: RecurringExpenseInput, key: string) => Promise<unknown>,
): Promise<Response> {
  try {
    if (!sameOrigin(request)) return error(403, "FORBIDDEN", "Sorğu bu mənbədən qəbul edilmir.");
    const key = request.headers.get("idempotency-key");
    if (!key || !/^[A-Za-z0-9_-]{16,128}$/.test(key) ||
        request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil.");
    }
    let body: unknown;
    try { body = await request.json(); }
    catch { return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil."); }
    const input = parseRecurringExpenseInput(body);
    if (!input) return error(422, "VALIDATION_ERROR", "Aylıq xərc məlumatlarını yoxlayın.");
    const data = parseRecurringExpense(await create(input, key));
    if (!data || data.property_id !== input.property_id || data.title !== input.title ||
        data.category !== input.category || data.day_of_month !== input.day_of_month ||
        data.fixed_minor !== input.fixed_minor || !data.enabled) throw new Error("invalid_recurring_expense_ack");
    return json(201, { data, meta: { request_id: crypto.randomUUID() } });
  } catch (cause) {
    const code = cause instanceof ExpenseProposalError ? cause.code : "PROVIDER_UNAVAILABLE";
    if (code === "UNAUTHENTICATED") return error(401, code, "Davam etmək üçün daxil olun.");
    if (code === "FORBIDDEN") return error(403, code, "Bu ev üçün aylıq xərc yaratmaq icazəniz yoxdur.");
    if (code === "CONFLICT") return error(409, code, "Bu açar fərqli aylıq xərc sorğusunda istifadə olunub.");
    if (code === "VALIDATION_ERROR") return error(422, code, "Aylıq xərc məlumatlarını yoxlayın.");
    return error(503, "PROVIDER_UNAVAILABLE", "Aylıq xərcin saxlanması təsdiqlənmədi.");
  }
}

export async function handleRecurringExpensePatch(
  request: Request, id: string, update: (id: string, input: RecurringExpensePatch, key: string) => Promise<unknown>,
): Promise<Response> {
  try {
    if (!sameOrigin(request)) return error(403, "FORBIDDEN", "Sorğu bu mənbədən qəbul edilmir.");
    const key = request.headers.get("idempotency-key");
    if (!isExpenseUuid(id) || !key || !/^[A-Za-z0-9_-]{16,128}$/.test(key) ||
        request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil.");
    }
    let body: unknown;
    try { body = await request.json(); }
    catch { return error(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil."); }
    const patch = parseRecurringExpensePatch(body);
    if (!patch) return error(422, "VALIDATION_ERROR", "Aylıq xərc məlumatlarını yoxlayın.");
    const data = parseRecurringExpense(await update(id, patch, key));
    if (!data || data.id !== id.toLowerCase() || data.version <= patch.expected_version) {
      throw new Error("invalid_recurring_expense_ack");
    }
    return json(200, { data, meta: { request_id: crypto.randomUUID() } });
  } catch (cause) {
    const code = cause instanceof ExpenseProposalError ? cause.code : "PROVIDER_UNAVAILABLE";
    if (code === "UNAUTHENTICATED") return error(401, code, "Davam etmək üçün daxil olun.");
    if (code === "FORBIDDEN") return error(403, code, "Bu aylıq xərci dəyişmək icazəniz yoxdur.");
    if (code === "CONFLICT") return error(409, code, "Plan dəyişib. Siyahını yeniləyin.");
    if (code === "VALIDATION_ERROR") return error(422, code, "Aylıq xərc məlumatlarını yoxlayın.");
    return error(503, "PROVIDER_UNAVAILABLE", "Aylıq xərcin saxlanması təsdiqlənmədi.");
  }
}

export async function handleRecurringExpenseList(
  request: Request, list: (propertyId: string, afterId: string | null) => Promise<unknown>,
): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const property = params.get("property_id");
  const after = params.get("after");
  if (!isExpenseUuid(property) || (after !== null && !isExpenseUuid(after)) ||
      [...params.keys()].some((key) => (key !== "property_id" && key !== "after") || params.getAll(key).length !== 1)) {
    return error(400, "VALIDATION_ERROR", "Ev və səhifə məlumatını yoxlayın.");
  }
  try {
    const rows = await list(property, after);
    if (!Array.isArray(rows) || rows.length > 31) throw new Error("invalid_recurring_page");
    const items = [];
    let previous = after?.toLowerCase() ?? "";
    for (const row of rows) {
      const plan = parseRecurringExpense(row);
      if (!plan || plan.property_id !== property.toLowerCase() || plan.id <= previous) throw new Error("invalid_recurring_page");
      items.push(plan);
      previous = plan.id;
    }
    return json(200, { items: items.slice(0, 30), after: items.length === 31 ? items[29].id : null });
  } catch (cause) {
    const code = cause instanceof ExpenseProposalError ? cause.code : "PROVIDER_UNAVAILABLE";
    if (code === "UNAUTHENTICATED") return error(401, code, "Davam etmək üçün daxil olun.");
    if (code === "FORBIDDEN") return error(403, code, "Bu ev üzrə planları oxumaq icazəniz yoxdur.");
    return error(503, "PROVIDER_UNAVAILABLE", "Aylıq xərc planları yüklənmədi.");
  }
}

function sameOrigin(request: Request): boolean {
  const app = new URL(getAppBaseUrl().url);
  const host = request.headers.get("host");
  if (!host || host !== app.host || request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (origin) { try { return new URL(origin).origin === app.origin; } catch { return false; } }
  if (request.headers.get("x-eve-same-origin") === "1" || request.headers.get("sec-fetch-site") === "same-origin") return true;
  const referer = request.headers.get("referer");
  try { return referer !== null && new URL(referer).origin === app.origin; } catch { return false; }
}
function error(status: number, code: string, message: string): Response {
  return json(status, { error: { code, message, request_id: crypto.randomUUID() } });
}
function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow",
  } });
}
