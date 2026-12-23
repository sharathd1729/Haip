"use client";
// Settings > Invoice details > Design: how invoices and receipts look, with the real PDF as the preview. Saved with the page.
import { useEffect, useRef, useState } from "react";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { useIsPhone } from "@/lib/useIsPhone";
import { saveBlob, toBlob } from "@/lib/download";
import { Card, CardBody, CardHeader } from "@/components/ui/kit";
import type { InvoiceDesign, InvoiceProfile } from "@/lib/invoices";

const field = "mt-1 w-full min-h-11 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 text-base text-[var(--haip-fg)] focus:outline-none focus:ring-2 focus:ring-primary sm:min-h-10 sm:text-sm";
const label = "block text-xs font-medium text-[var(--haip-fg-subtle)]";
const button = "min-h-11 rounded-lg border border-[var(--haip-border)] px-3 text-sm font-semibold text-[var(--haip-fg-2)] hover:bg-[var(--haip-surface)] disabled:opacity-50 sm:min-h-9";
const STYLES: [InvoiceDesign["style"], string][] = [["classic", "Classic"], ["band", "Colour band"], ["minimal", "Plain"]];
const SHOW: [keyof InvoiceDesign & `show_${string}`, string][] = [
  ["show_phone", "Guest's phone"], ["show_email", "Guest's email"], ["show_booking_ref", "Booking number"], ["show_received", "Received so far"],
];
const WORDS: [keyof InvoiceDesign["labels"], string][] = [
  ["billed_to", "BILLED TO"], ["item", "Item"], ["amount", "Amount"], ["balance_due", "Balance due before travel"], ["terms", "TERMS"],
];
const BANK: [keyof InvoiceDesign["bank"], string][] = [
  ["account_name", "Account name"], ["bank_name", "Bank"], ["account_number", "Account number"], ["ifsc", "IFSC"], ["upi_id", "UPI ID"],
];

interface Props {
  profile: InvoiceProfile;
  onChange: (design: InvoiceDesign) => void;
  signatureUrl: string | null;
  signatureBusy: boolean;
  onSignature: (file: File | null) => void;
}

/** The sample PDF for what is on screen, redrawn shortly after the last change. */
function usePreview(profile: InvoiceProfile, signatureUrl: string | null) {
  const [state, setState] = useState<{ url: string | null; blob: Blob | null; error: string | null }>({ url: null, blob: null, error: null });
  const body = JSON.stringify(profile);
  useEffect(() => {
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const res = await api.post("/settings/invoice-profile/preview", JSON.parse(body), { responseType: "blob" });
        const blob = toBlob(res.data, "application/pdf");
        if (!stale) setState({ url: URL.createObjectURL(blob), blob, error: null });
      } catch {
        if (!stale) setState(s => ({ ...s, error: "The preview needs the fields above to be valid." }));
      }
    }, 800);
    return () => { stale = true; clearTimeout(timer); };
  }, [body, signatureUrl]);
  useEffect(() => () => { if (state.url) URL.revokeObjectURL(state.url); }, [state.url]);
  return state;
}

