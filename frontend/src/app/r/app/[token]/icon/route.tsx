import { ImageResponse } from "next/og";
import { guestLook, THEME_COLOR } from "@/lib/guestLook";

// The home-screen icon: the business's first letter on its colour (their logo is often wide and would be unreadable here).
export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const look = await guestLook((await params).token);
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: THEME_COLOR[look.theme] ?? THEME_COLOR.evergreen, color: "#fff", fontSize: 300 }}>{look.name[0]?.toUpperCase()}</div>,
    { width: 512, height: 512 },
  );
}
