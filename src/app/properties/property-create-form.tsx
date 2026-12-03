"use client";

import Link from "next/link";
import { type FormEvent, useRef, useState } from "react";
import { parseCreatedProperty, parsePropertyCreate, type PropertyType } from "@/modules/properties/property-create-contract.ts";
import styles from "./property-directory.module.css";

type Outcome =
  | { kind: "error"; message: string; requiresLogin?: boolean }
  | { kind: "saved"; property: NonNullable<ReturnType<typeof parseCreatedProperty>> };

export function PropertyCreateForm({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState("");
  const [area, setArea] = useState("");
  const [type, setType] = useState<PropertyType>("apartment");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const inFlight = useRef(false);
  const keys = useRef(new Map<string, string>());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const input = parsePropertyCreate({ name, area, property_type: type });
    if (!input) {
      setOutcome({ kind: "error", message: "Evin adını və ərazisini yoxlayın." });
      return;
    }
    if (!navigator.onLine) {
      setOutcome({ kind: "error", message: "Bağlantı yoxdur. Məlumatlarınız formda qalıb." });
      return;
    }

    const body = JSON.stringify(input);
    const key = keys.current.get(body) ?? crypto.randomUUID();
    keys.current.set(body, key);
    inFlight.current = true;
    setBusy(true);
    setOutcome(null);
    try {
      const response = await fetch("/api/v1/properties", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        cache: "no-store",
        body,
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 401) {
        setOutcome({ kind: "error", message: "Sessiyanız bitib. Yenidən daxil olun.", requiresLogin: true });
        return;
      }
      if (response.status === 409) {
        setOutcome({ kind: "error", message: "Sorğu məlumatları uyğun gəlmir. Ev siyahısını yoxlayın." });
        return;
      }
      if (response.status === 422) {
        setOutcome({ kind: "error", message: "Evin adını, ərazisini və tipini yoxlayın." });
        return;
      }
      if (response.status !== 201) throw new Error("property_not_acknowledged");
      const { data } = await response.json();
      const property = parseCreatedProperty(data);
      if (!property) throw new Error("invalid_property_acknowledgement");

      keys.current.delete(body);
      setOutcome({ kind: "saved", property });
      setName("");
      setArea("");
      setType("apartment");
      onCreated();
    } catch {
      setOutcome({ kind: "error", message: "Evin saxlanması təsdiqlənmədi. Eyni məlumatlarla yenidən cəhd edin." });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <details className={styles.create}>
    <summary>Ev əlavə et</summary>
    <form onSubmit={submit} aria-busy={busy}>
      <label>Evin adı<input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} disabled={busy} /></label>
      <label>Ərazi<input required maxLength={160} value={area} onChange={(event) => setArea(event.target.value)} disabled={busy} /></label>
      <label>Əmlak tipi<select value={type} onChange={(event) => setType(event.target.value as PropertyType)} disabled={busy}>
        <option value="apartment">Mənzil</option>
        <option value="house">Bağ evi</option>
        <option value="villa">Villa</option>
        <option value="other">Digər</option>
      </select></label>
      <button className="today-primary-action" type="submit" disabled={busy}>{busy ? "Saxlanır…" : "Evi saxla"}</button>
      {outcome?.kind === "error" && <div role="alert">
        <p>{outcome.message}</p>
        {outcome.requiresLogin && <Link href="/login">Daxil ol</Link>}
      </div>}
      {outcome?.kind === "saved" && <div role="status">
        <p>{outcome.property.name} əlavə edildi.</p>
        {outcome.property.trial_ends_at && <p>Sınaq: {formatTrialEnd(outcome.property.trial_ends_at)} tarixədək.</p>}
        {outcome.property.subscription_state === "draft" && <p>Ev qaralama kimi saxlanıldı. Əməliyyatlara başlamaq üçün abunə tələb olunur.</p>}
        <Link className="today-secondary-action" href={`/calendar?property_id=${outcome.property.id}`}>Evin təqvimini aç</Link>
      </div>}
    </form>
  </details>;
}

function formatTrialEnd(date: string) {
  return new Intl.DateTimeFormat("az-AZ", { dateStyle: "long", timeZone: "Asia/Baku" }).format(new Date(date));
}
