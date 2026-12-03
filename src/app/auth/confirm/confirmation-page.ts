import { randomBytes } from "node:crypto";
import {
  EMAIL_CONFIRM_RETRY_MAX_SECONDS,
  EMAIL_LINK_RESEND_SECONDS,
  escapeHtmlAttribute,
} from "../../../modules/identity/auth-contract.ts";

export type ConfirmationCredential = { kind: "token_hash" | "code"; value: string };

export function renderConfirmationLanding(credential: ConfirmationCredential | null): Response {
  const nonce = randomBytes(18).toString("base64");
  const escapedCredential = escapeHtmlAttribute(credential?.value ?? "");
  const credentialKind = credential?.kind ?? "";
  const buttonDisabled = credential ? "" : " disabled";
  const initialStatus = credential ? "Daxil olmaq üçün düyməni seçin." : "Bu keçid artıq aktiv deyil.";
  const html = `<!doctype html>
<html lang="az"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Eve — keçidi təsdiqlə</title>
<style nonce="${nonce}">body{margin:0;background:#f8fafc;color:#0f172a;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif}main{max-width:28rem;margin:12vh auto;padding:1.5rem}section{background:white;border:1px solid #cbd5e1;border-radius:12px;padding:2rem}h1{font-size:1.6rem;line-height:1.2}p{color:#475569}button,a{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:.75rem 1rem;border:0;border-radius:12px;background:#0f766e;color:white;font:inherit;font-weight:700;text-decoration:none}a[hidden]{display:none}button:focus-visible,a:focus-visible{outline:3px solid #0f766e;outline-offset:3px}button:disabled{opacity:.6}</style>
</head><body><main><section><p><strong>eve</strong></p><h1>Email keçidini təsdiqlə</h1><p>Keçid təsdiqlənməyib. Davam etmək üçün aşağıdakı düyməni özünüz seçin.</p>
<form id="confirm-form"><input id="credential-kind" type="hidden" value="${credentialKind}"><input id="credential-value" type="hidden" value="${escapedCredential}"><button id="confirm-button" type="submit"${buttonDisabled}>Eve-yə daxil ol</button></form>
<p><a id="new-link" href="/login"${credential ? " hidden" : ""}>Yeni giriş keçidi istə</a></p>
<p id="confirm-status" role="status" aria-live="polite">${initialStatus}</p><noscript><p>Keçidi təsdiqləmək üçün JavaScript-i aktiv edin, sonra giriş keçidini yenidən açın.</p></noscript></section></main>
<script nonce="${nonce}">
(() => {
  const form = document.getElementById("confirm-form");
  const kindField = document.getElementById("credential-kind");
  const credentialField = document.getElementById("credential-value");
  const button = document.getElementById("confirm-button");
  const status = document.getElementById("confirm-status");
  const newLink = document.getElementById("new-link");
  const credentialKind = kindField.value;
  let credential = credentialField.value;
  kindField.value = "";
  credentialField.value = "";
  if (!credential) newLink.hidden = false;
  history.replaceState(null, "", "/auth/confirm");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!credential || button.disabled) return;
    button.disabled = true;
    status.textContent = "Keçid yoxlanır…";
    try {
      const response = await fetch("/api/v1/auth/confirm", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify(credentialKind === "token_hash"
          ? { token_hash: credential, verification_type: "email", redirect_path: "/today" }
          : { code: credential, redirect_path: "/today" })
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 429) {
          const retryAfter = Number(response.headers.get("Retry-After"));
          const waitSeconds = Number.isSafeInteger(retryAfter) && retryAfter > 0 ? retryAfter : ${EMAIL_LINK_RESEND_SECONDS};
          if (waitSeconds <= ${EMAIL_CONFIRM_RETRY_MAX_SECONDS}) {
            status.textContent = "Giriş xidməti məhdudiyyət qoydu. " + waitSeconds + " saniyə gözləyib yenidən cəhd edin.";
            window.setTimeout(() => {
              status.textContent = "Yenidən cəhd edə bilərsiniz.";
              button.disabled = false;
            }, waitSeconds * 1000);
          } else {
            credential = "";
            status.textContent = "Çox sorğu göndərilib. " + waitSeconds + " saniyə sonra yeni giriş keçidi istəyin.";
            window.setTimeout(() => { newLink.hidden = false; }, waitSeconds * 1000);
          }
          return;
        }
        credential = "";
        newLink.hidden = false;
        status.textContent = response.status === 410 && credentialKind === "code"
          ? "Keçidi sorğunu başladığınız brauzerdə açın. Giriş linkini yenidən istəyin."
          : response.status === 410 ? "Bu keçid artıq aktiv deyil." : "Keçid təsdiqlənmədi. Yenidən giriş keçidi istəyin.";
        button.disabled = true;
        return;
      }
      credential = "";
      window.location.replace("/today");
    } catch {
      status.textContent = "Bağlantı alınmadı. Yenidən cəhd edin.";
      button.disabled = false;
    }
  });
})();
</script></body></html>`;
  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
