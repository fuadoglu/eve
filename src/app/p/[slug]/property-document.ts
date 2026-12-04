import { createHash } from "node:crypto";
import type { PublishedProperty } from "../../../modules/publishing/published-property.ts";

const WORDS = {
  az: {
    languages: "Məzmun dili", gallery: "Foto qalereyası", details: "Ev haqqında",
    room: "Otaq", bed: "Yataq", guests: "Maksimum qonaq", checkIn: "Giriş", checkOut: "Çıxış",
    price: "Gecəlik qiymət", amenities: "İmkanlar", rules: "Ev qaydaları", location: "Təxmini mövqe",
    languageName: "Azərbaycan dili",
  },
  ru: {
    languages: "Язык страницы", gallery: "Фотографии", details: "О жилье",
    room: "Комнаты", bed: "Спальные места", guests: "Максимум гостей", checkIn: "Заезд", checkOut: "Выезд",
    price: "Цена за ночь", amenities: "Удобства", rules: "Правила дома", location: "Примерное расположение",
    languageName: "Русский",
  },
  en: {
    languages: "Page language", gallery: "Photos", details: "About the property",
    room: "Rooms", bed: "Beds", guests: "Maximum guests", checkIn: "Check-in", checkOut: "Check-out",
    price: "Nightly price", amenities: "Amenities", rules: "House rules", location: "Approximate location",
    languageName: "English",
  },
};

const STYLE = `
  :root{color-scheme:light;font:16px/1.55 system-ui,sans-serif;background:#f8fafc;color:#0f172a}
  *,*::before,*::after{box-sizing:border-box}
  body{margin:0}
  header,main{width:min(100% - 2rem,54rem);margin-inline:auto}
  header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem 1.5rem;padding-block:.75rem}
  header strong{color:#0f766e;font-size:1.5rem;letter-spacing:-.04em}
  nav{display:flex;flex-wrap:wrap;gap:.5rem}
  nav a{display:grid;place-items:center;min-height:44px;padding-inline:.75rem;border-radius:.5rem;color:#115e59}
  nav a[aria-current]{background:#ccfbf1;text-decoration:none;font-weight:700}
  a:focus-visible{outline:3px solid #0f766e;outline-offset:3px}
  main{padding-block:1.25rem 3rem;overflow-wrap:anywhere}
  h1,h2,p{margin:0 0 .75rem}
  h1{font-size:clamp(2rem,6vw,3rem);line-height:1.15;letter-spacing:-.035em}
  h2{font-size:1.25rem}
  .area{color:#475569}
  .summary,.details{border-block-start:1px solid #cbd5e1;padding-block:1.25rem;margin-block:1.25rem}
  .description{white-space:pre-wrap;max-width:68ch}
  .gallery{padding:0;margin:1.25rem 0;list-style:none;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:.75rem}
  .gallery li:first-child{grid-column:1/-1}
  .gallery img{display:block;width:100%;aspect-ratio:4/3;object-fit:contain;background:#e2e8f0;border-radius:.75rem}
  .gallery li:first-child img{max-height:32rem;aspect-ratio:16/10}
  dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr));gap:.75rem;margin:0}
  dl div{padding:.625rem .75rem;background:#fff;border:1px solid #cbd5e1;border-radius:.5rem}
  dt{color:#475569}
  dd{font-weight:650;margin:0}
  ul{padding-inline-start:1.25rem}
`;

const styleHash = createHash("sha256").update(STYLE).digest("base64");
export const PUBLIC_DOCUMENT_CSP = [
  "default-src 'none'", "img-src 'self'", `style-src 'sha256-${styleHash}'`,
  "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
].join("; ");

export function renderPublishedProperty(property: PublishedProperty): string {
  const { locale, supported_locales } = property;
  const copy = WORDS[locale];

  const languageLinks = supported_locales.length > 1
    ? `<nav aria-label="${escapeHtml(copy.languages)}">${supported_locales.map((lang) =>
      `<a href="?locale=${lang}" lang="${lang}" hreflang="${lang}"${lang === locale ? ' aria-current="page"' : ""}>${escapeHtml(WORDS[lang].languageName)}</a>`,
    ).join("")}</nav>`
    : "";

  const photos = property.media.length > 0
    ? `<ul class="gallery" aria-label="${escapeHtml(copy.gallery)}">${property.media.map((photo, index) =>
      `<li><img src="${escapeHtml(new URL(photo.url).pathname)}" alt="${escapeHtml(photo.alt)}"${index === 0 ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async"></li>`,
    ).join("")}</ul>`
    : "";

  const displayPrice = property.nightly_minor !== null && property.nightly_minor !== undefined && property.currency
    ? formatPrice(property.nightly_minor, property.currency, locale)
    : undefined;
  const fields: [string, string | number | undefined][] = [
    [copy.room, property.room_count], [copy.bed, property.bed_count], [copy.guests, property.max_guests],
    [copy.checkIn, property.default_check_in], [copy.checkOut, property.default_check_out], [copy.price, displayPrice],
  ];
  const detailItems = fields.map(([label, value]) => value === undefined
    ? "" : `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(String(value))}</dd></div>`).join("");
  const location = property.map
    ? `<section><h2>${escapeHtml(copy.location)}</h2>
        ${property.map.address_label ? `<p>${escapeHtml(property.map.address_label)}</p>` : ""}
        <p>${property.map.latitude.toFixed(2)}, ${property.map.longitude.toFixed(2)}</p></section>`
    : "";
  const details = property.description || detailItems
    ? `<section class="summary"><h2>${escapeHtml(copy.details)}</h2>
        ${property.description ? `<p class="description">${escapeHtml(property.description)}</p>` : ""}
        ${detailItems ? `<dl>${detailItems}</dl>` : ""}</section>`
    : "";

  const cover = property.media[0];
  const shortDescription = Array.from(property.description.replace(/\s+/gu, " ").trim()).slice(0, 160).join("");
  const sharing = [
    ["og:title", property.title], ["og:description", shortDescription], ["og:image", cover?.url],
  ].flatMap(([name, value]) => value ? [`<meta property="${name}" content="${escapeHtml(value)}">`] : []).join("");
  return document(locale, property.title,
    `<header><strong>Eve</strong>${languageLinks}</header>
    <main>
      <h1>${escapeHtml(property.title)}</h1>
      ${property.area_label ? `<p class="area">${escapeHtml(property.area_label)}</p>` : ""}
      ${photos}${details}
      ${textList(copy.amenities, property.amenities)}
      ${textList(copy.rules, property.rules)}
      ${location}
    </main>`, sharing);
}

export function renderPublicStatus(title: string, message: string): string {
  return document("az", title, `<main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main>`);
}

function formatPrice(minor: number, currency: string, locale: string): string {
  const amount = BigInt(minor);
  const units = BigInt(100);
  const fraction = String(amount % units).padStart(2, "0");
  return new Intl.NumberFormat(locale, { style: "currency", currency })
    .formatToParts(amount / units)
    .map((part) => part.type === "fraction" ? fraction : part.value)
    .join("");
}

function textList(title: string, items: string[]): string {
  if (!items.length) return "";
  return `<section class="details"><h2>${escapeHtml(title)}</h2><ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></section>`;
}

function document(locale: string, title: string, body: string, sharing = ""): string {
  return `<!doctype html>
<html lang="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow, noarchive">
  <title>${escapeHtml(title)}</title>
  ${sharing}
  <style>${STYLE}</style>
</head>
<body>${body}</body>
</html>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  } as Record<string, string>)[character]);
}
