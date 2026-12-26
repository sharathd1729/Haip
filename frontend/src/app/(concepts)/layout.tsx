import type { Metadata, Viewport } from "next";
import PreviewStrip from "./_shared/PreviewStrip";

// Homepage design concepts (16 Dec 2026): preview routes /concept-a..e and /concepts, for the owner to compare.
// Not the live site: kept out of app/sitemap.ts and marked noindex here.
export const metadata: Metadata = {
  title: { default: "HAIP homepage concepts (preview)", template: "%s · HAIP concept preview" },
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light",
  viewportFit: "cover",
};

export default function ConceptsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <PreviewStrip />
      {children}
    </>
  );
}
