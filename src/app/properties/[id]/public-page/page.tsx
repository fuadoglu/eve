import Link from "next/link";
import { MobileShell } from "@/design/mobile-shell";
import { PublicPageEditor } from "./public-page-editor";

export const metadata = {
  title: "İctimai ev səhifəsi | Eve",
  robots: { index: false, follow: false },
};

export default async function PublicPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MobileShell>
    <header className="page-heading">
      <Link href="/properties">Evlər</Link>
      <h1>İctimai ev səhifəsi</h1>
    </header>
    <PublicPageEditor key={id} propertyId={id} />
  </MobileShell>;
}
