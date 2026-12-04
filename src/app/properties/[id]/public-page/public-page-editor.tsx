"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ContentContext, PageSettings } from "@/modules/publishing/public-page-management";
import { parsePublicPreviewContext, type PublicLocale, type PublicPreviewContext } from "@/modules/publishing/public-property";
import { PreviewForm } from "../public-preview/public-preview-editor";
import styles from "../public-preview/public-preview.module.css";

type Loaded = { settings: PageSettings | null } & (
  | { mode: "edit"; preview: PublicPreviewContext; snapshot: ContentContext }
  | { mode: "expired" }
);
type Action = "save" | "settings" | "rotate";
type Feedback = { kind: "success" | "error"; message: string; reload?: boolean };

export function PublicPageEditor({ propertyId }: { propertyId: string }) {
  const base = `/api/v1/properties/${encodeURIComponent(propertyId)}`;
  const [data, setData] = useState<Loaded | null>(null);
  const [issue, setIssue] = useState<number | null>(null);
  const [reload, setReload] = useState(0);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busy, setBusy] = useState(false);
  const [locale, setLocale] = useState<PublicLocale | null>(null);
  const inFlight = useRef(false);
  const retry = useRef<{ fingerprint: string; key: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const options = { cache: "no-store", signal: controller.signal } as const;
    async function load() {
      try {
        const [preview, snapshot, settings] = await Promise.all([
          fetch(`/properties/${encodeURIComponent(propertyId)}/public-preview/context`, options),
          fetch(`${base}/public-content`, options),
          fetch(`${base}/public-settings`, options),
        ]);
        if (!settings.ok && settings.status !== 404) {
          if (!controller.signal.aborted) setIssue(settings.status);
          return;
        }
        const settingsData = settings.ok ? (await settings.json()).data as PageSettings : null;
        const denied = [preview, snapshot].find((response) => !response.ok);
        if (denied) {
          if (controller.signal.aborted) return;
          if (denied.status === 403 && settingsData) setData({ mode: "expired", settings: settingsData });
          else setIssue(denied.status);
          return;
        }
        const previewData = parsePublicPreviewContext(await preview.json());
        const snapshotData = (await snapshot.json()).data as ContentContext;
        if (controller.signal.aborted) return;
        if (!previewData || !snapshotData) { setIssue(503); return; }
        setData({ mode: "edit", preview: previewData, snapshot: snapshotData, settings: settingsData });
      } catch {
        if (!controller.signal.aborted) setIssue(503);
      }
    }
    void load();
    return () => controller.abort();
  }, [base, propertyId, reload]);

  function refresh() {
    setData(null);
    setIssue(null);
    setReload((value) => value + 1);
  }

  async function write(action: Action, input: Record<string, unknown>) {
    if (inFlight.current) return;
    const payload = JSON.stringify(input);
    const fingerprint = `${action}:${payload}`;
    const key = retry.current?.fingerprint === fingerprint ? retry.current.key : crypto.randomUUID();
    retry.current = { fingerprint, key };
    inFlight.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const response = await fetch(`${base}/${action === "save" ? "public-content" : action === "rotate" ? "public-settings/rotate" : "public-settings"}`, {
        method: action === "save" ? "PUT" : action === "rotate" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: payload,
      });
      const reply = await response.json();
      if (response.ok && reply.data) {
        retry.current = null;
        if (action === "save") setLocale(input.locale as PublicLocale);
        setFeedback({ kind: "success", message: action === "rotate" ? "Yeni keçid yaradıldı." : "Dəyişikliklər saxlandı." });
        refresh();
      } else {
        setFeedback({
          kind: "error",
          message: reply.error?.message ?? "Dəyişikliklər təsdiqlənmədi. Yenidən cəhd edin.",
          reload: response.status === 409,
        });
      }
    } catch {
      setFeedback({ kind: "error", message: "Dəyişikliklər təsdiqlənmədi. Yenidən cəhd edin." });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <div className={styles.workspace}>
    {feedback && <div className="state-card" role={feedback.kind === "success" ? "status" : "alert"}>
      <p>{feedback.message}</p>
      {feedback.reload && <button className="today-secondary-action" type="button" onClick={refresh}>Son vəziyyəti yüklə</button>}
    </div>}
    {!data && (issue === null ? <p role="status">İctimai səhifə yüklənir…</p> : <section className="state-card">
      <p role="alert">{issue === 401 ? "Sessiya tələb olunur." : issue === 403 ? "Evin aktiv abunəsi olmalıdır."
        : issue === 404 ? "Ev tapılmadı və ya giriş icazəniz yoxdur." : "Səhifə yüklənmədi."}</p>
      {issue === 401 ? <Link href="/login">Daxil ol</Link> : <button className="today-secondary-action" type="button" onClick={refresh}>Yenidən yoxla</button>}
    </section>)}
    {data && <>
      {data.settings && <Settings settings={data.settings}
        hasContent={data.mode === "edit" && data.snapshot.content !== null}
        canEdit={data.mode === "edit"} busy={busy} write={write} />}
      {data.mode === "expired" ? <p role="status">Abunə aktiv olmadığından ictimai səhifə bağlıdır.</p>
        : <section className={styles.workspace} aria-labelledby="public-page-content">
        <h2 id="public-page-content">Təqdimat məzmunu</h2>
        <PreviewForm context={data.preview} publishing={{
          snapshot: data.snapshot, initialLocale: locale ?? data.snapshot.content?.default_locale ?? "az",
          pending: busy, save: (input) => { void write("save", input); },
        }} />
      </section>}
    </>}
  </div>;
}

