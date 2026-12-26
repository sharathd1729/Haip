"use client";
// Accounts › Bank › OTA payouts (plan Phase 4): what Airbnb / Booking.com / MakeMyTrip / Agoda paid out, per booking:
// gross, commission, GST on it, TDS 194-O, TCS, net. Typed, or read from the OTA's payout file (headings guessed, a person
// checks every line and its booking). Saved payouts replace the estimated commission with the real one in the P&L and
// match the bank line of the payout. Backend: /accounts/ota-payouts*, services/ota_payouts.py. Not on the design canvas.
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { errorMessage } from "@/lib/bookings";
import { Card, Drawer, EmptyState, StatusPill } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { Plus, Upload } from "@/lib/icons";
import { channelName, shortDate } from "@/lib/accounts";
import { money } from "@/lib/payables";
import { usePayFrom } from "../bills/BillPanel";

const input = "min-h-12 w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-[16px] text-[var(--haip-fg)]";
const small = "min-h-11 w-full rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-2 text-[16px] tabular-nums";
const lbl = "flex flex-col gap-1.5 text-[14px] font-semibold text-[var(--haip-fg)]";
const hint = "text-[12.5px] font-normal text-[var(--haip-fg-subtle)]";
const num = (v: string) => v.replace(/[^\d.]/g, "");
const r2 = (n: number) => Math.round(n * 100) / 100;

const OTAS = [["airbnb", "Airbnb"], ["bookingcom", "Booking.com"], ["makemytrip", "MakeMyTrip"], ["agoda", "Agoda"], ["goibibo", "Goibibo"], ["vrbo", "Vrbo"]];
const MONEY_COLS = ["gross", "commission", "commission_gst", "tds", "tcs"] as const;
type MoneyCol = (typeof MONEY_COLS)[number];
const COL_LABELS: Record<string, string> = {
  booking_ref: "Booking reference", guest: "Guest name", check_in: "Check-in", gross: "Booking amount (gross)",
  commission: "Commission", commission_gst: "GST on commission", tds: "TDS (194-O)", tcs: "TCS",
};

interface Payout {
  id: string; channel: string; payout_date: string; reference: string | null; gross: number; commission: number; commission_gst: number;
  tds: number; tcs: number; other: number; net: number; status: "posted" | "void"; source: string; filename: string | null;
  lines_count: number; banked: boolean;
}
interface Line { stay_id: string; booking_ref: string; guest: string; gross: string; commission: string; commission_gst: string; tds: string; tcs: string }
interface OpenBooking { stay_id: string; guest: string | null; check_in: string; total: number }

