import Link from "next/link";
import { MobileShell } from "@/design/mobile-shell";
import { ExpenseHistory } from "@/modules/finance/expense-history.tsx";
import { isFinancePropertyId } from "@/modules/finance/finance-summary-contract";

export const metadata = {
  title: "Xərc siyahısı | Eve",
  robots: { index: false, follow: false },
};

export default async function ExpenseHistoryPage({
  searchParams,
}: { searchParams: Promise<{ property_id?: string | string[]; cursor?: string | string[] }> }) {
  const { property_id: propertyId, cursor } = await searchParams;
  return <MobileShell>
    <div className="page-heading">
      <h1>Xərc siyahısı</h1>
      <Link className="today-secondary-action" href="/properties">Mənzillərə qayıt</Link>
      {typeof propertyId === "string" && isFinancePropertyId(propertyId) &&
        <Link className="today-secondary-action" href={`/properties/${propertyId}/finance`}>Maliyyə hesabatı</Link>}
    </div>
    {typeof propertyId === "string" && (cursor === undefined || typeof cursor === "string")
      ? <ExpenseHistory key={`${propertyId}:${cursor ?? ""}`} propertyId={propertyId} cursor={cursor} />
      : <p role="alert">Xərclərə baxmaq üçün ev seçin.</p>}
  </MobileShell>;
}