function Settings({ settings, hasContent, canEdit, busy, write }: {
  settings: PageSettings;
  hasContent: boolean;
  canEdit: boolean;
  busy: boolean;
  write: (action: Action, input: Record<string, unknown>) => Promise<void>;
}) {
  const [map, setMap] = useState(settings.show_map);
  const [exact, setExact] = useState(settings.show_exact_address);
  const [rotating, setRotating] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new FormData(event.currentTarget);
    const enabled = hasContent && input.has("enabled");
    const showExact = map && exact;
    void write("settings", {
      expected_version: settings.version,
      enabled,
      show_dates: input.has("show_dates"),
      show_price: input.has("show_price"),
      show_map: map,
      show_exact_address: showExact,
      ...(showExact ? { exact_address_label: String(input.get("exact_address_label")).trim() } : {}),
    });
  }

  return <section className={styles.workspace} aria-label="Görünürlük və ictimai keçid">
    {canEdit && <form className={styles.form} onSubmit={submit}>
      <h2>Görünürlük</h2>
      <label className={styles.toggle}><input name="enabled" type="checkbox" defaultChecked={settings.enabled}
        disabled={!hasContent || busy} /> İctimai səhifəni aç</label>
      {!hasContent && <p>Məzmunun önbaxışına baxıb saxladıqdan sonra səhifəni aça bilərsiniz.</p>}
      <label className={styles.toggle}><input name="show_dates" type="checkbox" defaultChecked={settings.show_dates} /> Boş tarixləri göstər</label>
      <label className={styles.toggle}><input name="show_price" type="checkbox" defaultChecked={settings.show_price} /> Qiyməti göstər</label>
      <label className={styles.toggle}><input type="checkbox" checked={map} onChange={(event) => setMap(event.target.checked)} /> Xəritəni göstər</label>
      {map && <label className={styles.toggle}><input type="checkbox" checked={exact}
        onChange={(event) => setExact(event.target.checked)} /> Dəqiq ünvanı göstər</label>}
      {map && exact && <label>Dəqiq ünvan<input name="exact_address_label" required maxLength={500}
        defaultValue={settings.exact_address_label} aria-describedby="exact-address-hint" />
        <span id="exact-address-hint" className={styles.hint}>Ünvan ictimai keçiddə görünəcək. Əvvəlcə təxmini xəritə nöqtəsini məzmunda saxlayın.</span>
      </label>}
      <button className="today-primary-action" type="submit" disabled={busy}>Ayarları saxla</button>
    </form>}
    <div className={styles.form}>
      <h3>İctimai keçid</h3>
      {canEdit && settings.enabled && <a href={`/p/${settings.slug}`} className="today-secondary-action">İctimai səhifəni aç</a>}
      {!rotating ? <button type="button" className="today-secondary-action" disabled={busy} onClick={() => setRotating(true)}>Keçidi dəyiş</button>
        : <>
          <p>Köhnə keçid bağlanacaq.</p>
          <button type="button" className="today-primary-action" disabled={busy}
            onClick={() => { void write("rotate", { expected_version: settings.version }); }}>Yeni keçid yarat</button>
          <button type="button" className="today-secondary-action" disabled={busy} onClick={() => setRotating(false)}>Ləğv et</button>
        </>}
    </div>
  </section>;
}
