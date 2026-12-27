"use client";
// Marketing Studio v2: 5 clean top-level views (Create, Calendar, Library, Promote, Analytics)
// following HAIP's Resort Evergreen (#145441) on Warm Cream (#F7F3EC) editorial design system.
// Preserves full deep-link backward compatibility for all legacy ?tab= query parameters.
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import api from "@/lib/api";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardBody, CardHeader, EmptyState, PageHeader, Tabs } from "@/components/ui/kit";
import { ContentTab } from "@/components/marketing/studio/ContentTab";
import { InsightsReport } from "@/components/marketing/studio/InsightsReport";
import { SourcesPanel } from "@/components/marketing/studio/SourcesPanel";
import { StrategyTab } from "@/components/marketing/studio/StrategyTab";
import { ProduceTab } from "@/components/marketing/studio/ProduceTab";
import { HomeTab } from "@/components/marketing/studio/HomeTab";
import { ApprovalsTab } from "@/components/marketing/studio/ApprovalsTab";
import { ResearchTab } from "@/components/marketing/studio/ResearchTab";
import { AuditTab, PlanTab } from "@/components/marketing/studio/InsightsTabs";
import { LibraryTab, ProfileTab } from "@/components/marketing/studio/ProfileLibraryTabs";
import { ReviewsTab } from "@/components/marketing/studio/ChannelsReviews";
import { BrandKitPanel } from "@/components/marketing/studio/BrandKitPanel";
import { AdsTab } from "@/components/marketing/studio/AdsTab";
import { ResultsTab } from "@/components/marketing/studio/ResultsTab";
import { PartnersTab } from "@/components/marketing/studio/PartnersTab";
import { CreateHome, useApprovalCount } from "@/components/marketing/studio/CreateHome";
import { UnifiedAnalyticsHub } from "@/components/marketing/studio/UnifiedAnalyticsHub";
import { STUDIO, btn, btnPrimary, studioError } from "@/components/marketing/studio/types";

/** 5 canonical top-level views (consolidated from 16 nested tabs; legacy deep links preserved via ALIASES). */
const GROUPS: { value: string; label: string; leaves: { value: string; label: string }[] }[] = [
  {
    value: "create",
    label: "Create",
    leaves: [
      { value: "create", label: "Desk" },
      { value: "content", label: "Drafts & posts" },
      { value: "produce", label: "Reels" },
      { value: "strategy", label: "Strategy" },
      { value: "research", label: "Competitors" },
      { value: "sources", label: "Sources" },
    ],
  },
  {
    value: "calendar",
    label: "Calendar",
    leaves: [
      { value: "plan", label: "Schedule" },
      { value: "approvals", label: "Approvals" },
    ],
  },
  {
    value: "library",
    label: "Library",
    leaves: [
      { value: "library", label: "Photos & clips" },
      { value: "partners", label: "Creator collabs" },
      { value: "brand-kit", label: "Brand kit & setup" },
    ],
  },
  {
    value: "promote",
    label: "Promote",
    leaves: [
      { value: "ads", label: "Meta ads" },
      { value: "reviews", label: "Google reviews" },
      { value: "automations", label: "IG & WA triggers" },
    ],
  },
  {
    value: "analytics",
    label: "Analytics",
    leaves: [
      { value: "report", label: "Weekly report" },
      { value: "results", label: "Post results" },
      { value: "audit", label: "Account audit" },
      { value: "search-local", label: "Search & Local" },
    ],
  },
];

// Backward-compatible deep-link aliases so retired tab names never 404 or blank out.
const ALIASES: Record<string, string> = {
  home: "brand-kit",
  agency: "brand-kit",
  profile: "brand-kit",
  setup: "brand-kit",
};

const groupOf = (leaf: string) => GROUPS.find(g => g.leaves.some(l => l.value === leaf)) ?? GROUPS[0];
const ACTIVATION_POLL_MS = 2000;
const ACTIVATION_MAX_TRIES = 30;

function AutomationsHub() {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <CardHeader
          title="Instagram automations"
          description="Comment-to-DM, story replies, follow-gates, and ig_send_guard safety limits."
        />
        <CardBody className="flex flex-wrap gap-2">
          <Link href="/dashboard/automations" className={btnPrimary}>Open IG automations</Link>
          <Link href="/dashboard/instagram-insights" className={btn}>IG insights</Link>
        </CardBody>
      </Card>
      <Card>
        <CardHeader
          title="WhatsApp campaigns & flows"
          description="Broadcasts, drag-and-drop flows, QR entry links, and template manager."
        />
        <CardBody className="flex flex-wrap gap-2">
          <Link href="/dashboard/messaging/campaigns" className={btnPrimary}>Campaigns</Link>
          <Link href="/dashboard/messaging/flows" className={btn}>Flow builder</Link>
          <Link href="/dashboard/messaging/growth" className={btn}>QR &amp; growth</Link>
        </CardBody>
      </Card>
    </div>
  );
}

function SearchLocalHub() {
  return <UnifiedAnalyticsHub />;
}

