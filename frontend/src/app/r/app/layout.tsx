import type { Viewport } from "next";
import { Cormorant_Garamond, Figtree, Marcellus } from "next/font/google";

// The guest app's own letters (the mock-up's Cormorant Garamond + Figtree; Marcellus for the "classic" look). Fraunces comes
// from the root layout. Guests may zoom, unlike the workspace.
const elegant = Cormorant_Garamond({ subsets: ["latin"], weight: ["700"], variable: "--font-guest-elegant", display: "swap" });
const classic = Marcellus({ subsets: ["latin"], weight: ["400"], variable: "--font-guest-classic", display: "swap", preload: false });
const body = Figtree({ subsets: ["latin"], variable: "--font-guest-body", display: "swap" });

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#FFFEFB", interactiveWidget: "resizes-content" };

export default function GuestAppLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${elegant.variable} ${classic.variable} ${body.variable}`}>{children}</div>;
}
