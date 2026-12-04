import { createHash } from "node:crypto";
import type { PublicGuide, PublicGuideIndex, RenderedPublicGuideBlock } from "@/modules/guides/public-guide-read";
import type { GuideLocale } from "@/modules/guides/guide-contract";

const WORDS: Record<GuideLocale, { languages: string; steps: string; guides: string; image: string; openVideo: string; video: string }> = {
  az: { languages: "Təlimat dili", steps: "Təlimat", guides: "Təlimatlar", image: "şəkil", openVideo: "Videonu aç", video: "Video" },
  ru: { languages: "Язык инструкции", steps: "Инструкция", guides: "Инструкции", image: "фото", openVideo: "Открыть видео", video: "Видео" },
  en: { languages: "Guide language", steps: "Guide", guides: "Guides", image: "image", openVideo: "Open video", video: "Video" },
};

const STYLE = `
  :root{color-scheme:light;font:16px/1.6 system-ui,sans-serif;background:#f8fafc;color:#0f172a}
  *,*::before,*::after{box-sizing:border-box}
  body{margin:0}
  header,main{width:min(100% - 2rem,52rem);margin-inline:auto}
  header{padding-block:1rem;display:flex;align-items:center;justify-content:space-between;gap:1rem}
  header strong{color:#0f766e;font-size:1.4rem;letter-spacing:-.04em}
  nav{display:flex;gap:.5rem;flex-wrap:wrap}
  a{color:#115e59}
  a:focus-visible{outline:3px solid #0f766e;outline-offset:3px}
  nav a,.action{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:.4rem .75rem;border-radius:.5rem}
  nav a[aria-current]{background:#ccfbf1;text-decoration:none;font-weight:700}
  main{padding-block:1.5rem 3rem;overflow-wrap:anywhere}
  h1{font-size:clamp(2rem,6vw,3rem);line-height:1.15;letter-spacing:-.035em;margin:0 0 1.5rem}
  ol{padding:0;list-style:none;counter-reset:steps;display:grid;gap:1rem}
  ol>li{counter-increment:steps;position:relative;padding:1rem 1rem 1rem 4rem;background:white;border:1px solid #cbd5e1;border-radius:.75rem}
  ol>li::before{content:counter(steps);position:absolute;left:1rem;top:1rem;display:grid;place-items:center;width:2rem;height:2rem;border-radius:50%;background:#ccfbf1;color:#115e59;font-weight:700}
  p{white-space:pre-wrap;margin:.35rem 0}
  img{display:block;max-width:100%;max-height:32rem;object-fit:contain;margin:.75rem 0;border-radius:.5rem;background:#e2e8f0}
  .warning{padding:.75rem;border-left:4px solid #d97706;background:#fffbeb;border-radius:.25rem}
  .caption{color:#475569}
  ul.guides{padding:0;list-style:none;display:grid;gap:.75rem}
  ul.guides a{display:block;padding:1rem;background:white;border:1px solid #cbd5e1;border-radius:.75rem;text-decoration:none}
  ul.guides a:hover{text-decoration:underline}
`;
const hash = createHash("sha256").update(STYLE).digest("base64");
export const PUBLIC_GUIDE_DOCUMENT_CSP = [
  "default-src 'none'", "img-src 'self'", `style-src 'sha256-${hash}'`,
  "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
].join("; ");

export function renderPublicGuide(guide: PublicGuide): string {
  const words = WORDS[guide.locale];
  const localeNav = guide.supported_locales.length > 1
    ? `<nav aria-label="${escapeHtml(words.languages)}">${guide.supported_locales.map((locale) =>
      `<a href="?locale=${locale}" lang="${locale}" hreflang="${locale}"${locale === guide.locale ? ' aria-current="page"' : ""}>${escapeHtml(localeName(locale, guide.locale))}</a>`,
    ).join("")}</nav>` : "";
  return document(guide.locale, guide.title, `<header><strong>Eve</strong>${localeNav}</header>
    <main><h1>${escapeHtml(guide.title)}</h1><ol aria-label="${escapeHtml(words.steps)}">${guide.blocks.map((block) => renderBlock(block, words)).join("")}</ol></main>`);
}

export function renderPublicGuideIndex(index: PublicGuideIndex, locale: GuideLocale): string {
  const words = WORDS[locale];
  return document(locale, index.property_label, `<header><strong>Eve</strong></header><main>
    <h1>${escapeHtml(index.property_label)} · ${escapeHtml(words.guides)}</h1>
    <ul class="guides">${index.guides.map((guide) => `<li><a href="/g/${encodeURIComponent(guide.slug)}?locale=${guide.locale}" lang="${guide.locale}">${escapeHtml(guide.title)}</a></li>`).join("")}</ul>
  </main>`);
}

export function renderPublicGuideStatus(locale: GuideLocale, title: string, message: string): string {
  return document(locale, title, `<main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main>`);
}

function renderBlock(block: RenderedPublicGuideBlock, words: (typeof WORDS)[GuideLocale]): string {
  if (block.kind === "image") {
    return `<li><figure><img src="${escapeHtml(new URL(block.media.url).pathname + new URL(block.media.url).search)}" alt="${escapeHtml(block.alt)}" loading="lazy" decoding="async">${block.caption ? `<figcaption class="caption">${escapeHtml(block.caption)}</figcaption>` : ""}</figure></li>`;
  }
  if (block.kind === "video") {
    const media = "media" in block
      ? `<a class="action" href="${escapeHtml(new URL(block.media.url).pathname + new URL(block.media.url).search)}">${escapeHtml(words.openVideo)}</a>`
      : `<a class="action" href="${escapeHtml(block.allowed_external_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(words.openVideo)}</a>`;
    return `<li><p>${escapeHtml(words.video)}</p>${block.caption ? `<p class="caption">${escapeHtml(block.caption)}</p>` : ""}${media}</li>`;
  }
  if (block.kind === "warning") return `<li><p class="warning">${escapeHtml(block.text)}</p></li>`;
  return `<li><p>${escapeHtml(block.text)}</p></li>`;
}

function document(locale: GuideLocale, title: string, body: string): string {
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex, nofollow, noarchive">
    <title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`;
}

function localeName(locale: GuideLocale, uiLocale: GuideLocale): string {
  const names: Record<GuideLocale, Record<GuideLocale, string>> = {
    az: { az: "Azərbaycan dili", ru: "Русский", en: "English" },
    ru: { az: "Азербайджанский", ru: "Русский", en: "Английский" },
    en: { az: "Azerbaijani", ru: "Russian", en: "English" },
  };
  return names[uiLocale][locale];
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  } as Record<string, string>)[character]);
}
