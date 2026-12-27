"use client";
// Reports (spec 3.6, Dec 2026): one page of tabs built from the shared metric definitions, one period for all of them, and the
// old report wizard kept as the last tab, "Custom export". Tabs come from GET /reports/area/access (the person's capabilities);
// tab and period live in the URL so a link opens the same view.
import { useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";
import { ErrorState, Tabs } from "@/components/ui/kit";
import { PERIOD_PRESETS, PeriodBar } from "@/components/dashboard/PeriodBar";
import { CustomExport } from "@/components/reports/CustomExport";
import { LeadCheck } from "@/components/reports/LeadCheck";
import { LeadSourceDaily } from "@/components/reports/LeadSourceDaily";
import { LeadSources } from "@/components/reports/LeadSources";
import { LeadsReport } from "@/components/reports/leads/LeadsReport";
import { BookingsTab, MarketingTab, PaymentsTab, SalesTab } from "@/components/reports/area/SalesMoneyTabs";
import { CallsTeamTab, ConciergeTab } from "@/components/reports/area/TeamTabs";
import { UnitEconomicsTab } from "@/components/reports/area/UnitEconomicsTab";
import { OwnerAnalyticsOverview } from "@/components/reports/OwnerAnalyticsOverview";
import { ChevronDown } from "@/lib/icons";

interface Access { tabs: string[]; scope: "workspace" | "own"; money: boolean; qa: boolean; targets: boolean }

const LABELS: Record<string, string> = {
  sales: "Sales", calls: "Calls & team", concierge: "AI Concierge", bookings: "Bookings & revenue",
  payments: "Payments", marketing: "Marketing", unit_economics: "Unit economics", leads: "Leads", lead_source: "Daily report", lead_check: "Lead check", export: "Custom export",
};
const DEFAULT_PERIOD = "this_month";
const isPeriod = (v: string | null): v is string => PERIOD_PRESETS.some(p => p.value === v);

function PillSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <label className="relative flex min-w-0 flex-1">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={e => onChange(e.target.value)}
        className="h-11 w-full min-w-0 appearance-none truncate rounded-full border border-[var(--haip-border)] bg-[var(--haip-card)] pl-4 pr-9 text-[16px] font-semibold text-[var(--haip-fg)]">
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <ChevronDown size={16} aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[var(--haip-fg-subtle)]" />
    </label>
  );
}

export default function ReportsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const access = useQuery<Access>({
    queryKey: ["reports-area-access"], queryFn: () => api.get("/reports/area/access").then(r => r.data), staleTime: 5 * 60_000, retry: false,
  });
  // Without analytics.read (or while the check fails) the page still offers the export wizard it always had.
  // How many leads came is the first question, so Leads and the Daily report lead the row (they need the same access).
  const granted = access.data?.tabs ?? [];
  const tabs = [...(granted.includes("lead_source") ? ["leads", "lead_source"] : []), ...granted.filter(t => t !== "lead_source"), "export"];
  const asked = params.get("tab");
  // "Your lead sources" is its own screen, opened from the two lead reports, not a tab.
  const tab = asked === "sources" && tabs.includes("lead_source") ? "sources" : asked && tabs.includes(asked) ? asked : access.isLoading ? null : tabs[0];
  const period = isPeriod(params.get("period")) ? params.get("period")! : DEFAULT_PERIOD;

  const set = useCallback((k: "tab" | "period", v: string) => {
    const next = new URLSearchParams(params.toString());
    next.set(k, v);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }, [params, pathname, router]);

  const open = useCallback((t: string, date?: string | null) => {
    const next = new URLSearchParams(params.toString());
    next.set("tab", t);
    if (date) next.set("date", date);
    else next.delete("date");
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }, [params, pathname, router]);

  const items = tabs.map(t => ({ value: t, label: LABELS[t] ?? t }));
  const showPeriod = tab !== null && tab !== "export" && tab !== "leads" && tab !== "lead_source" && tab !== "sources" && tab !== "lead_check";   // these pick their own dates

  return (
    <div className="mx-auto w-full max-w-6xl space-y-3 p-3 sm:p-6">
      <div className="hidden sm:block">
        <h1 className="haip-page-title font-[family-name:var(--font-display)] text-2xl font-bold text-[var(--haip-fg)]">Reports</h1>
        <p className="text-[13px] text-[var(--haip-fg-subtle)]">
          {access.data?.scope === "own" ? "Your own work, compared with the period before." : "How the business did, compared with the period before. Tap any number to see the list behind it."}
        </p>
      </div>

      {access.isError && (
        <ErrorState inline title="Reports are limited" detail="Could not check your report access, so only Export is shown." onRetry={() => void access.refetch()} retrying={access.isFetching} />
      )}

      {/* Phone: one row, two pickers (report + period). Wider: tabs, then the shared period bar. */}
      <div className="flex gap-2 sm:hidden">
        <PillSelect label="Report" value={tab ?? tabs[0]} onChange={v => set("tab", v)} options={items} />
        {showPeriod && <PillSelect label="Period" value={period} onChange={v => set("period", v)} options={[...PERIOD_PRESETS]} />}
      </div>
      <div className="hidden sm:block">
        <Tabs label="Reports" value={tab ?? ""} onChange={v => set("tab", v)} items={items} />
      </div>
      {showPeriod && <PeriodBar value={period} onChange={v => set("period", v)} className="hidden sm:block" />}

      {access.data?.scope === "workspace" && <OwnerAnalyticsOverview />}
      {tab === null && <div aria-busy="true" className="h-40 animate-pulse rounded-[16px] bg-[var(--haip-surface)]" />}
      {tab === "sales" && <SalesTab preset={period} />}
      {tab === "calls" && <CallsTeamTab preset={period} qa={!!access.data?.qa} targets={!!access.data?.targets} />}
      {tab === "concierge" && <ConciergeTab preset={period} />}
      {tab === "bookings" && <BookingsTab preset={period} />}
      {tab === "payments" && <PaymentsTab preset={period} />}
      {tab === "marketing" && <MarketingTab preset={period} />}
      {tab === "unit_economics" && <UnitEconomicsTab preset={period} />}
      {tab === "leads" && <LeadsReport onOpen={open} />}
      {tab === "lead_source" && <LeadSourceDaily date={params.get("date")} onDate={d => open("lead_source", d)} onSources={() => open("sources")} />}
      {tab === "sources" && <LeadSources onBack={() => open("leads")} />}
      {tab === "lead_check" && <LeadCheck />}
      {tab === "export" && <div className="-mx-3 sm:-mx-6"><CustomExport /></div>}
    </div>
  );
}
