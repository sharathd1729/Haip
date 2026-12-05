"use client";
// Settings > Roles (spec section 5): the owner makes the roles and decides what each one can open and change.
// Phone: the list, then a full-screen editor. Desktop: list and editor side by side. People get a role on the Team page.
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { AlertCircle, ArrowLeft, Copy, Loader2, Lock, Pencil, Plus, Trash2 } from "@/lib/icons";
import { CompactRow, Drawer, EmptyState, PageHeader, RowList, RowTag } from "@/components/ui/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { RoleEditor } from "@/components/settings/RoleEditor";
import api from "@/lib/api";
import { useAccessMap, useCan, useTenantRoles, type MatrixEdit, type TenantRole } from "@/lib/access";
import { cn } from "@/lib/utils";

type DialogState = { kind: "create"; copyFrom: string } | { kind: "rename"; role: TenantRole } | { kind: "delete"; role: TenantRole } | null;

const people = (n: number) => (n === 0 ? "No one yet" : n === 1 ? "1 person" : `${n} people`);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const detail = (err: any, fallback: string): string => (typeof err?.response?.data?.detail === "string" ? err.response.data.detail : fallback);
const cellKey = (role: string, key: string) => `${role}|${key}`;

const inputCls = "w-full rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3 py-2.5 text-[16px] text-[var(--haip-fg)] outline-none focus:border-primary md:text-[14px]";
const btn = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-4 text-[14px] font-semibold transition-transform duration-150 active:scale-[0.97] disabled:opacity-50 md:min-h-10";
const primaryBtn = cn(btn, "bg-primary text-primary-foreground");
const quietBtn = cn(btn, "border border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg-2)]");
const iconBtn = "inline-flex size-11 items-center justify-center rounded-xl text-[var(--haip-icon-neutral)] transition-transform duration-150 hover:bg-[var(--hover-bg)] active:scale-[0.97]";

