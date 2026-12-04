import { MobileShell } from "@/design/mobile-shell";
import { ExpenseEntry } from "@/modules/finance/expense-entry.tsx";

export const metadata = {
  title: "Yeni xərc | Eve",
  robots: { index: false, follow: false },
};

export default async function ExpenseEntryPage({
  searchParams,
}: { searchParams: Promise<{ property_id?: string | string[] }> }) {
  const requested = (await searchParams).property_id;
  return <MobileShell>
    <div className="page-heading"><h1>Yeni xərc</h1></div>
    <ExpenseEntry initialPlanProperty={typeof requested === "string" ? requested : undefined} />
  </MobileShell>;
}
