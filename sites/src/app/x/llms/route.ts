import { type NextRequest } from "next/server";
import { getLive, siteHost } from "@/lib/haip";
import { buildLlmsTxt } from "@/lib/llms";

export async function GET(req: NextRequest) {
  const host = siteHost(req.headers.get("x-forwarded-host") || req.headers.get("host"));
  if (!host) return new Response("Unknown site", { status: 400 });
  const live = await getLive(host).catch(() => null);
  if (!live) return new Response("Not found", { status: 404 });
  const body = buildLlmsTxt(live, host);
  return new Response(body, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=3600",
    },
  });
}
