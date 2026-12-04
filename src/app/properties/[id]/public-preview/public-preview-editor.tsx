"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  parsePublicPreviewContext, previewPhotoPath, projectPublicPreview, type PublicLocale, type PublicPreviewContext, type PublicProperty,
} from "@/modules/publishing/public-property";
import type { ContentContext } from "@/modules/publishing/public-page-management";
import styles from "./public-preview.module.css";

type Loaded =
  | { kind: "loading" }
  | { kind: "denied"; status: number }
  | { kind: "ready"; context: PublicPreviewContext };

export function PublicPreviewEditor({ propertyId }: { propertyId: string }) {
  const [state, setState] = useState<Loaded>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/properties/${encodeURIComponent(propertyId)}/public-preview/context`, {
          cache: "no-store", signal: controller.signal,
        });
        const context = response.ok ? parsePublicPreviewContext(await response.json()) : null;
        if (!controller.signal.aborted) {
          setState(context ? { kind: "ready", context } : { kind: "denied", status: response.ok ? 503 : response.status });
        }
      } catch {
        if (!controller.signal.aborted) setState({ kind: "denied", status: 503 });
      }
    }
    void load();
    return () => controller.abort();
  }, [propertyId, attempt]);

  if (state.kind === "loading") return <p role="status">Önbaxış yüklənir…</p>;
  if (state.kind === "ready") return <PreviewForm context={state.context} />;
  if (state.status === 401) return <section className="state-card">
    <h2>Sessiya tələb olunur</h2>
    <Link href="/login" className="today-primary-action">Daxil ol</Link>
  </section>;
  if (state.status === 403 || state.status === 404) return <section className="state-card">
    <h2>Önbaxış əlçatan deyil</h2>
    <p>{state.status === 403 ? "Məzmunu redaktə etmək üçün evin abunəsi aktiv olmalıdır." : "Ev tapılmadı və ya baxış icazəniz yoxdur."}</p>
  </section>;

  return <section className="state-card">
    <h2>Önbaxış yüklənmədi</h2>
    <p role="alert">Bağlantını yoxlayıb yenidən cəhd edin.</p>
    <button className="today-secondary-action" type="button" onClick={() => {
      setState({ kind: "loading" });
      setAttempt((n) => n + 1);
    }}>Yenidən yoxla</button>
  </section>;
}

type PublishingForm = {
  snapshot: ContentContext;
  initialLocale: PublicLocale;
  pending: boolean;
  save: (input: Record<string, unknown>) => void;
};

export function PreviewForm({ context, publishing }: { context: PublicPreviewContext; publishing?: PublishingForm }) {
  const [locale, setLocale] = useState<PublicLocale>(publishing?.initialLocale ?? "az");
  const content = publishing?.snapshot.content;
  const localeContent = content?.locales[locale];
  const [reviewed, setReviewed] = useState<Record<string, unknown> | null>(null);
  const [preview, setPreview] = useState<ReturnType<typeof projectPublicPreview>>(null);
  const [invalid, setInvalid] = useState(false);
  const previewHeading = useRef<HTMLHeadingElement>(null);

  function showPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const latitude = String(data.get("latitude") ?? "").trim();
    const longitude = String(data.get("longitude") ?? "").trim();
    const draft = {
      locale: data.get("locale"),
      title: data.get("title"),
      description: data.get("description"),
      amenities: formLines(data.get("amenities")),
      rules: formLines(data.get("rules")),
      media_ids: data.getAll("media"),
      ...(latitude || longitude ? {
        approximate_lat: latitude !== "" ? Number(latitude) : undefined,
        approximate_lng: longitude !== "" ? Number(longitude) : undefined,
      } : {}),
    };
    const next = projectPublicPreview(context, draft, window.location.origin);
    setReviewed(publishing && next ? {
      ...draft,
      expected_version: publishing.snapshot.version,
      ...(latitude || longitude ? {} : { approximate_lat: null, approximate_lng: null }),
    } : null);
    setInvalid(!next);
    setPreview(next);
    if (next) requestAnimationFrame(() => previewHeading.current?.focus());
  }

  return <div className={styles.workspace}>
    <form className={styles.form} onSubmit={showPreview} onChange={publishing ? () => { setReviewed(null); setPreview(null); } : undefined}>
      <label>Dil<select name="locale" value={locale} onChange={(event) => setLocale(event.target.value as PublicLocale)}>
        <option value="az">Azərbaycanca</option>
        <option value="ru">Русский</option>
        <option value="en">English</option>
      </select></label>
      <label>Başlıq<input key={publishing ? `title-${locale}` : undefined} name="title" defaultValue={localeContent?.title ?? context.title} required maxLength={120} /></label>
      <label>Təsvir<textarea key={publishing ? `description-${locale}` : undefined} name="description" defaultValue={localeContent?.description} maxLength={5000} rows={4} aria-describedby="public-content-privacy" /></label>
      <p id="public-content-privacy" className={styles.hint}>Telefon, email, qapı kodu və qonaq məlumatını ictimai məzmuna, şəkillərə və videolara daxil etməyin.</p>
      <label>İmkanlar<textarea name="amenities" rows={3} defaultValue={content?.amenities.join("\n")} aria-describedby="preview-lines" /></label>
      <label>Ev qaydaları<textarea key={publishing ? `rules-${locale}` : undefined} name="rules" rows={3} defaultValue={localeContent?.rules.join("\n")} aria-describedby="preview-lines" /></label>
      <p id="preview-lines" className={styles.hint}>Hər bəndi ayrıca sətirdə yazın.</p>
      {context.media.length > 0 && <fieldset className={styles.photos}>
        <legend>Önbaxışdakı şəkillər</legend>
        <div className={styles.photoGrid}>
          {context.media.map(({ id }, index) => <label className={styles.photoChoice} key={id}>
            <img src={previewPhotoPath(id)} alt="" loading="lazy" />
            <span><input type="checkbox" name="media" value={id} defaultChecked={content?.media_ids.includes(id)} /> Şəkil {index + 1}</span>
          </label>)}
        </div>
      </fieldset>}
      {(context.show_map || publishing) && <fieldset className={styles.coordinates}>
        <legend>Təxmini mövqe</legend>
        <label>Enlik<input type="number" name="latitude" defaultValue={content?.approximate_lat ?? undefined} min={-90} max={90} step="any" inputMode="decimal" /></label>
        <label>Uzunluq<input type="number" name="longitude" defaultValue={content?.approximate_lng ?? undefined} min={-180} max={180} step="any" inputMode="decimal" /></label>
      </fieldset>}
      {invalid && <p role="alert" className={styles.error}>Başlığı, siyahı bəndlərinin uzunluğunu və xəritə koordinatlarını yoxlayın.</p>}
      <button className="today-primary-action" type="submit">Önbaxışı göstər</button>
    </form>
    {preview && <section className={styles.preview} aria-labelledby="public-preview-heading">
      <h2 id="public-preview-heading" ref={previewHeading} tabIndex={-1}>İctimai görünüş</h2>
      {preview.contactRedacted && <p role="status" className={styles.hint}>Aşkarlanan telefon və email məlumatı önbaxışda gizlədilib.</p>}
      <PropertyCard property={preview.property} />
      {publishing && reviewed && <>
        <p className={styles.hint}>{publishing.snapshot.enabled
          ? "Saxladıqdan sonra bu dəyişikliklər ictimai keçiddə görünəcək."
          : "Məzmun bağlı səhifədə saxlanacaq. Səhifəni sahibi aça bilər."}</p>
        <button type="button" className="today-primary-action" disabled={publishing.pending}
          onClick={() => publishing.save(reviewed)}>
          {publishing.pending ? "Saxlanılır…" : publishing.snapshot.enabled ? "Saxla və dərc et" : "Məzmunu saxla"}
        </button>
      </>}
    </section>}
  </div>;
}

function PropertyCard({ property }: { property: PublicProperty }) {
  return <article className={styles.card}>
    {property.media.length > 0 && <div className={styles.photoGrid}>
      {property.media.map((item) => <img key={item.id} src={item.url} alt={item.alt} loading="lazy" />)}
    </div>}
    <header>
      <h3 lang={property.locale}>{property.title}</h3>
      <p>{property.area_label}</p>
    </header>
    {property.description && <p lang={property.locale} className={styles.description}>{property.description}</p>}
    <dl className={styles.details}>
      {property.room_count !== undefined && <div><dt>Otaq</dt><dd>{property.room_count}</dd></div>}
      {property.bed_count !== undefined && <div><dt>Yataq</dt><dd>{property.bed_count}</dd></div>}
      {property.max_guests !== undefined && <div><dt>Qonaq</dt><dd>{property.max_guests}</dd></div>}
      {property.default_check_in && <div><dt>Giriş</dt><dd>{property.default_check_in}</dd></div>}
      {property.default_check_out && <div><dt>Çıxış</dt><dd>{property.default_check_out}</dd></div>}
    </dl>
    {property.amenities.length > 0 && <div><h4>İmkanlar</h4><ul lang={property.locale}>{property.amenities.map((item, i) => <li key={i}>{item}</li>)}</ul></div>}
    {property.rules.length > 0 && <div><h4>Ev qaydaları</h4><ul lang={property.locale}>{property.rules.map((item, i) => <li key={i}>{item}</li>)}</ul></div>}
    {property.nightly_minor != null && <p>{new Intl.NumberFormat("az-AZ", { style: "currency", currency: "AZN" }).format(property.nightly_minor / 100)} / gecə</p>}
    {property.dates_enabled && <p>İctimai səhifədə boş tarixlər bölməsi görünəcək.</p>}
    {property.map && <p>Təxmini mövqe · {property.map.latitude}, {property.map.longitude}</p>}
  </article>;
}

function formLines(value: FormDataEntryValue | null): string[] {
  return typeof value === "string" ? value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : [];
}
