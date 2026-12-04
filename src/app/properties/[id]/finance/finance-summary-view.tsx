"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { parseFinancePeriod, parseFinanceSummary, type FinancePeriod, type FinanceSummary } from "@/modules/finance/finance-summary-contract";

const labels = [
  ["reservation_value_minor", "Rezervasiya gəliri"],
  ["rent_collected_minor", "Alınan pul"],
  ["refunds_minor", "Kirayə geri ödənişləri"],
  ["approved_expenses_minor", "Təsdiqli xərclər"],
  ["expense_paid_minor", "Faktiki xərc ödənişi"],
  ["deposit_held_minor", "Saxlanılan depozit"],
  ["commission_minor", "Qazanılmış komissiya"],
  ["net_result_minor", "Xərclərdən sonra nəticə"],
] as const;

type State = { kind: "loading" } | { kind: "error"; status: number } | { kind: "ready"; data: FinanceSummary };

export function FinanceSummaryView({ propertyId, initial }: { propertyId: string; initial: FinancePeriod }) {
  const [period, setPeriod] = useState(initial);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const query = new URLSearchParams(period);
        const response = await fetch(`/api/v1/properties/${encodeURIComponent(propertyId)}/finance?${query}`, {
          cache: "no-store", signal: controller.signal,
        });
        const data = response.ok ? parseFinanceSummary((await response.json()).data, propertyId, period) : null;
        if (!controller.signal.aborted) setState(data ? { kind: "ready", data }
          : { kind: "error", status: response.ok ? 503 : response.status });
      } catch {
        if (!controller.signal.aborted) setState({ kind: "error", status: 503 });
      }
    }
    void load();
    return () => controller.abort();
  }, [period, propertyId, attempt]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const value = parseFinancePeriod(values.get("from"), values.get("to"));
    setInvalid(!value);
    if (!value) return;
    setState({ kind: "loading" });
    setPeriod(value);
  }

  return <>
    <form className="state-card" onSubmit={submit} aria-describedby="finance-period">
      <h2>Hesabat dövrü</h2>
      <p id="finance-period">Dövr başlanğıc günündən bitmə tarixinin əvvəlinədək olan günləri əhatə edir.</p>
      <p><label>Başlanğıc tarixi <input name="from" type="date" required defaultValue={initial.from} /></label></p>
      <p><label>Bitmə tarixi <input name="to" type="date" required defaultValue={initial.to} /></label></p>
      {invalid && <p role="alert">Bitmə tarixi başlanğıcdan sonra olmalıdır.</p>}
      <button className="today-primary-action" type="submit">Hesabatı göstər</button>
    </form>
    {state.kind === "loading" && <p role="status">Hesabat yüklənir…</p>}
    {state.kind === "error" && <section className="state-card">
      <p role="alert">{state.status === 401 ? "Hesabat üçün hesabınıza daxil olun."
        : state.status === 403 || state.status === 404 ? "Bu evin maliyyə hesabatı əlçatan deyil."
          : "Hesabat yüklənmədi. Yenidən cəhd edin."}</p>
      {state.status === 401 ? <Link href="/login">Daxil ol</Link>
        : <button className="today-secondary-action" type="button" onClick={() => {
          setState({ kind: "loading" });
          setAttempt((value) => value + 1);
        }}>Yenidən yoxla</button>}
    </section>}
    {state.kind === "ready" && <section className="state-card" aria-labelledby="finance-results">
      <h2 id="finance-results">Dövrün nəticəsi</h2>
      <dl>{labels.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{formatAzn(state.data[key])}</dd></div>)}</dl>
    </section>}
  </>;
}

function formatAzn(minor: number): string {
  const amount = BigInt(minor);
  const absolute = minor < 0 ? -amount : amount;
  const cents = BigInt(100);
  const units = new Intl.NumberFormat("az-AZ").format(absolute / cents);
  const fraction = String(absolute % cents).padStart(2, "0");
  return `${minor < 0 ? "−" : ""}${units},${fraction} ₼`;
}
