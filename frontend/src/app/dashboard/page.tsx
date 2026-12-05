"use client";
// Landing page after sign-in: Today (components/dashboard/today/TodayPage.tsx), the blocks each person's capabilities give
// them. The owner's full dashboard with its tabs moved to /dashboard/overview (Reports). A personal call workspace (one
// person's own calls) goes straight to its own page.
import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { Skeleton } from "@/components/ui/skeleton";
import { TodayPage } from "@/components/dashboard/today/TodayPage";
import { PERSONAL_HOME } from "@/components/layout/nav";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";

export default function DashboardPage() {
  const { status } = useSession();
  const workspace = useWorkspace();
  const router = useRouter();
  const personal = workspace?.mode === "personal";
  // Old links to a Home tab (/dashboard?tab=revenue) open that tab of the business overview, where the tabs now live.
  const oldTab = useSearchParams()?.get("tab");
  useEffect(() => {
    if (personal) router.replace(PERSONAL_HOME);
    else if (oldTab) router.replace(`/dashboard/overview?tab=${encodeURIComponent(oldTab)}`);
  }, [personal, oldTab, router]);
  // Not waiting on the workspace context: if it fails to load, business users must still get their day.
  if (status === "loading" || personal || oldTab) {
    return <div className="mx-auto max-w-[1360px] space-y-5 px-4 py-5 sm:px-6" aria-busy="true"><Skeleton className="h-10 w-72" /><Skeleton className="h-72 w-full" /></div>;
  }
  return <TodayPage />;
}
