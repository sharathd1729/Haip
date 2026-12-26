import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";

// Concept E: IBM Plex Sans for text and headings, IBM Plex Mono for figures and labels. One family per next/font call.
const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-e-sans",
  display: "swap",
});
const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-e-mono",
  display: "swap",
});

export const metadata: Metadata = { title: "Concept E" };

export default function ConceptELayout({ children }: { children: React.ReactNode }) {
  return <div className={`${plexSans.variable} ${plexMono.variable}`}>{children}</div>;
}
