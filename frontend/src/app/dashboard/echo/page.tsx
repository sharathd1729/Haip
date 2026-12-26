"use client";
import { Suspense, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AudioLines } from "lucide-react";
import { PageHeader, Tabs, type TabItem } from "@/components/ui/kit";
import type { EchoView } from "@/lib/echo";
import { FleetView } from "./FleetView";
import { TwinStudio } from "./TwinStudio";
import { BehaviorView } from "./BehaviorView";
import { CallLogs } from "./CallLogs";

const TAB_ITEMS: TabItem[] = [
  { value: "fleet", label: "Fleet" },
  { value: "twin", label: "Voice Twin" },
  { value: "behavior", label: "Behavior" },
  { value: "calls", label: "Calls" },
];

function validView(raw: string | null): EchoView {
  if (raw === "twin" || raw === "behavior" || raw === "calls") return raw;
  return "fleet";
}

function EchoShell() {
  const router = useRouter();
  const params = useSearchParams();
  const view = validView(params?.get("view") ?? null);

  const setView = useCallback(
    (next: string) => {
      const sp = new URLSearchParams(params?.toString() ?? "");
      sp.set("view", next);
      if (next !== "calls") sp.delete("call");
      router.push(`/dashboard/echo?${sp.toString()}`, { scroll: false });
    },
    [params, router],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Echo"
        subtitle="Voice agents for every department"
        icon={AudioLines}
      />
      <Tabs items={TAB_ITEMS} value={view} onChange={setView} label="Echo sections" />
      <div className="pt-1">
        {view === "fleet" && <FleetView onOpenAgent={() => setView("behavior")} />}
        {view === "twin" && <TwinStudio />}
        {view === "behavior" && <BehaviorView />}
        {view === "calls" && <CallLogs />}
      </div>
    </div>
  );
}

export default function EchoPage() {
  return (
    <Suspense fallback={<div className="h-48 rounded-2xl bg-[var(--haip-surface)]" />}>
      <EchoShell />
    </Suspense>
  );
}
