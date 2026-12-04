"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { isGuideSlug } from "@/modules/guides/guide-contract";
import { GuideDraftEditor } from "./guide-draft-editor";
import { guideRequestError, type GuideListItem } from "./guide-ui-contract";
import styles from "./guides.module.css";

type Page = { items: GuideListItem[]; next_cursor: string | null };
const classes: Record<string, string> = {
  general_public: "Ümumi", safety_public: "Təhlükəsizlik", guest_private: "Qonaq üçün məxfi",
};

export function GuideWorkspace({ propertyId }: { propertyId: string }) {
  const [page, setPage] = useState<Page | null>(null);
  const [selected, setSelected] = useState<GuideListItem | null>(null);
  const [error, setError] = useState(0);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const loaded = await listGuides(propertyId, null, controller.signal);
        if (!controller.signal.aborted) {
          setError(loaded.status);
          setPage(loaded.page);
        }
      } catch {
        if (!controller.signal.aborted) setError(503);
      }
    }
    void load();
    return () => controller.abort();
  }, [propertyId, attempt]);

  if (selected) return <GuideDraftEditor guide={selected} onBack={() => {
    setSelected(null);
    setAttempt((count) => count + 1);
  }} />;

  return <div className={styles.workspace}>
    {error !== 0 && <section className="state-card">
      <p role="alert">{guideRequestError(error)}</p>
      {error === 401 ? <Link href="/login">Daxil ol</Link> : <button type="button" className="today-secondary-action" onClick={() => {
        setError(0);
        setAttempt((count) => count + 1);
      }}>Yenidən yoxla</button>}
    </section>}
    {!page && error === 0 && <p role="status">Təlimatlar yüklənir…</p>}
    {page && <>
      <CreateGuide propertyId={propertyId} onCreate={setSelected} />
      <GuideIndexLink items={page.items} />
      {page.items.length === 0 ? <p>Bu ev üçün təlimat yoxdur.</p> : <ul className={styles.guideList}>
        {page.items.map((item) => <li key={item.id}>
          <button type="button" className="today-secondary-action" onClick={() => setSelected(item)}>{item.title}</button>
          <span>{classes[item.classification]}</span>
          {item.classification !== "guest_private" && item.published_version != null &&
            <a className="today-secondary-action" href={`/g/${item.stable_slug}`}>Dərc olunmuş təlimata bax</a>}
        </li>)}
      </ul>}
      {page.next_cursor && <button type="button" className="today-secondary-action" disabled={busy} onClick={async () => {
        setBusy(true);
        try {
          const result = await listGuides(propertyId, page.next_cursor);
          if (result.page) setPage({ ...result.page, items: [...page.items, ...result.page.items] });
          else setError(result.status);
        } catch { setError(503); }
        finally { setBusy(false); }
      }}>Daha çox</button>}
    </>}
  </div>;
}

function GuideIndexLink({ items }: { items: GuideListItem[] }) {
  const item = items.find((guide) => guide.classification !== "guest_private" && isGuideSlug(guide.guide_index_slug));
  return item ? <a className="today-secondary-action" href={`/g/${item.guide_index_slug}`}>Evin ictimai təlimatları</a> : null;
}

function CreateGuide({ propertyId, onCreate }: { propertyId: string; onCreate: (guide: GuideListItem) => void }) {
  const [status, setStatus] = useState(0);
  const [busy, setBusy] = useState(false);
  const intent = useRef<{ body: string; key: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const body = JSON.stringify({
      property_id: propertyId, title: String(form.get("title") ?? "").trim(),
      classification: form.get("classification"), default_locale: form.get("locale"),
    });
    if (intent.current?.body !== body) intent.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    setStatus(0);
    try {
      const response = await fetch("/api/v1/guides", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": intent.current.key }, body,
      });
      if (response.status !== 201) {
        setStatus(response.ok ? 503 : response.status);
        return;
      }
      const result = (await response.json()).data;
      if (!isGuide(result) || result.property_id !== propertyId) {
        setStatus(503);
        return;
      }
      intent.current = null;
      onCreate(result);
    } catch {
      setStatus(503);
    } finally {
      setBusy(false);
    }
  }

  return <form className={styles.panel} onSubmit={submit}>
    <h2>Yeni təlimat</h2>
    <label>Başlıq<input name="title" required maxLength={160} /></label>
    <label>Məzmun növü<select name="classification">
      {Object.entries(classes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    <label>Əsas dil<select name="locale">
      <option value="az">Azərbaycanca</option><option value="ru">Русский</option><option value="en">English</option>
    </select></label>
    {status !== 0 && <p role="alert">{guideRequestError(status)}</p>}
    <button type="submit" className="today-primary-action" disabled={busy}>{busy ? "Yaradılır…" : "Qaralama yarat"}</button>
  </form>;
}

async function listGuides(propertyId: string, after: string | null, signal?: AbortSignal) {
  const query = new URLSearchParams({ limit: "30" });
  if (after) query.set("cursor", after);
  const response = await fetch(`/api/v1/properties/${encodeURIComponent(propertyId)}/guides?${query}`, { cache: "no-store", signal });
  if (!response.ok) return { status: response.status, page: null };
  const result = (await response.json()).data;
  if (!Array.isArray(result?.items) || result.items.length > 30
    || !result.items.every((item: unknown) => isGuide(item) && item.property_id === propertyId)
    || (result.next_cursor !== null && typeof result.next_cursor !== "string")) return { status: 503, page: null };
  return { status: 0, page: result as Page };
}

function isGuide(value: unknown): value is GuideListItem {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Partial<GuideListItem>;
  return isGuideSlug(item.stable_slug) && typeof item.id === "string" && typeof item.property_id === "string" && typeof item.title === "string"
    && typeof item.classification === "string" && Object.hasOwn(classes, item.classification)
    && (item.default_locale === "az" || item.default_locale === "ru" || item.default_locale === "en");
}
