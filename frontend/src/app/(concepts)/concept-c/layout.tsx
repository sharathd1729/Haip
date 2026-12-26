import type { Metadata } from "next";
import { Hanken_Grotesk, Lora } from "next/font/google";

const body = Hanken_Grotesk({ subsets: ["latin"], variable: "--c-body", display: "swap" });
const display = Lora({ subsets: ["latin"], variable: "--c-display", display: "swap" });

export const metadata: Metadata = {
  title: "Concept C · Hospitality intelligence ecosystem",
};

export default function ConceptCLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${body.variable} ${display.variable}`}>{children}</div>;
}
