"use client";
// Who gets alerted (drawing OpsAlerts): escalation chain per request type, who would be alerted right now,
// edit/add rule drawer, Reset to default, and Send a test alert. Links to /dashboard/ops/staff/alerts ("Everything else").
import { useState } from "react";
import Link from "next/link";
import { ArrowRight, BellRing, MessageCircle, Plus, RotateCcw, Smartphone, Trash2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { useCan } from "@/lib/access";
import { DUTY_LABELS, type OpsStaff } from "@/lib/ops";
import { DUTY_ORDER } from "@/lib/opsRoster";
import { names, type AlertRule, type AlertRulesView, type ChainStepSpec } from "@/lib/opsPortal";
import { Drawer } from "@/components/ui/kit";
import { StaffTabs } from "@/components/ops/StaffTabs";
import { useAct } from "@/components/ops/portal/useAct";
import { c, Empty, Face, Head, Loaded, Pill, Tile } from "@/components/ops/portal/kit";

const ROLES = ["owner", "manager", "concierge", "foh", "reservations"] as const;
const SEVERITIES = ["normal", "high", "critical"] as const;
const STEP_LABELS: Record<ChainStepSpec["type"], string> = {
  on_shift: "On shift",
  duty: "Anyone with duty",
  role: "By role",
  staff: "One person",
};

function specTitle(spec: ChainStepSpec | null, stepNames: string[], staff: OpsStaff[]): string {
  if (stepNames.length === 1) return stepNames[0];
  if (stepNames.length > 1) return names(stepNames);
  if (!spec) return "Team on duty";
  if (spec.type === "staff" && spec.staff_id) return staff.find(s => s.id === spec.staff_id)?.name ?? "Team member";
  if (spec.type === "role" && spec.role) return spec.role[0].toUpperCase() + spec.role.slice(1);
  if (spec.duty) return DUTY_LABELS[spec.duty] ?? spec.duty;
  return STEP_LABELS[spec.type];
}

function specSub(spec: ChainStepSpec | null, duty: string): string {
  if (!spec) return DUTY_LABELS[duty] ?? duty;
  if (spec.type === "role" && spec.role) return "Role";
  if (spec.type === "staff") return "Direct alert";
  if (spec.type === "on_shift") return spec.duty ? `${DUTY_LABELS[spec.duty] ?? spec.duty} on shift` : "On shift";
  return `${DUTY_LABELS[spec.duty ?? duty] ?? spec.duty ?? duty} backup`;
}

/** A new rule never takes the key of one that is there (it would overwrite it). */
function slugKey(label: string, taken: string[]): string {
  const words = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 23);
  const base = /^[a-z][a-z0-9_]/.test(words) ? words : words ? `r_${words}` : "request";   // the server wants a letter first
  let key = base;
  for (let n = 2; taken.includes(key); n++) key = `${base}_${n}`;
  return key;
}