export function InvoiceDesignCard({ profile, onChange, signatureUrl, signatureBusy, onSignature }: Props) {
  const d = profile.design;
  const phone = useIsPhone();
  const fileRef = useRef<HTMLInputElement>(null);
  const preview = usePreview(profile, signatureUrl);
  const set = <K extends keyof InvoiceDesign>(k: K, v: InvoiceDesign[K]) => onChange({ ...d, [k]: v });

  return (
    <Card>
      <CardHeader title="Invoice design" description="How invoices and receipts look. Ones already issued keep the look they were issued with." />
      <CardBody className="space-y-5">
        <div className="flex flex-wrap items-end gap-3">
          <fieldset>
            <legend className={label}>Style</legend>
            <div className="mt-1 flex flex-wrap gap-2">
              {STYLES.map(([value, name]) => (
                <button key={value} type="button" aria-pressed={d.style === value} onClick={() => set("style", value)}
                  className={cn(button, d.style === value && "border-primary bg-[var(--haip-surface)] text-primary")}>{name}</button>
              ))}
            </div>
          </fieldset>
          <label className={label}>Colour
            <input type="color" className="mt-1 block h-11 w-16 rounded-lg border border-[var(--haip-border)] bg-[var(--haip-card)] p-1 sm:h-9"
              value={d.color.toLowerCase()} onChange={e => set("color", e.target.value.toUpperCase())} />
          </label>
        </div>

        <fieldset>
          <legend className={label}>Show on the invoice</legend>
          <div className="mt-1 grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            {SHOW.map(([key, name]) => (
              <label key={key} className="flex min-h-11 items-center gap-2 text-sm text-[var(--haip-fg-2)] sm:min-h-9">
                <input type="checkbox" className="size-5" checked={d[key] as boolean} onChange={e => set(key, e.target.checked)} />{name}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className={label}>Your own headings <span className="font-normal">(empty keeps the usual word)</span></legend>
          <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {WORDS.map(([key, usual]) => (
              <input key={key} className={field} maxLength={40} placeholder={usual} aria-label={`Heading instead of ${usual}`}
                value={d.labels[key] ?? ""} onChange={e => set("labels", { ...d.labels, [key]: e.target.value || null })} />
            ))}
          </div>
        </fieldset>

        <label className={label}>Terms
          <textarea rows={3} maxLength={1500} className={cn(field, "py-2")} value={d.terms ?? ""} onChange={e => set("terms", e.target.value || null)}
            placeholder="For example, your cancellation terms" />
        </label>

        <fieldset>
          <legend className={label}>Where to pay <span className="font-normal">(printed while something is still owed)</span></legend>
          <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {BANK.map(([key, name]) => (
              <label key={key} className={label}>{name}
                <input className={field} autoComplete="off" spellCheck={false} value={d.bank[key] ?? ""}
                  onChange={e => set("bank", { ...d.bank, [key]: e.target.value || null })} />
              </label>
            ))}
          </div>
          <label className="mt-2 flex min-h-11 items-center gap-2 text-sm text-[var(--haip-fg-2)]">
            <input type="checkbox" className="size-5" checked={d.show_upi_qr} disabled={!d.bank.upi_id} onChange={e => set("show_upi_qr", e.target.checked)} />
            Print a UPI QR code for the balance
          </label>
          <p className="text-xs text-[var(--haip-fg-subtle)]">
            Money paid by UPI or bank does not record itself. Add it on the booking, or an unpaid hold may cancel the booking.
          </p>
        </fieldset>

        <div className="space-y-2">
          <label className={label}>Name under the signature
            <input className={field} maxLength={100} value={d.signatory ?? ""} onChange={e => set("signatory", e.target.value || null)} />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {signatureUrl && <img src={signatureUrl} alt="Signature" className="max-h-12 max-w-36 rounded border border-[var(--haip-border)] bg-white object-contain" />}
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Choose a signature image"
              onChange={e => { const f = e.target.files?.[0]; if (f) onSignature(f); e.target.value = ""; }} />
            <button type="button" className={button} disabled={signatureBusy} onClick={() => fileRef.current?.click()}>
              {signatureBusy ? "Uploading..." : signatureUrl ? "Replace signature" : "Upload a signature"}
            </button>
            {signatureUrl && <button type="button" className={button} disabled={signatureBusy} onClick={() => onSignature(null)}>Remove</button>}
          </div>
        </div>

        <div>
          <p className={label}>Preview, with a made-up guest</p>
          {preview.error && <p role="alert" className="mt-1 text-sm text-[var(--haip-status-danger-fg)]">{preview.error}</p>}
          {phone ? (
            <button type="button" className={cn(button, "mt-1")} disabled={!preview.blob}
              onClick={() => preview.blob && saveBlob(preview.blob, "invoice-preview.pdf")}>Open preview</button>
          ) : preview.url ? (
            <iframe title="Invoice preview" src={`${preview.url}#toolbar=0&view=FitH`} className="mt-1 h-[640px] w-full rounded-lg border border-[var(--haip-border)] bg-white" />
          ) : <p className="mt-1 text-sm text-[var(--haip-fg-subtle)]">Drawing the preview…</p>}
        </div>
      </CardBody>
    </Card>
  );
}
