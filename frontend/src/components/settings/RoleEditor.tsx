"use client";
// One role's access, module by module (Settings > Roles). Pure view: the page owns the unsaved changes and the save.
// Levels, scope keys, channels and switches all come from the access map (GET /capabilities/access-map).
import { ChannelIcon } from "@/components/inbox/ChannelIcon";
import { StatusPill } from "@/components/ui/kit";
import { ShieldAlert } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { editsForLevel, levelOf, moduleLevels, type AccessMap, type AccessModule, type Level, type MatrixEdit } from "@/lib/access";

const LEVEL_LABEL: Record<Level, string> = { none: "No access", view: "View", work: "Work", manage: "Manage" };

// A channel is its icon (owner rule): the word is only the accessible name and tooltip.
const CHANNELS: Record<string, { icons: string[]; name: string; word?: string }> = {
  "conversations.whatsapp": { icons: ["whatsapp"], name: "WhatsApp" },
  "conversations.instagram": { icons: ["instagram"], name: "Instagram" },
  "conversations.email_web": { icons: ["email", "web"], name: "Email and website chat" },
  "conversations.personal": { icons: ["whatsapp"], name: "Personal WhatsApp", word: "Personal" },
};

function Segmented<T extends string>({ value, options, onChange, disabled, label }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean; label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label}
      className="inline-flex max-w-full flex-wrap rounded-full border border-[var(--haip-border)] bg-[var(--haip-surface)] p-0.5">
      {options.map(o => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => onChange(o.value)}
            className={cn(
              "min-h-11 rounded-full px-3 text-[13px] font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.97] md:min-h-9",
              on && o.value !== "none" && "bg-primary text-primary-foreground shadow-sm",
              on && o.value === "none" && "bg-[var(--haip-card)] text-[var(--haip-fg)] shadow-sm",
              !on && "text-[var(--haip-fg-muted)] hover:text-[var(--haip-fg)]",
              disabled && "cursor-not-allowed opacity-60 active:scale-100",
            )}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function Switch({ checked, label, onChange, disabled }: { checked: boolean; label: string; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cn("flex min-h-11 items-center gap-3 text-[14px] text-[var(--haip-fg-2)] md:min-h-9", disabled ? "cursor-not-allowed" : "cursor-pointer")}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)}
        className="size-4 shrink-0 accent-[var(--primary)]" />
      {label}
    </label>
  );
}

function ModuleRow({ m, role, granted, labels, readOnly, onEdit }: {
  m: AccessModule; role: string; granted: Set<string>; labels: Map<string, string>; readOnly: boolean;
  onEdit: (edits: MatrixEdit[]) => void;
}) {
  const { level, custom } = levelOf(m, granted);
  const levels = moduleLevels(m);
  const upTo = levels.slice(1, levels.indexOf(level) + 1).flatMap(l => (l === "none" ? [] : m.levels[l] ?? []));
  const set = (key: string, allowed: boolean) => onEdit([{ role, capability_key: key, allowed }]);
  return (
    <li className="grid gap-2 px-4 py-3.5 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[14.5px] font-semibold text-[var(--haip-fg)]">{m.label}</span>
          {m.sensitive && <StatusPill tone="highlight">Sensitive</StatusPill>}
          {custom && (
            <span title="Some permissions above this level are on too. Pick a level to set it cleanly.">
              <StatusPill tone="warning">Custom mix</StatusPill>
            </span>
          )}
        </div>
        <Segmented label={`${m.label} access`} value={level} disabled={readOnly}
          options={levels.map(l => ({ value: l, label: LEVEL_LABEL[l] }))}
          onChange={l => onEdit(editsForLevel(m, role, l, granted))} />
      </div>
      {upTo.length > 0 && (
        <p className="text-[12.5px] leading-snug text-[var(--haip-fg-subtle)]">{upTo.map(k => labels.get(k) ?? k).join(" · ")}</p>
      )}
      {level !== "none" && (m.scope || m.channels?.length || m.switches.length > 0) && (
        <div className="grid gap-1 border-l-2 border-[var(--haip-border)] pl-3">
          {m.scope && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-[13px] text-[var(--haip-fg-muted)]">Whose</span>
              <Segmented label={`Whose ${m.label.toLowerCase()}`} disabled={readOnly}
                value={granted.has(m.scope) ? "all" : "own"}
                options={[{ value: "own", label: "Only their own" }, { value: "all", label: "Everyone's" }]}
                onChange={v => set(m.scope!, v === "all")} />
            </div>
          )}
          {!!m.channels?.length && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-[13px] text-[var(--haip-fg-muted)]">Channels</span>
              {m.channels.map(key => {
                const c = CHANNELS[key] ?? { icons: ["other"], name: labels.get(key) ?? key };
                const on = granted.has(key);
                return (
                  <button key={key} type="button" aria-pressed={on} aria-label={c.name} title={c.name} disabled={readOnly}
                    onClick={() => set(key, !on)}
                    className={cn(
                      "inline-flex min-h-11 items-center gap-1 rounded-full border px-2.5 text-[12.5px] font-semibold transition-[opacity,transform] duration-150 active:scale-[0.97] md:min-h-9",
                      on ? "border-primary bg-[var(--haip-primary-tint)] text-primary" : "border-[var(--haip-border)] opacity-50",
                      readOnly && "cursor-not-allowed active:scale-100",
                    )}>
                    {c.icons.map(i => <ChannelIcon key={i} channel={i} />)}
                    {c.word && <span aria-hidden>{c.word}</span>}
                  </button>
                );
              })}
            </div>
          )}
          {m.switches.map(s => (
            <Switch key={s.key} label={s.label} checked={granted.has(s.key)} disabled={readOnly} onChange={v => set(s.key, v)} />
          ))}
        </div>
      )}
    </li>
  );
}

export function RoleEditor({ role, map, granted, labels, readOnly, onEdit }: {
  role: string; map: AccessMap; granted: Set<string>; labels: Map<string, string>; readOnly: boolean;
  onEdit: (edits: MatrixEdit[]) => void;
}) {
  return (
    <div className="grid gap-4">
      <ul className="haip-card divide-y divide-[var(--haip-border)] overflow-hidden" aria-label="Access by area">
        {map.modules.map(m => (
          <ModuleRow key={m.key} m={m} role={role} granted={granted} labels={labels} readOnly={readOnly} onEdit={onEdit} />
        ))}
      </ul>
      <section className="haip-card px-4 py-3.5 sm:px-5" aria-labelledby="sensitive-title">
        <h3 id="sensitive-title" className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--haip-fg)]">
          <ShieldAlert size={16} className="text-[var(--haip-accent-ink)]" /> Sensitive
        </h3>
        <p className="mt-0.5 text-[12.5px] text-[var(--haip-fg-subtle)]">These work across every area above. Turn them on only for people who need them.</p>
        <div className="mt-1.5 grid">
          {map.sensitive.map(s => (
            <Switch key={s.key} label={s.label} checked={granted.has(s.key)} disabled={readOnly}
              onChange={v => onEdit([{ role, capability_key: s.key, allowed: v }])} />
          ))}
        </div>
      </section>
    </div>
  );
}
