export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const at = `/r/team/${(await params).token}`;
  return Response.json({
    name: "My jobs", short_name: "My jobs", id: at, start_url: at, scope: "/r/team/", display: "standalone", background_color: "#F7F3EC", theme_color: "#0F3A2D",
    icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png" }],
  }, { headers: { "Content-Type": "application/manifest+json" } });
}
