"use client";
// Business overview (Reports): the Owner Command Center with its tabs (leads, revenue, marketing, team, bookings, ops), which
// was the landing page until Today replaced it. Owners and managers get the Command Center; every other role keeps the
// operations view they had, scoped to the person (same rule the old landing page used).
import { useSession } from "next-auth/react";
import { Skeleton } from "@/components/ui/skeleton";
import { CommandCenter } from "@/components/dashboard/command/CommandCenter";
import { OperationsHome } from "@/components/dashboard/home/OperationsHome";

export default function BusinessOverviewPage() {
  const { data: session, status } = useSession();
  if (status === "loading") {
    return <div className="mx-auto max-w-[1360px] space-y-5 px-4 py-5 sm:px-6" aria-busy="true"><Skeleton className="h-10 w-72" /><Skeleton className="h-72 w-full" /></div>;
  }
  const role = session?.user?.role;
  return role === "owner" || role === "manager" ? <CommandCenter /> : <OperationsHome />;
}
