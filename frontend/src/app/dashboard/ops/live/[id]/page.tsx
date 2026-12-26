"use client";
// One request (drawing OpsRequest): the chat with the guest, what happened minute by minute, the booking, the same problem before.
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { BellRing, Check, ChevronLeft, ImagePlus, MapPin, MessageCircle, Navigation, Send, Smartphone, TriangleAlert, UserCheck, Wrench, type LucideIcon } from "lucide-react";
import api from "@/lib/api";
import { useCan } from "@/lib/access";
import { EXPENSE_LABELS } from "@/lib/ops";
import { useSegment } from "@/lib/segments";
import { askTitle, countdown, dates, first, timeOf, type RequestDetail } from "@/lib/opsPortal";
import { Drawer } from "@/components/ui/kit";
import { GiveDrawer } from "@/components/ops/portal/GiveDrawer";
import { useAct } from "@/components/ops/portal/useAct";
import { c, Loaded, Pill, useNow } from "@/components/ops/portal/kit";

const EVENT_ICON: Record<string, LucideIcon> = {
  created: Smartphone, alerted: BellRing, escalated: BellRing, repeated: BellRing, acknowledged: Check, assigned: UserCheck, on_way: Navigation, resolved: Wrench,
  confirm_asked: MessageCircle, guest_confirmed: UserCheck, location_shared: MapPin,
};
const BAD = new Set(["reopened", "resolve_breached", "roster_gap", "exhausted", "delivery_failed", "declined"]);

function Chat({ r, write }: { r: RequestDetail; write: boolean }) {
  const act = useAct();
  const [text, setText] = useState("");
  const [note, setNote] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const who = first(r.guest_name) || "the guest";
  const open = r.stage !== "done";
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [r.messages.length]);
  const send = () => {
    const body = new FormData();
    body.set("text", text.trim()); body.set("note", String(note));
    if (file) body.set("file", file);
    act.mutate({ path: `/ops/requests/${r.id}/messages`, body }, { onSuccess: () => { setText(""); setFile(null); } });
  };
  return (
    <section className={`${c.card} ${c.chat}`} aria-label={`Chat with ${who}`}>
      <div className={c.chatHead}><h2 className={c.h2}>Chat with {who}</h2><p className={c.tiny}>{r.source === "guest_app" ? `${who[0].toUpperCase()}${who.slice(1)} sees this in the guest app` : "Asked on WhatsApp"}</p></div>
      <div className={c.talk}>
        {r.messages.length === 0 && <div className={c.msg}><p>{r.text ?? r.label}</p><small>{who}, {timeOf(r.asked_at)}</small></div>}
        {r.messages.map(m => (
          <div key={m.id} className={c.msg} data-side={m.side}>
            <p>{/* eslint-disable-next-line @next/next/no-img-element */}{m.photo && <img src={m.photo} alt={`Photo from ${m.author ?? who}`} />}{m.body}</p>
            <small>{m.side === "note" ? "Only the team sees this. " : ""}{first(m.author) || who}, {timeOf(m.at)}</small>
          </div>
        ))}
        {write && open && r.source === "guest_app" && <div className={`${c.row} ${c.wrap}`}>{r.quick_replies.map(q => <button key={q} type="button" className={c.chip} onClick={() => { setText(q); setNote(false); }}>{q}</button>)}</div>}
        <div ref={end} />
      </div>
      {write && open && <form className={c.write} style={{ flexWrap: "wrap" }} onSubmit={e => { e.preventDefault(); if (text.trim() || file) send(); }}>
        <button type="button" className={c.chip} style={{ minHeight: 44 }} aria-pressed={note} onClick={() => setNote(!note)}>Team note</button>
        <label className={c.btn} data-icon title="Add a photo"><ImagePlus size={18} aria-hidden /><span className="sr-only">Add a photo</span><input type="file" accept="image/*" className="sr-only" onChange={e => setFile(e.target.files?.[0] ?? null)} /></label>
        <input className={c.input} style={{ minWidth: 180 }} value={text} maxLength={1000} onChange={e => setText(e.target.value)} aria-label="Message" placeholder={file ? file.name : note ? "Write a note for the team" : `Write to ${who}, in any language`} />
        <button type="submit" className={c.btn} data-main disabled={act.isPending || !(text.trim() || file)}><Send size={18} aria-hidden />{note ? "Save" : "Send"}</button>
      </form>}
    </section>
  );
}

