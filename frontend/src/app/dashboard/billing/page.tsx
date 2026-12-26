"use client";

import { useState } from "react";
import { CreditCard, Zap, CheckCircle, ArrowUpRight, Download, AlertCircle, Clock, BarChart2, Phone, MessageSquare, Users, Star, FileText, ChevronRight } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { ErrorState } from "@/components/ui/kit";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Invoice {
  id: string;
  date: string;
  amount: number;
  status: "paid" | "pending" | "failed";
  pdf_url?: string | null;
}

interface BillingInfo {
  plan: string;
  price: number;
  renews_at: string | null;
  status: "active" | "trial" | "past_due" | "cancelled";
  usage: {
    calls_used: number;       calls_limit: number;
    messages_used: number;    messages_limit: number;
    members_used: number;     members_limit: number;
  };
}

// ---------------------------------------------------------------------------
// Static plan data
// ---------------------------------------------------------------------------

const PLANS = [
  {
    id: "starter",
    name: "Starter",
    price: 3999,
    highlight: false,
    features: [
      "500 calls / month",
      "1,500 WhatsApp conversations",
      "2 users",
      "1 property",
      "AI Concierge (shadow mode)",
      "Basic QA scoring",
      "Email support",
    ],
  },
  {
    id: "growth",
    name: "Growth",
    price: 6999,
    highlight: true,
    badge: "Current plan",
    features: [
      "1,500 calls / month",
      "4,500 WhatsApp conversations",
      "5 users",
      "3 properties",
      "AI Concierge (autonomous mode)",
      "Full QA + coaching nudges",
      "Hostaway / RentalWise sync",
      "Priority email support",
    ],
  },
  {
    id: "scale",
    name: "Scale",
    price: 9999,
    highlight: false,
    features: [
      "Unlimited calls",
      "Unlimited WhatsApp conversations",
      "15 users",
      "10 properties",
      "AI Concierge + campaign attribution",
      "Full compliance centre",
      "Lost-reason clustering",
      "Dedicated onboarding + Slack support",
    ],
  },
  {
    id: "enterprise",
    name: "Enterprise",
    price: null,
    highlight: false,
    features: [
      "Custom usage limits",
      "Custom integrations",
      "SSO / SAML",
      "SLA-backed uptime",
      "Dedicated success manager",
      "On-prem option",
    ],
  },
];

// ---------------------------------------------------------------------------
// Usage meter
// ---------------------------------------------------------------------------

