"use client";
// Today (spec HAIP_APP_STRUCTURE_PROPOSAL.md 3.1 and 5.3): the one landing page that replaced Home, My day and Ops today.
// It is made of one block per module the person works on, chosen by capability (blocks.ts), never by job title:
//   queue      who is waiting (GET /work-queue, work_queue_service: the ONE queue, same key as the nav badge)
//   kpis       the period's four numbers (GET /dashboard/business-overview; scoped to the person unless owner/manager)
//   stays      arriving, leaving, money to collect today, then who arrives next (GET /bookings)
//   ops        what needs a person in operations (GET /ops/files/today)
//   instagram  Instagram automations for the period (GET /instagram/automations/overview)
//   campaigns  WhatsApp campaign results and template status (GET /messaging/analytics)
// The owner holds every key, so their Today is all blocks combined, summarised; the detail lives one tap away. The first
// screen holds everything at 390x844 and 1280x800 (no scroll); the short lists only appear where the screen has room.
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { useBusinessType } from "@/components/providers/WorkspaceProvider";
import { useSegment } from "@/lib/segments";
import { useIsPhone } from "@/lib/useIsPhone";
import { useHydrated } from "@/lib/bookingAgenda";
import { canWith, useCapabilities } from "@/lib/access";
import { useNav } from "@/components/layout/nav";
import { PeriodBar, PERIOD_PRESETS, useDashboardPeriod, type PeriodValue } from "@/components/dashboard/PeriodBar";
import { PeriodPill } from "@/components/dashboard/PeriodPill";
import { overviewProblem, useBusinessOverview } from "@/components/dashboard/command/CommandCenter";
import { useTripsNext7 } from "@/components/dashboard/phone/PhoneHome";
import { ArrivalsList, OverviewTiles, WaitingList, WaitingStrip } from "@/components/dashboard/overview/OverviewParts";
import { MODULES, todayBlocks, todayLists, type TodayBlock } from "./blocks";
import { CampaignsCard, InstagramCard, OpsCard, StaysCard } from "./ModuleCards";
import { Home } from "./Home";

