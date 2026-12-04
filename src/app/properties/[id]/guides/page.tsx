import Link from "next/link";
import { MobileShell } from "@/design/mobile-shell";
import { GuideWorkspace } from "./guide-workspace";

export const metadata = {
  title: "Təlimatlar | Eve",
  robots: { index: false, follow: false },
};

export default async function GuidesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MobileShell>
    <header className="page-heading">
      <Link href="/properties">Mənzillər</Link>
      <h1>Təlimatlar</h1>
      <p>Dil üzrə qaralamanı hazırlayın. Saxlama təlimatı dərc etmir.</p>
    </header>
    <GuideWorkspace key={id} propertyId={id} />
  </MobileShell>;
}
