import { MobileShell } from "@/design/mobile-shell";
import { ExpenseEntry } from "@/modules/finance/expense-entry.tsx";

export const metadata = {
  title: "Yeni xərc | Eve",
  robots: { index: false, follow: false },
};

export default function ExpenseEntryPage() {
  return <MobileShell>
    <div className="page-heading"><h1>Yeni xərc</h1></div>
    <ExpenseEntry />
  </MobileShell>;
}
