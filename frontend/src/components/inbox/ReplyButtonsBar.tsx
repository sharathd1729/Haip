"use client";
// Up to 3 WhatsApp reply buttons on the next message from the inbox (sent as `interactive`, services/wa_interactive.py).
// The composer's "Buttons" tool opens this row under the text box (mockup: "Buttons the guest can tap").
import { X } from "@/lib/icons";
import { sicon } from "./inboxUi";

export function ReplyButtonsRow({ value, onChange, onClose }: { value: string[]; onChange: (v: string[]) => void; onClose: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[12.5px] text-[var(--haip-fg-subtle)]">Buttons the guest can tap:</span>
      {[0, 1, 2].map(i => (
        <input key={i} maxLength={20} value={value[i] ?? ""} placeholder={["Yes", "No", "Call me"][i]} aria-label={`Reply button ${i + 1}`}
          onChange={e => { const v = [...value, "", "", ""].slice(0, 3); v[i] = e.target.value; onChange(v); }}
          className="h-[34px] w-[100px] rounded-lg border border-[var(--haip-border)] bg-card px-2 text-[16px] text-[var(--haip-fg)] outline-none focus-visible:outline-2 focus-visible:outline-primary md:text-[13px] pointer-coarse:h-11" />
      ))}
      <button type="button" aria-label="Remove reply buttons" onClick={onClose} className={sicon}><X size={14} aria-hidden /></button>
    </div>
  );
}
