"use client";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { Users, UserPlus, Mail, Shield, Eye, Clock, CheckCircle2, XCircle, ChevronDown, Copy, Trash2, Loader2, AlertCircle, X, Settings, RefreshCw, MoreHorizontal, MessageSquare, PhoneCall, ShieldAlert, Pencil } from "@/lib/icons";
import { Crown } from "lucide-react";
import { cn } from "@/lib/utils";
import { avatarInitials, avatarTintClass } from "@/lib/avatarTint";
import api from "@/lib/api";
import { useCan, useCapabilities, useTenantRoles } from "@/lib/access";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

// ─── Types ────────────────────────────────────────────────────────────────────

interface TeamMember {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: string;
  is_active: boolean;
  is_mfa_enabled: boolean;
  property_scope: string[];
  ivr_call_routing_enabled: boolean;
  avatar_url?: string | null;
}

interface Invitation {
  id: string;
  email: string;
  name: string;
  role: string;
  token: string;
  is_accepted: boolean;
  is_revoked: boolean;
  expires_at: string;
  invited_by_name: string | null;
}

// ─── Constants ────────────────────────────────────────────────────────────────

// Icons and fallback text for the built-in roles. The list itself comes from the workspace's own roles (GET /roles), so a
// role the owner made on the Roles page shows up here too; these are only used while that loads or if it fails.
interface RoleOption { value: string; label: string; description: string; icon: ReactNode }
const BUILTIN_ROLES: RoleOption[] = [
  { value: "owner",        label: "Owner",        description: "Full access to all features and billing", icon: <Crown size={13} className="text-[var(--haip-status-warning-fg)]" /> },
  { value: "manager",      label: "Manager",       description: "Manage team, guests, and operations", icon: <Shield size={13} className="text-[var(--haip-status-info-fg)]" /> },
  { value: "concierge",    label: "Concierge",     description: "Handle calls, inbox, and guest requests", icon: <Users size={13} className="text-primary" /> },
  { value: "reservations", label: "Reservations",  description: "Manage inquiries and guest bookings", icon: <Settings size={13} className="text-[var(--haip-status-info-fg)]" /> },
  { value: "marketing",    label: "Marketing",     description: "Campaigns, templates, and messaging", icon: <Mail size={13} className="text-[var(--haip-status-info-fg)]" /> },
  { value: "compliance",   label: "Compliance",    description: "Audit logs and data compliance only", icon: <Eye size={13} className="text-[var(--haip-fg-subtle)]" /> },
  { value: "read_only",    label: "Read Only",     description: "View-only access to all data", icon: <Eye size={13} className="text-[var(--haip-fg-subtle)]" /> },
];

const ROLE_COLORS: Record<string, string> = {
  owner:        "bg-[var(--haip-status-warning-bg)] text-[var(--haip-status-warning-fg)] border-[var(--haip-status-warning-border)]",
  manager:      "bg-[var(--haip-status-info-bg)] text-[var(--haip-status-info-fg)] border-[var(--haip-status-info-border)]",
  concierge:    "bg-[var(--haip-primary-tint)] text-primary border-[color-mix(in_srgb,var(--primary)_25%,transparent)]",
  reservations: "bg-[var(--haip-status-info-bg)] text-[var(--haip-status-info-fg)] border-[var(--haip-status-info-border)]",
  marketing:    "bg-[var(--haip-status-info-bg)] text-[var(--haip-status-info-fg)] border-[var(--haip-status-info-border)]",
  compliance:   "bg-[var(--haip-surface)] text-[var(--haip-fg-2)] border-[var(--haip-border)]",
  read_only:    "bg-[var(--haip-surface)] text-[var(--haip-fg-subtle)] border-[var(--haip-border)]",
  foh:          "bg-[var(--haip-status-info-bg)] text-[var(--haip-status-info-fg)] border-[var(--haip-status-info-border)]",
};

function useRoleOptions(): RoleOption[] {
  const { data } = useTenantRoles();
  if (!data?.length) return BUILTIN_ROLES;
  return data.map(r => {
    const builtin = BUILTIN_ROLES.find(b => b.value === r.key);
    return {
      value: r.key, label: r.label, description: r.description ?? builtin?.description ?? "",
      icon: builtin?.icon ?? <Users size={13} className="text-[var(--haip-fg-subtle)]" />,
    };
  });
}

function roleLabel(options: RoleOption[], role: string): string {
  const raw = role.replace(/_/g, " ");
  return options.find(o => o.value === role)?.label ?? raw.charAt(0).toUpperCase() + raw.slice(1);
}

// ─── Role badge ───────────────────────────────────────────────────────────────

function RoleBadge({ role }: { role: string }) {
  const options = useRoleOptions();
  const cls = ROLE_COLORS[role] ?? "bg-[var(--haip-surface)] text-[var(--haip-fg-muted)] border-[var(--haip-border)]";
  return (
    <span className={cn("inline-flex items-center px-2 py-0.5 rounded-full text-[11.5px] font-semibold border", cls)}>
      {roleLabel(options, role)}
    </span>
  );
}