function KpiBlock({ period }: { period: PeriodValue }) {
  const overview = useBusinessOverview({ preset: period, customFrom: "", customTo: "", channel: "", propertyId: "", agentId: "", trend: "day" });
  const data = overview.data;
  const label = PERIOD_PRESETS.find(p => p.value === period)?.label ?? "";
  if (overview.isError && !data) {
    const p = overviewProblem(overview.error);
    return (
      <div role="alert" className="haip-card px-4 py-3 text-[13px]">
        <span className="font-semibold text-[var(--haip-fg)]">{p.title}</span> <span className="text-[var(--haip-fg-subtle)]">{p.body}</span>
        {p.canRetry && <button type="button" onClick={() => overview.refetch()} className="ml-1 min-h-11 cursor-pointer font-semibold text-primary underline">Try again</button>}
      </div>
    );
  }
  if (!data?.owner) {
    return <div className="grid grid-cols-2 gap-2 lg:grid-cols-4 lg:gap-3" aria-busy="true" aria-label={`Loading the numbers for ${label.toLowerCase()}`}>{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-[62px] rounded-[14px]" />)}</div>;
  }
  return (
    <div className={cn("grid gap-1", overview.isPlaceholderData && "opacity-60 motion-safe:transition-opacity motion-safe:duration-150")}>
      <OverviewTiles data={data} periodLabel={label} />
      {!data.access.tenant_wide && <p className="px-1 text-[12px] text-[var(--haip-fg-subtle)]">Your own leads, calls and bookings, {label.toLowerCase()}.</p>}
    </div>
  );
}

function StaysList({ many, limit }: { many: string; limit: number }) {
  const trips = useTripsNext7(true);
  const rows = (trips.data?.data ?? []).filter(r => r.raw_status !== "cancelled");
  return <ArrivalsList rows={rows} total={rows.length} loading={trips.isPending} error={trips.isError} onRetry={() => trips.refetch()} limit={limit} many={many} />;
}

export function TodayPage() {
  const { data: session } = useSession();
  const role = (session?.user as { role?: string } | undefined)?.role ?? "";
  const caps = useCapabilities();
  const businessType = useBusinessType();
  const seg = useSegment();
  const phone = useIsPhone();
  const hydrated = useHydrated();
  const router = useRouter();
  const nav = useNav(role);
  const [period, setPeriod] = useDashboardPeriod();
  const can = (keys: string[]) => canWith(caps, role, keys);
  const blocks = todayBlocks(can, businessType);
  const loadingCaps = caps === null && role !== "owner";

  // Nothing on Today for this person: start them where their work is (spec 5b, nav.ts landingPage).
  useEffect(() => {
    if (caps !== null && blocks.length === 0) router.replace(nav.landing);
  }, [caps, blocks.length, nav.landing, router]);

  if (loadingCaps || blocks.length === 0) {
    return (
      <div className="mx-auto grid max-w-[1360px] gap-3 px-3 py-3 sm:px-6" aria-busy="true" aria-label="Loading your day">
        <Skeleton className="h-14 rounded-[14px]" /><Skeleton className="h-24 rounded-[14px]" />
      </div>
    );
  }

  const has = (b: TodayBlock) => blocks.includes(b);
  // People who work leads get the lead-first Home (owner, 22 Dec); the module cards below it stay for their other work.
  const home = has("queue") && can(["leads.read"]);
  const periodMatters = home || has("kpis") || has("instagram");
  const lists = home ? { queue: 0, arrivals: 0 } : todayLists(blocks, phone);
  const date = hydrated ? new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" }) : "";
  const modules = blocks.filter(b => MODULES.includes(b) && !(home && b === "stays"));

  return (
    <div className="h-full overflow-y-auto overscroll-contain bg-[var(--haip-bg,var(--background))]">
      <div className="mx-auto grid max-w-[1360px] gap-2 px-3 pb-3 pt-2 sm:gap-3 sm:px-6">
        <h1 className="sr-only">Today</h1>
        {phone ? (
          <div className="flex min-h-11 items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-[var(--haip-fg-2)]">{date}</p>
            {periodMatters && <PeriodPill value={period} onChange={setPeriod} />}
          </div>
        ) : periodMatters ? (
          <PeriodBar value={period} onChange={v => setPeriod(v as PeriodValue)} caption={<span className="font-semibold text-[var(--haip-fg-2)]">{date}</span>} />
        ) : (
          <p className="flex min-h-11 items-center text-[14px] font-semibold text-[var(--haip-fg-2)]">{date}</p>
        )}

        {home && <Home preset={period} phone={phone} money={can(["money.read"])} />}
        {!home && has("queue") && <WaitingStrip wide={!phone} />}
        {!home && has("kpis") && <KpiBlock period={period} />}

        {modules.length > 0 && (
          // Four cards sit 2 x 2 until there is room for four abreast; fewer share one row. On a phone with three or more
          // cards (data-compact) note lines go and a warning moves into its card's header, so the day still fits one screen.
          <div data-compact={phone && modules.length >= 3 ? "" : undefined} className={cn("group/mods grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3",
            modules.length === 4 ? "2xl:grid-cols-4" : "xl:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]")}>
            {!home && has("stays") && <StaysCard many={seg.booking.many} Many={seg.booking.Many} money={can(["money.read"])} />}
            {has("ops") && <OpsCard files={seg.booking.Many} />}
            {has("instagram") && <InstagramCard period={period} />}
            {has("campaigns") && <CampaignsCard />}
          </div>
        )}

        {(lists.queue > 0 || lists.arrivals > 0) && (
          <div className={cn("grid grid-cols-1 gap-3", lists.queue > 0 && lists.arrivals > 0 && "md:grid-cols-2")}>
            {lists.queue > 0 && <WaitingList limit={lists.queue} />}
            {lists.arrivals > 0 && <StaysList many={seg.booking.many} limit={lists.arrivals} />}
          </div>
        )}
      </div>
    </div>
  );
}
