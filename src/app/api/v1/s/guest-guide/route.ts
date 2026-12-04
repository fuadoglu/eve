import { readGuestGuide } from "@/modules/guides/supabase-guest-guide";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return readGuestGuide(request);
}