function UsageMeter({ label, icon, used, limit, color }: {
  label: string; icon: React.ReactNode;
  used: number; limit: number; color: string;
}) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const isHigh = pct >= 80;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm text-[var(--haip-fg-2)]">
          <span className="text-[var(--haip-fg-subtle)]">{icon}</span>
          {label}
        </div>
        <span className={cn("text-xs font-semibold", isHigh ? "text-[var(--haip-status-danger-fg)]" : "text-[var(--haip-fg-subtle)]")}>
          {used.toLocaleString()} / {limit.toLocaleString()}
        </span>
      </div>
      <div className="h-2 bg-[var(--haip-status-neutral-bg)] rounded-full overflow-hidden">
        <div
          className={cn("h-full rounded-full transition-all", isHigh ? "bg-[var(--haip-status-danger-fg)]" : color)}
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="text-[11px] text-[var(--haip-fg-subtle)]">{pct}% used this billing cycle</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export default function BillingPage() {
  const [tab, setTab] = useState<"overview" | "plans" | "invoices">("overview");

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="px-6 py-5 bg-white border-b border-[var(--haip-border)] flex-shrink-0">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="haip-page-title">Billing</h1>
            <p className="text-sm text-[var(--haip-fg-subtle)] mt-0.5">Manage your plan, usage, and payment details</p>
          </div>
          <div className="flex items-center gap-2 bg-[var(--haip-primary-tint)] border border-[color-mix(in_srgb,var(--primary)_25%,transparent)] rounded-xl px-3 py-1.5">
            <Star size={13} className="text-primary" />
            <span className="text-xs font-bold text-primary">Growth Plan</span>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 mt-4">
          {(["overview", "plans", "invoices"] as const).map(t => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={cn(
                "px-4 py-1.5 rounded-lg text-sm font-medium capitalize transition-colors",
                tab === t ? "bg-[var(--haip-tab-active-bg)] text-[var(--haip-tab-active-fg)]" : "text-[var(--haip-fg-subtle)] hover:bg-[var(--haip-status-neutral-bg)]"
              )}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {tab === "overview" && <Overview />}
        {tab === "plans"    && <Plans />}
        {tab === "invoices" && <Invoices />}
      </div>
    </div>
  );
}

/* ── Overview ─────────────────────────────────────────────────────────────── */
function Overview() {
  return (
    <div className="max-w-2xl space-y-6">
      {/* Current plan summary */}
      <div className="bg-white rounded-2xl border border-[color-mix(in_srgb,var(--primary)_25%,transparent)] shadow-sm p-5">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs font-bold text-[var(--haip-fg-subtle)] uppercase tracking-wider mb-1">Current plan</p>
            <p className="text-2xl font-bold text-[var(--haip-fg)]">Growth</p>
            <p className="text-sm text-[var(--haip-fg-subtle)] mt-1">₹6,999 / month · Renews 1 June 2026</p>
          </div>
          <div className="text-right">
            <div className="flex items-center gap-2 text-[var(--haip-status-success-fg)] text-sm font-semibold">
              <CheckCircle size={14} />
              Active
            </div>
            <button className="mt-2 flex items-center gap-1 text-xs text-primary hover:underline font-medium">
              Upgrade to Scale <ArrowUpRight size={11} />
            </button>
          </div>
        </div>

        <div className="mt-5 pt-4 border-t border-[var(--haip-border)]">
          <p className="text-xs font-bold text-[var(--haip-fg-subtle)] uppercase tracking-wider mb-4">Usage this cycle</p>
          <div className="space-y-5">
            <UsageMeter label="Calls"                    icon={<Phone size={14} />}        used={847}   limit={1500}  color="bg-primary" />
            <UsageMeter label="WhatsApp conversations"   icon={<MessageSquare size={14} />} used={2341}  limit={4500}  color="bg-primary" />
            <UsageMeter label="Team members"             icon={<Users size={14} />}         used={3}     limit={5}     color="bg-primary" />
          </div>
        </div>
      </div>

      {/* Payment method */}
      <div className="bg-white rounded-2xl border border-[var(--haip-border)] shadow-sm p-5">
        <p className="text-sm font-semibold text-[var(--haip-fg)] mb-4">Payment method</p>
        <div className="flex items-center gap-4">
          <div className="w-12 h-8 bg-[var(--haip-status-neutral-bg)] rounded-lg flex items-center justify-center">
            <CreditCard size={18} className="text-[var(--haip-fg-subtle)]" />
          </div>
          <div>
            <p className="text-sm font-medium text-[var(--haip-fg)]">•••• •••• •••• 4242</p>
            <p className="text-xs text-[var(--haip-fg-subtle)]">Visa · Expires 12/27</p>
          </div>
          <button className="ml-auto text-xs text-primary hover:underline font-medium">Update</button>
        </div>
        <div className="mt-4 p-3 bg-[var(--haip-status-warning-bg)] border border-[var(--haip-status-warning-border)] rounded-xl text-xs text-[var(--haip-status-warning-fg)] flex items-start gap-2">
          <AlertCircle size={13} className="flex-shrink-0 mt-0.5" />
          <span>All payments are processed securely via Razorpay. HAIP never stores your card details.</span>
        </div>
      </div>

      {/* Next invoice */}
      <div className="bg-white rounded-2xl border border-[var(--haip-border)] shadow-sm p-5">
        <p className="text-sm font-semibold text-[var(--haip-fg)] mb-3">Upcoming charge</p>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--haip-surface)] flex items-center justify-center">
              <Clock size={16} className="text-[var(--haip-fg-subtle)]" />
            </div>
            <div>
              <p className="text-sm font-medium text-[var(--haip-fg)]">Growth Plan — June 2026</p>
              <p className="text-xs text-[var(--haip-fg-subtle)]">Billed on 1 June 2026</p>
            </div>
          </div>
          <p className="text-lg font-bold text-[var(--haip-fg)]">₹6,999</p>
        </div>
      </div>
    </div>
  );
}