function RuleDrawer({ open, onClose, rule, isNew, taken, icons, staff, busy, onSave, onReset }: {
  open: boolean; onClose: () => void; rule: AlertRule | null; isNew: boolean; taken: string[];
  icons: string[]; staff: OpsStaff[]; busy: boolean;
  onSave: (key: string, body: unknown) => void;
  onReset: (key: string) => void;
}) {
  const [label, setLabel] = useState(rule?.label ?? "");
  const [icon, setIcon] = useState(rule?.icon ?? "wrench");
  const [duty, setDuty] = useState(rule?.duty ?? "maintenance");
  const [severity, setSeverity] = useState(rule?.severity ?? "normal");
  const [acceptMin, setAcceptMin] = useState(String(rule?.accept_minutes ?? 10));
  const [fixMin, setFixMin] = useState(String(rule?.fix_minutes ?? 45));
  const [on, setOn] = useState(rule?.on ?? true);
  const [steps, setSteps] = useState<ChainStepSpec[]>(() => {
    if (rule?.steps?.length) {
      return rule.steps.map(s => ({
        type: s.spec?.type ?? "on_shift",
        duty: s.spec?.duty ?? undefined,
        role: s.spec?.role ?? undefined,
        staff_id: s.spec?.staff_id ?? undefined,
        wait_minutes: s.wait_minutes ?? 5,
      }));
    }
    return [
      { type: "on_shift", wait_minutes: 5 },
      { type: "role", role: "manager", wait_minutes: 10 },
      { type: "role", role: "owner", wait_minutes: 0 },
    ];
  });

  const isEmergency = !!rule?.emergency;
  const key = isNew ? slugKey(label, taken) : (rule?.key ?? "");

  function updateStep(idx: number, patch: Partial<ChainStepSpec>) {
    setSteps(prev => prev.map((s, i) => {
      if (i !== idx) return s;
      const next = { ...s, ...patch };
      if (patch.type === "role" && !next.role) next.role = "manager";
      if (patch.type === "staff" && !next.staff_id) next.staff_id = staff[0]?.id ?? "";
      if (patch.type !== "role") delete next.role;
      if (patch.type !== "staff") delete next.staff_id;
      if (patch.type !== "on_shift" && patch.type !== "duty") delete next.duty;
      return next;
    }));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!key || label.trim().length < 2) return;
    onSave(key, {
      label: isEmergency ? rule!.label : label.trim(),
      icon: isEmergency ? rule!.icon : icon,
      duty,
      severity: isEmergency ? rule!.severity : severity,
      accept_minutes: isEmergency ? rule!.accept_minutes : Math.max(1, Number(acceptMin) || 10),
      fix_minutes: isEmergency ? rule!.fix_minutes : Math.max(5, Number(fixMin) || 45),
      on: isEmergency ? true : on,
      steps: steps.map(s => ({
        type: s.type,
        ...(s.duty ? { duty: s.duty } : {}),
        ...(s.type === "role" && s.role ? { role: s.role } : {}),
        ...(s.type === "staff" && s.staff_id ? { staff_id: s.staff_id } : {}),
        wait_minutes: Math.max(0, Number(s.wait_minutes ?? 5)),
      })),
    });
  }

  return (
    <Drawer open={open} onOpenChange={o => !o && onClose()} title={isNew ? "Add alert rule" : `Edit: ${rule?.label ?? ""}`}
      description={isEmergency ? "Emergency words and times are fixed for safety. Choose who gets alerted." : "Set who is alerted first, and who is called next if nobody accepts."}>
      <form className={c.form} onSubmit={submit}>
        {!isEmergency && (
          <>
            <label className={c.field}>Name<input className={c.input} required minLength={2} maxLength={40} value={label} onChange={e => setLabel(e.target.value)} placeholder="e.g. Water or power" /></label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <label className={c.field}>Icon
                <select className={c.input} value={icon} onChange={e => setIcon(e.target.value)}>
                  {icons.map(ic => <option key={ic} value={ic}>{ic}</option>)}
                </select>
              </label>
              <label className={c.field}>Urgency
                <select className={c.input} value={severity} onChange={e => setSeverity(e.target.value)}>
                  {SEVERITIES.map(s => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
                </select>
              </label>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <label className={c.field}>Accept within (min)<input type="number" min={1} max={1440} className={c.input} value={acceptMin} onChange={e => setAcceptMin(e.target.value)} /></label>
              <label className={c.field}>Fix within (min)<input type="number" min={5} max={10080} className={c.input} value={fixMin} onChange={e => setFixMin(e.target.value)} /></label>
            </div>
            <div className={c.row} style={{ justifyContent: "space-between" }}>
              <span style={{ fontSize: 14, fontWeight: 600 }}>Show in guest app</span>
              <button type="button" role="switch" aria-checked={on} className={c.toggle} onClick={() => setOn(v => !v)} />
            </div>
          </>
        )}

        <label className={c.field}>Main duty
          <select className={c.input} value={duty} onChange={e => setDuty(e.target.value)}>
            {DUTY_ORDER.map(d => <option key={d} value={d}>{DUTY_LABELS[d] ?? d}</option>)}
          </select>
        </label>

        <div className={c.col} style={{ gap: 10 }}>
          <div className={c.row} style={{ justifyContent: "space-between" }}>
            <span style={{ fontSize: 13, fontWeight: 700 }}>Alert order ({steps.length}/6)</span>
            {steps.length < 6 && (
              <button type="button" className={c.btn} style={{ minHeight: 36, padding: "0 12px" }}
                onClick={() => setSteps(prev => [...prev, { type: "role", role: "owner", wait_minutes: 5 }])}>
                <Plus size={14} aria-hidden />Add step
              </button>
            )}
          </div>
          {steps.map((s, idx) => (
            <div key={idx} className={`${c.card} ${c.pad}`} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className={c.row} style={{ justifyContent: "space-between" }}>
                <span className={c.tiny} style={{ fontWeight: 700 }}>Step {idx + 1}</span>
                {steps.length > 1 && (
                  <button type="button" className={c.btn} data-icon data-danger style={{ width: 34, minHeight: 34 }} aria-label={`Remove step ${idx + 1}`}
                    onClick={() => setSteps(prev => prev.filter((_, i) => i !== idx))}>
                    <Trash2 size={14} aria-hidden />
                  </button>
                )}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 100px", gap: 10 }}>
                <select className={c.input} style={{ minHeight: 40 }} value={s.type} onChange={e => updateStep(idx, { type: e.target.value as ChainStepSpec["type"] })}>
                  {(Object.keys(STEP_LABELS) as ChainStepSpec["type"][]).map(t => <option key={t} value={t}>{STEP_LABELS[t]}</option>)}
                </select>
                <input type="number" min={0} max={1440} className={c.input} style={{ minHeight: 40 }} aria-label="Wait minutes"
                  value={s.wait_minutes ?? 0} onChange={e => updateStep(idx, { wait_minutes: Number(e.target.value) })} title="Minutes before next step (0 = together)" />
              </div>
              {s.type === "role" && (
                <select className={c.input} style={{ minHeight: 40 }} value={s.role ?? "manager"} onChange={e => updateStep(idx, { role: e.target.value as ChainStepSpec["role"] })}>
                  {ROLES.map(r => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}
                </select>
              )}
              {s.type === "staff" && (
                <select className={c.input} style={{ minHeight: 40 }} value={s.staff_id ?? ""} onChange={e => updateStep(idx, { staff_id: e.target.value })}>
                  <option value="">Choose person…</option>
                  {staff.filter(m => m.active).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              )}
              {(s.type === "on_shift" || s.type === "duty") && (
                <select className={c.input} style={{ minHeight: 40 }} value={s.duty ?? ""} onChange={e => updateStep(idx, { duty: e.target.value || undefined })}>
                  <option value="">Use main duty ({DUTY_LABELS[duty] ?? duty})</option>
                  {DUTY_ORDER.map(d => <option key={d} value={d}>{DUTY_LABELS[d] ?? d}</option>)}
                </select>
              )}
            </div>
          ))}
        </div>

        <div className={c.row} style={{ justifyContent: "space-between", flexWrap: "wrap", paddingTop: 4 }}>
          {!isNew && rule?.own ? (
            <button type="button" className={c.btn} disabled={busy} onClick={() => onReset(rule.key)}>
              <RotateCcw size={14} aria-hidden />Use default order
            </button>
          ) : <span />}
          <button type="submit" className={c.btn} data-main disabled={busy || (!isEmergency && label.trim().length < 2)}>
            Save rule
          </button>
        </div>
      </form>
    </Drawer>
  );
}

function Screen({ d, staff }: { d: AlertRulesView; staff: OpsStaff[] }) {
  const manage = useCan()("ops.manage");
  const act = useAct();
  const [editing, setEditing] = useState<{ rule: AlertRule | null; isNew: boolean } | null>(null);
  const [testOpen, setTestOpen] = useState(false);

  const testRule = d.rules.find(r => !r.emergency) ?? d.rules[0];

  return (
    <div className={c.page}>
      <Head title="Who gets alerted" sub="If the first person does not accept in time, the next phone rings">
        {manage && testRule && (
          <button type="button" className={c.btn} disabled={act.isPending} onClick={() => setTestOpen(true)}>
            <BellRing size={15} aria-hidden />Send a test alert
          </button>
        )}
        {manage && (
          <button type="button" className={c.btn} data-main onClick={() => setEditing({ rule: null, isNew: true })}>
            <Plus size={15} aria-hidden />Add a rule
          </button>
        )}
      </Head>
      <StaffTabs />

      {d.rules.length === 0 ? (
        <Empty title="No alert rules yet" hint="Add a request type to decide who gets alerted first." />
      ) : (
        <div className={c.card}>
          <div style={{ padding: "16px 18px", borderBottom: "1px solid var(--haip-border)" }}>
            <h2 className={c.h2}>By type of request</h2>
          </div>
          {d.rules.map(r => (
            <div key={r.key} className={c.chainRow}>
              <div className={c.chainKind}>
                <Tile name={r.emergency ? "siren" : r.icon} tone={r.emergency ? "red" : r.severity === "high" ? "amber" : undefined} big />
                <div style={{ minWidth: 0 }}>
                  <div className={c.row} style={{ gap: 6 }}>
                    <p className={c.title} style={{ fontSize: 15 }}>{r.label}</p>
                    {!r.on && !r.emergency && <Pill>Off</Pill>}
                  </div>
                  <p className={c.tiny}>
                    {r.emergency ? "The team at once, then the owner" : `Accept in ${r.accept_minutes} min, fix in ${r.fix_minutes}`}
                  </p>
                </div>
              </div>

              <div className={c.chainSteps}>
                {r.steps.map((s, idx) => {
                  const who = specTitle(s.spec, s.names, staff);
                  const next = idx < r.steps.length - 1;
                  return (
                    <div key={idx} className={c.row} style={{ gap: 8 }}>
                      <div className={c.chainCard}>
                        <Face name={who} small />
                        <div style={{ minWidth: 0 }}>
                          <p style={{ fontSize: 13, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 140 }}>{who}</p>
                          <p className={c.tiny}>{specSub(s.spec, r.duty)}</p>
                        </div>
                      </div>
                      {next && (
                        <span className={c.chainArrow}>
                          <span>{s.wait_minutes === 0 ? "together" : `${s.wait_minutes} min`}</span>
                          <ArrowRight size={13} aria-hidden />
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {manage && (
                <button type="button" className={c.btn} style={{ minHeight: 38 }} onClick={() => setEditing({ rule: r, isNew: false })}>
                  Edit
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <div className={`${c.card} ${c.reachStrip}`}>
        <div className={c.reachItem}>
          <Smartphone size={18} style={{ color: "var(--primary)", flex: "none" }} aria-hidden />
          <div>
            <p style={{ fontSize: 14, fontWeight: 700 }}>Phone alerts</p>
            <p className={c.tiny}>{d.reach.phone} of {d.reach.staff} staff can receive them</p>
          </div>
        </div>
        <div className={c.reachItem}>
          <MessageCircle size={18} style={{ color: "var(--primary)", flex: "none" }} aria-hidden />
          <div>
            <p style={{ fontSize: 14, fontWeight: 700 }}>WhatsApp</p>
            <p className={c.tiny}>{d.reach.whatsapp} of {d.reach.staff} staff opted in</p>
          </div>
        </div>
        <div className={c.reachItem} style={{ justifyContent: "flex-end" }}>
          <Link href="/dashboard/ops/staff/alerts" className={c.btn} style={{ minHeight: 38 }}>Quiet hours &amp; fallback</Link>
        </div>
      </div>

      {editing && (
        <RuleDrawer
          key={editing.isNew ? "new" : editing.rule?.key}
          open
          onClose={() => setEditing(null)}
          rule={editing.rule}
          isNew={editing.isNew}
          taken={d.rules.map(r => r.key)}
          icons={d.icons}
          staff={staff}
          busy={act.isPending}
          onSave={(key, body) => act.mutate({ path: `/ops/alert-rules/${key}`, method: "put", body, done: "Alert rule saved" }, { onSuccess: () => setEditing(null) })}
          onReset={key => act.mutate({ path: `/ops/alert-rules/${key}`, method: "delete", done: "Back to the default order" }, { onSuccess: () => setEditing(null) })}
        />
      )}

      <Drawer open={testOpen} onOpenChange={setTestOpen} title="Send a test alert" description="This sends a real alert marked Test to the first person on the chosen rule.">
        <div className={c.col}>
          {d.rules.map(r => (
            <button key={r.key} type="button" className={c.pick} disabled={act.isPending}
              onClick={() => act.mutate({ path: `/ops/alert-rules/${r.key}/test`, done: `Test sent for ${r.label}` }, { onSuccess: () => setTestOpen(false) })}>
              <Tile name={r.emergency ? "siren" : r.icon} tone={r.emergency ? "red" : undefined} />
              <div>
                <p className={c.title}>{r.label}</p>
                <p className={c.tiny}>Alerts {r.steps[0]?.names.length ? names(r.steps[0].names) : "first person on duty"}</p>
              </div>
            </button>
          ))}
        </div>
      </Drawer>
    </div>
  );
}

export default function AlertsPage() {
  const q = useQuery<AlertRulesView>({
    queryKey: ["ops-alert-rules"],
    queryFn: () => api.get("/ops/alert-rules").then(r => r.data),
    staleTime: 10_000,
    refetchInterval: 30_000,
  });
  const staffQ = useQuery<OpsStaff[]>({
    queryKey: ["ops-staff"],
    queryFn: () => api.get("/ops/staff").then(r => r.data),
    staleTime: 30_000,
  });
  return <Loaded q={q} what="alert rules">{d => <Screen d={d} staff={staffQ.data ?? []} />}</Loaded>;
}
