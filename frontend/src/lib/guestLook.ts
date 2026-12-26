// Server side only: the business's name and colours behind a private link, for the tab title, the home-screen icon and the
// WhatsApp link preview. A bad or old link simply reads as "Your booking".
export interface GuestLook { name: string; theme: string; is_trip: boolean; booking: string }
const FALLBACK: GuestLook = { name: "Your booking", theme: "evergreen", is_trip: false, booking: "stay" };
export const THEME_COLOR: Record<string, string> = { evergreen: "#0F3A2D", ocean: "#0C2A4D", sunset: "#22264B", plum: "#3A1D3F", ink: "#141616" };

export async function guestLook(token: string): Promise<GuestLook> {
  const raw = (process.env.BACKEND_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(/\/$/, "");
  try {
    const r = await fetch(`${raw.endsWith("/api/v1") ? raw : `${raw}/api/v1`}/public/app/${encodeURIComponent(token)}/look`, { next: { revalidate: 300 } });
    return r.ok ? { ...FALLBACK, ...(await r.json()) } : FALLBACK;
  } catch { return FALLBACK; }
}
