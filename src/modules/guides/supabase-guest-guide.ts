import "server-only";

import { createClient } from "@supabase/supabase-js";
import { getAppBaseUrl, getSupabasePublicConfig } from "@/lib/env/supabase-public";
import { getSupabaseSecretKey } from "@/lib/env/supabase-server";
import { createMediaProxyUrl } from "@/modules/media/media-proxy-contract";
import { getMediaSigningSecret } from "@/modules/media/supabase-media-access";
import { readScopedLinkSession } from "@/modules/media/scoped-link-session";
import { isGuideLocale } from "./guide-contract";
import { parseGuestGuide, type RenderedGuestBlock } from "./guest-guide-contract";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};

export async function readGuestGuide(request: Request, token?: string): Promise<Response> {
  try {
    const signingSecret = getMediaSigningSecret();
    const tokenHash = readScopedLinkSession(request, signingSecret, token);
    if (!tokenHash) return failure(404);
    const query = new URL(request.url).searchParams;
    const locale = query.get("locale");
    if (query.size > 1 || (query.size === 1 && !isGuideLocale(locale))) return failure(422);
    const { url } = getSupabasePublicConfig();
    const client = createClient(url, getSupabaseSecretKey(), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const result = await client.schema("api").rpc("read_guest_guide_for_server", { p_link_token_hash: tokenHash, p_locale: locale });
    if (result.error) {
      if (result.error.code === "P4100") return failure(410);
      return failure(["P0002", "42501"].includes(result.error.code) ? 404 : 503);
    }
    if (result.data === null) return failure(404);
    const guest = parseGuestGuide(result.data);
    if (!guest) return failure(503);
    if (Date.parse(guest.expires_at) <= Date.now()) return failure(410);

    const grants = new Map<string, Promise<{ url: string }>>();
    const guides = await Promise.all(guest.guides.map(async ({ title, locale, blocks }) => ({
      title,
      locale,
      blocks: await Promise.all(blocks.map(async (block): Promise<RenderedGuestBlock> => {
        if (!("media_id" in block)) return block;
        const { media_id, ...fields } = block;
        let grant = grants.get(media_id);
        if (!grant) {
          grant = createMediaProxyUrl({
            baseUrl: getAppBaseUrl().url, mediaId: media_id, signingSecret, scopeHash: tokenHash,
            linkExpiresAt: guest.expires_at,
          });
          grants.set(media_id, grant);
        }
        return { ...fields, media: { id: media_id, kind: block.kind, url: (await grant).url } };
      })),
    })));
    return Response.json({ data: { ...guest, guides }, meta: { request_id: crypto.randomUUID() } }, { headers: privateHeaders });
  } catch {
    return failure(503);
  }
}

function failure(status: 404 | 410 | 422 | 503): Response {
  const [code, message] = {
    404: ["NOT_FOUND", "Qonaq keçidi tapılmadı."],
    410: ["LINK_EXPIRED", "Qonaq keçidi artıq aktiv deyil."],
    422: ["VALIDATION_ERROR", "Məzmun dilini yoxlayın."],
    503: ["PROVIDER_UNAVAILABLE", "Təlimat hazırda əlçatan deyil."],
  }[status];
  return Response.json({ error: { code, message, request_id: crypto.randomUUID() } }, { status, headers: privateHeaders });
}
