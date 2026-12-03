import { renderConfirmationLanding } from "./confirmation-page.ts";
import { parseConfirmEmailInput } from "../../../modules/identity/auth-contract.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const tokenHash = url.searchParams.get("token_hash");
  const code = url.searchParams.get("code");
  const type = url.searchParams.get("type");
  if (
    url.searchParams.getAll("token_hash").length > 1
    || url.searchParams.getAll("code").length > 1
    || url.searchParams.getAll("type").length > 1
    || (type !== null && type !== "email")
    || (url.searchParams.has("token_hash") && url.searchParams.has("code"))
  ) {
    return renderConfirmationLanding(null);
  }
  if (tokenHash && parseConfirmEmailInput({ token_hash: tokenHash, verification_type: "email" })) {
    return renderConfirmationLanding({ kind: "token_hash", value: tokenHash });
  }
  if (code && parseConfirmEmailInput({ code })) return renderConfirmationLanding({ kind: "code", value: code });
  return renderConfirmationLanding(null);
}
