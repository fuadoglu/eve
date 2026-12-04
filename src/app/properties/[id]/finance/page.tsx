import Link from "next/link";
import { MobileShell } from "@/design/mobile-shell";
import { bakuToday } from "@/modules/finance/rent-money-view-model";
import { FinanceSummaryView } from "./finance-summary-view";

export const metadata = { title: "Maliyyə hesabatı | Eve", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function FinancePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const from = `${bakuToday().slice(0, 7)}-01`;
  const next = new Date(`${from}T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return <MobileShell>
    <header className="page-heading">
      <Link href="/properties">Evlər</Link>
      <h1>Maliyyə hesabatı</h1>
    </header>
    <FinanceSummaryView key={id} propertyId={id} initial={{ from, to: next.toISOString().slice(0, 10) }} />
  </MobileShell>;
}
