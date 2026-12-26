import type { Viewport } from "next";

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#0F3A2D", interactiveWidget: "resizes-content" };
export default function TeamLayout({ children }: { children: React.ReactNode }) { return children; }