function Studio() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const asked = params.get("tab") ?? "create";
  const resolved = ALIASES[asked] ?? asked;
  const leaf = GROUPS.some(g => g.leaves.some(l => l.value === resolved)) ? resolved : "create";
  const group = groupOf(leaf);
  const go = (v: string) => {
    const next = ALIASES[v] ?? v;
    router.replace(`${path}?tab=${encodeURIComponent(next)}`, { scroll: false });
  };

  const approvals = useApprovalCount();
  const { data: session } = useSession();
  const isOwner = session?.user?.role === "owner";
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [polling, setPolling] = useState(false);
  const [tries, setTries] = useState(0);
  const gate = useQuery({
    queryKey: ["studio-profile"],
    queryFn: () => api.get(`${STUDIO}/profile`).then(r => r.data),
    retry: false,
    refetchInterval: polling ? ACTIVATION_POLL_MS : false,
  });
  useEffect(() => {
    if (!polling) return;
    if (gate.isSuccess || tries >= ACTIVATION_MAX_TRIES) setPolling(false);
  }, [polling, gate.isSuccess, tries]);
  useEffect(() => {
    if (polling) setTries(t => t + 1);
  }, [polling, gate.dataUpdatedAt, gate.errorUpdatedAt]);

  const status = (gate.error as { response?: { status?: number; data?: { detail?: unknown } } } | null)?.response;
  const moduleOff = status?.status === 403 && JSON.stringify(status.data?.detail ?? "").includes("module_not_enabled");
  const activate = useMutation({
    mutationFn: () => api.post("/workspace/modules/marketing_studio/activate"),
    onSuccess: () => {
      setTries(0);
      setPolling(true);
    },
  });
  const gaveUp = activate.isSuccess && !polling && tries >= ACTIVATION_MAX_TRIES && !gate.isSuccess;

  return (
    <div className="h-full overflow-y-auto bg-[var(--haip-bg,var(--background))]">
      <div className="mx-auto max-w-[1280px] space-y-5 px-4 py-5 sm:px-6">
        <PageHeader
          title="Marketing Studio"
          subtitle="Editorial desk, unified schedule, consent-safe library, and analytics"
          actions={
            <div className="flex gap-2">
              <Link href="/dashboard/marketing" className={btn}>Ads results</Link>
              <Link href="/dashboard/marketing/website/google" className={btn}>Search &amp; Local</Link>
            </div>
          }
        />
        {!mounted || gate.isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : gate.isError ? (
          <Card>
            <EmptyState
              title={
                moduleOff
                  ? "Marketing Studio is not switched on"
                  : status?.status === 403
                    ? "Your role can't open Marketing Studio"
                    : "Could not load Marketing Studio"
              }
              hint={
                gaveUp
                  ? "Switching on is taking longer than usual. Refresh the page in a minute."
                  : moduleOff
                    ? isOwner
                      ? "It needs a connected Instagram account for audits."
                      : "Ask the workspace owner to switch it on."
                    : studioError(gate.error, "Try again in a moment.")
              }
              action={
                moduleOff && isOwner && (
                  <button
                    type="button"
                    className={btnPrimary}
                    disabled={activate.isPending || polling}
                    onClick={() => activate.mutate()}
                  >
                    {activate.isPending || polling ? "Switching on…" : "Switch on Marketing Studio"}
                  </button>
                )
              }
            />
          </Card>
        ) : (
          <>
            <Tabs
              label="Marketing Studio views"
              value={group.value}
              onChange={v => go(GROUPS.find(g => g.value === v)!.leaves[0].value)}
              items={GROUPS.map(g =>
                g.value !== "calendar"
                  ? { value: g.value, label: g.label }
                  : approvals.isError && !approvals.data
                    ? {
                        value: g.value,
                        label: (
                          <span title="Couldn't check what's waiting for your OK">
                            {g.label} <span aria-label="count unavailable">!</span>
                          </span>
                        ),
                      }
                    : { value: g.value, label: g.label, count: approvals.data?.count || undefined },
              )}
            />
            {group.leaves.length > 1 && (
              <Tabs label={`${group.label} sections`} value={leaf} onChange={go} items={group.leaves} className="-mt-2" />
            )}
            {leaf === "create" && <CreateHome onOpenTab={go} />}
            {leaf === "content" && <ContentTab />}
            {leaf === "produce" && <ProduceTab />}
            {leaf === "strategy" && <StrategyTab />}
            {leaf === "research" && <ResearchTab />}
            {leaf === "sources" && <SourcesPanel />}
            {leaf === "plan" && <PlanTab />}
            {leaf === "approvals" && <ApprovalsTab />}
            {leaf === "library" && <LibraryTab />}
            {leaf === "partners" && <PartnersTab />}
            {leaf === "brand-kit" && (
              <div className="space-y-6">
                <ProfileTab />
                <BrandKitPanel />
                <HomeTab />
              </div>
            )}
            {leaf === "ads" && <AdsTab />}
            {leaf === "reviews" && <ReviewsTab />}
            {leaf === "automations" && <AutomationsHub />}
            {leaf === "report" && <InsightsReport />}
            {leaf === "results" && <ResultsTab />}
            {leaf === "audit" && <AuditTab />}
            {leaf === "search-local" && <SearchLocalHub />}
          </>
        )}
      </div>
    </div>
  );
}

export default function MarketingStudioPage() {
  return (
    <Suspense fallback={<Skeleton className="m-5 h-40" />}>
      <Studio />
    </Suspense>
  );
}
