"use client";
// Settings > Email: connect the workspace's own mailbox (GoDaddy Professional Email by default) so guest emails land in
// the Inbox and staff answer them there. Backend: endpoints/email_channel.py. The password is sent once, never shown again.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Mail, RefreshCw } from "@/lib/icons";
import api from "@/lib/api";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { PageHeader } from "@/components/ui/page";
import { errorMessage } from "@/lib/bookings";
import { timeAgo } from "@/lib/utils";

interface Servers { imap_host: string; imap_port: number; smtp_host: string; smtp_port: number }
interface Status extends Partial<Servers> {
  connected: boolean;
  status?: "active" | "error";
  address?: string;
  last_checked_at?: string | null;
  last_error?: string | null;
  defaults: Servers;
}

const input = "w-full min-h-11 text-base sm:text-sm border border-[var(--haip-border)] bg-[var(--haip-card)] rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary";
const label = "block text-xs font-semibold text-[var(--haip-fg-subtle)]";

export default function EmailSettingsPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
  const [servers, setServers] = useState<Servers | null>(null);

  const { data, isLoading, error, refetch } = useQuery<Status>({
    queryKey: ["email-channel"],
    queryFn: () => api.get("/integrations/email").then(r => r.data),
  });

  const defaults = data?.defaults;
  const shown: Servers | undefined = servers ?? (data?.connected && data.imap_host
    ? { imap_host: data.imap_host, imap_port: data.imap_port!, smtp_host: data.smtp_host!, smtp_port: data.smtp_port! }
    : defaults);

  const connect = useMutation({
    mutationFn: () => api.post<Status>("/integrations/email/connect", {
      address: address.trim() || data?.address, password, ...(servers ?? {}),
    }),
    onSuccess: () => {
      setPassword(""); setAddress(""); setServers(null);
      queryClient.invalidateQueries({ queryKey: ["email-channel"] });
      toast({ variant: "success", title: "Email connected", description: "New emails will appear in the Inbox within 2 minutes." });
    },
    onError: e => toast({ variant: "error", title: errorMessage(e, "Could not connect the mailbox") }),
  });
  const checkNow = useMutation({
    mutationFn: () => api.post("/integrations/email/check"),
    onSuccess: () => {
      toast({ variant: "success", title: "Checking for new email", description: "Anything new shows in the Inbox in a few seconds." });
      setTimeout(() => queryClient.invalidateQueries({ queryKey: ["email-channel"] }), 8000);
    },
    onError: e => toast({ variant: "error", title: errorMessage(e, "Could not check the mailbox") }),
  });
  const disconnect = useMutation({
    mutationFn: () => api.post("/integrations/email/disconnect"),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["email-channel"] }); toast({ variant: "success", title: "Email disconnected" }); },
    onError: e => toast({ variant: "error", title: errorMessage(e, "Could not disconnect") }),
  });

  const forbidden = (error as { response?: { status?: number } } | null)?.response?.status === 403;
  const connected = !!data?.connected;
  const broken = connected && data?.status === "error";
  const canSubmit = !!password && (!!address.trim() || connected) && !connect.isPending;
  const setServer = (k: keyof Servers, v: string) =>
    shown && setServers({ ...shown, [k]: k.endsWith("port") ? Number(v.replace(/\D/g, "")) || 0 : v.trim() });

  return (
    <div className="max-w-2xl mx-auto p-4 sm:p-6 space-y-5">
      <PageHeader title="Email" subtitle="Read and answer guest emails in the Inbox, from your own mailbox" />

      {isLoading ? <Skeleton className="h-48 rounded-xl" /> : forbidden ? (
        <p className="haip-card p-4 text-sm text-[var(--haip-fg-2)]">Only an owner or manager can connect the mailbox.</p>
      ) : error ? (
        <div role="alert" className="haip-card p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-[var(--haip-fg-2)]">Couldn&apos;t load the email settings. Check your connection and try again.</p>
          <button type="button" onClick={() => refetch()} className="min-h-11 text-sm font-semibold border border-[var(--haip-border)] px-4 rounded-xl hover:bg-[var(--haip-surface)]">Try again</button>
        </div>
      ) : (
        <>
          {connected && !broken && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 bg-[var(--haip-status-success-bg)] border border-[var(--haip-status-success-border)] rounded-xl px-4 py-3 text-sm text-[var(--haip-status-success-fg)]">
              <CheckCircle2 size={16} className="flex-shrink-0" />
              <span className="min-w-0 flex-1 break-all">
                <strong className="font-semibold">{data?.address}</strong>
                {data?.last_checked_at ? ` · checked ${timeAgo(data.last_checked_at)}` : " · first check within 2 minutes"}
              </span>
            </div>
          )}

          {broken && (
            <div role="alert" className="flex gap-2 rounded-xl border border-[var(--haip-status-danger-border)] bg-[var(--haip-status-danger-bg)] px-4 py-3 text-sm text-[var(--haip-status-danger-fg)]">
              <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-semibold break-all">{data?.address} stopped syncing</p>
                <p className="mt-0.5">{data?.last_error || "The mailbox refused HAIP."} If the password changed, enter the new one below.</p>
              </div>
            </div>
          )}

          {connected && (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => checkNow.mutate()} disabled={checkNow.isPending}
                className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold border border-[var(--haip-border)] px-4 rounded-xl hover:bg-[var(--haip-surface)] active:scale-[0.97] transition-transform disabled:opacity-50">
                <RefreshCw size={14} className={checkNow.isPending ? "animate-spin" : undefined} /> Check now
              </button>
              <button type="button" disabled={disconnect.isPending}
                onClick={() => { if (confirm("Disconnect this mailbox? New emails stop coming in. Emails already in the Inbox stay.")) disconnect.mutate(); }}
                className="min-h-11 text-sm font-semibold text-[var(--haip-status-danger-fg)] px-4 rounded-xl hover:bg-[var(--haip-surface)] disabled:opacity-50">
                Disconnect
              </button>
            </div>
          )}

          <div className="haip-card p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Mail size={16} className="text-primary" />
              <p className="text-sm font-semibold text-[var(--haip-fg)]">{connected ? "Change address or password" : "Connect your mailbox"}</p>
            </div>
            <p className="text-xs text-[var(--haip-fg-subtle)] leading-relaxed">
              Use the same address and password you sign in to webmail with. Only emails that arrive after you connect come in;
              newsletters and auto-replies are skipped. Replies go out from this address and are saved in its Sent folder.
            </p>
            <label className={label}>Email address
              <input className={`${input} mt-1`} type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" autoComplete="off"
                placeholder={data?.address || "bookings@yourbusiness.com"} value={address} onChange={e => setAddress(e.target.value)} />
            </label>
            <label className={label}>Password
              <input className={`${input} mt-1`} type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} />
            </label>

            {shown && (
              <details className="group rounded-xl border border-[var(--haip-border)] px-3 py-2">
                <summary className="min-h-9 flex items-center cursor-pointer text-xs font-semibold text-[var(--haip-fg-muted)] select-none">
                  Mail servers {defaults && shown.imap_host === defaults.imap_host ? "(GoDaddy Professional Email)" : `(${shown.imap_host})`}
                </summary>
                <div className="grid grid-cols-[1fr_6rem] gap-2 pt-2 pb-1">
                  <label className={label}>Incoming (IMAP)
                    <input className={`${input} mt-1`} value={shown.imap_host} onChange={e => setServer("imap_host", e.target.value)} autoCapitalize="none" />
                  </label>
                  <label className={label}>Port
                    <input className={`${input} mt-1`} inputMode="numeric" value={shown.imap_port || ""} onChange={e => setServer("imap_port", e.target.value)} />
                  </label>
                  <label className={label}>Outgoing (SMTP)
                    <input className={`${input} mt-1`} value={shown.smtp_host} onChange={e => setServer("smtp_host", e.target.value)} autoCapitalize="none" />
                  </label>
                  <label className={label}>Port
                    <input className={`${input} mt-1`} inputMode="numeric" value={shown.smtp_port || ""} onChange={e => setServer("smtp_port", e.target.value)} />
                  </label>
                </div>
                <p className="text-xs text-[var(--haip-fg-subtle)]">Secure connections only: incoming port 993, outgoing 465 or 587.</p>
              </details>
            )}

            <button type="button" onClick={() => connect.mutate()} disabled={!canSubmit}
              className="min-h-11 text-sm font-semibold bg-primary disabled:opacity-40 text-white px-5 rounded-xl active:scale-[0.97] transition-transform">
              {connect.isPending ? "Testing the mailbox..." : connected ? "Test and save" : "Test and connect"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
