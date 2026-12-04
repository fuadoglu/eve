import Link from "next/link";
import { MobileShell } from "@/design/mobile-shell";
import { PublicPreviewEditor } from "./public-preview-editor";

export const metadata = {
  title: "İctimai səhifənin önbaxışı | Eve",
  robots: { index: false, follow: false },
};

export default async function PublicPreviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MobileShell>
    <header className="page-heading">
      <Link href="/properties">Mənzillər</Link>
      <h1>İctimai səhifənin önbaxışı</h1>
      <p>Dəyişikliklər bu önbaxışda görünür və dərc edilmir.</p>
    </header>
    <PublicPreviewEditor key={id} propertyId={id} />
  </MobileShell>;
}
