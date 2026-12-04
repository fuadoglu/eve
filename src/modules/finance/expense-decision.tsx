"use client";

import { useRef, useState, type FormEvent } from "react";
import { parseExpense, type Expense } from "./expense-list-contract.ts";
import styles from "./expense-entry.module.css";

export function ExpenseDecisionActions({ expense, onDecision, onRefresh }: {
  expense: Expense;
  onDecision: (updated: Expense) => void;
  onRefresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [showReason, setShowReason] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const sending = useRef(false);
  const keys = useRef(new Map<string, string>());

  async function decide(action: "approve" | "reject", event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (sending.current || stale) return;
    setError("");
    const trimmed = reason.trim();
    if (action === "reject" && (!trimmed || [...trimmed].length > 500)) {
      setError("Rədd səbəbini yazın.");
      return;
    }
    if (!navigator.onLine) { setError("Bağlantı yoxdur. Yenidən cəhd edin."); return; }

    const body = JSON.stringify({ expected_version: expense.version, ...(action === "reject" ? { reason: trimmed } : {}) });
    const fingerprint = `${action}:${body}`;
    const key = keys.current.get(fingerprint) ?? crypto.randomUUID();
    keys.current.set(fingerprint, key);
    sending.current = true;
    setBusy(true);
    try {
      const response = await fetch(`/api/v1/expenses/${expense.id}/${action}`, {
        method: "POST", cache: "no-store", body,
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 409) {
        setStale(true);
        setError("Xərc dəyişib. Siyahını yeniləyin.");
        return;
      }
      if (response.status === 401 || response.status === 403) {
        setStale(true);
        setError("Sessiya, ev üzrə icazə və ya abunə artıq qüvvədə deyil.");
        return;
      }
      if (response.status !== 200) throw new Error("decision_not_acknowledged");
      const { data } = await response.json();
      const updated = parseExpense(data);
      if (!updated || updated.id !== expense.id || updated.version <= expense.version ||
          updated.approval !== (action === "approve" ? "approved" : "rejected")) throw new Error("invalid_decision");
      onDecision(updated);
    } catch {
      setError("Xərc üzrə qərar təsdiqlənmədi. Eyni qərarla yenidən cəhd edin.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <div aria-busy={busy} className={styles.decision}>
    {error && <p role="alert">{error}</p>}
    {stale ? <button className="today-secondary-action" type="button" onClick={onRefresh}>Siyahını yenilə</button>
      : <div className={styles.pages}>
        <button className="today-primary-action" type="button" disabled={busy} onClick={() => void decide("approve")}>Təsdiqlə</button>
        <button className="today-secondary-action" type="button" disabled={busy}
          aria-expanded={showReason} onClick={() => setShowReason((open) => !open)}>Rədd et</button>
      </div>}
    {!stale && showReason && <form onSubmit={(event) => void decide("reject", event)}>
      <label>Rədd səbəbi<textarea required maxLength={500} value={reason} disabled={busy}
        onChange={(event) => setReason(event.target.value)} /></label>
      <button className="today-secondary-action" type="submit" disabled={busy}>Rəddi təsdiqlə</button>
    </form>}
  </div>;
}
