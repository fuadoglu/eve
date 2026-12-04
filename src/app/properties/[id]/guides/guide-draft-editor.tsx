"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { isGuideSlug, type GuidePublishInput } from "@/modules/guides/guide-contract";
import { guideRequestError, type GuideListItem, type Locale } from "./guide-ui-contract";
import styles from "./guides.module.css";

type TextBlock = { id: string; kind: "text" | "warning"; text: string };
type ImageBlock = { id: string; kind: "image"; media_id: string; alt: string; caption?: string };
type VideoBlock =
  | { id: string; kind: "video"; media_id: string; allowed_external_url?: never; caption?: string }
  | { id: string; kind: "video"; allowed_external_url: string; media_id?: never; caption?: string };
type Block = TextBlock | ImageBlock | VideoBlock;
type Draft = { version: number; title: string; blocks: Block[]; published_at: string | null; guide_version?: number; guide_index_slug?: string };
type Asset = { id: string; kind: "image" | "video" };
const names = { text: "Mətn", warning: "Vacib qeyd", image: "Şəkil", video: "Video" } as const;

export function GuideDraftEditor({ guide, onBack }: { guide: GuideListItem; onBack: () => void }) {
  const [locale, setLocale] = useState(guide.default_locale);
  const [saved, setSaved] = useState<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [media, setMedia] = useState<Asset[] | null>(null);
  const [loadError, setLoadError] = useState(0);
  const [saveError, setSaveError] = useState(0);
  const [busy, setBusy] = useState(false);
  const [ack, setAck] = useState<"saved" | "published" | null>(null);
  const [confirmPublish, setConfirmPublish] = useState<GuidePublishInput | null>(null);
  const [attempt, setAttempt] = useState(0);
  const intent = useRef<{ target: string; body: string; key: string } | null>(null);
  const localeUrl = `/api/v1/guides/${encodeURIComponent(guide.id)}/locales/${locale}`;
  const publishUrl = `/api/v1/guides/${encodeURIComponent(guide.id)}/publish`;
  const dirty = saved !== null && draft !== null && JSON.stringify(saved) !== JSON.stringify(draft);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(localeUrl, { cache: "no-store", signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 404 && locale !== guide.default_locale) {
          const empty: Draft = { version: 0, title: "", blocks: [], published_at: null };
          setSaved(empty);
          setDraft(empty);
          return;
        }
        if (!response.ok) { setLoadError(response.status); return; }
        const item = readLocale(await response.json(), guide.id, locale);
        if (!controller.signal.aborted) {
          if (!item) { setLoadError(503); return; }
          setSaved(item);
          setDraft(item);
        }
      } catch {
        if (!controller.signal.aborted) setLoadError(503);
      }
    }
    void load();
    return () => controller.abort();
  }, [localeUrl, guide.id, guide.default_locale, locale, attempt]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadMedia() {
      try {
        const response = await fetch(`/api/v1/guides/${encodeURIComponent(guide.id)}/media-options`, {
          cache: "no-store", signal: controller.signal,
        });
        const items = response.ok ? (await response.json()).data?.items : null;
        if (!controller.signal.aborted && Array.isArray(items) && items.length <= 100
          && items.every((item) => typeof item?.id === "string" && (item.kind === "image" || item.kind === "video"))) {
          setMedia(items);
        }
      } catch {
        // The server still validates previously selected media on save.
      }
    }
    void loadMedia();
    return () => controller.abort();
  }, [guide.id]);

  function changeDraft(next: Draft) {
    setDraft(next);
    setAck(null);
    setConfirmPublish(null);
    if (saveError !== 409) setSaveError(0);
  }

  function resetView() {
    setSaved(null);
    setDraft(null);
    setLoadError(0);
    setSaveError(0);
    setAck(null);
    setConfirmPublish(null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || busy || !dirty || saveError === 409) return;
    if (!draft.title.trim() || draft.blocks.length === 0) {
      setSaveError(422);
      return;
    }
    setBusy(true);
    setAck(null);
    setConfirmPublish(null);
    setSaveError(0);
    try {
      const body = JSON.stringify({ expected_version: draft.version, title: draft.title.trim(), blocks: draft.blocks });
      if (intent.current?.target !== localeUrl || intent.current.body !== body) {
        intent.current = { target: localeUrl, body, key: crypto.randomUUID() };
      }
      const response = await fetch(localeUrl, {
        method: "PUT", headers: { "Content-Type": "application/json", "Idempotency-Key": intent.current.key }, body,
      });
      if (!response.ok) { setSaveError(response.status); return; }
      const item = readLocale(await response.json(), guide.id, locale);
      if (!item || item.version <= draft.version || item.published_at !== null) { setSaveError(503); return; }
      intent.current = null;
      setDraft(item);
      setSaved(item);
      setAck("saved");
    } catch {
      setSaveError(503);
    } finally {
      setBusy(false);
    }
  }

  async function preparePublication() {
    if (!saved || busy || dirty || saved.published_at || saved.blocks.length === 0 || saveError === 409) return;
    setBusy(true);
    setSaveError(0);
    try {
      const response = await fetch(localeUrl, { cache: "no-store" });
      if (!response.ok) { setSaveError(response.status); return; }
      const current = readLocale(await response.json(), guide.id, locale);
      if (!current?.guide_version) { setSaveError(503); return; }
      if (current.version !== saved.version || current.published_at || current.title !== saved.title ||
          JSON.stringify(current.blocks) !== JSON.stringify(saved.blocks)) { setSaveError(409); return; }
      setConfirmPublish({ expected_version: current.guide_version, locale, draft_version: current.version });
    } catch {
      setSaveError(503);
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (!confirmPublish || dirty || busy || saveError === 409) return;
    setBusy(true);
    setSaveError(0);
    try {
      const body = JSON.stringify(confirmPublish);
      if (intent.current?.target !== publishUrl || intent.current.body !== body) {
        intent.current = { target: publishUrl, body, key: crypto.randomUUID() };
      }
      const response = await fetch(publishUrl, {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": intent.current.key }, body,
      });
      if (!response.ok) { setSaveError(response.status); return; }
      const item = readLocale(await response.json(), guide.id, locale);
      if (item?.version !== confirmPublish.draft_version || !item.published_at) { setSaveError(503); return; }
      intent.current = null;
      setDraft(item);
      setSaved(item);
      setConfirmPublish(null);
      setAck("published");
    } catch {
      setSaveError(503);
    } finally {
      setBusy(false);
    }
  }

  return <section className={styles.panel}>
    <div className={styles.toolbar}>
      <button type="button" className="today-secondary-action" onClick={onBack} disabled={dirty || busy}>Təlimat siyahısı</button>
      <h2>{guide.title}</h2>
    </div>
    <label>Qaralama dili<select value={locale} disabled={dirty || busy} onChange={(event) => {
      resetView();
      setLocale(event.target.value as Locale);
    }}>
      <option value="az">Azərbaycanca</option><option value="ru">Русский</option><option value="en">English</option>
    </select></label>
    {loadError !== 0 && <>
      <p role="alert" className={styles.error}>{guideRequestError(loadError)}</p>
      <button type="button" className="today-secondary-action" onClick={() => { resetView(); setAttempt((n) => n + 1); }}>Yenidən yoxla</button>
    </>}
    {draft === null && loadError === 0 && <p role="status">Qaralama yüklənir…</p>}
    {draft && <form className={styles.workspace} onSubmit={save}>
      <fieldset className={styles.editorFields} disabled={busy}>
      <label>Başlıq<input required maxLength={160} value={draft.title} onChange={(event) => changeDraft({ ...draft, title: event.target.value })} /></label>
      {draft.blocks.map((block, index) => <fieldset className={styles.block} key={block.id}>
        <legend>{index + 1}. {names[block.kind]}</legend>
        <BlockFields block={block} media={media} onChange={(replacement) => changeDraft({
          ...draft, blocks: draft.blocks.map((current) => current.id === block.id ? replacement : current),
        })} />
        <div className={styles.toolbar}>
          <button type="button" className="today-secondary-action" disabled={index === 0}
            onClick={() => changeDraft({ ...draft, blocks: moveBlock(draft.blocks, index, -1) })}>Yuxarı keçir</button>
          <button type="button" className="today-secondary-action" disabled={index === draft.blocks.length - 1}
            onClick={() => changeDraft({ ...draft, blocks: moveBlock(draft.blocks, index, 1) })}>Aşağı keçir</button>
          <button type="button" className="today-secondary-action" onClick={() => changeDraft({
            ...draft, blocks: draft.blocks.filter((current) => current.id !== block.id),
          })}>Bloku çıxar</button>
        </div>
      </fieldset>)}
      <div className={styles.toolbar} aria-label="Blok əlavə et">
        {(Object.keys(names) as Block["kind"][]).map((kind) => <button type="button" key={kind}
          className="today-secondary-action" disabled={draft.blocks.length >= 50 || busy}
          onClick={() => changeDraft({ ...draft, blocks: [...draft.blocks, newBlock(kind)] })}
        >{names[kind]} əlavə et</button>)}
      </div>
      </fieldset>
      {saveError !== 0 && <p role="alert" className={styles.error}>{guideRequestError(saveError)}</p>}
      {ack && <p role="status">{ack === "published" ? "Dil versiyası dərc edildi." : "Qaralama saxlanıldı."}</p>}
      {saved?.published_at && !dirty && guide.classification !== "guest_private" && <div className={styles.toolbar}>
        <a className="today-secondary-action" href={`/g/${guide.stable_slug}?locale=${locale}`}>Dərc olunmuş versiyaya bax</a>
        {isGuideSlug(saved.guide_index_slug) && <a className="today-secondary-action" href={`/g/${saved.guide_index_slug}`}>Evin ictimai təlimatları</a>}
      </div>}
      <div className={styles.toolbar}>
        <button type="submit" className="today-primary-action" disabled={busy || !dirty || saveError === 409}>
          {busy ? "Saxlanılır…" : "Qaralamanı saxla"}
        </button>
        {saved && !saved.published_at && saved.blocks.length > 0 && !dirty && !confirmPublish &&
          <button type="button" className="today-secondary-action" disabled={busy || saveError === 409}
            onClick={() => { void preparePublication(); }}>Dərc üçün yoxla</button>}
        {!dirty && saveError === 409 && <button type="button" className="today-secondary-action"
          onClick={() => { resetView(); setAttempt((n) => n + 1); }}>Son versiyanı aç</button>}
        {dirty && <button type="button" className="today-secondary-action" disabled={busy} onClick={() => {
          if (saveError === 409) {
            resetView();
            setAttempt((n) => n + 1);
          } else if (saved) changeDraft(saved);
        }}>{saveError === 409 ? "Dəyişiklikləri at və son versiyanı aç" : "Saxlanmayan dəyişiklikləri at"}</button>}
      </div>
    </form>}
    {confirmPublish && <section aria-labelledby="confirm-guide-publication" className={styles.panel}>
      <h3 id="confirm-guide-publication">Dərc təsdiqi</h3>
      <p>{guide.classification === "guest_private"
        ? "Bu versiya yalnız etibarlı qonaq keçidi vasitəsilə görünəcək."
        : "Bu dil seçimi ictimai keçiddə görünəcək. Qapı kodu, Wi-Fi şifrəsi və qonaq məlumatlarını yoxlayın."}</p>
      <div className={styles.toolbar}>
        <button type="button" className="today-primary-action" disabled={busy || saveError === 409}
          onClick={() => { void publish(); }}>Dil versiyasını dərc et</button>
        <button type="button" className="today-secondary-action" disabled={busy} onClick={() => setConfirmPublish(null)}>Ləğv et</button>
      </div>
    </section>}
  </section>;
}

