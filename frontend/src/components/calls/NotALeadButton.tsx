"use client";
// "Not a lead" on a Calls-app or office-line (IVR) call (owner / manager): the number is a colleague, the office or a
// supplier. It goes on the team list (Settings > Calls app phones), every call with it (Calls app and office line) is
// deleted from HAIP, and later calls with it are never stored. Backend: POST /calls-app/calls/{id}/not-a-lead.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { Building2, Truck, UserX, Users } from "@/lib/icons";
import { Drawer } from "@/components/ui/kit";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

const CHOICES = [
  { value: "colleague", label: "Colleague", icon: Users },
  { value: "office", label: "Office line", icon: Building2 },
  { value: "supplier", label: "Supplier or driver", icon: Truck },
] as const;

/** Calls a person logged or uploaded by hand are about a lead on purpose; every phone-system call can be marked. */
export function canMarkNotALead(provider: string | null | undefined): boolean {
  return !!provider && provider !== "manual" && provider !== "upload";
}

/** ``onDone`` (the Calls list's side panel): close the panel instead of going back to the list. */
export function NotALeadButton({ callId, onDone }: { callId: string; onDone?: () => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState<(typeof CHOICES)[number]["value"]>("colleague");
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    try {
      const r = await api.post(`/calls-app/calls/${callId}/not-a-lead`, { label });
      const n = r.data.deleted_calls as number;
      toast({ variant: "success", title: `Marked as not a lead · ${n} call${n === 1 ? "" : "s"} deleted` });
      qc.invalidateQueries({ queryKey: ["calls"] });
      setOpen(false);
      if (onDone) onDone();
      else router.push("/dashboard/calls");
    } catch (e) {
      const status = (e as { response?: { status?: number } })?.response?.status;
      toast({ variant: "error", title: "Not changed",
        description: status === 403 ? "Only owners and managers can do this." : "Check your connection and try again." });
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="haip-btn-secondary inline-flex min-h-11 items-center gap-1.5 sm:min-h-9">
        <UserX size={15} aria-hidden /> Not a lead
      </button>
      <Drawer open={open} onOpenChange={o => !busy && setOpen(o)} title="Not a lead"
        description="Who is this number?"
        footer={
          <div className="flex w-full flex-wrap justify-end gap-2">
            <button type="button" className="haip-btn-secondary min-h-11" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" className="min-h-11 rounded-xl border border-[var(--haip-status-danger-border)] bg-[var(--haip-status-danger-bg)] px-4 text-[14px] font-semibold text-[var(--haip-status-danger-fg)] disabled:opacity-50" disabled={busy} onClick={confirm}>
              {busy ? "Deleting…" : "Delete its calls"}
            </button>
          </div>
        }>
        <div role="radiogroup" aria-label="Who is this number" className="grid gap-2">
          {CHOICES.map(c => (
            <button key={c.value} type="button" role="radio" aria-checked={label === c.value} onClick={() => setLabel(c.value)}
              className={cn("flex min-h-12 items-center gap-3 rounded-xl border px-3 text-left text-[15px] font-semibold",
                label === c.value
                  ? "border-primary bg-[var(--haip-status-success-bg)] text-[var(--haip-fg)]"
                  : "border-[var(--haip-border)] text-[var(--haip-fg-2)]")}>
              <c.icon size={18} aria-hidden /> {c.label}
            </button>
          ))}
        </div>
        <p className="mt-4 text-[14px] text-[var(--haip-fg-muted)]">
          Every call with this number, from the Calls app and the office line, is deleted from HAIP, with its recording
          and transcript. If HAIP knows this person only from these calls, they are removed too; anyone else stays but
          no longer counts as a lead. Later calls with this number are not saved. This cannot be undone.
        </p>
      </Drawer>
    </>
  );
}
