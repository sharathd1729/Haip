"use client";
// Give a request, an extra or a job to one person: who is on duty first, what they already hold, whether an alert can reach them.
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { DUTY_LABELS } from "@/lib/ops";
import { span, type TeamMember } from "@/lib/opsPortal";
import { Drawer } from "@/components/ui/kit";
import { useBoard } from "./OpsRail";
import { c, Empty, Face } from "./kit";

export const dutyWords = (d: string[]) => d.map(x => DUTY_LABELS[x] ?? x).join(", ") || "Team";
export function memberState(m: TeamMember): { text: string; tone?: "red" | "amber" } {
  if (m.no_reply_minutes !== null) return m.no_reply_minutes < 3 ? { text: "Being alerted", tone: "amber" } : { text: `No reply ${span(m.no_reply_minutes)}`, tone: "red" };
  if (m.jobs > 0) return { text: m.jobs === 1 ? "On a job" : `${m.jobs} jobs` };
  return m.can_alert ? { text: "Phone on" } : { text: "No alerts", tone: "amber" };
}

export function GiveDrawer({ open, onClose, title, duty, busy, give }: { open: boolean; onClose: () => void; title: string; duty?: string; busy: boolean; give: (staffId: string, name: string) => void }) {
  const on = useBoard().data?.team ?? [];
  const { data: all = [] } = useQuery<{ id: string; name: string; active: boolean; duties: { duty: string }[] }[]>({
    queryKey: ["ops-staff"], queryFn: () => api.get("/ops/staff").then(r => r.data), enabled: open });
  const here = new Set(on.map(m => m.id));
  const rows = [
    ...[...on].sort((a, b) => Number(b.duties.includes(duty ?? "")) - Number(a.duties.includes(duty ?? "")) || a.jobs - b.jobs)
      .map(m => ({ id: m.id, name: m.name, duties: m.duties, state: memberState(m) })),
    ...all.filter(s => s.active && !here.has(s.id)).map(s => ({ id: s.id, name: s.name, duties: s.duties.map(d => d.duty), state: { text: "Off duty", tone: "amber" as const } })),
  ];
  return (
    <Drawer open={open} onOpenChange={o => !o && onClose()} title="Who should do it?" description={title}>
      <div className={c.col}>
        {rows.length === 0 && <Empty title="No staff added yet" hint="Add your team under Team, then you can give them work." />}
        {rows.map(m => (
          <button key={m.id} type="button" className={c.pick} disabled={busy} onClick={() => give(m.id, m.name)}>
            <Face name={m.name} /><div><p className={c.title}>{m.name}</p><p className={c.tiny}>{dutyWords(m.duties)}</p></div>
            <span className={c.state} data-tone={m.state.tone}>{m.state.text}</span>
          </button>
        ))}
      </div>
    </Drawer>
  );
}