function BlockFields({ block, media, onChange }: { block: Block; media: Asset[] | null; onChange: (block: Block) => void }) {
  if (block.kind === "text" || block.kind === "warning") return <label>{names[block.kind]}
    <textarea required rows={4} maxLength={block.kind === "text" ? 10000 : 2000}
      value={block.text} onChange={(event) => onChange({ ...block, text: event.target.value })} />
  </label>;

  if (block.kind === "image") return <>
    <AssetSelect kind="image" media={media} id={block.media_id} onChange={(id) => onChange({ ...block, media_id: id })} />
    <label>Şəkil təsviri<input maxLength={250} value={block.alt} onChange={(event) => onChange({ ...block, alt: event.target.value })} /></label>
    <label>Altyazı<input maxLength={500} value={block.caption ?? ""} onChange={(event) => onChange({ ...block, caption: event.target.value })} /></label>
  </>;

  if (block.kind !== "video") return null;
  return <>
    <label>Mənbə<select value={block.allowed_external_url !== undefined ? "url" : "asset"} onChange={(event) => {
      const base = { id: block.id, kind: "video" as const, caption: block.caption };
      onChange(event.target.value === "url" ? { ...base, allowed_external_url: "" } : { ...base, media_id: "" });
    }}>
      <option value="url">YouTube keçidi</option><option value="asset">Evdə saxlanılan video</option>
    </select></label>
    {block.allowed_external_url !== undefined ? <label>YouTube keçidi
      <input required type="url" placeholder="https://www.youtube.com/watch?v=…" value={block.allowed_external_url}
        onChange={(event) => onChange({ ...block, allowed_external_url: event.target.value })} />
    </label> : <AssetSelect kind="video" media={media} id={block.media_id}
      onChange={(id) => onChange({ ...block, media_id: id })} />}
    <label>Altyazı<input maxLength={500} value={block.caption ?? ""} onChange={(event) => onChange({ ...block, caption: event.target.value })} /></label>
  </>;
}

