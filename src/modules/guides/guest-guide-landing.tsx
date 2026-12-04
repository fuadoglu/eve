"use client";

import { useEffect, useState } from "react";
import type { GuideLocale } from "./guide-contract";
import type { RenderedGuestGuide } from "./guest-guide-contract";

const languages: Record<GuideLocale, string> = { az: "Azərbaycanca", ru: "Русский", en: "English" };

export function GuestGuideLanding({ token }: { token: string }) {
  const [guide, setGuide] = useState<RenderedGuestGuide | null>(null);
  const [locale, setLocale] = useState<GuideLocale | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [issue, setIssue] = useState<number | null>(null);

  useEffect(() => {
    let request: AbortController | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      request?.abort();
      clearTimeout(expiry);
      const controller = new AbortController();
      request = controller;
      const query = locale === null ? "" : `?locale=${locale}`;
      try {
        const response = await fetch(`/api/v1/s/${encodeURIComponent(token)}/guest-guide${query}`, {
          cache: "no-store", signal: controller.signal,
        });
        const result = response.ok ? (await response.json()).data as RenderedGuestGuide : null;
        if (controller.signal.aborted) return;
        setGuide(result);
        setIssue(response.ok ? null : response.status);
        if (result) expiry = setTimeout(() => {
          setGuide(null);
          setIssue(410);
        }, Math.min(2_147_483_647, Math.max(0, Date.parse(result.expires_at) - Date.now())));
      } catch {
        if (!controller.signal.aborted) {
          setGuide(null);
          setIssue(503);
        }
      }
    }
    void load();
    window.addEventListener("focus", load);
    return () => {
      request?.abort();
      clearTimeout(expiry);
      window.removeEventListener("focus", load);
    };
  }, [token, locale, attempt]);

  if (issue !== null) return <>
    <p role="alert">{issue === 404 || issue === 410 ? "Qonaq keçidi artıq aktiv deyil." : "Təlimat yüklənmədi."}</p>
    {issue === 503 && <button type="button" className="today-secondary-action" onClick={() => {
      setIssue(null);
      setAttempt((value) => value + 1);
    }}>Yenidən yoxla</button>}
  </>;
  if (!guide) return <p role="status">Təlimat yüklənir…</p>;

  return <section aria-label="Qonaq təlimatı" style={{ overflowWrap: "anywhere" }}>
    <h2>{guide.property_label}</h2>
    <p>Giriş <time dateTime={guide.reservation_dates.check_in}>{guide.reservation_dates.check_in}</time>
      {" · Çıxış "}<time dateTime={guide.reservation_dates.check_out}>{guide.reservation_dates.check_out}</time>
    </p>
    {guide.supported_locales.length > 1 && <label>Məzmun dili <select value={guide.locale} onChange={(event) => {
      setGuide(null);
      setLocale(event.target.value as GuideLocale);
    }}>
      {guide.supported_locales.map((language) => <option key={language} value={language}>{languages[language]}</option>)}
    </select></label>}
    {guide.guides.length === 0 && <p>Bu keçid üçün dərc olunmuş təlimat yoxdur.</p>}
    {guide.guides.map((item, index) => <article key={index} lang={guide.locale}>
      <h3>{item.title}</h3>
      {item.blocks.map((block) => {
        if (block.kind === "text") return <p key={block.id} style={{ whiteSpace: "pre-wrap" }}>{block.text}</p>;
        if (block.kind === "warning") return <p key={block.id}><strong>{block.text}</strong></p>;
        if (block.kind === "image") return <figure key={block.id}>
          <img src={block.media.url} alt={block.alt} loading="lazy" style={{ display: "block", maxWidth: "100%" }} />
          {block.caption && <figcaption>{block.caption}</figcaption>}
        </figure>;
        const href = "media" in block ? block.media.url : block.allowed_external_url;
        return <p key={block.id}>
          <a href={href} target="_blank" rel="noreferrer noopener">{block.caption || "Videonu aç"}</a>
        </p>;
      })}
    </article>)}
  </section>;
}
