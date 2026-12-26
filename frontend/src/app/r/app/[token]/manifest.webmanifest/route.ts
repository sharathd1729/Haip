import { guestLook, THEME_COLOR } from "@/lib/guestLook";

export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const look = await guestLook(token);
  const at = `/r/app/${token}`;
  return Response.json({
    name: look.name, short_name: look.name.slice(0, 12), id: at, start_url: at, scope: "/r/app/", display: "standalone",
    background_color: "#FFFEFB", theme_color: THEME_COLOR[look.theme] ?? THEME_COLOR.evergreen,
    icons: [{ src: `${at}/icon`, sizes: "512x512", type: "image/png", purpose: "any" }],
  }, { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "private, max-age=300" } });
}
