"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatAznMinor } from "../reservations/reservation-contract.ts";
import { ExpensePaymentForm } from "./expense-payment.tsx";
import { ExpenseDecisionActions } from "./expense-decision.tsx";
import { expenseCategoryLabels, parseExpensePropertyOption } from "./expense-entry-contract.ts";
import { parseExpenseListQuery, parseExpensePage, type ExpensePage, type Expense } from "./expense-list-contract.ts";
import styles from "./expense-entry.module.css";

const approvalLabels = { proposed: "Təsdiq gözləyir", approved: "Təsdiqlənib", rejected: "Rədd edilib" };
const paymentLabels = { unpaid: "Ödənilməyib", partial: "Qismən ödənilib", paid: "Ödənilib" };

type State =
  | { kind: "loading" | "login" | "forbidden" | "invalid" | "error" }
  | { kind: "ready"; page: ExpensePage; writable: Set<string> };

export function ExpenseHistory({ propertyId, cursor }: { propertyId: string; cursor?: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const params = new URLSearchParams({ property_id: propertyId });
      if (cursor !== undefined) params.set("cursor", cursor);
      const query = parseExpenseListQuery(params);
      if (!query) { setState({ kind: "invalid" }); return; }
      try {
        const response = await fetch(`/api/v1/expenses?${params}`, { signal: controller.signal, cache: "no-store" });
        if (controller.signal.aborted) return;
        if (response.status === 401) { setState({ kind: "login" }); return; }
        if (response.status === 403) { setState({ kind: "forbidden" }); return; }
        if (!response.ok) throw new Error("expense_list_unavailable");
        const body: { data?: unknown } = await response.json();
        const page = parseExpensePage(body.data, query);
        if (!page) throw new Error("invalid_expense_list");
        const writable = new Set<string>();
        if (page.items.some(canChangeExpense)) {
          try {
            const options = await fetch("/properties/expenses/options", { signal: controller.signal, cache: "no-store" });
            if (options.ok) {
              const data: { properties?: unknown } = await options.json();
              if (Array.isArray(data.properties)) for (const row of data.properties) {
                const option = parseExpensePropertyOption(row);
                if (option?.can_approve) writable.add(option.id);
              }
            }
          } catch { /* The read-only list stays available. */ }
        }
        if (!controller.signal.aborted) setState({ kind: "ready", page, writable });
      } catch {
        if (!controller.signal.aborted) setState({ kind: "error" });
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt, cursor, propertyId]);

  if (state.kind === "loading") return <p role="status">Xərclər yüklənir…</p>;
  if (state.kind === "login") return <section className="today-empty">
    <p>Sessiyanız bitib.</p><Link className="today-primary-action" href="/login">Daxil ol</Link>
  </section>;
  if (state.kind === "forbidden") return <p role="alert">Bu evin xərclərinə baxmağa icazəniz yoxdur.</p>;
  if (state.kind === "invalid") return <p role="alert">Ev və ya səhifə keçidi düzgün deyil.</p>;
  if (state.kind === "error") return <section className="today-error">
    <p role="alert">Xərc siyahısı yüklənmədi.</p>
    <button className="today-secondary-action" type="button" onClick={() => {
      setState({ kind: "loading" });
      setAttempt((value) => value + 1);
    }}>Yenidən yoxla</button>
  </section>;
  if (state.kind !== "ready") return null;

  function refresh() {
    setNotice("");
    setState({ kind: "loading" });
    setAttempt((value) => value + 1);
  }

  function replaceExpense(updated: Expense, message: string) {
    setState((current) => current.kind === "ready" ? { ...current, page: {
      ...current.page, items: current.page.items.map((item) => item.id === updated.id ? updated : item),
    } } : current);
    setNotice(message);
  }

  return <section aria-label="Ev üzrə xərclər">
    {notice && <p role="status">{notice}</p>}
    {!state.page.items.length ? <p>Bu səhifədə xərc qeydi yoxdur.</p>
      : <ul role="list" className={styles.history}>
        {state.page.items.map((expense) => <li key={expense.id}>
          <h2>{expenseCategoryLabels[expense.category]}</h2>
          <p><time dateTime={expense.occurred_on}>{expense.occurred_on}</time> · {formatAznMinor(expense.amount_minor)}</p>
          {expense.allocations.length > 1 && <p>Bu evin payı: {formatAznMinor(
            expense.allocations.find((item) => item.property_id.toLowerCase() === propertyId.toLowerCase())!.amount_minor
          )}</p>}
          <p>{approvalLabels[expense.approval]} · {paymentLabels[expense.payment_status]}</p>
          {expense.paid_minor > 0 && <p>Ödənilən: {formatAznMinor(expense.paid_minor)}</p>}
          {expense.note && <p>{expense.note}</p>}
          {canChangeExpense(expense) && expense.allocations.every(({ property_id }) => state.writable.has(property_id))
            && (expense.approval === "proposed"
              ? <ExpenseDecisionActions expense={expense} onDecision={(updated) =>
                replaceExpense(updated, updated.approval === "approved" ? "Xərc təsdiqləndi." : "Xərc rədd edildi.")}
                onRefresh={refresh} />
              : <ExpensePaymentForm key={expense.version} expense={expense}
                onPayment={(updated) => replaceExpense(updated, "Ödəniş qeydə alındı.")} onRefresh={refresh} />)}
        </li>)}
      </ul>}
    <nav aria-label="Xərc siyahısı səhifələri" className={styles.pages}>
      {cursor && <Link className="today-secondary-action" href={pageUrl(propertyId)}>İlk səhifə</Link>}
      {state.page.next_cursor && <Link className="today-secondary-action" href={pageUrl(propertyId, state.page.next_cursor)}>Növbəti səhifə</Link>}
    </nav>
  </section>;
}

function canChangeExpense(expense: Expense) {
  return expense.approval === "proposed" ||
    (expense.approval === "approved" && expense.paid_minor < expense.amount_minor);
}

function pageUrl(propertyId: string, cursor?: string) {
  const params = new URLSearchParams({ property_id: propertyId });
  if (cursor) params.set("cursor", cursor);
  return `/properties/expenses/history?${params}`;
}
