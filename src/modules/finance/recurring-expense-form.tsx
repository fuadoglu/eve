"use client";

import { useRef, useState, type FormEvent } from "react";
import { parseAznMinor } from "../reservations/reservation-contract.ts";
import {
  expenseCategoryLabels, parseRecurringExpense, parseRecurringExpenseInput, type ExpensePropertyOption, type RecurringExpense,
} from "./expense-entry-contract.ts";
import styles from "./expense-entry.module.css";

export function RecurringExpenseForm({ properties, plan, onSaved }: {
  properties: ExpensePropertyOption[];
  plan?: RecurringExpense;
  onSaved?: (saved: RecurringExpense) => void;
}) {
  const sending = useRef(false);
  const pending = useRef<{ body: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [failure, setFailure] = useState("");
  const digits = plan?.fixed_minor == null ? null : String(plan.fixed_minor).padStart(3, "0");
  const fixedAmount = digits ? `${digits.slice(0, -2)},${digits.slice(-2)}` : "";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || needsRefresh) return;
    setMessage("");
    setFailure("");
    const form = event.currentTarget;
    const values = new FormData(form);
    const amount = String(values.get("amount") ?? "").trim();
    const minor = amount ? parseAznMinor(amount, false) : null;
    const input = parseRecurringExpenseInput({
      property_id: plan?.property_id ?? values.get("property"), category: values.get("category"),
      day_of_month: Number(values.get("day")), fixed_minor: minor, title: values.get("title"),
    });
    if (!input || (amount && minor === null)) {
      setFailure("Evi, başlığı, ayın gününü və məbləği yoxlayın.");
      return;
    }
    if (!navigator.onLine) { setFailure("Bağlantı yoxdur. Məlumatlar formda qalıb."); return; }

    const { property_id, ...editable } = input;
    const body = JSON.stringify(plan
      ? { ...editable, expected_version: plan.version, enabled: values.has("enabled") }
      : input);
    if (pending.current && pending.current.body !== body) {
      setFailure("Əvvəlki nəticə məlum deyil. Yoxlamaq üçün eyni məlumatla yenidən göndərin.");
      return;
    }
    const key = pending.current?.key ?? crypto.randomUUID();
    pending.current = { body, key };
    sending.current = true;
    setBusy(true);
    try {
      const result = await fetch(plan ? `/api/v1/recurring-expenses/${plan.id}` : "/api/v1/recurring-expenses", {
        method: plan ? "PATCH" : "POST", cache: "no-store", body, signal: AbortSignal.timeout(20_000),
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      });
      if ([400, 401, 403, 409, 422].includes(result.status)) {
        pending.current = null;
        if (plan && [401, 403, 409].includes(result.status)) {
          setNeedsRefresh(true);
          setFailure("Plan və ya icazəniz dəyişib. Siyahını yeniləyin.");
          return;
        }
        setFailure(result.status === 401 || result.status === 403
          ? "Sessiyanızı, ev üzrə icazəni və abunəni yoxlayın."
          : "Aylıq xərc qeydə alınmadı. Məlumatı yoxlayın.");
        return;
      }
      if (result.status !== (plan ? 200 : 201)) throw new Error("recurring_expense_not_acknowledged");
      const { data } = await result.json();
      const saved = parseRecurringExpense(data);
      if (!saved || saved.property_id !== property_id || (plan
        ? saved.id !== plan.id || saved.version <= plan.version
        : saved.title !== input.title || saved.category !== input.category ||
          saved.day_of_month !== input.day_of_month || saved.fixed_minor !== input.fixed_minor || !saved.enabled)) {
        throw new Error("invalid_recurring_expense_ack");
      }
      pending.current = null;
      if (!plan) {
        setMessage("Aylıq xərc planı saxlanıldı. Ödəniş qeydə alınmadı.");
        form.reset();
      }
      onSaved?.(saved);
    } catch {
      setFailure("Saxlanma təsdiqlənmədi. Eyni məlumatla yenidən cəhd edin.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <details className={styles.decision}>
    <summary>{plan ? "Planı dəyiş" : "Aylıq xərc planı"}</summary>
    <form className={styles.form} onSubmit={submit} aria-busy={busy}>
      <fieldset disabled={busy || needsRefresh}>
        <legend>{plan ? "Plan məlumatları" : "Aylıq qaralama"}</legend>
        {!plan && <div className={styles.field}><label htmlFor="recurring-property">Ev</label><select id="recurring-property" name="property" required>
          {properties.map((property) => <option key={property.id} value={property.id}>{property.name} · {property.area}</option>)}
        </select></div>}
        <label>Başlıq<input name="title" required maxLength={160} defaultValue={plan?.title} /></label>
        <label>Kateqoriya<select name="category" defaultValue={plan?.category}>
          {Object.entries(expenseCategoryLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select></label>
        <label>Ayın günü<input name="day" type="number" required min={1} max={31} defaultValue={plan?.day_of_month ?? 1} /></label>
        <label>Sabit məbləğ (AZN)<input name="amount" inputMode="decimal" defaultValue={fixedAmount} /></label>
        <p>Məbləğ hər ay dəyişirsə, bu sahəni boş saxlayın.</p>
        {plan && <label className={styles.toggle}><input type="checkbox" name="enabled" defaultChecked={plan.enabled} /> Plan aktivdir</label>}
        <button className="today-primary-action" type="submit">{busy ? "Saxlanır…" : plan ? "Dəyişiklikləri saxla" : "Planı saxla"}</button>
      </fieldset>
      {failure && <p role="alert">{failure}</p>}
      {message && <p role="status">{message}</p>}
    </form>
  </details>;
}
