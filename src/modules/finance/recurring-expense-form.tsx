"use client";

import { useRef, useState, type FormEvent } from "react";
import { parseAznMinor } from "../reservations/reservation-contract.ts";
import {
  expenseCategoryLabels, parseRecurringExpense, parseRecurringExpenseInput, type ExpensePropertyOption,
} from "./expense-entry-contract.ts";
import styles from "./expense-entry.module.css";

export function RecurringExpenseForm({ properties }: { properties: ExpensePropertyOption[] }) {
  const sending = useRef(false);
  const pending = useRef<{ body: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    setMessage("");
    setFailure("");
    const form = event.currentTarget;
    const values = new FormData(form);
    const amount = String(values.get("amount") ?? "").trim();
    const minor = amount ? parseAznMinor(amount, false) : null;
    const input = parseRecurringExpenseInput({
      property_id: values.get("property"), category: values.get("category"),
      day_of_month: Number(values.get("day")), fixed_minor: minor, title: values.get("title"),
    });
    if (!input || (amount && minor === null)) {
      setFailure("Evi, başlığı, ayın gününü və məbləği yoxlayın.");
      return;
    }
    if (!navigator.onLine) { setFailure("Bağlantı yoxdur. Məlumatlar formda qalıb."); return; }

    const body = JSON.stringify(input);
    if (pending.current && pending.current.body !== body) {
      setFailure("Əvvəlki nəticə məlum deyil. Yoxlamaq üçün eyni məlumatla yenidən göndərin.");
      return;
    }
    const key = pending.current?.key ?? crypto.randomUUID();
    pending.current = { body, key };
    sending.current = true;
    setBusy(true);
    try {
      const result = await fetch("/api/v1/recurring-expenses", {
        method: "POST", cache: "no-store", body, signal: AbortSignal.timeout(20_000),
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      });
      if ([400, 401, 403, 409, 422].includes(result.status)) {
        pending.current = null;
        setFailure(result.status === 401 || result.status === 403
          ? "Sessiyanızı, ev üzrə icazəni və abunəni yoxlayın."
          : "Aylıq xərc qeydə alınmadı. Məlumatı yoxlayın.");
        return;
      }
      if (result.status !== 201) throw new Error("recurring_expense_not_acknowledged");
      const { data } = await result.json();
      const saved = parseRecurringExpense(data);
      if (!saved || saved.property_id !== input.property_id || saved.title !== input.title ||
          saved.category !== input.category || saved.day_of_month !== input.day_of_month ||
          saved.fixed_minor !== input.fixed_minor || !saved.enabled) throw new Error("invalid_recurring_expense_ack");
      pending.current = null;
      setMessage("Aylıq xərc planı saxlanıldı. Ödəniş qeydə alınmadı.");
      form.reset();
    } catch {
      setFailure("Saxlanma təsdiqlənmədi. Eyni məlumatla yenidən cəhd edin.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <details className={styles.decision}>
    <summary>Aylıq xərc planı</summary>
    <form className={styles.form} onSubmit={submit} aria-busy={busy}>
      <fieldset disabled={busy}>
        <legend>Aylıq qaralama</legend>
        <label htmlFor="recurring-property">Ev</label>
        <select id="recurring-property" name="property" required>
          {properties.map((property) => <option key={property.id} value={property.id}>{property.name} · {property.area}</option>)}
        </select>
        <label>Başlıq<input name="title" required maxLength={160} /></label>
        <label>Kateqoriya<select name="category">
          {Object.entries(expenseCategoryLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select></label>
        <label>Ayın günü<input name="day" type="number" required min={1} max={31} defaultValue={1} /></label>
        <label>Sabit məbləğ (AZN)<input name="amount" inputMode="decimal" /></label>
        <p>Məbləğ hər ay dəyişirsə, bu sahəni boş saxlayın.</p>
        <button className="today-primary-action" type="submit">{busy ? "Saxlanır…" : "Planı saxla"}</button>
      </fieldset>
      {failure && <p role="alert">{failure}</p>}
      {message && <p role="status">{message}</p>}
    </form>
  </details>;
}
