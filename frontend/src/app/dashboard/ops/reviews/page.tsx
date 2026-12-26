"use client";
// Reviews: is the guest happy while they are here (asked on day 2), and what did they say after they left.
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Star } from "lucide-react";
import api from "@/lib/api";
import { useCan } from "@/lib/access";
import { useSegment } from "@/lib/segments";
import { dates } from "@/lib/opsPortal";
import { useAct } from "@/components/ops/portal/useAct";
import { c, Empty, Head, Loaded, Pill } from "@/components/ops/portal/kit";

interface Row { file_id: string; guest: string | null; unit: string | null; check_in: string; check_out: string; asked: boolean; why_not: string | null }
interface Reviews { here: (Row & { said: string | null })[]; left: (Row & { stars: number | null; words: string | null })[]; average: number | null; rated: number; asked: number; ask_on: boolean; review_link: string | null }

const Stars = ({ n }: { n: number }) => <span className={c.stars} role="img" aria-label={`${n} of 5 stars`}>{[1, 2, 3, 4, 5].map(i => <Star key={i} size={17} strokeWidth={1.6} fill={i <= n ? "currentColor" : "none"} aria-hidden />)}</span>;

export default function ReviewsPage() {
  const act = useAct(), can = useCan(), words = useSegment().booking;
  const q = useQuery<Reviews>({ queryKey: ["ops-reviews"], queryFn: () => api.get("/ops/reviews").then(r => r.data), staleTime: 30_000 });
  return (
    <div className={c.page}>
      <Head title="Reviews" sub={`Is the guest happy during the ${words.one}, and what they said after it`}>{q.data?.review_link && <a className={c.btn} href={q.data.review_link} target="_blank" rel="noreferrer"><ExternalLink size={18} aria-hidden />Your Google review page</a>}</Head>
      <Loaded q={q} what="the reviews">{d => <div className={c.reviews}>
        <div className={c.col} style={{ gap: 14 }}>
          <section className={`${c.card} ${c.pad}`} style={{ padding: 22 }}>
            <p className={c.big}>{d.average ?? "–"}</p>{d.average !== null && <Stars n={Math.round(d.average)} />}
            <p className={c.small} style={{ marginTop: 8 }}>{d.left.length === 0 ? "Nobody left in the last 30 days." : `${d.rated} of ${d.left.length} guests rated in the last 30 days.`}</p>
          </section>
          <section className={c.card}><div className={c.setRow} style={{ borderTop: 0 }}><div><p className={c.title}>Ask every guest</p><p className={c.tiny}>On WhatsApp, the day after they leave. Not while a complaint is open.</p></div>
            <button type="button" role="switch" aria-checked={d.ask_on} aria-label="Ask every guest" className={c.switch} disabled={!can("ops.manage") || act.isPending} onClick={() => act.mutate({ path: "/ops/settings", method: "put", body: { review_request_enabled: !d.ask_on }, done: d.ask_on ? "Guests are not asked any more" : "Guests are asked from now on" })} /></div>
            {!d.review_link && <div className={c.setRow}><div><p className={c.title}>Google reviews are not connected</p><p className={c.tiny}>Connect your Google page, then guests get the link to write a review.</p></div><Link className={c.btn} href="/dashboard/settings/integrations">Connect</Link></div>}
          </section>
          <section className={`${c.card} ${c.pad}`} style={{ paddingBottom: 6 }}><h2 className={c.h2} style={{ marginBottom: 10 }}>Here now</h2>
            {d.here.length === 0 && <p className={c.small} style={{ paddingBottom: 10 }}>No guests at the moment.</p>}
            {d.here.map(r => <Link key={r.file_id} href={`/dashboard/ops/files/${r.file_id}`} className={c.person}><div><p className={c.title} style={{ fontSize: 14 }}>{r.guest ?? "Guest"}</p><p className={c.tiny}>{r.unit}</p></div>
              {r.said === "positive" ? <Pill tone="green">All good</Pill> : r.said ? <Pill tone="red">Has a problem</Pill> : <Pill>{r.asked ? "Asked, no answer" : "Not asked yet"}</Pill>}</Link>)}
          </section>
        </div>
        <section className={c.col} aria-label="After they left">
          {d.left.length === 0 && <Empty title="No reviews yet" hint="When a guest leaves, their rating shows here." />}
          {d.left.map(r => (
            <article key={r.file_id} className={`${c.card} ${c.pad} ${c.review}`}>
              <div><p className={c.title}>{r.guest ?? "Guest"}</p><p className={c.tiny}>{[r.unit, dates(r.check_in, r.check_out)].filter(Boolean).join(", ")}</p>{r.words && <p className={c.words}>{r.words}</p>}</div>
              {r.stars ? <Stars n={r.stars} /> : <Pill>{r.asked ? "Asked, no answer" : r.why_not ? "Not asked" : "Not asked yet"}</Pill>}
              {r.stars !== null && r.stars < 4 && <Link className={c.btn} href={`/dashboard/ops/files/${r.file_id}`}>See what happened</Link>}
              {!r.stars && r.why_not && <p className={c.tiny} style={{ flexBasis: "100%" }}>Not asked because: {r.why_not}</p>}
            </article>))}
        </section>
      </div>}</Loaded>
    </div>
  );
}
