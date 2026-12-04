"use client";

import { useRef, useState, type FormEvent } from "react";
import { formatAznMinor, parseAznMinor } from "../reservations/reservation-contract.ts";
import { bakuToday } from "./rent-money-view-model.ts";
import { parseExpense, type Expense } from "./expense-list-contract.ts";
import styles from "./expense-entry.module.css";

export function ExpensePaymentForm({ expense, onPayment, onRefresh }: {
  expense: Expense;
  onPayment: (updated: Expense) => void;
  onRefresh: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(bakuToday);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const pending = useRef<{ body: string; key: string } | null>(null);
  const remaining = expense.amount_minor - expense.paid_minor;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || stale) return;
    setError("");
    const minor = parseAznMinor(amount, false);
    if (minor === null || minor > remaining || !date) {
      setError("Tarixi və məbləği yoxlayın. Ödəniş qalan məbləği aşa bilməz.");
      return;
    }
    if (!navigator.onLine) { setError("Bağlantı yoxdur. Məlumatlar formda qalıb."); return; }

    const body = JSON.stringify({
      expected_version: expense.version, amount_minor: minor, occurred_on: date,
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    if (pending.current && pending.current.body !== body) {
      setError("Əvvəlki ödənişin nəticəsi məlum deyil. Siyahını yeniləyib qalığı yoxlayın.");
      setStale(true);
      return;
    }
    const key = pending.current?.key ?? crypto.randomUUID();
    pending.current = { body, key };
    inFlight.current = true;
    setBusy(true);
    try {
      const response = await fetch(`/api/v1/expenses/${expense.id}/payments`, {
        method: "POST", cache: "no-store", body,
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        signal: AbortSignal.timeout(20_000),
      });
      if ([401, 403, 409, 422].includes(response.status)) {
        setStale(true);
        setError("Ödəniş qeydi tamamlanmadı. Siyahını yeniləyib qalığı və icazənizi yoxlayın.");
        return;
      }
      if (response.status !== 201) throw new Error("expense_payment_not_acknowledged");
      const { data } = await response.json();
      const updated = parseExpense(data);
      if (!updated || updated.id !== expense.id || updated.version <= expense.version ||
          updated.approval !== "approved" || updated.paid_minor < expense.paid_minor + minor) {
        throw new Error("invalid_expense_payment_acknowledgement");
      }
      pending.current = null;
      onPayment(updated);
    } catch {
      setError("Ödəniş qeydi təsdiqlənmədi. Eyni məlumatla yenidən cəhd edin.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <details className={styles.decision}>
    <summary>Ödəniş qeyd et</summary>
    <form onSubmit={submit} aria-busy={busy}>
      <p>Qalan məbləğ: {formatAznMinor(remaining)}</p>
      {error && <p role="alert">{error}</p>}
      {stale ? <button className="today-secondary-action" type="button" onClick={onRefresh}>Siyahını yenilə</button>
        : <>
          <label>Ödəniş məbləği (AZN)<input required inputMode="decimal" disabled={busy} value={amount}
            onChange={(event) => setAmount(event.target.value)} /></label>
          <label>Ödəniş tarixi<input required type="date" disabled={busy} value={date}
            onChange={(event) => setDate(event.target.value)} /></label>
          <label>Ödəniş qeydi<textarea maxLength={2000} disabled={busy} value={note}
            onChange={(event) => setNote(event.target.value)} /></label>
          <button className="today-primary-action" type="submit" disabled={busy}>Ödənişi saxla</button>
        </>}
    </form>
  </details>;
}
