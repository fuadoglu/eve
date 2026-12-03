import { MobileShell } from "@/design/mobile-shell";
import { PropertyDirectory } from "./property-directory";

export const metadata = {
  title: "Mənzillər | Eve",
  robots: { index: false, follow: false },
};

export default function PropertiesPage() {
  return <MobileShell>
    <div className="page-heading">
      <h1>Mənzillər</h1>
    </div>
    <PropertyDirectory />
  </MobileShell>;
}
