"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { parseAznMinor, formatAznMinor } from "../reservations/reservation-contract.ts";
import { bakuToday } from "./rent-money-view-model.ts";
import { expenseCategoryLabels, parseExpensePropertyOption, type ExpensePropertyOption } from "./expense-entry-contract.ts";
import { parseExpenseProposal, parseExpenseProposalInput, type ExpenseProposalInput } from "./expense-proposal-contract.ts";
import { RecurringExpenseList } from "./recurring-expense-list.tsx";
import { RecurringExpenseForm } from "./recurring-expense-form.tsx";
import styles from "./expense-entry.module.css";

type OptionsState =
  | { kind: "loading" | "login" | "error" }
  | { kind: "ready"; properties: ExpensePropertyOption[] };

export function ExpenseEntry({ initialPlanProperty }: { initialPlanProperty?: string }) {
  const [state, setState] = useState<OptionsState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [plansRevision, setPlansRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/properties/expenses/options", { cache: "no-store", signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 401) { setState({ kind: "login" }); return; }
        if (!response.ok) throw new Error("expense_context_unavailable");
        const data: { properties?: unknown } = await response.json();
        if (!Array.isArray(data.properties)) throw new Error("invalid_expense_context");
        const properties = data.properties.map(parseExpensePropertyOption);
        if (properties.some((property) => property === null)) throw new Error("invalid_expense_context");
        if (!controller.signal.aborted) setState({ kind: "ready", properties: properties.filter((property) => property !== null) });
      } catch {
        if (!controller.signal.aborted) setState({ kind: "error" });
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  if (state.kind === "loading") return <p role="status">Evlər yüklənir…</p>;
  if (state.kind === "login") return <section className="today-empty">
    <h2>Sessiya tələb olunur</h2>
    <Link className="today-primary-action" href="/login">Daxil ol</Link>
  </section>;
  if (state.kind === "error") return <section className="today-error">
    <p role="alert">Xərc üçün ev siyahısı yüklənmədi.</p>
    <button className="today-secondary-action" type="button" onClick={() => {
      setState({ kind: "loading" });
      setAttempt((value) => value + 1);
    }}>Yenidən yoxla</button>
  </section>;
  if (state.kind !== "ready") return null;
  if (!state.properties.length) return <section className="today-empty">
    <h2>Xərc üçün ev yoxdur</h2>
    <p>Xərc əlavə etmək üçün sınaq müddəti və ya abunəsi qüvvədə olan evə girişiniz olmalıdır.</p>
    <Link className="today-secondary-action" href="/properties">Mənzillərə qayıt</Link>
  </section>;
  const managed = state.properties.filter(({ can_approve }) => can_approve);
  return <>
    <ExpenseForm properties={state.properties} />
    {managed.length > 0 && <>
      <RecurringExpenseForm properties={managed} onSaved={() => setPlansRevision((value) => value + 1)} />
      <RecurringExpenseList key={`${initialPlanProperty ?? ""}:${plansRevision}`} properties={managed} initialProperty={initialPlanProperty} />
    </>}
  </>;
}

function ExpenseForm({ properties }: { properties: ExpensePropertyOption[] }) {
  const [propertyId, setPropertyId] = useState(properties.length === 1 ? properties[0].id : "");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState<ExpenseProposalInput["category"]>("utilities");
  const [date, setDate] = useState(bakuToday);
  const [dueOn, setDueOn] = useState("");
  const [note, setNote] = useState("");
  const [split, setSplit] = useState(false);
  const [shares, setShares] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [login, setLogin] = useState(false);
  const inFlight = useRef(false);
  const retryKeys = useRef(new Map<string, string>());
  const property = properties.find((option) => option.id === propertyId);
  const peers = property ? properties.filter((option) => option.owner_account_id === property.owner_account_id) : [];
  const splitOptions = [property, ...peers.filter((option) => option.id !== propertyId)]
    .filter((option) => option !== undefined);
  const approvedOnCreate = property?.can_approve && (!split ||
    peers.every((option) => !shares[option.id]?.trim() || option.can_approve));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    setError(""); setSuccess(""); setLogin(false);
    const total = parseAznMinor(amount, false);
    const allocations = split
      ? splitOptions.filter((option) => option.id === propertyId || shares[option.id]?.trim())
        .map((option) => ({ property_id: option.id, amount_minor: parseAznMinor(shares[option.id] ?? "", false) }))
      : [{ property_id: propertyId, amount_minor: total }];
    const input = parseExpenseProposalInput({
      category, amount_minor: total, allocations, occurred_on: date,
      ...(dueOn ? { due_on: dueOn } : {}), ...(note.trim() ? { note: note.trim() } : {}),
    });
    if (!property || !input) {
      setError(split ? "Payların cəmi xərclə eyni olmalıdır. Məbləğ və tarixi yoxlayın."
        : "Evi, xərci və tarixi yoxlayın.");
      return;
    }
    if (!navigator.onLine) { setError("Bağlantı yoxdur. Məlumatlar formda qalıb."); return; }

    const body = JSON.stringify(input);
    const key = retryKeys.current.get(body) ?? crypto.randomUUID();
    retryKeys.current.set(body, key);
    inFlight.current = true;
    setBusy(true);
    try {
      const response = await fetch("/api/v1/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body, cache: "no-store", signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 401) { setLogin(true); setError("Sessiyanız bitib."); return; }
      if (response.status === 403 || response.status === 404) {
        setError("Seçilmiş evlərdən birində xərc qeyd etmək mümkün deyil. İcazə və abunəni yoxlayın.");
        return;
      }
      if (response.status === 409) { setError("Sorğunu tamamlamaq mümkün olmadı. Eyni məlumatla yenidən cəhd edin."); return; }
      if (response.status === 422) { setError("Xərc məlumatını və bölüşdürməni yoxlayın."); return; }
      if (response.status !== 201) throw new Error("expense_not_acknowledged");
      const { data } = await response.json();
      const result = parseExpenseProposal(data);
      if (!result) throw new Error("invalid_expense_acknowledgement");

      retryKeys.current.delete(body);
      const formatted = formatAznMinor(input.amount_minor);
      setSuccess(result.approval === "approved" ? `${formatted} xərc qeydə alındı. Ödəniş qeydə alınmayıb.`
        : `${formatted} xərc təqdim edildi. Təsdiq gözləyir.`);
      setAmount(""); setNote(""); setDueOn(""); setShares({}); setSplit(false);
    } catch {
      setError("Xərcin saxlanması təsdiqlənmədi. Eyni məlumatla yenidən cəhd edin.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <form className={styles.form} onSubmit={submit} aria-busy={busy}>
    <fieldset disabled={busy}>
      <legend>Xərc məlumatı</legend>
      <div className={styles.field}><label htmlFor="expense-property">Ev</label><select id="expense-property" required value={propertyId} onChange={(event) => {
        setPropertyId(event.target.value); setSplit(false); setShares({});
      }}>
        <option value="">Ev seçin</option>
        {properties.map((option) => <option key={option.id} value={option.id}>{option.name} · {option.area}</option>)}
      </select></div>
      <label>Məbləğ (AZN)<input required inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
      <label>Kateqoriya<select value={category} onChange={(event) => setCategory(event.target.value as ExpenseProposalInput["category"])}>
        {Object.entries(expenseCategoryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Xərc tarixi<input required type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
      {peers.length > 1 && <label className={styles.toggle}>
        <input type="checkbox" checked={split} onChange={(event) => setSplit(event.target.checked)} /> Bölüşdür
      </label>}
      {split && <fieldset>
        <legend>Eyni sahibin evləri üzrə paylar (AZN)</legend>
        {splitOptions.map((option) => <label key={option.id}>{option.name} · {option.area}
          <input inputMode="decimal" required={option.id === propertyId} value={shares[option.id] ?? ""}
            onChange={(event) => setShares((previous) => ({ ...previous, [option.id]: event.target.value }))} />
        </label>)}
      </fieldset>}
      <details>
        <summary>Əlavə məlumat</summary>
        <label>Son ödəniş tarixi<input type="date" value={dueOn} onChange={(event) => setDueOn(event.target.value)} /></label>
        <label>Qeyd<textarea maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} /></label>
      </details>
      <button className="today-primary-action" type="submit">
        {busy ? "Göndərilir…" : approvedOnCreate ? "Xərci qeydə al" : "Xərc təqdim et"}
      </button>
    </fieldset>
    {error && <div role="alert"><p>{error}</p>{login && <Link href="/login">Daxil ol</Link>}</div>}
    {success && <p role="status">{success}</p>}
  </form>;
}