// ─── Avatar ───────────────────────────────────────────────────────────────────

function Avatar({ name, size = "md", photoUrl }: { name: string; size?: "sm" | "md"; photoUrl?: string | null }) {
  const initials = avatarInitials(name);
  const color = avatarTintClass(name);
  const sizeCls = size === "sm" ? "w-7 h-7 text-[11.5px]" : "w-9 h-9 text-xs";
  const [imgFailed, setImgFailed] = useState(false);

  if (photoUrl && !imgFailed) {
    return (
      <img
        src={photoUrl}
        alt={name}
        onError={() => setImgFailed(true)}
        className={cn("rounded-full object-cover flex-shrink-0", sizeCls)}
      />
    );
  }

  return (
    <div className={cn(
      "rounded-full flex items-center justify-center font-bold flex-shrink-0",
      color, sizeCls
    )}>
      {initials}
    </div>
  );
}

// ─── Toast ────────────────────────────────────────────────────────────────────

function Toast({ msg, type, onClose }: { msg: string; type: "success" | "error"; onClose: () => void }) {
  return (
    <div className={cn(
      "fixed bottom-6 right-6 z-50 flex items-center gap-3 px-4 py-3 rounded-xl shadow-lg border text-sm font-medium max-w-sm",
      type === "success" ? "bg-[var(--haip-status-success-bg)] text-[var(--haip-status-success-fg)] border-[var(--haip-status-success-border)]" : "bg-[var(--haip-status-danger-bg)] text-[var(--haip-status-danger-fg)] border-[var(--haip-status-danger-border)]"
    )}>
      {type === "success" ? <CheckCircle2 size={15} className="text-[var(--haip-status-success-fg)]" /> : <AlertCircle size={15} className="text-[var(--haip-status-danger-fg)]" />}
      <span className="flex-1">{msg}</span>
      <button onClick={onClose}><X size={13} className="opacity-60 hover:opacity-100" /></button>
    </div>
  );
}

// ─── Invite Modal ─────────────────────────────────────────────────────────────

function InviteModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: (inv: Invitation) => void }) {
  const [form, setForm] = useState({ name: "", email: "", role: "concierge" });
  const roles = useRoleOptions();
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.email.trim()) { setError("Name and email are required."); return; }
    setError("");
    setSubmitting(true);
    try {
      const res = await api.post("/users/invitations", form);
      onSuccess(res.data);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Failed to send invitation.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg mx-4 overflow-hidden flex flex-col max-h-[calc(100dvh-2rem)]">
        <div className="px-6 pt-6 pb-4 border-b border-[var(--haip-border)] flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-base font-bold text-[var(--haip-fg)]">Invite team member</h2>
            <p className="text-xs text-[var(--haip-fg-subtle)] mt-0.5">They'll receive an invitation link to join your workspace.</p>
          </div>
          <button onClick={onClose} className="text-[var(--haip-fg-subtle)] hover:text-[var(--haip-fg-muted)]"><X size={18} /></button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-[var(--haip-fg-2)] block mb-1.5">Full name <span className="text-[var(--haip-status-danger-fg)]">*</span></label>
              <input
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                placeholder="Ravi Kumar"
                className="w-full px-3 py-2.5 border border-[var(--haip-border)] rounded-xl text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[var(--haip-fg-2)] block mb-1.5">Work email <span className="text-[var(--haip-status-danger-fg)]">*</span></label>
              <input
                type="email"
                value={form.email}
                onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                placeholder="ravi@villaname.com"
                className="w-full px-3 py-2.5 border border-[var(--haip-border)] rounded-xl text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-[var(--haip-fg-2)] block mb-1.5">Role <span className="text-[var(--haip-status-danger-fg)]">*</span></label>
            <div className="grid grid-cols-1 gap-1.5">
              {roles.map(r => (
                <label
                  key={r.value}
                  className={cn(
                    "flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-all",
                    form.role === r.value
                      ? "border-primary bg-[var(--haip-primary-tint)]"
                      : "border-[var(--haip-border)] hover:border-[var(--haip-border-strong)] hover:bg-[var(--haip-surface)]"
                  )}
                >
                  <input type="radio" name="role" value={r.value} checked={form.role === r.value}
                    onChange={() => setForm(f => ({ ...f, role: r.value }))} className="sr-only" />
                  <div className={cn("w-4 h-4 rounded-full border-2 flex items-center justify-center flex-shrink-0",
                    form.role === r.value ? "border-primary" : "border-[var(--haip-border-strong)]"
                  )}>
                    {form.role === r.value && <div className="w-2 h-2 rounded-full bg-primary" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      {r.icon}
                      <span className="text-xs font-semibold text-[var(--haip-fg)]">{r.label}</span>
                    </div>
                    <p className="text-[11.5px] text-[var(--haip-fg-subtle)] mt-0.5">{r.description}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 text-xs text-[var(--haip-status-danger-fg)] bg-[var(--haip-status-danger-bg)] rounded-lg px-3 py-2">
              <AlertCircle size={13} /> {error}
            </div>
          )}
          </div>

          <div className="flex gap-3 px-6 py-4 border-t border-[var(--haip-border)] shrink-0">
            <button type="button" onClick={onClose} className="flex-1 py-2.5 border border-[var(--haip-border)] rounded-xl text-sm text-[var(--haip-fg-muted)] hover:bg-[var(--haip-surface)] transition-colors">
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2.5 bg-primary text-white rounded-xl text-sm font-semibold hover:bg-primary transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {submitting ? <Loader2 size={14} className="animate-spin" /> : <UserPlus size={14} />}
              Send Invitation
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Invitation Link Modal ────────────────────────────────────────────────────

function expiryDate(expiresAt: string): string {
  return new Date(expiresAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
}

function buildWaLink(inviteLink: string, name: string, role: string, expiresAt: string, tenantName = "our team"): string {
  const msg =
    `Hi ${name || "there"} 👋\n\nYou've been invited to join *${tenantName}* on HAIP as *${role}*.\n\nClick the link to accept:\n${inviteLink}\n\nThis link works until ${expiryDate(expiresAt)}. See you on the platform! 🙌`;
  return `https://wa.me/?text=${encodeURIComponent(msg)}`;
}

function InvitationLinkModal({ invitation, onClose }: { invitation: Invitation; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const link = typeof window !== "undefined"
    ? `${window.location.origin}/join?token=${invitation.token}`
    : `https://yourapp.com/join?token=${invitation.token}`;

  const roles = useRoleOptions();
  const role = roleLabel(roles, invitation.role);
  const waLink = buildWaLink(link, invitation.name, role, invitation.expires_at);

  const copy = () => {
    navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 overflow-y-auto max-h-[calc(100dvh-2rem)]">
        <div className="px-6 pt-6 pb-4 border-b border-[var(--haip-border)] flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[var(--haip-fg)]">Invitation created!</h2>
            <p className="text-xs text-[var(--haip-fg-subtle)] mt-0.5">Share this link with {invitation.name}</p>
          </div>
          <button onClick={onClose}><X size={18} className="text-[var(--haip-fg-subtle)] hover:text-[var(--haip-fg-muted)]" /></button>
        </div>
        <div className="px-6 py-5 space-y-4">
          <div className="bg-[var(--haip-primary-tint)] rounded-xl p-4 text-center">
            <CheckCircle2 size={28} className="text-primary mx-auto mb-2" />
            <p className="text-sm font-semibold text-[var(--haip-fg)]">{invitation.name} has been invited as {role}</p>
            <p className="text-xs text-[var(--haip-fg-subtle)] mt-1">Link works until {expiryDate(invitation.expires_at)}</p>
          </div>

          {/* O10 — WhatsApp share button */}
          <a
            href={waLink}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-2 w-full py-2.5 rounded-xl bg-primary hover:bg-primary text-white text-sm font-semibold transition-colors"
          >
            <MessageSquare size={15} />
            Send via WhatsApp
          </a>

          <div>
            <p className="text-xs font-semibold text-[var(--haip-fg-2)] mb-1.5">Or copy the link</p>
            <div className="flex items-center gap-2 bg-[var(--haip-surface)] rounded-xl border border-[var(--haip-border)] px-3 py-2.5">
              <code className="text-[11px] text-[var(--haip-fg-muted)] flex-1 truncate font-mono">{link}</code>
              <button
                onClick={copy}
                className={cn("flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-lg transition-colors flex-shrink-0",
                  copied ? "text-[var(--haip-status-success-fg)] bg-[var(--haip-status-success-bg)]" : "text-primary hover:bg-[var(--haip-primary-tint)]"
                )}
              >
                {copied ? <CheckCircle2 size={12} /> : <Copy size={12} />}
                {copied ? "Copied!" : "Copy"}
              </button>
            </div>
            <p className="text-[11.5px] text-[var(--haip-fg-subtle)] mt-1.5">
              You can also find this link in the Pending Invitations section below.
            </p>
          </div>
        </div>
        <div className="px-6 pb-5">
          <button onClick={onClose} className="w-full py-2.5 bg-primary text-white rounded-xl text-sm font-semibold hover:bg-[var(--haip-primary-hover)] transition-colors">
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Role Dropdown ────────────────────────────────────────────────────────────

function RoleDropdown({ currentRole, userId, onChanged }: {
  currentRole: string;
  userId: string;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [roleError, setRoleError] = useState("");
  const roles = useRoleOptions();

  const changeRole = async (role: string) => {
    if (role === currentRole) { setOpen(false); return; }
    setLoading(true);
    setRoleError("");
    try {
      await api.patch(`/users/${userId}`, { role });
      onChanged();
    } catch (err: any) {
      const msg = err?.response?.data?.detail || "Failed to update role. Please try again.";
      setRoleError(msg);
    }
    setLoading(false);
    setOpen(false);
  };

  return (
    <div className="relative">
      <button
        onClick={() => { setOpen(v => !v); setRoleError(""); }}
        className="flex items-center gap-1 text-xs text-[var(--haip-fg-subtle)] hover:text-[var(--haip-fg-2)] transition-colors"
        disabled={loading}
      >
        <RoleBadge role={currentRole} />
        {loading ? <Loader2 size={11} className="animate-spin" /> : <ChevronDown size={11} />}
      </button>
      {roleError && (
        <p className="absolute right-0 top-full mt-1 text-[11.5px] text-[var(--haip-status-danger-fg)] bg-[var(--haip-status-danger-bg)] border border-[var(--haip-status-danger-border)] rounded-lg px-2 py-1 z-30 whitespace-nowrap shadow">
          {roleError}
        </p>
      )}
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full mt-1.5 z-20 bg-white border border-[var(--haip-border)] rounded-xl shadow-lg w-60 max-h-80 py-1 overflow-y-auto">
            {roles.map(r => (
              <button
                key={r.value}
                onClick={() => changeRole(r.value)}
                className={cn(
                  "w-full text-left px-3 py-2 text-xs hover:bg-[var(--haip-surface)] flex items-center gap-2 transition-colors",
                  r.value === currentRole && "bg-[var(--haip-primary-tint)]"
                )}
              >
                {r.icon}
                <div>
                  <div className="font-semibold text-[var(--haip-fg)]">{r.label}</div>
                  <div className="text-[11.5px] text-[var(--haip-fg-subtle)]">{r.description}</div>
                </div>
                {r.value === currentRole && <CheckCircle2 size={11} className="text-primary ml-auto" />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function TeamPage() {
  const { data: session } = useSession();
  const role = session?.user?.role;
  const roles = useRoleOptions();
  const caps = useCapabilities();
  const can = useCan();
  const queryClient = useQueryClient();
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [newInvitation, setNewInvitation] = useState<Invitation | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);
  const [tab, setTab] = useState<"members" | "invitations">("members");
  // ?member=<id> (the audit log's link to a user): highlight that person. Read in an effect, not during render (hydration).
  const [focusId, setFocusId] = useState<string | null>(null);
  useEffect(() => { setFocusId(new URLSearchParams(window.location.search).get("member")); }, []);

  const showToast = (msg: string, type: "success" | "error") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4000);
  };

  const { data: members = [], isPending: membersLoading } = useQuery<TeamMember[]>({
    queryKey: ["team-members"],
    queryFn: () => api.get("/users").then(r => r.data),
    staleTime: 30_000,
  });

  const { data: invitations = [], isPending: invitationsLoading } = useQuery<Invitation[]>({
    queryKey: ["team-invitations"],
    queryFn: () => api.get("/users/invitations").then(r => r.data).catch(() => []),
    staleTime: 30_000,
  });

  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      api.patch(`/users/${id}`, { is_active: active }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["team-members"] });
      showToast("Member updated.", "success");
    },
  });

  const toggleIvrRoutingMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.patch(`/users/${id}`, { ivr_call_routing_enabled: enabled }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["team-members"] });
      showToast("Call routing updated.", "success");
    },
  });

  const updatePhoneMutation = useMutation({
    mutationFn: ({ id, phone }: { id: string; phone: string }) =>
      api.patch(`/users/${id}`, { phone }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["team-members"] });
      showToast("Phone number updated.", "success");
    },
    onError: (err: any) => {
      showToast(err?.response?.data?.detail || "Failed to update phone number.", "error");
    },
  });

  const updateEmailMutation = useMutation({
    mutationFn: ({ id, email }: { id: string; email: string }) =>
      api.patch(`/users/${id}`, { email }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["team-members"] });
      showToast("Email updated.", "success");
    },
  });

  const updateNameMutation = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      api.patch(`/users/${id}`, { name }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["team-members"] });
      showToast("Name updated.", "success");
    },
  });

  const sendPasswordResetMutation = useMutation({
    mutationFn: (id: string) => api.post(`/users/${id}/send-password-reset`).then(r => r.data),
    onSuccess: (data: { message: string }) => {
      showToast(data.message, "success");
    },
    onError: (err: any) => {
      showToast(err?.response?.data?.detail || "Failed to send reset email.", "error");
    },
  });

  const revokeInviteMutation = useMutation({
    mutationFn: (token: string) => api.delete(`/users/invitations/${token}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["team-invitations"] });
      showToast("Invitation revoked.", "success");
    },
  });

  const pendingInvitations = invitations.filter(i => !i.is_accepted && !i.is_revoked);
  const activeMembers = members.filter(m => m.is_active);
  const inactiveMembers = members.filter(m => !m.is_active);

  const handleInviteSuccess = (inv: Invitation) => {
    queryClient.invalidateQueries({ queryKey: ["team-invitations"] });
    setShowInviteModal(false);
    setNewInvitation(inv);
  };

  // Backend already enforces this (403 on every query/mutation here) --
  // no point rendering a page that can never actually do anything.
  if (caps && !can("users.invite")) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 text-center px-6">
        <ShieldAlert size={32} className="text-[var(--haip-fg-subtle)]/70" />
        <p className="text-sm font-semibold text-[var(--haip-fg-muted)]">Owner/manager access only</p>
        <p className="text-xs text-[var(--haip-fg-subtle)] max-w-xs">
          Team management is only available to account owners and managers.
        </p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="px-6 py-5 bg-white border-b border-[var(--haip-border)] flex-shrink-0">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="haip-page-title">Team</h1>
            <p className="text-sm text-[var(--haip-fg-subtle)] mt-0.5">
              {membersLoading ? "Loading…" : `${activeMembers.length} active member${activeMembers.length !== 1 ? "s" : ""}`}
              {pendingInvitations.length > 0 && ` · ${pendingInvitations.length} pending invite${pendingInvitations.length !== 1 ? "s" : ""}`}
            </p>
          </div>
          <div className="flex items-center gap-2">
          <Link href="/dashboard/settings/lead-assignment"
            className="flex items-center gap-2 border border-[var(--haip-border)] text-[var(--haip-fg-2)] px-4 py-2.5 rounded-xl text-sm font-semibold hover:bg-[var(--haip-surface)] transition-colors">
            Lead assignment
          </Link>
          <button
            onClick={() => setShowInviteModal(true)}
            className="flex items-center gap-2 bg-primary text-white px-4 py-2.5 rounded-xl text-sm font-semibold hover:bg-primary transition-colors shadow-sm shadow-[color-mix(in_srgb,var(--primary)_18%,transparent)]"
          >
            <UserPlus size={15} /> Invite member
          </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 mt-4">
          {(["members", "invitations"] as const).map(t => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={cn(
                "rounded-full px-4 py-1.5 text-[13.5px] font-semibold capitalize transition-colors",
                tab === t ? "bg-[var(--haip-primary-tint)] text-primary" : "text-[var(--haip-fg-muted)] hover:bg-[var(--haip-status-neutral-bg)]"
              )}
            >
              {t === "invitations" ? `Pending Invites ${pendingInvitations.length > 0 ? `(${pendingInvitations.length})` : ""}` : "Members"}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {/* Members tab */}
        {tab === "members" && (
          <div className="space-y-3">
            {membersLoading ? (
              Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16 rounded-2xl" />)
            ) : members.length === 0 ? (
              <div className="py-16 text-center text-sm text-[var(--haip-fg-subtle)]">
                <Users size={32} className="mx-auto mb-3 text-[var(--haip-fg-subtle)]/70" />
                No team members yet — invite your first member above.
              </div>
            ) : (
              <>
                {activeMembers.length > 0 && (
                  <div>
                    <p className="text-[11.5px] uppercase tracking-widest text-[var(--haip-fg-subtle)] font-bold mb-2">Active ({activeMembers.length})</p>
                    <div className="space-y-2">
                      {activeMembers.map(member => (
                        <MemberRow
                          key={member.id}
                          member={member}
                          focused={member.id === focusId}
                          onRoleChanged={() => queryClient.invalidateQueries({ queryKey: ["team-members"] })}
                          onToggleActive={(active) => toggleActiveMutation.mutate({ id: member.id, active })}
                          onToggleIvrRouting={(enabled) => toggleIvrRoutingMutation.mutate({ id: member.id, enabled })}
                          onUpdatePhone={(phone) => updatePhoneMutation.mutate({ id: member.id, phone })}
                          onUpdateEmail={async (email) => { await updateEmailMutation.mutateAsync({ id: member.id, email }); }}
                          onUpdateName={async (name) => { await updateNameMutation.mutateAsync({ id: member.id, name }); }}
                          onSendPasswordReset={() => sendPasswordResetMutation.mutate(member.id)}
                        />
                      ))}
                    </div>
                  </div>
                )}
                {inactiveMembers.length > 0 && (
                  <div className="mt-6">
                    <p className="text-[11.5px] uppercase tracking-widest text-[var(--haip-fg-subtle)] font-bold mb-2">Deactivated ({inactiveMembers.length})</p>
                    <div className="space-y-2">
                      {inactiveMembers.map(member => (
                        <MemberRow
                          key={member.id}
                          member={member}
                          focused={member.id === focusId}
                          onRoleChanged={() => queryClient.invalidateQueries({ queryKey: ["team-members"] })}
                          onToggleActive={(active) => toggleActiveMutation.mutate({ id: member.id, active })}
                          onToggleIvrRouting={(enabled) => toggleIvrRoutingMutation.mutate({ id: member.id, enabled })}
                          onUpdatePhone={(phone) => updatePhoneMutation.mutate({ id: member.id, phone })}
                          onUpdateEmail={async (email) => { await updateEmailMutation.mutateAsync({ id: member.id, email }); }}
                          onUpdateName={async (name) => { await updateNameMutation.mutateAsync({ id: member.id, name }); }}
                          onSendPasswordReset={() => sendPasswordResetMutation.mutate(member.id)}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Invitations tab */}
        {tab === "invitations" && (
          <div>
            {invitationsLoading ? (
              Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-16 rounded-2xl mb-2" />)
            ) : invitations.length === 0 ? (
              <div className="py-16 text-center text-sm text-[var(--haip-fg-subtle)]">
                <Mail size={32} className="mx-auto mb-3 text-[var(--haip-fg-subtle)]/70" />
                No invitations sent yet.
              </div>
            ) : (
              <div className="space-y-2">
                {invitations.map(inv => (
                  <InvitationRow
                    key={inv.id}
                    invitation={inv}
                    onRevoke={() => revokeInviteMutation.mutate(inv.token)}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Role guide */}
        <div className="mt-8 haip-card p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-[var(--haip-fg-2)]">Roles in this workspace</p>
            {role === "owner" && (
              <Link href="/dashboard/settings/permissions" className="text-xs font-semibold text-primary hover:underline">
                Change what each role can do
              </Link>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {roles.map(r => (
              <div key={r.value} className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[var(--haip-surface)]">
                <div className="mt-0.5">{r.icon}</div>
                <div>
                  <p className="text-xs font-semibold text-[var(--haip-fg)]">{r.label}</p>
                  <p className="text-[11.5px] text-[var(--haip-fg-subtle)] mt-0.5 leading-relaxed">{r.description}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {showInviteModal && (
        <InviteModal onClose={() => setShowInviteModal(false)} onSuccess={handleInviteSuccess} />
      )}
      {newInvitation && (
        <InvitationLinkModal invitation={newInvitation} onClose={() => setNewInvitation(null)} />
      )}
      {toast && <Toast msg={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  );
}

// ─── Member Row ───────────────────────────────────────────────────────────────

function MemberRow({ member, focused, onRoleChanged, onToggleActive, onToggleIvrRouting, onUpdatePhone, onUpdateEmail, onUpdateName, onSendPasswordReset }: {
  member: TeamMember;
  focused?: boolean;
  onRoleChanged: () => void;
  onToggleActive: (active: boolean) => void;
  onToggleIvrRouting: (enabled: boolean) => void;
  onUpdatePhone: (phone: string) => void;
  onUpdateEmail: (email: string) => Promise<void>;
  onUpdateName: (name: string) => Promise<void>;
  onSendPasswordReset: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const hasPhone = !!member.phone;

  return (
    <div
      id={`member-${member.id}`}
      ref={focused ? (el) => el?.scrollIntoView({ block: "center" }) : undefined}
      className={cn(
      // Wraps on narrow screens: the controls drop to a second line instead of squeezing the name to nothing.
      "haip-card px-4 py-3.5 flex flex-wrap items-center gap-x-4 gap-y-2 hover:shadow-sm transition-shadow",
      !member.is_active && "opacity-60",
      focused && "ring-2 ring-primary"
    )}>
      <Avatar name={member.name} photoUrl={member.avatar_url} />
      <div className="min-w-[11rem] flex-1">
        <div className="flex items-center gap-2 mb-0.5">
          <NameEditor name={member.name} memberId={member.id} onSave={onUpdateName} />
          {member.is_mfa_enabled && (
            <span title="MFA enabled"><Shield size={11} className="text-primary flex-shrink-0" /></span>
          )}
        </div>
        <EmailEditor email={member.email} onSave={onUpdateEmail} />
      </div>

      <PhoneEditor phone={member.phone} onSave={onUpdatePhone} />

      <button
        onClick={() => hasPhone && onToggleIvrRouting(!member.ivr_call_routing_enabled)}
        disabled={!hasPhone}
        title={
          !hasPhone
            ? "Add a phone number in this member's profile to enable call routing"
            : member.ivr_call_routing_enabled
              ? "Rings on inbound calls (round robin / parallel) — click to remove"
              : "Not in the call-routing pool — click to add"
        }
        className={cn(
          "flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors flex-shrink-0",
          !hasPhone
            ? "text-[var(--haip-fg-subtle)]/70 border-[var(--haip-border)] cursor-not-allowed"
            : member.ivr_call_routing_enabled
              ? "text-primary bg-[var(--haip-primary-tint)] border-[color-mix(in_srgb,var(--primary)_25%,transparent)] hover:bg-[var(--haip-primary-tint)]"
              : "text-[var(--haip-fg-subtle)] bg-[var(--haip-card)] border-[var(--haip-border)] hover:border-[var(--haip-border-strong)]"
        )}
      >
        <PhoneCall size={12} />
        IVR calls
      </button>

      <RoleDropdown currentRole={member.role} userId={member.id} onChanged={onRoleChanged} />

      <div className="relative flex-shrink-0">
        <button
          onClick={() => setMenuOpen(v => !v)}
          className="text-[var(--haip-fg-subtle)] hover:text-[var(--haip-fg-muted)] transition-colors p-1 rounded-lg hover:bg-[var(--haip-status-neutral-bg)]"
        >
          <MoreHorizontal size={15} />
        </button>
        {menuOpen && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
            <div className="absolute right-0 top-full mt-1 z-20 bg-white border border-[var(--haip-border)] rounded-xl shadow-lg w-48 py-1 overflow-hidden">
              <button
                onClick={() => { onSendPasswordReset(); setMenuOpen(false); }}
                title="Emails a password-reset link to this member's current email address"
                className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--haip-surface)] flex items-center gap-2 transition-colors"
              >
                <Mail size={13} className="text-primary" /> Send reset link
              </button>
              <button
                onClick={() => { onToggleActive(!member.is_active); setMenuOpen(false); }}
                className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--haip-surface)] flex items-center gap-2 transition-colors"
              >
                {member.is_active ? (
                  <><XCircle size={13} className="text-[var(--haip-status-danger-fg)]" /> Deactivate</>
                ) : (
                  <><CheckCircle2 size={13} className="text-[var(--haip-status-success-fg)]" /> Reactivate</>
                )}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ─── Phone Editor ───────────────────────────────────────────────────────────
// Click-to-edit inline field so an owner/manager can set (or fix) another
// member's phone number without them logging in themselves -- previously
// the only way was PATCH /users/me (self only), so there was no way at all
// for an owner to set someone else's number, let alone several agents' in
// one place. Editing straight down this list is the "bulk" workflow.

function PhoneEditor({ phone, onSave }: { phone: string | null; onSave: (phone: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(phone ?? "");
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const trimmed = value.trim();
    if (trimmed === (phone ?? "")) { setEditing(false); return; }
    setSaving(true);
    try {
      await onSave(trimmed);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <input
        autoFocus
        type="tel"
        value={value}
        onChange={e => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={e => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") { setValue(phone ?? ""); setEditing(false); }
        }}
        disabled={saving}
        placeholder="+91XXXXXXXXXX"
        className="w-32 text-xs px-2 py-1.5 rounded-lg border border-[color-mix(in_srgb,var(--primary)_25%,transparent)] focus:outline-none focus:ring-1 focus:ring-primary flex-shrink-0"
      />
    );
  }

  return (
    <button
      onClick={() => { setValue(phone ?? ""); setEditing(true); }}
      title="Click to edit phone number"
      className={cn(
        "text-xs px-2 py-1.5 rounded-lg border border-transparent hover:border-[var(--haip-border)] hover:bg-[var(--haip-surface)] transition-colors flex-shrink-0 text-left w-32 truncate",
        phone ? "text-[var(--haip-fg-muted)]" : "text-[var(--haip-fg-subtle)]/70 italic"
      )}
    >
      {phone || "Add phone"}
    </button>
  );
}

// ─── Name Editor ─────────────────────────────────────────────────────────────
// The member's name still links through to their agent-profile page in the
// normal (non-editing) state -- editing is a separate, explicit action via
// the pencil icon, so it never fights the link's own click-to-navigate.
function NameEditor({ name, memberId, onSave }: { name: string; memberId: string; onSave: (name: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    const trimmed = value.trim();
    if (!trimmed) { setError("Name can't be empty."); return; }
    if (trimmed === name) { setEditing(false); return; }
    setSaving(true);
    setError("");
    try {
      await onSave(trimmed);
      setEditing(false);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Failed to update name.");
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <div className="flex flex-col gap-0.5">
        <input
          autoFocus
          type="text"
          value={value}
          onChange={e => setValue(e.target.value)}
          onBlur={save}
          onKeyDown={e => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") { setValue(name); setError(""); setEditing(false); }
          }}
          disabled={saving}
          className="text-sm font-semibold px-2 py-1 rounded-lg border border-[color-mix(in_srgb,var(--primary)_25%,transparent)] focus:outline-none focus:ring-1 focus:ring-primary w-44"
        />
        {error && <span className="text-[11.5px] text-[var(--haip-status-danger-fg)]">{error}</span>}
      </div>
    );
  }

  return (
    <span className="flex items-center gap-1 min-w-0">
      <Link
        href={`/dashboard/team/${memberId}`}
        className="text-sm font-semibold text-[var(--haip-fg)] truncate hover:text-primary hover:underline"
        title="View calls, messages and leads handled by this member"
      >
        {name}
      </Link>
      <button
        onClick={() => { setValue(name); setEditing(true); }}
        title="Edit name"
        className="text-[var(--haip-fg-subtle)]/70 hover:text-[var(--haip-fg-subtle)] flex-shrink-0 p-0.5"
      >
        <Pencil size={11} />
      </button>
    </span>
  );
}

// ─── Email Editor ────────────────────────────────────────────────────────────
// Same click-to-edit idiom as PhoneEditor, but errors (email already used by
// another team member on this tenant) surface inline and keep edit mode open
// instead of the global toast alone -- a corrected email is the input a
// conflict is most likely on, and the admin needs to see it right there to
// try again rather than lose what they typed.
function EmailEditor({ email, onSave }: { email: string; onSave: (email: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(email);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    const trimmed = value.trim();
    if (trimmed === email) { setEditing(false); return; }
    setSaving(true);
    setError("");
    try {
      await onSave(trimmed);
      setEditing(false);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Failed to update email.");
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <div className="flex flex-col gap-0.5">
        <input
          autoFocus
          type="email"
          value={value}
          onChange={e => setValue(e.target.value)}
          onBlur={save}
          onKeyDown={e => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") { setValue(email); setError(""); setEditing(false); }
          }}
          disabled={saving}
          className="text-xs px-2 py-1 rounded-lg border border-[color-mix(in_srgb,var(--primary)_25%,transparent)] focus:outline-none focus:ring-1 focus:ring-primary w-52"
        />
        {error && <span className="text-[11.5px] text-[var(--haip-status-danger-fg)]">{error}</span>}
      </div>
    );
  }

  return (
    <button
      onClick={() => { setValue(email); setEditing(true); }}
      title="Click to edit email"
      className="text-xs text-[var(--haip-fg-subtle)] truncate hover:text-[var(--haip-fg-muted)] hover:underline text-left"
    >
      {email}
    </button>
  );
}

// ─── Invitation Row ───────────────────────────────────────────────────────────

function InvitationRow({ invitation, onRevoke }: { invitation: Invitation; onRevoke: () => void }) {
  const [copied, setCopied] = useState(false);
  const roles = useRoleOptions();
  const isExpired = new Date(invitation.expires_at) < new Date();
  const link = typeof window !== "undefined"
    ? `${window.location.origin}/join?token=${invitation.token}`
    : "";

  const copy = () => {
    navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const statusInfo = invitation.is_accepted
    ? { label: "Accepted", cls: "bg-[var(--haip-status-success-bg)] text-[var(--haip-status-success-fg)] border-[var(--haip-status-success-border)]", icon: <CheckCircle2 size={10} /> }
    : invitation.is_revoked
    ? { label: "Revoked", cls: "bg-[var(--haip-surface)] text-[var(--haip-fg-subtle)] border-[var(--haip-border)]", icon: <XCircle size={10} /> }
    : isExpired
    ? { label: "Expired", cls: "bg-[var(--haip-status-danger-bg)] text-[var(--haip-status-danger-fg)] border-[var(--haip-status-danger-border)]", icon: <Clock size={10} /> }
    : { label: "Pending", cls: "bg-[var(--haip-status-warning-bg)] text-[var(--haip-status-warning-fg)] border-[var(--haip-status-warning-border)]", icon: <Clock size={10} /> };

  return (
    <div className="haip-card px-4 py-3.5 flex items-center gap-4 hover:shadow-sm transition-shadow">
      <div className="w-9 h-9 rounded-full bg-[var(--haip-status-neutral-bg)] flex items-center justify-center flex-shrink-0">
        <Mail size={14} className="text-[var(--haip-fg-subtle)]" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-0.5">
          <span className="text-sm font-semibold text-[var(--haip-fg)] truncate">{invitation.name}</span>
          <RoleBadge role={invitation.role} />
        </div>
        <div className="flex items-center gap-3 text-xs text-[var(--haip-fg-subtle)]">
          <span className="truncate">{invitation.email}</span>
          {invitation.invited_by_name && <span>· invited by {invitation.invited_by_name}</span>}
        </div>
      </div>

      <span className={cn("inline-flex items-center gap-1 text-[11.5px] font-semibold px-2 py-0.5 rounded-full border flex-shrink-0", statusInfo.cls)}>
        {statusInfo.icon} {statusInfo.label}
      </span>

      {!invitation.is_accepted && !invitation.is_revoked && (
        <div className="flex items-center gap-1.5 flex-shrink-0">
          {/* O10 — Share via WhatsApp */}
          <a
            href={buildWaLink(link, invitation.name, roleLabel(roles, invitation.role), invitation.expires_at)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-[var(--haip-status-success-fg)] hover:text-[var(--haip-status-success-fg)] flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--haip-status-success-bg)] transition-colors"
            title="Share via WhatsApp"
          >
            <MessageSquare size={12} />
            <span className="hidden sm:inline">WhatsApp</span>
          </a>
          <button
            onClick={copy}
            className="text-xs text-primary hover:text-[var(--accent-foreground)] flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--haip-primary-tint)] transition-colors"
            title="Copy invitation link"
          >
            {copied ? <CheckCircle2 size={12} /> : <Copy size={12} />}
            {copied ? "Copied" : "Copy link"}
          </button>
          <button
            onClick={onRevoke}
            className="text-xs text-[var(--haip-status-danger-fg)] hover:text-[var(--haip-status-danger-fg)] flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--haip-status-danger-bg)] transition-colors"
          >
            <Trash2 size={12} /> Revoke
          </button>
        </div>
      )}
    </div>
  );
}