export default function RolesPage() {
  const { data: session } = useSession();
  const can = useCan();
  const myRole = (session?.user as { role?: string } | undefined)?.role;
  const allowed = myRole === "owner" || can("users.manage");
  const qc = useQueryClient();
  const { toast } = useToast();

  const rolesQ = useTenantRoles(allowed);
  const mapQ = useAccessMap();
  const catalogueQ = useQuery<{ key: string; label: string }[]>({
    queryKey: ["capabilities-catalogue"], queryFn: () => api.get("/capabilities").then(r => r.data), enabled: allowed, staleTime: 300_000,
  });
  const labels = useMemo(() => new Map((catalogueQ.data ?? []).map(c => [c.key, c.label])), [catalogueQ.data]);

  const roles = useMemo(() => rolesQ.data ?? [], [rolesQ.data]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [pending, setPending] = useState<Map<string, boolean>>(new Map());
  const [dialog, setDialog] = useState<DialogState>(null);

  // Desktop always shows a role; on a phone nothing is open until a row is tapped.
  const current = roles.find(r => r.key === selectedKey) ?? roles[0];
  const grantedFor = (r: TenantRole) => {
    const s = new Set(r.capabilities);
    for (const [k, v] of pending) {
      const [role, key] = k.split("|");
      if (role === r.key) { if (v) s.add(key); else s.delete(key); }
    }
    return s;
  };
  const applyEdits = (edits: MatrixEdit[]) => setPending(prev => {
    const next = new Map(prev);
    for (const e of edits) {
      const base = roles.find(r => r.key === e.role)?.capabilities.includes(e.capability_key) ?? false;
      if (base === e.allowed) next.delete(cellKey(e.role, e.capability_key)); else next.set(cellKey(e.role, e.capability_key), e.allowed);
    }
    return next;
  });
  const dirtyRoles = new Set([...pending.keys()].map(k => k.split("|")[0]));

  const save = useMutation({
    mutationFn: () => api.put("/capabilities/matrix", {
      edits: [...pending].map(([k, v]) => { const [role, capability_key] = k.split("|"); return { role, capability_key, allowed: v }; }),
    }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["tenant-roles"] });
      qc.invalidateQueries({ queryKey: ["capabilities-mine"] });
      qc.invalidateQueries({ queryKey: ["capabilities-matrix"] });
      setPending(new Map());
      toast({ variant: "success", title: "Access saved", description: "People with these roles see the change the next time a page loads." });
    },
    onError: err => toast({ variant: "error", title: "Couldn't save", description: detail(err, "Nothing was changed. Try again.") }),
  });

  if (!allowed) {
    return (
      <div className="mx-auto max-w-md p-6 py-16 text-center">
        <Lock size={28} className="mx-auto mb-3 text-[var(--haip-fg-subtle)]" />
        <p className="text-[14px] text-[var(--haip-fg-muted)]">Only the owner, or someone the owner lets manage the team, can change roles.</p>
      </div>
    );
  }

  const loading = rolesQ.isLoading || mapQ.isLoading;
  const failed = rolesQ.isError || mapQ.isError;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-4 sm:p-6">
      <PageHeader title="Roles" subtitle="Choose what each role can open and change. Give people a role on the Team page."
        actions={<button type="button" className={primaryBtn} onClick={() => setDialog({ kind: "create", copyFrom: "" })}><Plus size={16} />New role</button>} />

      {loading ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(240px,300px)_minmax(0,1fr)]">
          <Skeleton className="h-96 rounded-2xl" />
          <Skeleton className="hidden h-[32rem] rounded-2xl lg:block" />
        </div>
      ) : failed ? (
        <div role="alert" className="haip-card flex flex-wrap items-center gap-3 px-4 py-4 text-[14px] text-[var(--haip-status-danger-fg)]">
          <AlertCircle size={16} />
          <span className="flex-1">Couldn&apos;t load the roles. Check your connection, then try again.</span>
          <button type="button" className={quietBtn} onClick={() => { rolesQ.refetch(); mapQ.refetch(); }}>Try again</button>
        </div>
      ) : roles.length === 0 || !mapQ.data ? (
        <EmptyState title="No roles yet" hint="This workspace has no roles set up. Make the first one, or ask HAIP support to set up the standard ones."
          action={<button type="button" className={primaryBtn} onClick={() => setDialog({ kind: "create", copyFrom: "" })}><Plus size={16} />New role</button>} />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(240px,300px)_minmax(0,1fr)]">
          <RowList label="Roles" className={cn(selectedKey ? "hidden lg:block" : "block", "lg:sticky lg:top-4")}>
            {roles.map(r => (
              <CompactRow key={r.key} title={r.label} subtitle={r.description ?? undefined} selected={r.key === current?.key}
                onClick={() => setSelectedKey(r.key)} meta={people(r.member_count)}
                extra={dirtyRoles.has(r.key) ? <RowTag tone="warning">Not saved</RowTag> : undefined} />
            ))}
          </RowList>

          {current && (
            <section className={cn(selectedKey ? "block" : "hidden lg:block", "min-w-0 space-y-4")} aria-label={`${current.label} access`}>
              <div className="flex items-start gap-2">
                <button type="button" aria-label="All roles" title="All roles" className={cn(iconBtn, "-ml-2 lg:hidden")} onClick={() => setSelectedKey(null)}>
                  <ArrowLeft size={18} />
                </button>
                <div className="min-w-0 flex-1 pt-1">
                  <h2 className="font-[family-name:var(--font-display)] text-[20px] font-semibold leading-tight tracking-[-0.01em] text-[var(--haip-fg)]">{current.label}</h2>
                  {current.description && <p className="mt-0.5 text-[13.5px] text-[var(--haip-fg-muted)]">{current.description}</p>}
                  <p className="mt-0.5 text-[12.5px] text-[var(--haip-fg-subtle)]">{people(current.member_count)}</p>
                </div>
                <div className="flex shrink-0 items-center">
                  <button type="button" aria-label="Rename" title="Rename" className={iconBtn} onClick={() => setDialog({ kind: "rename", role: current })}><Pencil size={17} /></button>
                  <button type="button" aria-label="Copy into a new role" title="Copy into a new role" className={iconBtn}
                    onClick={() => setDialog({ kind: "create", copyFrom: current.key })}><Copy size={17} /></button>
                  {current.key !== "owner" && (
                    <button type="button" aria-label="Delete role" title="Delete role" className={cn(iconBtn, "hover:text-[var(--haip-status-danger-fg)]")}
                      onClick={() => setDialog({ kind: "delete", role: current })}><Trash2 size={17} /></button>
                  )}
                </div>
              </div>
              {current.key === "owner" && (
                <p className="flex items-center gap-2 rounded-xl bg-[var(--haip-status-neutral-bg)] px-3 py-2.5 text-[13.5px] text-[var(--haip-status-neutral-fg)]">
                  <Lock size={15} className="shrink-0" /> The owner always has every permission, so this role can&apos;t be changed.
                </p>
              )}
              <RoleEditor role={current.key} map={mapQ.data} granted={grantedFor(current)} labels={labels}
                readOnly={current.key === "owner"} onEdit={applyEdits} />
            </section>
          )}
        </div>
      )}

      {pending.size > 0 && (
        <div className="sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-10 md:bottom-4">
          <div className="haip-card flex flex-wrap items-center gap-3 px-4 py-3 shadow-[var(--haip-shadow-lg)]">
            <span className="flex-1 text-[14px] font-semibold text-[var(--haip-fg)]">
              {pending.size} unsaved change{pending.size === 1 ? "" : "s"}{dirtyRoles.size > 1 ? ` in ${dirtyRoles.size} roles` : ""}
            </span>
            <button type="button" className={quietBtn} disabled={save.isPending} onClick={() => setPending(new Map())}>Discard</button>
            <button type="button" className={primaryBtn} disabled={save.isPending} onClick={() => save.mutate()}>
              {save.isPending && <Loader2 size={15} className="animate-spin" />}Save
            </button>
          </div>
        </div>
      )}

      <RoleDialog state={dialog} roles={roles} onClose={() => setDialog(null)}
        onDone={(msg, key) => { setDialog(null); toast({ variant: "success", title: msg }); setSelectedKey(key); }} />
    </div>
  );
}