function FixedDrawer({ r, open, onClose }: { r: RequestDetail; open: boolean; onClose: () => void }) {
  const act = useAct();
  const [cause, setCause] = useState(r.cause ?? ""), [note, setNote] = useState(""), [file, setFile] = useState<File | null>(null);
  const save = () => {
    const body = new FormData();
    body.set("cause", cause.trim()); body.set("note", note.trim());
    if (file) body.set("file", file);
    act.mutate({ path: `/ops/requests/${r.id}/fixed`, body, done: "Marked as fixed. The guest is asked if it is." }, { onSuccess: onClose });
  };
  return (
    <Drawer open={open} onOpenChange={o => !o && onClose()} title="Mark as fixed" description="The guest is then asked if it is fixed."
      footer={<button type="button" className={c.btn} data-main disabled={act.isPending} onClick={save}><Check size={18} aria-hidden />It is fixed</button>}>
      <div className={c.form}>
        {r.causes.length > 0 && <div className={`${c.row} ${c.wrap}`}>{r.causes.map(x => <button key={x} type="button" className={c.chip} aria-pressed={cause === x} onClick={() => setCause(x)}>{x}</button>)}</div>}
        <label className={c.field}>What was wrong<input className={c.input} maxLength={80} value={cause} onChange={e => setCause(e.target.value)} placeholder="For example: gas was low" /></label>
        <label className={c.field}>Message to the guest (you can skip this)<textarea className={c.input} rows={3} maxLength={500} value={note} onChange={e => setNote(e.target.value)} /></label>
        <label className={c.field}>Photo (you can skip this)<input type="file" accept="image/*" onChange={e => setFile(e.target.files?.[0] ?? null)} /></label>
      </div>
    </Drawer>
  );
}

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const KINDS: Record<string, string> = { refund: "Refund", discount: "Discount", complimentary_addon: "Free extra", voucher: "Voucher" };

