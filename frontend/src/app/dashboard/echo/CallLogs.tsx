"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  BottomSheet,
  CompactRow,
  EmptyState,
  ErrorState,
  FilterBar,
  FilterChip,
  FilterSearch,
  RowList,
  RowTag,
  type Tone,
} from "@/components/ui/kit";
import { getToken } from "@/lib/api";
import { TranscriptInspector } from "@/components/echo/TranscriptInspector";
import {
  echoMediaUrl,
  fetchEchoCallDetail,
  fetchEchoCalls,
  formatDuration,
  OUTCOME_LABEL,
  type EchoOutcome,
} from "@/lib/echo";

const OUTCOME_TONE: Record<EchoOutcome, Tone> = {
  quoted: "info",
  hold_sent: "success",
  escalated: "danger",
  dropped: "neutral",
};

const OUTCOMES: EchoOutcome[] = ["quoted", "hold_sent", "escalated", "dropped"];

export function CallLogs() {
  const router = useRouter();
  const params = useSearchParams();
  const [token, setToken] = useState<string | null>(null);
  const [search, setSearch] = useState(params?.get("q") ?? "");
  const [outcome, setOutcome] = useState<string>(params?.get("outcome") ?? "");
  const [hasTool, setHasTool] = useState(params?.get("has_tool") === "true");
  const selectedId = params?.get("call") ?? null;

  useEffect(() => {
    void getToken().then(setToken);
  }, []);

  const updateUrl = useCallback(
    (patch: Record<string, string | null>) => {
      const sp = new URLSearchParams(params?.toString() ?? "");
      sp.set("view", "calls");
      for (const [k, v] of Object.entries(patch)) {
        if (!v) sp.delete(k);
        else sp.set(k, v);
      }
      router.push(`/dashboard/echo?${sp.toString()}`, { scroll: false });
    },
    [params, router],
  );

  const listQuery = useQuery({
    queryKey: ["echo", "calls", search, outcome, hasTool],
    queryFn: () =>
      fetchEchoCalls({
        q: search || undefined,
        outcome: outcome || undefined,
        has_tool: hasTool ? true : undefined,
      }),
    refetchInterval: () => (typeof document !== "undefined" && document.visibilityState === "visible" ? 15_000 : false),
  });

  const detailQuery = useQuery({
    queryKey: ["echo", "call", selectedId],
    queryFn: () => fetchEchoCallDetail(selectedId!),
    enabled: !!selectedId,
  });

  const items = listQuery.data?.items ?? [];
  const selectedIdx = selectedId ? items.findIndex(i => i.id === selectedId) : -1;

  const selectIndex = useCallback(
    (idx: number) => {
      if (idx < 0 || idx >= items.length) return;
      updateUrl({ call: items[idx].id });
    },
    [items, updateUrl],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key.toLowerCase() === "j") selectIndex(selectedIdx < 0 ? 0 : Math.min(items.length - 1, selectedIdx + 1));
      if (e.key.toLowerCase() === "k") selectIndex(Math.max(0, selectedIdx - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items.length, selectIndex, selectedIdx]);

  const audioUrl = echoMediaUrl(detailQuery.data?.recording.url ?? null, token);

  return (
    <div className="space-y-4">
      <FilterBar>
        <FilterSearch
          value={search}
          onChange={v => {
            setSearch(v);
            updateUrl({ q: v || null });
          }}
          placeholder="Search caller or summary"
        />
        {OUTCOMES.map(o => (
          <FilterChip
            key={o}
            active={outcome === o}
            onClick={() => {
              const next = outcome === o ? "" : o;
              setOutcome(next);
              updateUrl({ outcome: next || null });
            }}
          >
            {OUTCOME_LABEL[o]}
          </FilterChip>
        ))}
        <FilterChip
          active={hasTool}
          onClick={() => {
            const next = !hasTool;
            setHasTool(next);
            updateUrl({ has_tool: next ? "true" : null });
          }}
        >
          Has tool call
        </FilterChip>
      </FilterBar>

      {listQuery.isLoading ? (
        <div className="h-72 rounded-[calc(var(--radius)+4px)] border border-[var(--haip-border)] bg-[var(--haip-surface)]" />
      ) : listQuery.isError && !listQuery.data ? (
        <ErrorState title="Could not load Echo calls" onRetry={() => void listQuery.refetch()} retrying={listQuery.isFetching} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No Echo calls yet"
          hint="Calls appear here seconds after they end."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
          <RowList label="Echo calls">
            {items.map(row => (
              <CompactRow
                key={row.id}
                selected={row.id === selectedId}
                title={row.guest_name || row.guest_phone_masked || "Caller"}
                subtitle={row.summary || "No transcript summary yet."}
                meta={formatDuration(row.duration_s)}
                metaTone={row.escalated ? "danger" : "neutral"}
                metaSub={row.tool_call_count > 0 ? `${row.tool_call_count} tool${row.tool_call_count === 1 ? "" : "s"}` : undefined}
                extra={<RowTag tone={OUTCOME_TONE[row.outcome]}>{OUTCOME_LABEL[row.outcome]}</RowTag>}
                onClick={() => updateUrl({ call: row.id })}
              />
            ))}
          </RowList>

          <div className="hidden min-h-[480px] rounded-[calc(var(--radius)+4px)] border border-[var(--haip-border)] bg-[var(--haip-card)] p-5 lg:block">
            {selectedId && detailQuery.data ? (
              <TranscriptInspector
                call={detailQuery.data}
                audioUrl={audioUrl}
                hasPrev={selectedIdx > 0}
                hasNext={selectedIdx >= 0 && selectedIdx < items.length - 1}
                onPrev={() => selectIndex(selectedIdx - 1)}
                onNext={() => selectIndex(selectedIdx + 1)}
              />
            ) : selectedId && detailQuery.isError ? (
              <ErrorState inline title="Could not load this call" onRetry={() => void detailQuery.refetch()} retrying={detailQuery.isFetching} />
            ) : (
              <div className="flex h-full min-h-[420px] items-center justify-center text-[13.5px] text-[var(--haip-fg-subtle)]">
                Select a call to inspect its audio, transcript, and tool calls.
              </div>
            )}
          </div>

          <div className="lg:hidden">
            <BottomSheet
              open={!!selectedId && (!!detailQuery.data || detailQuery.isError)}
              onOpenChange={open => {
                if (!open) updateUrl({ call: null });
              }}
              title={detailQuery.data?.guest_name || detailQuery.data?.guest_phone_masked || "Call"}
            >
              {detailQuery.isError && !detailQuery.data && (
                <ErrorState inline title="Could not load this call" onRetry={() => void detailQuery.refetch()} retrying={detailQuery.isFetching} />
              )}
              {detailQuery.data && (
                <TranscriptInspector
                  call={detailQuery.data}
                  audioUrl={audioUrl}
                  hasPrev={selectedIdx > 0}
                  hasNext={selectedIdx >= 0 && selectedIdx < items.length - 1}
                  onPrev={() => selectIndex(selectedIdx - 1)}
                  onNext={() => selectIndex(selectedIdx + 1)}
                />
              )}
            </BottomSheet>
          </div>
        </div>
      )}
    </div>
  );
}