function RoleDialog({ state, roles, onClose, onDone }: {
  state: DialogState; roles: TenantRole[]; onClose: () => void; onDone: (msg: string, selectKey: string | null) => void;
}) {
  // Remount per opening so the form starts from the role it was opened for.
  const id = state ? `${state.kind}:${"role" in state ? state.role.key : state.copyFrom}` : "closed";
  return (
    <Drawer open={!!state} onOpenChange={o => { if (!o) onClose(); }}
      title={!state ? "" : state.kind === "create" ? "New role" : state.kind === "rename" ? `Rename ${state.role.label}` : `Delete ${state.role.label}`}>
      {state && (state.kind === "delete"
        ? <DeleteForm key={id} role={state.role} roles={roles} onClose={onClose} onDone={onDone} />
        : <RoleForm key={id} state={state} roles={roles} onClose={onClose} onDone={onDone} />)}
    </Drawer>
  );
}

function RoleForm({ state, roles, onClose, onDone }: {
  state: Exclude<DialogState, null | { kind: "delete" }>; roles: TenantRole[]; onClose: () => void; onDone: (msg: string, key: string | null) => void;
}) {
  const qc = useQueryClient();
  const editing = state.kind === "rename" ? state.role : null;
  const source = state.kind === "create" ? roles.find(r => r.key === state.copyFrom) : undefined;
  const [label, setLabel] = useState(editing?.label ?? (source ? `${source.label} (copy)` : ""));
  const [description, setDescription] = useState(editing?.description ?? "");
  const [copyFrom, setCopyFrom] = useState(state.kind === "create" ? state.copyFrom : "");
  const submit = useMutation({
    mutationFn: () => editing
      ? api.patch(`/roles/${editing.key}`, { label: label.trim(), description: description.trim() || null }).then(r => r.data as TenantRole)
      : api.post("/roles", { label: label.trim(), description: description.trim() || null, copy_from: copyFrom || null }).then(r => r.data as TenantRole),
    onSuccess: async role => {
      await qc.invalidateQueries({ queryKey: ["tenant-roles"] });
      onDone(editing ? "Role renamed" : `${role.label} created`, role.key);
    },
  });
  return (
    <form className="grid gap-4" onSubmit={e => { e.preventDefault(); if (label.trim()) submit.mutate(); }}>
      <label className="grid gap-1.5 text-[13px] font-semibold text-[var(--haip-fg-2)]">
        Name
        <input className={inputCls} value={label} maxLength={80} required autoFocus onChange={e => setLabel(e.target.value)} placeholder="Social media" />
      </label>
      <label className="grid gap-1.5 text-[13px] font-semibold text-[var(--haip-fg-2)]">
        What this person does <span className="font-normal text-[var(--haip-fg-subtle)]">(optional)</span>
        <textarea className={cn(inputCls, "min-h-20")} value={description} maxLength={300} onChange={e => setDescription(e.target.value)}
          placeholder="Runs Instagram replies and comment automations" />
      </label>
      {!editing && (
        <label className="grid gap-1.5 text-[13px] font-semibold text-[var(--haip-fg-2)]">
          Start from
          <select className={inputCls} value={copyFrom} onChange={e => setCopyFrom(e.target.value)}>
            <option value="">No access (choose everything yourself)</option>
            {roles.map(r => <option key={r.key} value={r.key}>Same access as {r.label}</option>)}
          </select>
        </label>
      )}
      {submit.isError && <p role="alert" className="text-[13px] text-[var(--haip-status-danger-fg)]">{detail(submit.error, "Couldn't save the role. Try again.")}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={quietBtn} onClick={onClose}>Cancel</button>
        <button type="submit" className={primaryBtn} disabled={!label.trim() || submit.isPending}>
          {submit.isPending && <Loader2 size={15} className="animate-spin" />}{editing ? "Save" : "Create role"}
        </button>
      </div>
    </form>
  );
}

function DeleteForm({ role, roles, onClose, onDone }: {
  role: TenantRole; roles: TenantRole[]; onClose: () => void; onDone: (msg: string, key: string | null) => void;
}) {
  const qc = useQueryClient();
  const others = roles.filter(r => r.key !== role.key && r.key !== "owner");
  const [needsMove, setNeedsMove] = useState(role.member_count > 0);
  const [moveTo, setMoveTo] = useState(others[0]?.key ?? "");
  const submit = useMutation({
    mutationFn: () => api.delete(`/roles/${role.key}`, { params: needsMove && moveTo ? { reassign_to: moveTo } : {} }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["tenant-roles"] });
      qc.invalidateQueries({ queryKey: ["team-members"] });
      qc.invalidateQueries({ queryKey: ["team-invitations"] });
      onDone(`${role.label} deleted`, null);
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onError: (err: any) => { if (err?.response?.status === 409) setNeedsMove(true); },
  });
  return (
    <div className="grid gap-4">
      <p className="text-[14px] text-[var(--haip-fg-2)]">
        {role.member_count > 0
          ? `${people(role.member_count)} ${role.member_count === 1 ? "has" : "have"} this role. Choose the role they move to, then delete.`
          : "Nobody has this role."} Deleting a role can&apos;t be undone.
      </p>
      {needsMove && (
        <label className="grid gap-1.5 text-[13px] font-semibold text-[var(--haip-fg-2)]">
          Move people and open invitations to
          <select className={inputCls} value={moveTo} onChange={e => setMoveTo(e.target.value)}>
            {others.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </label>
      )}
      {submit.isError && <p role="alert" className="text-[13px] text-[var(--haip-status-danger-fg)]">{detail(submit.error, "Couldn't delete the role. Try again.")}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={quietBtn} onClick={onClose}>Cancel</button>
        <button type="button" disabled={submit.isPending || (needsMove && !moveTo)} onClick={() => submit.mutate()}
          className={cn(btn, "bg-[var(--haip-status-danger-fg)] text-white")}>
          {submit.isPending && <Loader2 size={15} className="animate-spin" />}Delete role
        </button>
      </div>
    </div>
  );
}