function AssetSelect({ kind, media, id, onChange }: {
  kind: Asset["kind"]; media: Asset[] | null; id: string; onChange: (id: string) => void;
}) {
  const options = media?.filter((asset) => asset.kind === kind) ?? [];
  return <label>{kind === "image" ? "Şəkil" : "Video"}
    <select required value={id} onChange={(event) => onChange(event.target.value)}>
      <option value="">{media === null ? "Media siyahısı əlçatan deyil" : options.length === 0 ? "Təsdiqli fayl yoxdur" : "Fayl seçin"}</option>
      {id && !options.some((asset) => asset.id === id) && <option value={id}>Əvvəl seçilmiş fayl</option>}
      {options.map((asset, index) => <option key={asset.id} value={asset.id}>{kind === "image" ? "Şəkil" : "Video"} {index + 1}</option>)}
    </select>
  </label>;
}

function newBlock(kind: Block["kind"]): Block {
  const id = crypto.randomUUID();
  if (kind === "image") return { id, kind, media_id: "", alt: "" };
  if (kind === "video") return { id, kind, allowed_external_url: "" };
  return { id, kind, text: "" };
}

function moveBlock(blocks: Block[], index: number, offset: -1 | 1): Block[] {
  const result = [...blocks];
  const [item] = result.splice(index, 1);
  result.splice(index + offset, 0, item);
  return result;
}

function readLocale(value: unknown, guideId: string, locale: Locale): Draft | null {
  const response = value as { data?: Partial<Draft> & { guide_id?: string; locale?: string } } | null;
  const item = response?.data;
  if (!item || item.guide_id !== guideId || item.locale !== locale || !Number.isSafeInteger(item.version)
    || typeof item.version !== "number" || item.version < 1 || typeof item.title !== "string"
    || !Array.isArray(item.blocks) || item.blocks.length > 50
    || !item.blocks.every((block) => block && typeof block.id === "string" && Object.hasOwn(names, block.kind))
    || (item.published_at != null && typeof item.published_at !== "string")) return null;
  return {
    version: item.version, title: item.title, blocks: item.blocks, published_at: item.published_at ?? null,
    ...(typeof item.guide_version === "number" && Number.isSafeInteger(item.guide_version) && item.guide_version > 0
      ? { guide_version: item.guide_version } : {}),
    ...(isGuideSlug(item.guide_index_slug) ? { guide_index_slug: item.guide_index_slug } : {}),
  };
}
