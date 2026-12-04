"use client";

import { useEffect, useRef, useState } from "react";
import { formatAznMinor } from "../reservations/reservation-contract.ts";
import { isExpenseUuid, parseRecurringExpense, type ExpensePropertyOption, type RecurringExpense } from "./expense-entry-contract.ts";
import { RecurringExpenseForm } from "./recurring-expense-form.tsx";
import styles from "./expense-entry.module.css";

type Page = { items: RecurringExpense[]; after: string | null };

export function RecurringExpenseList({ properties, initialProperty }: {
  properties: ExpensePropertyOption[];
  initialProperty?: string;
}) {
  const selected = properties.find(({ id }) => id === initialProperty)?.id;
  const [property, setProperty] = useState(selected ?? properties[0].id);
  const [opened, setOpened] = useState(Boolean(selected));
  const section = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (selected && window.location.hash === "#ayliq-planlar") section.current?.scrollIntoView({ block: "start" });
  }, [selected]);
  return <details ref={section} id="ayliq-planlar" className={styles.decision} open={selected ? true : undefined} onToggle={(event) => {
    if (event.currentTarget.open) setOpened(true);
  }}>
    <summary>Mövcud aylıq planlar</summary>
    <div className={styles.form}>
      <div className={styles.field}>
        <label htmlFor="recurring-list-property">Planın evi</label>
        <select id="recurring-list-property" value={property} onChange={(event) => setProperty(event.target.value)}>
          {properties.map(({ id, name, area }) => <option key={id} value={id}>{name} · {area}</option>)}
        </select>
      </div>
      {opened && <PlansForProperty key={property} property={property} />}
    </div>
  </details>;
}

function PlansForProperty({ property }: { property: string }) {
  const [page, setPage] = useState<Page | null>(null);
  const [failed, setFailed] = useState(false);
  const [after, setAfter] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const params = new URLSearchParams({ property_id: property });
        if (after) params.set("after", after);
        const response = await fetch(`/properties/expenses/plans?${params}`, {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error("recurring_page_unavailable");
        const body = await response.json();
        if (!Array.isArray(body.items) || body.items.length > 30 ||
            (body.after !== null && !isExpenseUuid(body.after))) throw new Error("invalid_recurring_page");
        const items = body.items.map(parseRecurringExpense);
        if (items.some((item: RecurringExpense | null) => !item || item.property_id !== property)) throw new Error("invalid_recurring_page");
        if (!controller.signal.aborted) setPage({ items, after: body.after });
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [after, property, refresh]);

  function reload() {
    setPage(null);
    setFailed(false);
    setRefresh((value) => value + 1);
  }

  function navigate(cursor: string | null) {
    setNotice("");
    setPage(null);
    setAfter(cursor);
  }

  if (failed) return <>
    <p role="alert">Planlar yüklənmədi. Bağlantını və icazənizi yoxlayın.</p>
    <button type="button" className="today-secondary-action" onClick={reload}>Yenidən yoxla</button>
  </>;
  if (!page) return <p role="status">Planlar yüklənir…</p>;
  return <>
    {notice && <p role="status">{notice}</p>}
    {page.items.length === 0 ? <p>Bu ev üçün aylıq plan yoxdur.</p> :
      <ul role="list" className={styles.history} aria-label="Aylıq xərc planları">
        {page.items.map((item) => <li key={item.id}>
          <h2>{item.title}</h2>
          <p>{item.enabled ? "Aktiv" : "Dayandırılıb"} · ayın {item.day_of_month}-ci günü</p>
          <p>{item.fixed_minor === null ? "Dəyişən məbləğ" : formatAznMinor(item.fixed_minor)}</p>
          <RecurringExpenseForm key={item.version} properties={[]} plan={item} onSaved={(saved) => {
            setNotice("Plan yeniləndi.");
            setPage((current) => current && { ...current, items: current.items.map((plan) => plan.id === saved.id ? saved : plan) });
          }} />
        </li>)}
      </ul>}
    <div className={styles.pages}>
      <button type="button" className="today-secondary-action" onClick={reload}>Siyahını yenilə</button>
      {after && <button type="button" className="today-secondary-action" onClick={() => navigate(null)}>İlk səhifə</button>}
      {page.after && <button type="button" className="today-secondary-action" onClick={() => navigate(page.after)}>Növbəti səhifə</button>}
    </div>
  </>;
}
