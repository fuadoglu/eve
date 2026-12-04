import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabasePublicConfig } from "../../lib/env/supabase-public.ts";
import { GuideError } from "./guide-error.ts";
import type { GuideInput, GuideLocaleInput, GuideLocale, GuidePublishInput } from "./guide-contract.ts";

type Client = {
  auth: { getUser(): Promise<{ data: { user: { id: string } | null }; error: { status?: number; name?: string } | null }> };
  schema(name: "api"): { rpc(name: string, args?: Record<string, unknown>): Promise<{ data: unknown; error: { code?: string } | null }> };
};

export async function createGuide(input: GuideInput, key: string): Promise<unknown> {
  return rpc(await getActiveClient(), "create_guide", { p_input: input, p_idempotency_key: key });
}

export async function listGuides(propertyId: string, cursor: string | null, limit: number): Promise<unknown> {
  return rpc(await getActiveClient(), "list_guides", { p_property_id: propertyId, p_cursor: cursor, p_limit: limit });
}

export async function getGuideLocale(guideId: string, locale: GuideLocale): Promise<unknown> {
  return rpc(await getActiveClient(), "get_guide_locale", { p_guide_id: guideId, p_locale: locale });
}

export async function saveGuideLocale(guideId: string, locale: GuideLocale, input: GuideLocaleInput, key: string): Promise<unknown> {
  return rpc(await getActiveClient(), "save_guide_locale", { p_guide_id: guideId, p_locale: locale, p_input: input, p_idempotency_key: key });
}

export async function publishGuideLocale(guideId: string, input: GuidePublishInput, key: string): Promise<unknown> {
  return rpc(await getActiveClient(), "publish_guide_locale", { p_guide_id: guideId, p_input: input, p_idempotency_key: key });
}

export async function listGuideDraftMedia(guideId: string): Promise<unknown> {
  return rpc(await getActiveClient(), "list_guide_draft_media", { p_guide_id: guideId });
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
  let result;
  try { result = await client.auth.getUser(); } catch { throw new GuideError("PROVIDER_UNAVAILABLE"); }
  if (result.error && result.error.name !== "AuthSessionMissingError" && ![401, 403].includes(result.error.status ?? 0)) {
    throw new GuideError("PROVIDER_UNAVAILABLE");
  }
  if (result.error || !result.data.user) throw new GuideError("UNAUTHENTICATED");
  if (await rpc(client, "is_my_session_active") !== true) throw new GuideError("UNAUTHENTICATED");
  return client;
}

async function rpc(client: Client, name: string, args?: Record<string, unknown>): Promise<unknown> {
  let result;
  try { result = await client.schema("api").rpc(name, args); } catch { throw new GuideError("PROVIDER_UNAVAILABLE"); }
  if (result.error) {
    const code = result.error.code;
    if (code === "28000") throw new GuideError("UNAUTHENTICATED");
    if (code === "42501") throw new GuideError("FORBIDDEN");
    if (code === "P0002") throw new GuideError("NOT_FOUND");
    if (["22023", "23514"].includes(code ?? "")) throw new GuideError("VALIDATION_ERROR");
    if (["23505", "40001"].includes(code ?? "")) throw new GuideError("CONFLICT");
    throw new GuideError("PROVIDER_UNAVAILABLE");
  }
  return result.data;
}
