"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/components/ui/toast";
import { AgentCard } from "@/components/echo/AgentCard";
import { fetchEchoFleet, toggleEchoAgent } from "@/lib/echo";

export function FleetView({ onOpenAgent }: { onOpenAgent: (key: string) => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading, error } = useQuery({
    queryKey: ["echo", "fleet"],
    queryFn: fetchEchoFleet,
    refetchInterval: () => (typeof document !== "undefined" && document.visibilityState === "visible" ? 15_000 : false),
  });

  const toggle = useMutation({
    mutationFn: ({ key, enabled }: { key: string; enabled: boolean }) => toggleEchoAgent(key, enabled),
    onSuccess: res => {
      void qc.invalidateQueries({ queryKey: ["echo", "fleet"] });
      toast({ title: res.enabled ? "Echo Sales is now live." : "Echo Sales paused. Callers will be forwarded.", variant: "success" });
    },
    onError: () => {
      toast({ title: "Could not update agent state.", variant: "error" });
    },
  });

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {[0, 1, 2, 3].map(i => (
          <div key={i} className="h-[188px] rounded-[calc(var(--radius)+4px)] border border-[var(--haip-border)] bg-[var(--haip-surface)]" />
        ))}
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-xl border border-[var(--haip-status-danger-bg)] bg-[var(--haip-status-danger-bg)] px-4 py-3 text-[13.5px] text-[var(--haip-status-danger-fg)]">
        Could not load Echo agents. Check that you have AI access and try again.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {data.agents.map(agent => (
        <AgentCard
          key={agent.key}
          agent={agent}
          busy={toggle.isPending && toggle.variables?.key === agent.key}
          onSelect={onOpenAgent}
          onToggle={(key, enabled) => toggle.mutate({ key, enabled })}
        />
      ))}
    </div>
  );
}
