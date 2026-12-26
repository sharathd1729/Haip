import type { Metadata } from "next";
import { Instrument_Sans } from "next/font/google";

// Concept B: headings in Instrument Sans; body uses the root layout's Inter (--font-ui).
const heading = Instrument_Sans({ subsets: ["latin"], variable: "--font-b-head", display: "swap" });

export const metadata: Metadata = { title: "Concept B" };

export default function ConceptBLayout({ children }: { children: React.ReactNode }) {
  return <div className={heading.variable}>{children}</div>;
}
