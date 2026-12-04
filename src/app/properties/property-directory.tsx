"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { EmptyState } from "@/design/mobile-shell";
import type { CalendarPropertyOption } from "@/modules/reservations/calendar-contract.ts";
import { PropertyCreateForm } from "./property-create-form";
import styles from "./property-directory.module.css";

type DirectoryProperty = Pick<CalendarPropertyOption, "id" | "name" | "area" | "owner_display_name">;

type DirectoryState =
  | { kind: "loading" | "sign-in" | "error" }
  | { kind: "ready"; properties: DirectoryProperty[] };

export function PropertyDirectory() {
  const [state, setState] = useState<DirectoryState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch("/properties/directory", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          setState({ kind: "sign-in" });
          return;
        }
        if (!response.ok) throw new Error("property_directory_unavailable");
        const data: { properties: DirectoryProperty[] } = await response.json();
        if (!Array.isArray(data.properties)) throw new Error("invalid_property_directory");
        if (!controller.signal.aborted) setState({ kind: "ready", properties: data.properties });
      } catch {
        if (!controller.signal.aborted) setState({ kind: "error" });
      }
    }

    void load();
    return () => controller.abort();
  }, [attempt]);

  if (state.kind === "loading") return <p role="status">Evlər yüklənir…</p>;

  if (state.kind === "sign-in") {
    return <section className="today-empty">
      <h2>Sessiya tələb olunur</h2>
      <p>Evlərinizə baxmaq üçün Eve hesabınıza daxil olun.</p>
      <Link className="today-primary-action" href="/login">Daxil ol</Link>
    </section>;
  }

  if (state.kind === "error") {
    return <section className="today-error">
      <h2>Evlər yüklənmədi</h2>
      <p role="alert">Bağlantını yoxlayıb yenidən cəhd edin.</p>
      <button className="today-secondary-action" type="button" onClick={() => {
        setState({ kind: "loading" });
        setAttempt((value) => value + 1);
      }}>Yenidən yoxla</button>
    </section>;
  }

  if (state.kind !== "ready") return null;
  return <>
    <PropertyCreateForm onCreated={() => setAttempt((value) => value + 1)} />
    {state.properties.length > 0 && <p><Link href="/properties/expenses" className="today-secondary-action">Yeni xərc</Link></p>}
    {state.properties.length === 0
      ? <EmptyState title="Ev tapılmadı" detail="İcazəniz olan evlər burada görünəcək." />
      : <ul role="list" className={styles.directory} aria-label="İcazəli evlər">
        {state.properties.map((property) => <li key={property.id} className={styles.card}>
          <h2>{property.name}</h2>
          <p>{property.area}</p>
          <p>Sahib: {property.owner_display_name}</p>
          <Link className="today-secondary-action" href={`/properties/expenses/history?property_id=${property.id}`}
            aria-label={`${property.name}: Xərclər`}>Xərclər</Link>
          <Link className="today-secondary-action" href={`/properties/${property.id}/public-preview`}
            aria-label={`${property.name}: İctimai önbaxış`}>İctimai önbaxış</Link>
          <Link className="today-secondary-action" href={`/properties/${property.id}/guides`}
            aria-label={`${property.name}: Təlimatlar`}>Təlimatlar</Link>
          <Link className="today-secondary-action" href={`/properties/${property.id}/public-page`}
            aria-label={`${property.name}: İctimai səhifə`}>İctimai səhifə</Link>
        </li>)}
      </ul>}
  </>;
}