export function OtaPayoutsCard({ month, canEdit }: { month: string | null; canEdit: boolean }) {
  const { toast } = useToast();
  const q = useQuery<{ payouts: Payout[] }>({
    queryKey: ["accounts-ota-payouts", month], enabled: !!month, staleTime: 30_000,
    queryFn: () => api.get("/accounts/ota-payouts", { params: { month } }).then(r => r.data),
  });
  const [open, setOpen] = useState(false);
  const voidIt = useMutation({
    mutationFn: (id: string) => api.post(`/accounts/ota-payouts/${id}/void`, { reason: "Entered by mistake" }),
    onSuccess: () => { toast({ title: "Payout voided", variant: "success" }); q.refetch(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't void it."), variant: "error" }),
  });
  const rows = q.data?.payouts ?? [];
  return (
    <Card className="flex flex-col gap-3 px-4 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 font-[family-name:var(--font-display)] text-[19px] font-semibold text-[var(--haip-fg)]">OTA payouts</h2>
        {canEdit && <button type="button" className="haip-btn-secondary inline-flex min-h-11 items-center gap-1.5 px-4" onClick={() => setOpen(true)}><Plus size={16} />Add payout</button>}
      </div>
      <p className="text-[13.5px] text-[var(--haip-fg-muted)]">What each OTA paid you, booking by booking. Its real commission replaces the estimate in the P&amp;L, and the TDS and TCS they kept count as tax paid for you.</p>
      {q.isPending ? <Skeleton className="h-20" /> : q.isError ? (
        <EmptyState title="Payouts didn't load" action={<button type="button" className="haip-btn-secondary min-h-11 px-4" onClick={() => q.refetch()}>Try again</button>} />
      ) : !rows.length ? <p className="text-[13.5px] text-[var(--haip-fg-subtle)]">No OTA payouts this month.</p> : (
        <ul className="divide-y divide-[var(--haip-border)]">
          {rows.map(p => (
            <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-3 py-2.5 text-[14px]">
              <span className="min-w-0">
                <span className={`block font-semibold ${p.status === "void" ? "text-[var(--haip-fg-subtle)] line-through" : ""}`}>{channelName(p.channel)} · {shortDate(p.payout_date)}</span>
                <span className={`block ${hint}`}>
                  {p.lines_count} booking{p.lines_count === 1 ? "" : "s"} · gross {money(p.gross)} · commission {money(p.commission + p.commission_gst)}
                  {p.tds ? ` · TDS ${money(p.tds)}` : ""}{p.tcs ? ` · TCS ${money(p.tcs)}` : ""}{p.reference ? ` · ${p.reference}` : ""}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {p.banked ? <StatusPill tone="success">In the bank</StatusPill> : p.status === "posted" ? <StatusPill tone="neutral">Bank line not matched</StatusPill> : null}
                <span className="font-semibold tabular-nums">{money(p.net)}</span>
                {canEdit && p.status === "posted" && !p.banked && (
                  <button type="button" className="min-h-10 rounded-full px-2 text-[13px] text-[var(--haip-status-danger-fg)] hover:bg-[var(--hover-bg)]"
                    onClick={() => { if (window.confirm("Void this payout? The books reverse it and the commission goes back to the estimate.")) voidIt.mutate(p.id); }}>Void</button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <PayoutSheet open={open} onOpenChange={setOpen} onDone={() => q.refetch()} />
    </Card>
  );
}

const blankLine = (): Line => ({ stay_id: "", booking_ref: "", guest: "", gross: "", commission: "", commission_gst: "", tds: "", tcs: "" });

function PayoutSheet({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const { toast } = useToast();
  const payFrom = usePayFrom();
  const banks = (payFrom.data?.accounts ?? []).filter(a => a.group === "bank");
  const today = new Date().toISOString().slice(0, 10);
  const [channel, setChannel] = useState("airbnb");
  const [date, setDate] = useState(today);
  const [reference, setReference] = useState("");
  const [account, setAccount] = useState("");
  const [other, setOther] = useState("");
  const [net, setNet] = useState("");
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [file, setFile] = useState<File | null>(null);
  const [headers, setHeaders] = useState<string[] | null>(null);
  const [cols, setCols] = useState<Record<string, string>>({});
  useEffect(() => {
    if (open) { setDate(today); setReference(""); setOther(""); setNet(""); setLines([blankLine()]); setFile(null); setHeaders(null); setCols({}); }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const bookings = useQuery<{ bookings: OpenBooking[] }>({
    queryKey: ["accounts-ota-bookings", channel, date], enabled: open, staleTime: 30_000,
    queryFn: () => api.get("/accounts/ota-payouts/bookings", { params: { channel, on: date } }).then(r => r.data),
  });
  const read = useMutation({
    mutationFn: (columns: Record<string, string>) => {
      const fd = new FormData();
      fd.append("file", file!); fd.append("channel", channel); fd.append("on", date); fd.append("columns", JSON.stringify(columns));
      return api.post("/accounts/ota-payouts/read", fd).then(r => r.data as { headers: string[]; guess?: Record<string, string>; lines: Record<string, string | number | null>[]; unmatched: number });
    },
    onSuccess: d => {
      setHeaders(d.headers);
      if (d.guess) { setCols(d.guess); return; }
      setLines(d.lines.map(l => ({
        stay_id: String(l.stay_id ?? ""), booking_ref: String(l.booking_ref ?? ""), guest: String(l.guest ?? ""),
        ...Object.fromEntries(MONEY_COLS.map(k => [k, l[k] ? String(l[k]) : ""])),
      }) as Line));
      toast({ title: d.unmatched ? `${d.lines.length} lines read, ${d.unmatched} need a booking picked` : `${d.lines.length} lines read`, variant: "success" });
    },
    onError: e => toast({ title: errorMessage(e, "Couldn't read the file."), variant: "error" }),
  });
  useEffect(() => { if (file) read.mutate({}); }, [file]); // eslint-disable-line react-hooks/exhaustive-deps

  const sum = (k: MoneyCol) => r2(lines.reduce((a, l) => a + (Number(l[k]) || 0), 0));
  const expected = r2(sum("gross") - sum("commission") - sum("commission_gst") - sum("tds") - sum("tcs") - (Number(other) || 0));
  const netN = net === "" ? expected : Number(net);
  const used = lines.map(l => l.stay_id).filter(Boolean);
  const problem = useMemo(() => {
    if (!lines.length || lines.some(l => !(Number(l.gross) > 0))) return "Every line needs its booking amount.";
    if (lines.some(l => !l.stay_id)) return "Pick the booking for every line.";
    if (new Set(used).size !== used.length) return "A booking is on two lines.";
    if (Math.abs(netN - expected) > 1) return `The lines come to ${money(expected)} paid out, not ${money(netN)}.`;
    return null;
  }, [lines, used, netN, expected]);
  const save = useMutation({
    mutationFn: () => api.post("/accounts/ota-payouts", {
      channel, payout_date: date, reference: reference.trim() || null, account_id: account || banks[0]?.id || null,
      other: Number(other) || 0, net: netN,
      lines: lines.map(l => ({
        stay_id: l.stay_id, booking_ref: l.booking_ref.trim() || null, guest: l.guest.trim() || null,
        ...Object.fromEntries(MONEY_COLS.map(k => [k, Number(l[k]) || 0])),
      })),
    }),
    onSuccess: () => { toast({ title: "Payout saved", variant: "success" }); onOpenChange(false); onDone(); },
    onError: e => toast({ title: errorMessage(e, "Couldn't save the payout."), variant: "error" }),
  });
  const setLine = (i: number, p: Partial<Line>) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const opts = bookings.data?.bookings ?? [];

  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Add an OTA payout" description="Type it, or read the payout file the OTA gives you."
      footer={
        <div className="flex w-full flex-col gap-2">
          <div className="flex justify-between text-[14px] font-semibold"><span>Paid out</span><span className="tabular-nums">{money(netN || 0)}</span></div>
          {problem && <p className="text-[13px] text-[var(--haip-fg-subtle)]">{problem}</p>}
          <button type="button" className="haip-btn-primary min-h-12 w-full" disabled={!!problem || save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save payout"}</button>
        </div>
      }>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <label className={lbl}>OTA
            <select className={input} value={channel} onChange={e => setChannel(e.target.value)}>
              {OTAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label className={lbl}>Paid on<input type="date" className={input} value={date} max={today} onChange={e => setDate(e.target.value)} /></label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className={lbl}>Into
            <select className={input} value={account || banks[0]?.id || ""} onChange={e => setAccount(e.target.value)}>
              {banks.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className={lbl}>Payout reference <span className={hint}>Optional</span><input className={input} value={reference} maxLength={80} onChange={e => setReference(e.target.value)} /></label>
        </div>

        <label className="haip-btn-secondary inline-flex min-h-12 cursor-pointer items-center justify-center gap-1.5">
          <Upload size={16} />{read.isPending ? "Reading…" : file ? `File: ${file.name}` : "Read the payout file (CSV or Excel)"}
          <input type="file" accept=".csv,.xlsx,.xls,text/csv" className="sr-only" onChange={e => { const x = e.target.files?.[0]; if (x) setFile(x); }} />
        </label>
        {headers && (
          <div className="flex flex-col gap-2 rounded-xl border border-[var(--haip-border)] p-3">
            <p className="text-[13px] font-semibold">Which column is which <span className={hint}>HAIP guessed; check them</span></p>
            {Object.keys(COL_LABELS).map(k => (
              <label key={k} className="grid grid-cols-[9rem_1fr] items-center gap-2 text-[13.5px]">
                <span>{COL_LABELS[k]}</span>
                <select className={small} value={cols[k] ?? ""} onChange={e => setCols(c => ({ ...c, [k]: e.target.value }))}>
                  <option value="">Not in the file</option>
                  {headers.map(h => <option key={h} value={h}>{h}</option>)}
                </select>
              </label>
            ))}
            <button type="button" className="haip-btn-secondary min-h-11 self-start px-4" disabled={!cols.gross || read.isPending}
              onClick={() => read.mutate(Object.fromEntries(Object.entries(cols).filter(([, v]) => v)))}>Read the lines</button>
          </div>
        )}

        <div className="flex flex-col gap-3">
          {lines.map((l, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-xl border border-[var(--haip-border)] p-3">
              <div className="flex items-center gap-2">
                <select aria-label="Booking" className={`${small} flex-1`} value={l.stay_id} onChange={e => setLine(i, { stay_id: e.target.value })}>
                  <option value="">{l.guest || l.booking_ref ? `Pick the booking for ${l.guest || l.booking_ref}` : "Pick the booking"}</option>
                  {opts.filter(b => b.stay_id === l.stay_id || !used.includes(b.stay_id)).map(b => (
                    <option key={b.stay_id} value={b.stay_id}>{b.guest ?? "Guest"} · {shortDate(b.check_in)} · {money(b.total)}</option>
                  ))}
                </select>
                {lines.length > 1 && <button type="button" aria-label="Remove line" className="min-h-11 px-2 text-[13px] text-[var(--haip-status-danger-fg)]" onClick={() => setLines(ls => ls.filter((_x, j) => j !== i))}>Remove</button>}
              </div>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {MONEY_COLS.map(k => (
                  <label key={k} className="flex flex-col gap-1 text-[12px] text-[var(--haip-fg-subtle)]">
                    {k === "gross" ? "Gross" : k === "commission" ? "Commission" : k === "commission_gst" ? "GST on it" : k.toUpperCase()}
                    <input className={small} inputMode="decimal" value={l[k]} onChange={e => setLine(i, { [k]: num(e.target.value) } as Partial<Line>)} />
                  </label>
                ))}
              </div>
            </div>
          ))}
          {!opts.length && bookings.isSuccess && <p className={hint}>No {channelName(channel)} bookings around this date are waiting for a payout.</p>}
          <button type="button" className="haip-btn-secondary min-h-11 self-start px-4" disabled={lines.length >= 300} onClick={() => setLines(ls => [...ls, blankLine()])}>Add a booking</button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className={lbl}>Other deductions (₹) <span className={hint}>Adjustments, penalties</span>
            <input className={input} inputMode="decimal" value={other} onChange={e => setOther(num(e.target.value))} /></label>
          <label className={lbl}>Paid out (₹) <span className={hint}>As in the bank</span>
            <input className={input} inputMode="decimal" placeholder={String(expected)} value={net} onChange={e => setNet(num(e.target.value))} /></label>
        </div>
      </div>
    </Drawer>
  );
}
