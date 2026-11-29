"use client";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Bot, KeyRound, Copy, Trash2, Loader2, AlertCircle, X, CheckCircle2, Clock, Plus } from "@/lib/icons";
import { cn } from "@/lib/utils";
import api from "@/lib/api";
import { McpConnectPanel } from "@/components/mcp/McpConnectPanel";
import { LoadFailed, failedText } from "@/components/ui/page";

interface McpToken {
  id: string;
  name: string;
  scopes: string[];
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

interface CreatedToken extends McpToken {
  token: string;
}

interface CapabilityOut {
  key: string;
  label: string;
  category: string;
  is_write: boolean;
  risk: string;
}

const EXPIRY_OPTIONS = [
  { label: "90 days (default)", days: null as number | null },
  { label: "30 days", days: 30 },
  { label: "1 year", days: 365 },
] as const;

function Toast({ msg, type, onDismiss }: { msg: string; type: "success" | "error"; onDismiss: () => void }) {
  return (
    <div className={cn(
      "fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-3 rounded-xl shadow-lg text-sm font-medium",
      type === "success" ? "bg-primary text-white" : "bg-[var(--haip-status-danger-fg)] text-white"
    )}>
      {type === "success" ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
      {msg}
      <button onClick={onDismiss}><X size={13} className="opacity-60 hover:opacity-100" /></button>
    </div>
  );
}

function CreateTokenModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: (t: CreatedToken) => void }) {
  const [name, setName] = useState("");
  const [expiryDays, setExpiryDays] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const { data: myCapabilities = [], isLoading: capsLoading } = useQuery<CapabilityOut[]>({
    queryKey: ["capabilities-mine"],
    queryFn: () => api.get("/capabilities/mine").then(r => r.data),
    staleTime: 60_000,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError("Give this token a name, e.g. \"Perisclaw\"."); return; }
    setError("");
    setSubmitting(true);
    try {
      const body: { name: string; expires_at?: string } = { name };
      if (expiryDays !== null) {
        body.expires_at = new Date(Date.now() + expiryDays * 86_400_000).toISOString();
      }
      const res = await api.post("/mcp-tokens", body);
      onSuccess(res.data);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Failed to create token.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 overflow-hidden">
        <div className="px-6 pt-6 pb-4 border-b border-[var(--haip-border)] flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[var(--haip-fg)]">New access token</h2>
            <p className="text-xs text-[var(--haip-fg-subtle)] mt-0.5">Lets an external assistant read and act on your HAIP data.</p>
          </div>
          <button onClick={onClose}><X size={18} className="text-[var(--haip-fg-subtle)] hover:text-[var(--haip-fg-muted)]" /></button>
        </div>
        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-4">
          <div>
            <label className="text-xs font-semibold text-[var(--haip-fg-2)] block mb-1.5">Name <span className="text-[var(--haip-status-danger-fg)]">*</span></label>
            <input
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Perisclaw"
              autoFocus
              className="w-full px-3 py-2.5 border border-[var(--haip-border)] rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-[var(--haip-fg-2)] block mb-1.5">Expires</label>
            <select
              value={expiryDays ?? ""}
              onChange={e => setExpiryDays(e.target.value === "" ? null : Number(e.target.value))}
              className="w-full px-3 py-2.5 border border-[var(--haip-border)] rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white"
            >
              {EXPIRY_OPTIONS.map(opt => (
                <option key={opt.label} value={opt.days ?? ""}>{opt.label}</option>
              ))}
            </select>
          </div>
          <div>
            <p className="text-xs font-semibold text-[var(--haip-fg-2)] mb-1.5">What this token can do</p>
            <div className="bg-[var(--haip-surface)] rounded-xl border border-[var(--haip-border)] px-3 py-2.5 max-h-32 overflow-y-auto">
              {capsLoading ? (
                <p className="text-xs text-[var(--haip-fg-subtle)]">Loading...</p>
              ) : myCapabilities.length === 0 ? (
                <p className="text-xs text-[var(--haip-fg-subtle)]">No capabilities granted to your role yet.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {myCapabilities.map(cap => (
                    <span
                      key={cap.key}
                      title={cap.key}
                      className={cn(
                        "text-[11.5px] font-medium px-2 py-1 rounded-full",
                        cap.is_write ? "bg-[var(--haip-status-warning-bg)] text-[var(--haip-status-warning-fg)]" : "bg-[var(--haip-primary-tint)] text-primary"
                      )}
                    >
                      {cap.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <p className="text-[11px] text-[var(--haip-fg-subtle)] mt-1">Matches your own role's permissions -- this token can never do more than you can.</p>
          </div>
          {error && (
            <div className="flex items-center gap-2 text-xs text-[var(--haip-status-danger-fg)] bg-[var(--haip-status-danger-bg)] rounded-lg px-3 py-2">
              <AlertCircle size={13} /> {error}
            </div>
          )}
          <div className="flex gap-3 pt-1">
            <button type="button" onClick={onClose} className="flex-1 py-2.5 border border-[var(--haip-border)] rounded-xl text-sm text-[var(--haip-fg-muted)] hover:bg-[var(--haip-surface)] transition-colors">
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2.5 bg-primary text-white rounded-xl text-sm font-semibold hover:bg-primary transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {submitting ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
              Create Token
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function TokenRevealModal({ token, mcpUrl, onClose }: { token: CreatedToken; mcpUrl: string; onClose: () => void }) {
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const copy = (value: string, setFlag: (v: boolean) => void) => {
    navigator.clipboard.writeText(value);
    setFlag(true);
    setTimeout(() => setFlag(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg mx-4 overflow-hidden">
        <div className="px-6 pt-6 pb-4 border-b border-[var(--haip-border)] flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[var(--haip-fg)]">Token created</h2>
            <p className="text-xs text-[var(--haip-fg-subtle)] mt-0.5">Copy this now — it won't be shown again.</p>
          </div>
          <button onClick={onClose}><X size={18} className="text-[var(--haip-fg-subtle)] hover:text-[var(--haip-fg-muted)]" /></button>
        </div>
        <div className="px-6 py-5 space-y-4">
          <div>
            <p className="text-xs font-semibold text-[var(--haip-fg-2)] mb-1.5">Access token</p>
            <div className="flex items-center gap-2 bg-[var(--haip-surface)] rounded-xl border border-[var(--haip-border)] px-3 py-2.5">
              <code className="text-[11px] text-[var(--haip-fg-muted)] flex-1 truncate font-mono">{token.token}</code>
              <button
                onClick={() => copy(token.token, setCopiedToken)}
                className={cn("flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-lg transition-colors flex-shrink-0",
                  copiedToken ? "text-[var(--haip-status-success-fg)] bg-[var(--haip-status-success-bg)]" : "text-primary hover:bg-[var(--haip-primary-tint)]"
                )}
              >
                {copiedToken ? <CheckCircle2 size={12} /> : <Copy size={12} />}
              </button>
            </div>
          </div>
          <div>
            <p className="text-xs font-semibold text-[var(--haip-fg-2)] mb-1.5">MCP endpoint URL</p>
            <div className="flex items-center gap-2 bg-[var(--haip-surface)] rounded-xl border border-[var(--haip-border)] px-3 py-2.5">
              <code className="text-[11px] text-[var(--haip-fg-muted)] flex-1 truncate font-mono">{mcpUrl}</code>
              <button
                onClick={() => copy(mcpUrl, setCopiedUrl)}
                className={cn("flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-lg transition-colors flex-shrink-0",
                  copiedUrl ? "text-[var(--haip-status-success-fg)] bg-[var(--haip-status-success-bg)]" : "text-primary hover:bg-[var(--haip-primary-tint)]"
                )}
              >
                {copiedUrl ? <CheckCircle2 size={12} /> : <Copy size={12} />}
              </button>
            </div>
          </div>
          <div className="bg-[var(--haip-primary-tint)] rounded-xl p-4 text-xs text-[var(--haip-fg-muted)] leading-relaxed">
            In Perisclaw, add a custom connector with the URL above and paste this token as its access token. Perisclaw will confirm with you before taking any real action (sending a message, moving a lead, adding a note) — reading data doesn't need confirmation.
          </div>
        </div>
      </div>
    </div>
  );
}

function timeAgo(iso: string | null): string {
  if (!iso) return "Never used";
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function expiryLabel(iso: string | null): string | null {
  if (!iso) return null;
  const diffMs = new Date(iso).getTime() - Date.now();
  if (diffMs <= 0) return "Expired";
  const days = Math.ceil(diffMs / 86_400_000);
  if (days <= 7) return `Expires in ${days}d`;
  return `Expires ${new Date(iso).toLocaleDateString()}`;
}

function TokenRow({ token, onRevoke, revoking }: { token: McpToken; onRevoke: () => void; revoking: boolean }) {
  const isRevoked = !!token.revoked_at;
  return (
    <div className={cn(
      "flex items-center justify-between px-4 py-3 rounded-xl border",
      isRevoked ? "border-[var(--haip-border)] bg-[var(--haip-surface)] opacity-60" : "border-[var(--haip-border)] bg-white"
    )}>
      <div className="flex items-center gap-3 min-w-0">
        <div className={cn("w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0",
          isRevoked ? "bg-[var(--haip-border)] text-[var(--haip-fg-subtle)]" : "bg-[var(--haip-primary-tint)] text-primary"
        )}>
          <KeyRound size={14} />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[var(--haip-fg)] truncate">{token.name}</p>
          <p className="text-xs text-[var(--haip-fg-subtle)] flex items-center gap-1.5">
            <span className="flex items-center gap-1"><Clock size={11} />{isRevoked ? "Revoked" : timeAgo(token.last_used_at)}</span>
            {!isRevoked && expiryLabel(token.expires_at) && (
              <span className="text-[var(--haip-fg-subtle)]/70">·</span>
            )}
            {!isRevoked && expiryLabel(token.expires_at) && <span>{expiryLabel(token.expires_at)}</span>}
          </p>
        </div>
      </div>
      {!isRevoked && (
        <button
          onClick={onRevoke}
          disabled={revoking}
          className="flex items-center gap-1 text-xs font-medium text-[var(--haip-status-danger-fg)] hover:bg-[var(--haip-status-danger-bg)] px-2.5 py-1.5 rounded-lg transition-colors disabled:opacity-50"
        >
          {revoking ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
          Revoke
        </button>
      )}
    </div>
  );
}

export default function McpAccessPage() {
  const queryClient = useQueryClient();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [revealedToken, setRevealedToken] = useState<CreatedToken | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);

  const showToast = (msg: string, type: "success" | "error") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4000);
  };

  const tokensQ = useQuery<McpToken[]>({
    queryKey: ["mcp-tokens"],
    queryFn: () => api.get("/mcp-tokens").then(r => r.data),
    staleTime: 10_000,
  });
  const { data: tokens = [], isLoading } = tokensQ;

  const { data: endpointInfo, isError: endpointFailed, refetch: refetchEndpoint } = useQuery<{ mcp_url: string }>({
    queryKey: ["mcp-endpoint-info"],
    queryFn: () => api.get("/mcp-tokens/mcp-endpoint-info").then(r => r.data),
    staleTime: 300_000,
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/mcp-tokens/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mcp-tokens"] });
      showToast("Token revoked.", "success");
    },
    onError: (e: unknown) => showToast(`Token not revoked. ${failedText(e, "Try again in a moment.")}`, "error"),
  });

  const activeTokens = tokens.filter(t => !t.revoked_at);
  const revokedTokens = tokens.filter(t => t.revoked_at);

  return (
    <div className="h-full flex flex-col">
      <div className="px-6 py-5 bg-white border-b border-[var(--haip-border)] flex-shrink-0">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--haip-primary-tint)] flex items-center justify-center">
              <Bot size={18} className="text-primary" />
            </div>
            <div>
              <h1 className="haip-page-title">AI Assistants</h1>
              <p className="text-sm text-[var(--haip-fg-subtle)] mt-0.5">
                Connect Claude, ChatGPT or another AI assistant to your HAIP data via MCP.
              </p>
            </div>
          </div>
          <button
            onClick={() => setShowCreateModal(true)}
            className="flex items-center gap-2 px-4 py-2.5 bg-primary text-white rounded-xl text-sm font-semibold hover:bg-primary transition-colors"
          >
            <Plus size={15} />
            New Token
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 max-w-2xl w-full mx-auto space-y-8">
        <McpConnectPanel mcpUrl={endpointFailed ? null : endpointInfo?.mcp_url || ""} onRetryUrl={() => refetchEndpoint()} onToast={showToast} />

        <div>
        <div className="mb-3">
          <h2 className="text-sm font-semibold text-[var(--haip-fg)]">Access tokens</h2>
          <p className="text-xs text-[var(--haip-fg-subtle)] mt-0.5">
            For tools that take a pasted token instead of signing in (Perisclaw, scripts). Claude and ChatGPT don't need one.
          </p>
        </div>
        {isLoading ? (
          <p className="text-sm text-[var(--haip-fg-subtle)]">Loading...</p>
        ) : tokensQ.isError ? (
          <LoadFailed what="your access tokens" error={tokensQ.error} onRetry={() => tokensQ.refetch()} />
        ) : tokens.length === 0 ? (
          <div className="text-center py-16">
            <Bot size={32} className="text-[var(--haip-fg-subtle)]/70 mx-auto mb-3" />
            <p className="text-sm text-[var(--haip-fg-subtle)]">No access tokens yet.</p>
            <p className="text-xs text-[var(--haip-fg-subtle)] mt-1">Create one to connect an external AI assistant.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {activeTokens.map(t => (
              <TokenRow
                key={t.id}
                token={t}
                onRevoke={() => { if (confirm(`Revoke "${t.name}"? Any AI assistant using it loses access at once. This cannot be undone.`)) revokeMutation.mutate(t.id); }}
                revoking={revokeMutation.isPending && revokeMutation.variables === t.id}
              />
            ))}
            {revokedTokens.length > 0 && (
              <div className="pt-2 space-y-2">
                {revokedTokens.map(t => (
                  <TokenRow key={t.id} token={t} onRevoke={() => {}} revoking={false} />
                ))}
              </div>
            )}
          </div>
        )}
        </div>
      </div>

      {showCreateModal && (
        <CreateTokenModal
          onClose={() => setShowCreateModal(false)}
          onSuccess={(t) => {
            queryClient.invalidateQueries({ queryKey: ["mcp-tokens"] });
            setShowCreateModal(false);
            setRevealedToken(t);
          }}
        />
      )}
      {revealedToken && (
        <TokenRevealModal
          token={revealedToken}
          mcpUrl={endpointInfo?.mcp_url || ""}
          onClose={() => setRevealedToken(null)}
        />
      )}
      {toast && <Toast msg={toast.msg} type={toast.type} onDismiss={() => setToast(null)} />}
    </div>
  );
}
