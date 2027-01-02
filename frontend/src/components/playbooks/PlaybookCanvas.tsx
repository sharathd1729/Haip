"use client";
// Visual Playbook Canvas (/dashboard/playbooks/[id]) powered by @xyflow/react (MIT).
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  addEdge,
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  ArrowLeft,
  Check,
  History,
  Loader2,
  Play,
  Save,
  X,
} from "lucide-react";
import {
  PALETTE_ITEMS,
  playbooksApi,
  SAMPLE_SCENARIOS,
  type Playbook,
  type PlaybookNode,
  type PlaybookRun,
  type PlaybookStepLog,
  type SimulationResult,
} from "@/lib/playbooks";
import { PLAYBOOK_NODE_TYPES } from "./PlaybookNodes";
import { NodeInspector } from "./NodeInspector";

export function PlaybookCanvas({ playbookId }: { playbookId: string }) {
  const [playbook, setPlaybook] = useState<Playbook | null>(null);
  const [title, setTitle] = useState("");
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Dry-run simulation modal
  const [showSim, setShowSim] = useState(false);
  const [scenarioKey, setScenarioKey] = useState(SAMPLE_SCENARIOS[0].key);
  const [simResult, setSimResult] = useState<SimulationResult | null>(null);
  const [simulating, setSimulating] = useState(false);

  // Run history drawer
  const [showHistory, setShowHistory] = useState(false);
  const [runs, setRuns] = useState<PlaybookRun[]>([]);
  const [activeLogs, setActiveLogs] = useState<PlaybookStepLog[] | null>(null);

  function flash(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  }

  useEffect(() => {
    playbooksApi
      .get(playbookId)
      .then((pb) => {
        setPlaybook(pb);
        setTitle(pb.name);
        setNodes((pb.graph?.nodes || []) as unknown as Node[]);
        setEdges((pb.graph?.edges || []) as unknown as Edge[]);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load playbook."))
      .finally(() => setLoading(false));
  }, [playbookId, setNodes, setEdges]);

  const onConnect = useCallback(
    (conn: Connection) => {
      const label = conn.sourceHandle === "yes" ? "Yes" : conn.sourceHandle === "no" ? "No" : undefined;
      setEdges((eds) =>
        addEdge(
          {
            ...conn,
            label,
            style: { stroke: conn.sourceHandle === "no" ? "#B4523A" : "#145441", strokeWidth: 2 },
          },
          eds
        )
      );
    },
    [setEdges]
  );

  const selectedNode = useMemo(
    () => (nodes.find((n) => n.id === selectedId) as unknown as PlaybookNode) || null,
    [nodes, selectedId]
  );

  function addBlock(item: (typeof PALETTE_ITEMS)[number]) {
    if (item.type === "trigger" && nodes.some((n) => n.type === "trigger")) {
      setError("Each playbook has exactly 1 trigger node. Click the existing trigger to change its event.");
      return;
    }
    const id = `n${Date.now().toString().slice(-5)}`;
    const newNode: Node = {
      id,
      type: item.type,
      position: { x: 300 + (nodes.length % 3) * 30, y: 80 + nodes.length * 90 },
      data: {
        label: item.label,
        trigger_type: item.trigger_type,
        action_name: item.action_name,
        config: { ...(item.defaultConfig || {}) },
      },
    };
    setNodes((prev) => [...prev, newNode]);
    setSelectedId(id);
    setError(null);
  }

  function updateNode(updated: PlaybookNode) {
    setNodes((prev) => prev.map((n) => (n.id === updated.id ? (updated as unknown as Node) : n)));
  }

  function deleteNode(id: string) {
    setNodes((prev) => prev.filter((n) => n.id !== id));
    setEdges((prev) => prev.filter((e) => e.source !== id && e.target !== id));
    setSelectedId(null);
  }

  async function savePlaybook() {
    if (!playbook) return;
    setSaving(true);
    setError(null);
    try {
      const triggerNode = nodes.find((n) => n.type === "trigger");
      const trigType = (triggerNode?.data as { trigger_type?: Playbook["trigger_type"] })?.trigger_type || playbook.trigger_type;
      const saved = await playbooksApi.update(playbook.id, {
        name: title.trim() || playbook.name,
        trigger_type: trigType,
        graph: {
          nodes: nodes.map((n) => ({
            id: n.id,
            type: (n.type || "action") as PlaybookNode["type"],
            position: n.position,
            data: {
              ...(n.data as PlaybookNode["data"]),
              _simulated: undefined,
            },
          })),
          edges: edges.map((e) => ({
            id: e.id,
            source: e.source,
            target: e.target,
            sourceHandle: e.sourceHandle ?? null,
            label: typeof e.label === "string" ? e.label : null,
          })),
        },
      });
      setPlaybook(saved);
      flash("Playbook saved & validated.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save playbook (check for cycles or missing trigger).");
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive() {
    if (!playbook) return;
    try {
      const res = await playbooksApi.toggle(playbook.id);
      setPlaybook({ ...playbook, is_active: res.is_active });
      flash(res.is_active ? "Playbook activated." : "Playbook paused.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not toggle status.");
    }
  }

  async function runSimulation() {
    if (!playbook) return;
    setSimulating(true);
    setError(null);
    try {
      const scenario = SAMPLE_SCENARIOS.find((s) => s.key === scenarioKey) || SAMPLE_SCENARIOS[0];
      const res = await playbooksApi.simulate(playbook.id, {
        payload: scenario.payload,
        simulated_hour_ist: scenario.simulated_hour_ist,
      });
      setSimResult(res);
      const visited = new Set(res.visited_nodes);
      const visitedEdges = new Set(res.visited_edges);
      setNodes((prev) =>
        prev.map((n) => ({
          ...n,
          data: { ...n.data, _simulated: visited.has(n.id) },
        }))
      );
      setEdges((prev) =>
        prev.map((e) => ({
          ...e,
          animated: visitedEdges.has(e.id),
          style: visitedEdges.has(e.id)
            ? { stroke: "#E8876B", strokeWidth: 3 }
            : { stroke: "#145441", strokeWidth: 1.5 },
        }))
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Dry-run simulation failed.");
    } finally {
      setSimulating(false);
    }
  }

  async function openHistory() {
    setShowHistory(true);
    setActiveLogs(null);
    try {
      const res = await playbooksApi.runs(playbookId);
      setRuns(res.items || []);
    } catch {
      setRuns([]);
    }
  }

  async function loadRunLogs(runId: string) {
    try {
      const res = await playbooksApi.runLogs(runId);
      setActiveLogs(res.logs || []);
    } catch {
      setActiveLogs([]);
    }
  }

  if (loading) {
    return (
      <div className="flex h-[80vh] items-center justify-center bg-[#F7F3EC] text-sm text-[#6B6458]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading playbook canvas…
      </div>
    );
  }
  if (!playbook) {
    return <div className="p-8 text-sm text-red-700">{error || "Playbook not found."}</div>;
  }

  const groups: ("Triggers" | "Logic & Timing" | "HAIP Actions")[] = ["Triggers", "Logic & Timing", "HAIP Actions"];

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col bg-[#F7F3EC]">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2DACB] bg-white px-4 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Link href="/dashboard/playbooks" className="rounded-lg border border-[#DCD4C5] p-2 hover:bg-[#F7F3EC]">
            <ArrowLeft className="h-4 w-4 text-[#1A1A18]" />
          </Link>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="min-w-0 flex-1 bg-transparent font-[family-name:var(--font-display)] text-lg font-semibold text-[#1A1A18] outline-none focus:underline"
            aria-label="Playbook title"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {toast && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800">
              <Check className="h-3.5 w-3.5" /> {toast}
            </span>
          )}
          <button
            type="button"
            onClick={() => void toggleActive()}
            className={`h-9 rounded-lg px-3 text-xs font-semibold transition ${
              playbook.is_active ? "bg-[#145441] text-white" : "border border-[#DCD4C5] bg-[#F7F3EC] text-[#4E4940]"
            }`}
          >
            {playbook.is_active ? "Active" : "Paused (Draft)"}
          </button>
          <button
            type="button"
            onClick={() => {
              setSimResult(null);
              setShowSim(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E8876B] bg-[#E8876B]/10 px-3 text-xs font-semibold text-[#B4523A]"
          >
            <Play className="h-3.5 w-3.5" /> Test / Dry-Run
          </button>
          <button
            type="button"
            onClick={() => void openHistory()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DCD4C5] bg-white px-3 text-xs font-medium text-[#1A1A18]"
          >
            <History className="h-3.5 w-3.5" /> Runs
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void savePlaybook()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#145441] px-4 text-xs font-semibold text-white"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Save
          </button>
        </div>
      </header>

      {error && (
        <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-xs font-medium text-red-700">{error}</div>
      )}

      {/* Main 3-Pane Studio */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[240px_1fr_290px]">
        {/* Left Palette */}
        <aside className="hidden overflow-y-auto border-r border-[#E2DACB] bg-white p-3 lg:block">
          {groups.map((grp) => (
            <div key={grp} className="mb-4">
              <div className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-widest text-[#6B6458]">{grp}</div>
              <div className="space-y-1.5">
                {PALETTE_ITEMS.filter((x) => x.group === grp).map((item) => (
                  <button
                    key={`${item.type}-${item.trigger_type || item.action_name || item.label}`}
                    type="button"
                    onClick={() => addBlock(item)}
                    className="w-full rounded-lg border border-[#E6DFD1] bg-[#FAF8F4] px-2.5 py-2 text-left transition hover:border-[#145441]"
                  >
                    <div className="text-xs font-semibold text-[#1A1A18]">{item.label}</div>
                    <div className="text-[10px] text-[#6B6458]">{item.hint}</div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </aside>

        {/* Center @xyflow/react Canvas */}
        <div className="relative min-h-[420px] flex-1">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={PLAYBOOK_NODE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_e, n) => setSelectedId(n.id)}
            onPaneClick={() => setSelectedId(null)}
            fitView
          >
            <Background color="#D8CFC0" gap={18} />
            <Controls />
            <MiniMap nodeColor={(n) => (n.type === "trigger" ? "#145441" : n.type === "action" ? "#2F453E" : "#B88A44")} />
          </ReactFlow>
        </div>

        {/* Right Node Inspector */}
        <aside className="overflow-y-auto border-l border-[#E2DACB] bg-white">
          <NodeInspector node={selectedNode} onChange={updateNode} onDelete={deleteNode} />
        </aside>
      </div>

      {/* Test / Dry-Run Modal */}
      {showSim && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-[#E2DACB] bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-[family-name:var(--font-display)] text-xl font-semibold text-[#1A1A18]">
                  Test / Dry-Run Simulation
                </h3>
                <p className="mt-0.5 text-xs text-[#6B6458]">
                  Walks the graph with zero external calls or database writes and highlights the exact path on the canvas.
                </p>
              </div>
              <button type="button" onClick={() => setShowSim(false)} className="p-1 opacity-60 hover:opacity-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <select
                value={scenarioKey}
                onChange={(e) => setScenarioKey(e.target.value)}
                className="h-10 flex-1 rounded-lg border border-[#DCD4C5] bg-[#FAF8F4] px-3 text-xs"
              >
                {SAMPLE_SCENARIOS.map((sc) => (
                  <option key={sc.key} value={sc.key}>
                    {sc.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={simulating}
                onClick={() => void runSimulation()}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#145441] px-4 text-xs font-semibold text-white"
              >
                {simulating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                Run Trace
              </button>
            </div>

            {simResult && (
              <div className="mt-4 max-h-72 space-y-2 overflow-y-auto rounded-xl border border-[#E6DFD1] bg-[#FAF8F4] p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#145441]">
                  Outcome: {simResult.status} ({simResult.steps.length} steps)
                </div>
                {simResult.steps.map((st, idx) => (
                  <div key={`${st.node_id}-${idx}`} className="rounded-lg bg-white px-3 py-2 text-xs shadow-sm">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#1A1A18]">{st.label || st.node_id}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        st.status === "deferred" ? "bg-amber-100 text-amber-800" : st.status === "skipped" ? "bg-stone-200 text-stone-700" : "bg-emerald-100 text-emerald-800"
                      }`}>
                        {st.status}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#6B6458]">{st.detail}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Run History Drawer */}
      {showHistory && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/35">
          <div className="flex h-full w-full max-w-md flex-col bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E2DACB] px-5 py-4">
              <h3 className="font-[family-name:var(--font-display)] text-lg font-semibold">Run History</h3>
              <button type="button" onClick={() => setShowHistory(false)} className="p-1 opacity-60 hover:opacity-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
              {runs.length === 0 ? (
                <div className="text-center text-xs text-[#6B6458]">No runs recorded yet.</div>
              ) : (
                runs.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => void loadRunLogs(r.id)}
                    className="w-full rounded-xl border border-[#E6DFD1] p-3 text-left text-xs hover:bg-[#FAF8F4]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#1A1A18]">{r.entity_type} · {r.entity_id.slice(0, 8)}</span>
                      <span className="rounded-full bg-[#F7F3EC] px-2 py-0.5 text-[10px] font-semibold uppercase text-[#145441]">
                        {r.status}
                      </span>
                    </div>
                    {r.next_run_at && (
                      <div className="mt-1 text-[11px] text-[#B88A44]">
                        Resumes at: {new Date(r.next_run_at).toLocaleString()}
                      </div>
                    )}
                    {r.cancel_reason && <div className="mt-1 text-[11px] text-red-700">{r.cancel_reason}</div>}
                  </button>
                ))
              )}

              {activeLogs && (
                <div className="mt-4 space-y-2 border-t border-[#E6DFD1] pt-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6458]">Step Logs</div>
                  {activeLogs.map((l) => (
                    <div key={l.id} className="rounded-lg bg-[#FAF8F4] px-3 py-2 text-[11px]">
                      <div className="flex justify-between font-semibold">
                        <span>{l.action_name || l.node_type} ({l.node_id})</span>
                        <span>{l.status}</span>
                      </div>
                      {l.error_message && <div className="mt-0.5 text-red-700">{l.error_message}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
