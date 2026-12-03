import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getAppBaseUrl, getSupabasePublicConfig } from "@/lib/env/supabase-public.ts";
import { parseCreatedProperty, parsePropertyCreate } from "@/modules/properties/property-create-contract.ts";

export async function POST(request: Request): Promise<Response> {
  try {
    const app = new URL(getAppBaseUrl().url);
    if (request.headers.get("origin") !== app.origin || request.headers.get("host") !== app.host) {
      return failure(403, "FORBIDDEN", "Sorğu bu mənbədən qəbul edilmir.");
    }
    const key = request.headers.get("idempotency-key");
    if (!key || !/^[A-Za-z0-9_-]{16,128}$/.test(key) ||
        request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return failure(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil.");
    }
    let body: unknown;
    try { body = await request.json(); }
    catch { return failure(400, "VALIDATION_ERROR", "Sorğunun formatı düzgün deyil."); }
    const input = parsePropertyCreate(body);
    if (!input) return failure(422, "VALIDATION_ERROR", "Evin adını, ərazisini və tipini yoxlayın.");

    const { url, publishableKey } = getSupabasePublicConfig();
    const store = await cookies();
    const secure = process.env.NODE_ENV === "production";
    const cookieOptions = { path: "/", sameSite: "lax" as const, secure, httpOnly: true };
    const client = createServerClient(url, publishableKey, {
      auth: { flowType: "pkce", detectSessionInUrl: false, persistSession: true, autoRefreshToken: false },
      cookieOptions,
      cookies: {
        getAll: () => store.getAll(),
        setAll: (items) => {
          for (const { name, value, options } of items) store.set(name, value, { ...options, ...cookieOptions });
        },
      },
    });
    const auth = await client.auth.getUser();
    if (auth.error && auth.error.name !== "AuthSessionMissingError" &&
        ![401, 403].includes(auth.error.status ?? 0)) {
      return unavailable();
    }
    if (auth.error || !auth.data.user) return signInRequired();

    const result = await client.schema("api").rpc("create_property_idempotent", {
      p_name: input.name, p_area: input.area, p_property_type: input.property_type, p_idempotency_key: key,
    });
    if (result.error) {
      switch (result.error.code) {
        case "28000": return signInRequired();
        case "42501": return failure(403, "FORBIDDEN", "Ev yaratmağa icazə yoxdur.");
        case "23505": return failure(409, "CONFLICT", "Bu sorğu açarı artıq başqa məlumatla istifadə olunub.");
        case "P0002": return failure(404, "NOT_FOUND", "Əvvəlki sorğunun evi tapılmadı.");
        case "22023": return failure(422, "VALIDATION_ERROR", "Evin məlumatlarını yoxlayın.");
        default: return unavailable();
      }
    }
    const data = parseCreatedProperty(result.data);
    return data ? reply(201, { data, meta: { request_id: crypto.randomUUID() } }) : unavailable();
  } catch {
    return unavailable();
  }
}

function signInRequired() {
  return failure(401, "UNAUTHENTICATED", "Ev əlavə etmək üçün hesabınıza daxil olun.");
}

function unavailable() {
  return failure(503, "PROVIDER_UNAVAILABLE", "Evin saxlanması təsdiqlənmədi. Yenidən cəhd edin.");
}

function failure(status: number, code: string, message: string) {
  return reply(status, { error: { code, message, request_id: crypto.randomUUID() } });
}

function reply(status: number, body: unknown) {
  return Response.json(body, { status, headers: {
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
  } });
}