/* ── Plans ────────────────────────────────────────────────────────────────── */
function Plans() {
  return (
    <div className="space-y-4">
      <div className="bg-[var(--haip-status-info-bg)] border border-[var(--haip-status-info-border)] rounded-xl p-4 text-sm text-[var(--haip-status-info-fg)] flex items-start gap-2 max-w-3xl">
        <AlertCircle size={15} className="flex-shrink-0 mt-0.5" />
        <span>
          Plan changes take effect on your next billing date. To upgrade immediately or negotiate annual pricing,{" "}
          <a href="mailto:hello@haip.app" className="underline font-semibold">contact us</a>.
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {PLANS.map(plan => (
          <div
            key={plan.id}
            className={cn(
              "bg-white rounded-2xl border p-5 flex flex-col",
              plan.highlight ? "border-primary shadow-md shadow-[color-mix(in_srgb,var(--primary)_18%,transparent)] ring-1 ring-primary/20" : "border-[var(--haip-border)] shadow-sm"
            )}
          >
            {plan.badge && (
              <span className="self-start text-[11.5px] bg-[var(--haip-primary-tint)] text-primary font-bold px-2 py-0.5 rounded-full uppercase tracking-wide mb-3">
                {plan.badge}
              </span>
            )}
            <p className="text-base font-bold text-[var(--haip-fg)]">{plan.name}</p>
            <div className="mt-1 mb-4">
              {plan.price ? (
                <span className="text-2xl font-bold text-[var(--haip-fg)]">
                  ₹{plan.price.toLocaleString()}
                  <span className="text-sm font-normal text-[var(--haip-fg-subtle)]">/mo</span>
                </span>
              ) : (
                <span className="text-lg font-bold text-[var(--haip-fg-2)]">Custom pricing</span>
              )}
            </div>

            <ul className="space-y-2 flex-1 mb-5">
              {plan.features.map(f => (
                <li key={f} className="flex items-start gap-2 text-xs text-[var(--haip-fg-muted)]">
                  <CheckCircle size={12} className="text-primary flex-shrink-0 mt-0.5" />
                  {f}
                </li>
              ))}
            </ul>

            <button
              className={cn(
                "w-full py-2.5 rounded-xl text-sm font-semibold transition-colors",
                plan.highlight
                  ? "bg-[var(--haip-status-neutral-bg)] text-[var(--haip-fg-subtle)] cursor-default"
                  : plan.price
                  ? "bg-primary text-white hover:bg-primary"
                  : "border border-[var(--haip-border)] text-[var(--haip-fg-2)] hover:bg-[var(--haip-surface)]"
              )}
              disabled={plan.highlight}
            >
              {plan.highlight ? "Current plan" : plan.price ? "Upgrade" : "Contact sales"}
            </button>
          </div>
        ))}
      </div>

      <p className="text-xs text-[var(--haip-fg-subtle)] mt-2">
        All prices in INR. GST (18%) applies. Annual plans available at 20% discount.
      </p>
    </div>
  );
}

