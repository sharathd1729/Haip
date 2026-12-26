import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";

// Concept A: Geist for display + body, Geist Mono for data labels. One family per next/font call, variable, no weight list.
const geist = Geist({ subsets: ["latin"], variable: "--font-a-sans", display: "swap" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-a-mono", display: "swap" });

export const metadata: Metadata = { title: "Concept A" };

export default function ConceptALayout({ children }: { children: React.ReactNode }) {
  return <div className={`${geist.variable} ${geistMono.variable}`}>{children}</div>;
}
