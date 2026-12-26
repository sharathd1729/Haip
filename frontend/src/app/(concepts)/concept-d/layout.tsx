import type { Metadata } from "next";
import { Instrument_Serif, Public_Sans } from "next/font/google";

export const metadata: Metadata = { title: "Concept D: editorial" };

// Display: Instrument Serif has one weight (400) plus italic. Body: Public Sans, variable.
const display = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  variable: "--cd-display",
  display: "swap",
});
const body = Public_Sans({ subsets: ["latin"], variable: "--cd-body", display: "swap" });

export default function ConceptDLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${display.variable} ${body.variable}`}>{children}</div>;
}