/* ── Invoices ─────────────────────────────────────────────────────────────── */
function Invoices() {
  const { data: invoices = [], isLoading, isError, refetch, isFetching } = useQuery<Invoice[]>({
    queryKey: ["billing-invoices"],
    queryFn: () => api.get("/billing/invoices").then(r => r.data),
    staleTime: 60_000,
  });

  return (
    <div className="max-w-2xl">
      <div className="bg-white rounded-2xl border border-[var(--haip-border)] shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--haip-border)] flex items-center justify-between">
          <p className="text-sm font-semibold text-[var(--haip-fg)]">Invoice history</p>
          {invoices.length > 0 && (
            <span className="text-xs text-[var(--haip-fg-subtle)]">{invoices.length} invoice{invoices.length !== 1 ? "s" : ""}</span>
          )}
        </div>

        {isLoading ? (
          <div className="divide-y divide-[var(--haip-border)]">
            {[1, 2, 3].map(i => (
              <div key={i} className="flex items-center gap-4 px-5 py-4 animate-pulse">
                <div className="w-9 h-9 rounded-xl bg-[var(--haip-status-neutral-bg)]" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3 bg-[var(--haip-status-neutral-bg)] rounded w-32" />
                  <div className="h-2 bg-[var(--haip-status-neutral-bg)] rounded w-20" />
                </div>
                <div className="h-4 bg-[var(--haip-status-neutral-bg)] rounded w-16" />
              </div>
            ))}
          </div>
        ) : isError && invoices.length === 0 ? (
          <ErrorState inline title="Invoices did not load" detail="Your history is safe." onRetry={() => void refetch()} retrying={isFetching} className="m-4" />
        ) : invoices.length === 0 ? (
          <div className="py-16 text-center">
            <FileText size={36} className="mx-auto mb-3 text-[var(--haip-fg-subtle)]/70" />
            <p className="text-sm font-medium text-[var(--haip-fg-subtle)] mb-1">No invoices yet</p>
            <p className="text-xs text-[var(--haip-fg-subtle)]">Your invoices will appear here once billing starts.</p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--haip-border)]">
            {invoices.map(inv => (
              <div key={inv.id} className="flex items-center gap-4 px-5 py-4">
                <div className={cn(
                  "w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0",
                  inv.status === "paid" ? "bg-[var(--haip-status-success-bg)]" : inv.status === "failed" ? "bg-[var(--haip-status-danger-bg)]" : "bg-[var(--haip-status-warning-bg)]"
                )}>
                  <CheckCircle size={15} className={cn(
                    inv.status === "paid" ? "text-[var(--haip-status-success-fg)]" : inv.status === "failed" ? "text-[var(--haip-status-danger-fg)]" : "text-[var(--haip-status-warning-fg)]"
                  )} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-[var(--haip-fg)]">{inv.id}</p>
                  <p className="text-xs text-[var(--haip-fg-subtle)]">{inv.date}</p>
                </div>
                <p className="text-sm font-semibold text-[var(--haip-fg)]">₹{inv.amount.toLocaleString()}</p>
                <span className={cn(
                  "text-[11.5px] px-2 py-0.5 rounded-full font-semibold uppercase border",
                  inv.status === "paid"    ? "bg-[var(--haip-status-success-bg)] text-[var(--haip-status-success-fg)] border-[var(--haip-status-success-border)]" :
                  inv.status === "failed"  ? "bg-[var(--haip-status-danger-bg)] text-[var(--haip-status-danger-fg)] border-[var(--haip-status-danger-border)]" :
                                             "bg-[var(--haip-status-warning-bg)] text-[var(--haip-status-warning-fg)] border-[var(--haip-status-warning-border)]"
                )}>
                  {inv.status}
                </span>
                {inv.pdf_url ? (
                  <a href={inv.pdf_url} target="_blank" rel="noopener noreferrer"
                    className="ml-2 text-[var(--haip-fg-subtle)] hover:text-[var(--haip-fg-muted)] transition-colors" title="Download PDF">
                    <Download size={14} />
                  </a>
                ) : (
                  <div className="ml-2 w-[14px]" />
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
