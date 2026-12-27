// On-demand ISR tag revalidation route for HAIP `sites` renderer (Phase 4).
// Constant-time secret check against `X-Revalidate-Secret` header; revalidates granular `next.tags`:
//   site:{domain} | tenant:{id}:media | tenant:{id}:rates | tenant:{id}:reviews
import { revalidateTag } from "next/cache";
import { timingSafeEqual } from "node:crypto";

const TAG_RE = /^(site:[a-z0-9.-]{3,253}|tenant:[a-zA-Z0-9_-]{4,64}:(media|rates|reviews))$/;

function secretMatches(got: string, want: string): boolean {
  if (!want || !got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  const want = process.env.SITES_REVALIDATE_SECRET || "";
  const got = req.headers.get("x-revalidate-secret") || "";
  if (!secretMatches(got, want)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  const rawTags: unknown[] = Array.isArray(body?.tags) ? body.tags : [];
  const tags = rawTags
    .map(t => String(t || "").trim())
    .filter(t => TAG_RE.test(t))
    .slice(0, 50);

  for (const tag of tags) {
    revalidateTag(tag, "max");
  }
  return Response.json({ revalidated: tags });
}