/** Bills tied to this request, and the compensation asked for on it. A manager with both Operations and money rights decides. */
function MoneyBits({ r, write, decide }: { r: RequestDetail; write: boolean; decide: boolean }) {
  const act = useAct();
  const [sheet, setSheet] = useState<"expense" | "comp" | "offer" | null>(null);
  const [offer, setOffer] = useState({ stay_change: "late_check_out", new_time: "", amount: "", url: "" });
  const [f, setF] = useState({ category: "repair", amount: "", vendor: "", kind: "discount", reason: "" });
  const comps = r.compensations ?? [], bills = r.expenses ?? [];
  const close = () => setSheet(null);
  const addExpense = () => act.mutate({ path: `/ops/requests/${r.id}/expenses`, body: { category: f.category, amount: Number(f.amount), vendor: f.vendor.trim() || undefined }, done: "Bill added" }, { onSuccess: () => { close(); setF(p => ({ ...p, amount: "", vendor: "" })); } });
  const askComp = () => act.mutate({ path: "/ops/compensations", body: { stay_id: r.stay!.id, ops_item_id: r.id, kind: f.kind, amount_paise: Math.round(Number(f.amount) * 100), reason: f.reason.trim() }, done: "Asked. A manager decides." }, { onSuccess: () => { close(); setF(p => ({ ...p, amount: "", reason: "" })); } });
  const makeOffer = () => act.mutate({ path: `/ops/requests/${r.id}/stay-change-offer`, body: { stay_change: offer.stay_change, new_time: offer.new_time || undefined, amount: offer.amount.trim() ? Number(offer.amount) : undefined } },
    { onSuccess: d => setOffer(p => ({ ...p, url: (d as { pay_url?: string }).pay_url ?? "" })) });
  return (
    <>
      {bills.length > 0 && <div className={c.fact}><span>Bills for this request</span><span>{inr(r.expense_total ?? 0)}</span></div>}
      {comps.map(x => (
        <div key={x.id} className={c.fact}>
          <span>{KINDS[x.kind] ?? x.kind}: {x.reason}</span>
          <span>{inr(x.amount_rupees)}, {x.status === "posted" ? "approved" : x.status}
            {x.status === "pending" && decide && <>
              {" "}<button type="button" className={c.chip} disabled={act.isPending} onClick={() => act.mutate({ path: `/ops/compensations/${x.id}/approve`, done: "Approved and booked" })}>Approve</button>
              {" "}<button type="button" className={c.chip} disabled={act.isPending} onClick={() => act.mutate({ path: `/ops/compensations/${x.id}/decline`, done: "Declined" })}>Decline</button>
            </>}
          </span>
        </div>
      ))}
      {write && <div className={`${c.row} ${c.wrap}`} style={{ padding: "8px 0" }}>
        <button type="button" className={c.btn} onClick={() => setSheet("expense")}>Add expense</button>
        <button type="button" className={c.btn} onClick={() => setSheet("comp")}>Request compensation</button>
        <button type="button" className={c.btn} onClick={() => { setOffer(p => ({ ...p, url: "" })); setSheet("offer"); }}>Offer stay change</button>
      </div>}
      <Drawer open={sheet === "expense"} onOpenChange={o => !o && close()} title="Add expense" description="A bill for this request, such as a part or a taxi."
        footer={<button type="button" className={c.btn} data-main disabled={act.isPending || !(Number(f.amount) > 0)} onClick={addExpense}>Add</button>}>
        <div className={c.form}>
          <label className={c.field}>What for<select className={c.input} value={f.category} onChange={e => setF(p => ({ ...p, category: e.target.value }))}>{Object.entries(EXPENSE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className={c.field}>Amount (₹)<input className={c.input} inputMode="decimal" value={f.amount} onChange={e => setF(p => ({ ...p, amount: e.target.value }))} /></label>
          <label className={c.field}>Shop or vendor (optional)<input className={c.input} maxLength={120} value={f.vendor} onChange={e => setF(p => ({ ...p, vendor: e.target.value }))} /></label>
        </div>
      </Drawer>
      <Drawer open={sheet === "offer"} onOpenChange={o => !o && close()} title="Offer a stay change" description="The guest pays one link and the booking changes by itself."
        footer={<button type="button" className={c.btn} data-main disabled={act.isPending} onClick={makeOffer}>Make payment link</button>}>
        <div className={c.form}>
          <label className={c.field}>What<select className={c.input} value={offer.stay_change} onChange={e => setOffer(p => ({ ...p, stay_change: e.target.value }))}><option value="early_check_in">Early check-in</option><option value="late_check_out">Late check-out</option><option value="extra_night">Extra night</option></select></label>
          {offer.stay_change !== "extra_night" && <label className={c.field}>New time (optional)<input type="time" className={c.input} value={offer.new_time} onChange={e => setOffer(p => ({ ...p, new_time: e.target.value }))} /></label>}
          <label className={c.field}>Amount (₹, only if no price is set for it)<input className={c.input} inputMode="decimal" value={offer.amount} onChange={e => setOffer(p => ({ ...p, amount: e.target.value }))} /></label>
          {offer.url && <label className={c.field}>Payment link<input className={c.input} readOnly value={offer.url} onFocus={e => e.currentTarget.select()} /></label>}
          {offer.url && <button type="button" className={c.btn} onClick={() => void navigator.clipboard?.writeText(offer.url)}>Copy link</button>}
        </div>
      </Drawer>
      <Drawer open={sheet === "comp"} onOpenChange={o => !o && close()} title="Request compensation" description="A manager approves it before it is booked."
        footer={<button type="button" className={c.btn} data-main disabled={act.isPending || !(Number(f.amount) > 0) || f.reason.trim().length < 2} onClick={askComp}>Ask</button>}>
        <div className={c.form}>
          <label className={c.field}>What<select className={c.input} value={f.kind} onChange={e => setF(p => ({ ...p, kind: e.target.value }))}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className={c.field}>Amount (₹)<input className={c.input} inputMode="decimal" value={f.amount} onChange={e => setF(p => ({ ...p, amount: e.target.value }))} /></label>
          <label className={c.field}>Why<textarea className={c.input} rows={3} maxLength={500} value={f.reason} onChange={e => setF(p => ({ ...p, reason: e.target.value }))} /></label>
        </div>
      </Drawer>
    </>
  );
}

function Screen({ r }: { r: RequestDetail }) {
  const can = useCan();
  const now = useNow(), act = useAct(), write = can("ops.write"), words = useSegment().booking;
  const decide = can("ops.manage") && can("money.manage");
  const [sheet, setSheet] = useState<"give" | "fixed" | "way" | null>(null);
  const t = countdown(r, now), who = first(r.guest_name) || "The guest", open = r.stage !== "done" && r.stage !== "check";
  const waited = r.accepted_at && r.asked_at ? Math.round((new Date(r.accepted_at).getTime() - new Date(r.asked_at).getTime()) / 1000) : null;
  return (
    <div className={c.page}>
      <div className={`${c.row} ${c.wrap}`} style={{ gap: 16 }}>
        <Link href="/dashboard/ops/live" className={c.btn} data-icon aria-label="Back to live requests"><ChevronLeft size={18} aria-hidden /></Link>
        <div style={{ flex: 1, minWidth: 200 }}><h1 className={c.h1} style={{ fontSize: 27 }}>{askTitle(r)}</h1><p className={c.sub}>{[r.guest_name, r.unit].filter(Boolean).join(", ")}</p></div>
        {t && <Pill tone={t.tone} clock={t.clock}>{t.text}{r.stage === "accepted" && t.clock && !t.text.endsWith("late") ? " to fix" : ""}</Pill>}
        {write && open && <>
          <button type="button" className={c.btn} onClick={() => setSheet("give")}>{r.helper ? "Give to someone else" : "Give to someone"}</button>
          {r.stage === "received" ? <button type="button" className={c.btn} data-main disabled={act.isPending} onClick={() => act.mutate({ path: `/ops/requests/${r.id}/accept`, done: "It is yours now" })}>I&apos;ll take it</button>
            : <>{r.stage === "accepted" && <button type="button" className={c.btn} onClick={() => setSheet("way")}><Navigation size={18} aria-hidden />On the way</button>}
              <button type="button" className={c.btn} data-main onClick={() => setSheet("fixed")}><Check size={18} aria-hidden />Mark as fixed</button></>}
        </>}
      </div>
      <div className={c.one}>
        <Chat r={r} write={write} />
        <aside className={c.aside}>
          <section className={`${c.card} ${c.pad}`} style={{ paddingBottom: 4 }}>
            <h2 className={c.h2} style={{ marginBottom: 12 }}>What happened</h2>
            {r.events.map((e, i) => { const I = BAD.has(e.event) ? TriangleAlert : EVENT_ICON[e.event] ?? Check; return (
              <div key={i} className={c.step}><div className={c.line}><span className={`${c.dot} ${c.tone}`} data-tone={BAD.has(e.event) ? "red" : "green"}><I size={16} aria-hidden /></span></div>
                <div className={c.stepText}>{e.text}<p className={c.tiny}>{timeOf(e.at, true)}{e.event === "acknowledged" && waited !== null && waited < 3600 ? `, in ${waited < 60 ? `${waited} seconds` : `${Math.round(waited / 60)} min`}` : ""}</p></div></div>); })}
            {r.stage !== "done" && <div className={c.step}><div className={c.line}><span className={`${c.dot} ${c.tone}`} data-tone="red"><UserCheck size={16} aria-hidden /></span></div><div className={c.stepText}>{who} confirms it is fixed<p className={c.tiny}>Waiting</p></div></div>}
          </section>
          {(r.stay || r.same_before.count > 0) && <section className={`${c.card} ${c.pad}`} style={{ paddingBottom: 6 }}>
            <h2 className={c.h2} style={{ marginBottom: 8 }}>{who}&apos;s {words.one}</h2>
            {r.stay && <>
              <div className={c.fact}><span>{words.One}</span><span>{dates(r.stay.check_in, r.stay.check_out)}, {r.stay.guests} {r.stay.guests === 1 ? "guest" : "guests"}</span></div>
              {r.stay.children > 0 && <div className={c.fact}><span>Travelling with</span><span>{r.stay.children === 1 ? "1 child" : `${r.stay.children} children`}</span></div>}
              {r.stay.extras.length > 0 && <div className={c.fact}><span>Extras</span><span>{r.stay.extras.join(", ")}</span></div>}
              {r.stay.notes && <div className={c.fact}><span>Note</span><span>{r.stay.notes}</span></div>}
              <MoneyBits r={r} write={write} decide={decide} />
            </>}
            <div className={c.fact}><span>Same problem before</span><span>{r.same_before.count === 0 ? "No" : `${r.same_before.count} times in ${r.same_before.days} days`}</span></div>
          </section>}
          {r.same_before.count >= 3 && <section className={`${c.card} ${c.pad} ${c.row} ${c.tone}`} data-tone="amber"><Wrench size={22} aria-hidden /><div><p className={c.title} style={{ fontSize: 14, color: "var(--haip-fg)" }}>This keeps coming back here</p><p className={c.small}>{r.same_before.last_cause ? `Last time: ${r.same_before.last_cause}` : "Repair it before the next guest"}</p></div></section>}
          {r.location && <a className={c.btn} target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${r.location.lat}&mlon=${r.location.lng}#map=16/${r.location.lat}/${r.location.lng}`}><MapPin size={18} aria-hidden />See where the guest is</a>}
        </aside>
      </div>
      <GiveDrawer open={sheet === "give"} onClose={() => setSheet(null)} title={askTitle(r)} duty={r.duty} busy={act.isPending}
        give={(staff_id, name) => act.mutate({ path: `/ops/requests/${r.id}/give`, body: { staff_id }, done: `Given to ${name}` }, { onSuccess: () => setSheet(null) })} />
      {sheet === "fixed" && <FixedDrawer r={r} open onClose={() => setSheet(null)} />}
      <Drawer open={sheet === "way"} onOpenChange={o => !o && setSheet(null)} title="On the way" description="The guest sees how many minutes are left.">
        <div className={`${c.row} ${c.wrap}`}>{[5, 10, 15, 20, 30, 45, 60].map(m => <button key={m} type="button" className={c.btn} disabled={act.isPending} onClick={() => act.mutate({ path: `/ops/requests/${r.id}/on-way`, body: { minutes: m }, done: "The guest can see it" }, { onSuccess: () => setSheet(null) })}>{m} min</button>)}</div>
      </Drawer>
    </div>
  );
}

export default function RequestPage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery<RequestDetail>({ queryKey: ["ops-request", id], queryFn: () => api.get(`/ops/requests/${id}`).then(r => r.data), staleTime: 3_000, refetchInterval: 8_000, refetchOnWindowFocus: true });
  if (q.data === undefined) return <div className={c.page}><Link href="/dashboard/ops/live" className="text-[14px] font-semibold text-primary">Back to live requests</Link><Loaded q={q} what="this request">{() => null}</Loaded></div>;
  return <Loaded q={q} what="this request">{r => <Screen r={r} />}</Loaded>;
}
