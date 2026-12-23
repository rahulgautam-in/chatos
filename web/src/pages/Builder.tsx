import {
  addEdge,
  Background,
  BackgroundVariant,
  ConnectionLineType,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type FinalConnectionState,
  type Node,
  useNodesInitialized,
} from "@xyflow/react";
import { ArrowLeft, BarChart3, Check, Copy, FlaskConical, LayoutDashboard, Loader2, Maximize, Pause, Play, Plus, Redo2, Rocket, RotateCcw, Trash2, Undo2, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { Link } from "../lib/brandRoutes";
import type { Flow, FlowNode, NodeType, TriggerConfig, TriggerType } from "@shared/flow";
import { TRIGGER_LABELS } from "@shared/flow";
import { ApiError, api, useApi } from "../lib/api";
import { useAuth } from "../lib/auth";
import { fmtNum, fmtPct, uid, ago } from "../lib/format";
import { Avatar, Badge, Button, Card, Modal, PageLoader, StatusBadge, cx, useToast, useTry } from "../components/ui";
import { ctxRef, defaultData, edgeTypes, nodeTypes, NODE_META } from "../components/builder/nodes";
import { NodeEditor, StepPicker, TriggerPanel } from "../components/builder/panels";

interface Automation {
  id: number;
  name: string;
  status: string;
  trigger_type: TriggerType;
  trigger_config: TriggerConfig;
  flow: Flow;
  published_flow: Flow | null;
  has_unpublished: boolean;
  test_code: string | null;
  run_once: number;
  priority: number;
  updated_at: number;
}

export default function BuilderPage() {
  return (
    <ReactFlowProvider>
      <Builder />
    </ReactFlowProvider>
  );
}

const FIT = { padding: { top: "90px", bottom: "90px", left: "40px", right: "40px" }, maxZoom: 1 } as const;
const EDGE = { type: "flow", markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: "var(--edge-color)" } };
const toRF = (f: Flow): { nodes: Node[]; edges: Edge[] } => ({
  nodes: f.nodes.map((n) => ({ id: n.id, type: n.type, position: n.position, data: n.data as unknown as Record<string, unknown>, deletable: n.type !== "trigger" })),
  edges: f.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle ?? "next", ...EDGE })),
});
const fromRF = (nodes: Node[], edges: Edge[]): Flow => ({
  nodes: nodes.map((n) => {
    const { _rev, ...data } = n.data as Record<string, unknown>;
    void _rev;
    return { id: n.id, type: n.type as NodeType, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) }, data } as FlowNode;
  }),
  edges: edges.map((e) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle ?? "next" })),
});

// Tidy-up: lays steps out left-to-right by depth from the trigger, keeping branch order.
function tidy(nodes: Node[], edges: Edge[]): Node[] {
  const trigger = nodes.find((n) => n.type === "trigger");
  if (!trigger) return nodes;
  const depth = new Map<string, number>([[trigger.id, 0]]);
  const queue = [trigger.id];
  while (queue.length) {
    const id = queue.shift()!;
    for (const e of edges.filter((x) => x.source === id)) {
      if (!depth.has(e.target)) {
        depth.set(e.target, (depth.get(id) ?? 0) + 1);
        queue.push(e.target);
      }
    }
  }
  const maxD = Math.max(0, ...depth.values());
  for (const n of nodes) if (!depth.has(n.id)) depth.set(n.id, maxD + 1); // unconnected steps go last
  const cols = new Map<number, Node[]>();
  for (const n of nodes) {
    const d = depth.get(n.id)!;
    cols.set(d, [...(cols.get(d) ?? []), n]);
  }
  const height = (n: Node) => n.measured?.height ?? 180;
  const out = new Map<string, { x: number; y: number }>();
  for (const [d, col] of cols) {
    const total = col.reduce((s, n) => s + height(n) + 60, -60);
    let y = -total / 2;
    for (const n of col) {
      out.set(n.id, { x: d * 360, y });
      y += height(n) + 60;
    }
  }
  return nodes.map((n) => ({ ...n, position: out.get(n.id) ?? n.position }));
}

function Builder() {
  const { id } = useParams();
  const toast = useToast();
  const attempt = useTry();
  const { can } = useAuth();
  const rf = useReactFlow();
  const a = useApi<{ automation: Automation }>(`/automations/${id}`);
  const all = useApi<{ automations: { id: number; name: string }[] }>("/automations");
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [name, setName] = useState("");
  const [tType, setTType] = useState<TriggerType>("dm_keyword");
  const [tCfg, setTCfg] = useState<TriggerConfig>({});
  const [runOnce, setRunOnce] = useState(true);
  const [priority, setPriority] = useState(0);
  const [selected, setSelected] = useState<string | null>("trigger");
  const [saveState, setSaveState] = useState<"saved" | "saving" | "dirty" | "error">("saved");
  const [publishing, setPublishing] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [testOpen, setTestOpen] = useState(false);
  const [picker, setPicker] = useState<null | { x: number; y: number; flow?: { x: number; y: number }; from?: { node: string; handle: string } }>(null);
  const [statsOpen, setStatsOpen] = useState(false);
  const loaded = useRef(false);
  const editable = can("manager");
  const automation = a.data?.automation;

  // Load
  useEffect(() => {
    if (!a.data || loaded.current) return;
    const x = a.data.automation;
    // Every flow needs its trigger step; older or empty flows get one back.
    const base = x.flow?.nodes?.some((n) => n.type === "trigger") ? x.flow : { nodes: [{ id: "trigger", type: "trigger" as const, position: { x: 0, y: 0 }, data: {} }, ...(x.flow?.nodes ?? [])], edges: x.flow?.edges ?? [] };
    const g = toRF(base as Flow);
    setNodes(g.nodes);
    setEdges(g.edges);
    setName(x.name);
    setTType(x.trigger_type);
    setTCfg(x.trigger_config);
    setRunOnce(Boolean(x.run_once));
    setPriority(x.priority ?? 0);
    loaded.current = true;
    framed.current = false;
  }, [a.data, setEdges, setNodes]);

  // Frame the steps once they have been measured, clear of the toolbar on top.
  const framed = useRef(false);
  const measured = useNodesInitialized();
  useEffect(() => {
    if (!measured || framed.current) return;
    framed.current = true;
    void rf.fitView(FIT);
  }, [measured, rf]);

  // Stats overlay
  const stats = useApi<{ totals: Record<string, number>; nodes: { node_id: string; sent: number; clicked: number }[]; buttons: { node_id: string; item_id: string; n: number }[]; links: { node_id: string; item_id: string; n: number }[]; people: { contact_id: string; username: string; name: string; picture: string; at: number }[] }>(
    automation?.published_flow ? `/automations/${id}/stats` : null,
  );
  ctxRef.current = {
    triggerType: tType,
    triggerConfig: tCfg,
    live: automation?.status === "live",
    editable,
    stats: stats.data ? Object.fromEntries(stats.data.nodes.map((n) => [n.node_id, { sent: n.sent, clicked: n.clicked }])) : undefined,
    itemStats: stats.data ? Object.fromEntries([...stats.data.buttons, ...stats.data.links].map((b) => [`${b.node_id}:${b.item_id}`, b.n])) : undefined,
  };
  // Re-render the trigger node when its config changes (it reads ctxRef).
  useEffect(() => {
    setNodes((ns) => ns.map((n) => (n.type === "trigger" ? { ...n, data: { ...n.data, _rev: Math.random() } } : n)));
  }, [tType, tCfg, stats.data, setNodes]);

  const flowJson = JSON.stringify(fromRF(nodes, edges));

  // ---- Undo / redo (snapshots of the graph after each settled change) ----
  const hist = useRef<{ stack: string[]; idx: number; applying: boolean }>({ stack: [], idx: -1, applying: false });
  useEffect(() => {
    if (!loaded.current) return;
    const t = setTimeout(() => {
      const h = hist.current;
      if (h.applying) {
        h.applying = false;
        return;
      }
      if (h.stack[h.idx] === flowJson) return;
      h.stack = [...h.stack.slice(0, h.idx + 1), flowJson].slice(-60);
      h.idx = h.stack.length - 1;
    }, 350);
    return () => clearTimeout(t);
  }, [flowJson]);
  const restore = useCallback(
    (dir: -1 | 1) => {
      const h = hist.current;
      const next = h.idx + dir;
      if (next < 0 || next >= h.stack.length) return;
      h.idx = next;
      h.applying = true;
      const g = toRF(JSON.parse(h.stack[next]) as Flow);
      setNodes(g.nodes);
      setEdges(g.edges);
    },
    [setEdges, setNodes],
  );
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable]")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        restore(e.shiftKey ? 1 : -1);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        restore(1);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d" && selected && selected !== "trigger") {
        e.preventDefault();
        duplicateNode(selected);
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restore, selected, nodes]);

  // ---- Autosave (debounced draft) ----
  const first = useRef(true);
  useEffect(() => {
    if (!loaded.current) return;
    if (first.current) {
      first.current = false;
      return;
    }
    if (!editable) return;
    setSaveState("dirty");
    const t = setTimeout(async () => {
      setSaveState("saving");
      try {
        await api(`/automations/${id}`, { method: "PUT", body: { name: name.trim() || "Untitled automation", trigger_type: tType, trigger_config: tCfg, flow: JSON.parse(flowJson), run_once: runOnce, priority } });
        setSaveState("saved");
      } catch {
        setSaveState("error");
      }
    }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowJson, name, tType, JSON.stringify(tCfg), runOnce, priority]);

  const connect = useCallback(
    (c: Connection) => {
      if (!editable || c.source === c.target) return;
      // One connection per output port: a new one replaces the old.
      setEdges((es) => addEdge({ ...c, ...EDGE, id: `${c.source}-${c.sourceHandle ?? "next"}-${c.target}-${uid("e")}` }, es.filter((e) => !(e.source === c.source && (e.sourceHandle ?? "next") === (c.sourceHandle ?? "next")))));
    },
    [editable, setEdges],
  );

  // Dropping a connection on empty canvas opens the step menu right there.
  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
      if (!editable || state.isValid || !state.fromNode || state.fromHandle?.type !== "source") return;
      const pt = "changedTouches" in event ? event.changedTouches[0] : event;
      setPicker({ x: pt.clientX, y: pt.clientY, flow: rf.screenToFlowPosition({ x: pt.clientX, y: pt.clientY }), from: { node: state.fromNode.id, handle: state.fromHandle.id ?? "next" } });
    },
    [editable, rf],
  );

  const addStep = (type: NodeType) => {
    const p = picker;
    setPicker(null);
    const nid = uid(type);
    let from = p?.from ? { node: p.from.node, handle: p.from.handle } : null;
    let pos = p?.flow ? { x: p.flow.x, y: p.flow.y - 40 } : null;
    if (!from) {
      const src = nodes.find((n) => n.id === selected) ?? nodes.find((n) => n.type === "trigger");
      if (src) {
        pos = { x: src.position.x + 360, y: src.position.y + (edges.filter((e) => e.source === src.id).length ? 220 : 0) };
        if (!edges.some((e) => e.source === src.id && (e.sourceHandle ?? "next") === "next") && !["condition", "randomizer", "ai"].includes(src.type ?? "")) from = { node: src.id, handle: "next" };
      }
    }
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), { id: nid, type, position: pos ?? { x: 0, y: 0 }, data: defaultData(type) as Record<string, unknown>, selected: true }]);
    if (from) {
      const f = from;
      setEdges((es) => [...es.filter((e) => !(e.source === f.node && (e.sourceHandle ?? "next") === f.handle)), { id: `${f.node}-${f.handle}-${nid}`, source: f.node, sourceHandle: f.handle, target: nid, ...EDGE }]);
    }
    setSelected(nid);
  };

  const removeNode = (nid: string) => {
    setNodes((ns) => ns.filter((n) => n.id !== nid));
    setEdges((es) => es.filter((e) => e.source !== nid && e.target !== nid));
    setSelected("trigger");
  };

  function duplicateNode(nid: string) {
    const n = nodes.find((x) => x.id === nid);
    if (!n || n.type === "trigger") return;
    const copy = { ...n, id: uid(n.type ?? "n"), position: { x: n.position.x + 40, y: n.position.y + 80 }, data: JSON.parse(JSON.stringify(n.data)), selected: true };
    setNodes((ns) => [...ns.map((x) => ({ ...x, selected: false })), copy]);
    setSelected(copy.id);
  }

  const focusTrigger = () => {
    const t = nodes.find((n) => n.type === "trigger");
    if (!t) return;
    setSelected(t.id);
    setStatsOpen(false);
    void rf.setCenter(t.position.x + 135, t.position.y + 80, { zoom: 1, duration: 400 });
  };

  async function publish() {
    setPublishing(true);
    setProblems([]);
    try {
      await api(`/automations/${id}`, { method: "PUT", body: { name, trigger_type: tType, trigger_config: tCfg, flow: JSON.parse(flowJson), run_once: runOnce, priority } });
      await api(`/automations/${id}/publish`, { body: {} });
      toast("Published! It's live on Instagram now 🚀");
      await a.reload(true);
      void stats.reload(true);
    } catch (e) {
      if (e instanceof ApiError && e.problems) setProblems(e.problems);
      else toast((e as Error).message, "error");
    } finally {
      setPublishing(false);
    }
  }

  const sel = nodes.find((n) => n.id === selected);
  const others = useMemo(() => (all.data?.automations ?? []).filter((x) => String(x.id) !== id), [all.data, id]);
  const dirty = Boolean(automation && (automation.status === "draft" || automation.has_unpublished || saveState !== "saved"));

  if (a.error) return <div className="p-10 text-center text-muted">{a.error}</div>;
  if (!automation) return <PageLoader />;

  return (
    <div className="flex h-full flex-col">
      {/* Top bar */}
      <div className="flex h-16 shrink-0 items-center gap-3 border-b border-line bg-panel/70 px-4 backdrop-blur">
        <Link to="/automations" className="rounded-lg p-2 text-muted hover:bg-fg/5 hover:text-fg" title="All automations">
          <ArrowLeft className="size-4" />
        </Link>
        <input value={name} onChange={(e) => setName(e.target.value.slice(0, 100))} disabled={!editable} className="min-w-24 max-w-sm flex-1 rounded-lg bg-transparent px-2 py-1 text-[15px] font-semibold outline-none hover:bg-fg/5 focus:bg-fg/5" />
        <StatusBadge status={automation.status} />
        {automation.has_unpublished && automation.status !== "draft" && <Badge color="yellow" className="hidden shrink-0 2xl:inline-flex">Unpublished changes</Badge>}
        <span className="hidden shrink-0 text-[12px] text-faint xl:inline">
          {saveState === "saving" && (
            <>
              <Loader2 className="mr-1 inline size-3 animate-spin" />
              Saving
            </>
          )}
          {saveState === "saved" && (
            <>
              <Check className="mr-1 inline size-3" />
              Draft saved
            </>
          )}
          {saveState === "dirty" && "Unsaved…"}
          {saveState === "error" && <span className="text-red-400">Save failed</span>}
        </span>
        <div className="ml-auto flex items-center gap-2">
          {automation.published_flow && (
            <Button size="sm" variant={statsOpen ? "secondary" : "ghost"} icon={<BarChart3 className="size-4" />} onClick={() => setStatsOpen(!statsOpen)}>
              <span className="hidden xl:inline">Stats</span>
            </Button>
          )}
          {editable && (
            <>
              <Button size="sm" variant="ghost" icon={<FlaskConical className="size-4" />} onClick={() => setTestOpen(true)}>
                <span className="hidden xl:inline">Test</span>
              </Button>
              {automation.has_unpublished && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<RotateCcw className="size-4" />}
                  onClick={async () => {
                    if (!(await attempt(() => api(`/automations/${id}/discard`, { body: {} })))) return;
                    loaded.current = false;
                    first.current = true;
                    await a.reload();
                    toast("Back to the live version");
                  }}
                >
                  <span className="hidden xl:inline">Discard</span>
                </Button>
              )}
              <Button size="sm" variant="primary" loading={publishing} disabled={!dirty && automation.status === "live"} icon={<Rocket className="size-4" />} onClick={publish}>
                {automation.status === "draft" ? "Publish" : dirty ? "Publish changes" : "Published"}
              </Button>
              {automation.status !== "draft" && (
                <Button
                  size="sm"
                  variant="outline"
                  icon={automation.status === "live" ? <Pause className="size-4" /> : <Play className="size-4" />}
                  onClick={async () => {
                    await attempt(() => api(`/automations/${id}/status`, { body: { status: automation.status === "live" ? "paused" : "live" } }));
                    await a.reload(true);
                  }}
                >
                  {automation.status === "live" ? "Pause" : "Go live"}
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={editable ? onEdgesChange : undefined}
            onConnect={connect}
            onConnectEnd={onConnectEnd}
            onNodeClick={(_, n) => {
              setSelected(n.id);
              setStatsOpen(false);
            }}
            onPaneClick={() => {
              setSelected(null);
              setPicker(null);
            }}
            nodesDraggable={editable}
            nodesConnectable={editable}
            elementsSelectable
            deleteKeyCode={editable ? ["Delete", "Backspace"] : null}
            onNodesDelete={() => setSelected("trigger")}
            defaultEdgeOptions={EDGE}
            connectionLineType={ConnectionLineType.Bezier}
            connectionLineStyle={{ strokeWidth: 2.4, stroke: "var(--color-fg)", strokeDasharray: "6 5" }}
            connectionRadius={36}
            snapToGrid
            snapGrid={[11, 11]}
            minZoom={0.15}
            maxZoom={1.8}
            panOnScroll
            zoomOnPinch
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.3} color="rgba(128,128,128,0.22)" />
            <Controls showInteractive={false} position="bottom-left" />
            <MiniMap pannable zoomable position="bottom-right" nodeColor={() => "var(--edge-color)"} maskColor="var(--minimap-mask)" className="!rounded-xl !border !border-line" />
          </ReactFlow>

          {/* Canvas toolbar */}
          <div className="absolute left-4 top-4 z-10 flex items-center gap-1.5">
            {editable && (
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={(e) => setPicker(picker ? null : { x: (e.currentTarget as HTMLElement).getBoundingClientRect().left, y: (e.currentTarget as HTMLElement).getBoundingClientRect().bottom + 8 })}>
                Add step
              </Button>
            )}
            <div className="flex items-center rounded-xl border border-line bg-panel/90 p-0.5 shadow-lg backdrop-blur">
              <ToolBtn title="Trigger (what starts this)" onClick={focusTrigger}>
                <Zap className="size-4" />
              </ToolBtn>
              {editable && (
                <>
                  <ToolBtn title="Undo (Ctrl+Z)" onClick={() => restore(-1)}>
                    <Undo2 className="size-4" />
                  </ToolBtn>
                  <ToolBtn title="Redo (Ctrl+Shift+Z)" onClick={() => restore(1)}>
                    <Redo2 className="size-4" />
                  </ToolBtn>
                  <ToolBtn
                    title="Tidy up the layout"
                    onClick={() => {
                      setNodes((ns) => tidy(ns, edges));
                      setTimeout(() => rf.fitView({ ...FIT, duration: 400 }), 30);
                    }}
                  >
                    <LayoutDashboard className="size-4" />
                  </ToolBtn>
                </>
              )}
              <ToolBtn title="Fit to screen" onClick={() => rf.fitView({ ...FIT, duration: 400 })}>
                <Maximize className="size-4" />
              </ToolBtn>
            </div>
          </div>
          {picker && (
            <div className="fixed z-30 w-72 animate-in" style={{ left: Math.min(picker.x, window.innerWidth - 300), top: Math.min(picker.y, window.innerHeight - 520) }}>
              <Card className="max-h-[480px] overflow-y-auto scroll-thin shadow-2xl">
                {picker.from && <div className="border-b border-line px-3 py-2 text-[12px] text-muted">Add a step after this connection</div>}
                <StepPicker onPick={addStep} />
              </Card>
            </div>
          )}
          {editable && nodes.length <= 1 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-24 z-10 flex justify-center">
              <div className="rounded-2xl border border-line-2 bg-panel/95 px-4 py-2.5 text-[13px] text-muted shadow-xl backdrop-blur">
                Tip: drag from the <b className="text-fg">Then</b> dot on the trigger onto empty space to add the first step.
              </div>
            </div>
          )}
          {problems.length > 0 && (
            <div className="absolute left-1/2 top-4 z-20 w-[420px] -translate-x-1/2 rounded-2xl border border-red-500/30 bg-red-950/90 p-4 text-sm text-red-100 shadow-2xl backdrop-blur animate-in">
              <div className="mb-2 font-semibold">Fix these before publishing</div>
              <ul className="list-disc space-y-1 pl-5 text-[13px]">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
              <button onClick={() => setProblems([])} className="mt-3 text-[12px] text-red-300 hover:underline">
                Dismiss
              </button>
            </div>
          )}
        </div>

        {/* Right panel */}
        <aside className="w-[380px] shrink-0 overflow-y-auto scroll-thin border-l border-line bg-panel">
          {statsOpen && stats.data ? (
            <StatsPanel s={stats.data} />
          ) : sel ? (
            <div className={cx(!editable && "pointer-events-none opacity-80")} key={sel.id}>
              <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-panel/95 px-5 py-4 backdrop-blur">
                <span className={cx("grid size-8 place-items-center rounded-lg bg-gradient-to-br text-white [&>svg]:size-4", NODE_META[sel.type as NodeType].color)}>{NODE_META[sel.type as NodeType].icon}</span>
                <div className="flex-1">
                  <div className="font-semibold">{sel.type === "trigger" ? "Trigger" : NODE_META[sel.type as NodeType].label}</div>
                  <div className="text-[12px] text-faint">{sel.type === "trigger" ? TRIGGER_LABELS[tType] : NODE_META[sel.type as NodeType].desc}</div>
                </div>
                {sel.type !== "trigger" && editable && (
                  <div className="flex gap-1">
                    <button onClick={() => duplicateNode(sel.id)} className="rounded-lg p-1.5 text-muted hover:bg-fg/5" title="Duplicate (Ctrl+D)">
                      <Copy className="size-4" />
                    </button>
                    <button onClick={() => removeNode(sel.id)} className="rounded-lg p-1.5 text-muted hover:bg-red-500/10 hover:text-red-400" title="Delete">
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                )}
              </div>
              {sel.type === "trigger" ? (
                <TriggerPanel type={tType} cfg={tCfg} onType={setTType} onCfg={setTCfg} runOnce={runOnce} onRunOnce={setRunOnce} priority={priority} onPriority={setPriority} live={automation.status !== "draft"} />
              ) : (
                <NodeEditor type={sel.type as NodeType} data={sel.data} automations={others} onChange={(d) => setNodes((ns) => ns.map((n) => (n.id === sel.id ? { ...n, data: d as Record<string, unknown> } : n)))} />
              )}
            </div>
          ) : (
            <div className="space-y-4 p-6 text-sm text-muted">
              <p className="font-medium text-fg">Select a step to edit it</p>
              <ul className="space-y-2 text-[12.5px] text-faint">
                <li>• Drag steps anywhere to arrange them.</li>
                <li>• Drag from a dot on the right of a step to another step to connect, or onto empty space to add a new step there.</li>
                <li>• Click the × on a connection to remove it.</li>
                <li>• Ctrl+Z undo · Ctrl+Shift+Z redo · Ctrl+D duplicate · Delete removes.</li>
              </ul>
              <Button size="sm" variant="outline" icon={<Zap className="size-3.5" />} onClick={focusTrigger}>
                Edit the trigger
              </Button>
            </div>
          )}
        </aside>
      </div>
      <TestModal open={testOpen} onClose={() => setTestOpen(false)} id={Number(id)} code={automation.test_code} />
    </div>
  );
}

function ToolBtn({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button title={title} aria-label={title} onClick={onClick} className="grid size-8 place-items-center rounded-lg text-muted transition hover:bg-fg/[0.07] hover:text-fg">
      {children}
    </button>
  );
}

function TestModal({ open, onClose, id, code: initial }: { open: boolean; onClose: () => void; id: number; code: string | null }) {
  const attempt = useTry();
  const [code, setCode] = useState(initial);
  const ig = useApi<{ account: { username: string } | null }>(open ? "/instagram/status" : null);
  return (
    <Modal open={open} onClose={onClose} title="Test this automation" subtitle="Runs the current draft on you, without touching real stats.">
      <ol className="space-y-4 text-sm">
        <li className="flex gap-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full brand-gradient text-[12px] font-semibold">1</span>
          <span>
            From a <b>different</b> Instagram account, open a DM with {ig.data?.account?.username ? <b>@{ig.data.account.username}</b> : "your account"}.
          </span>
        </li>
        <li className="flex gap-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full brand-gradient text-[12px] font-semibold">2</span>
          <div>
            Send this code as a message:
            <div className="mt-2 flex items-center gap-3">
              <code className="rounded-xl bg-panel-3 px-4 py-2 text-2xl font-bold tracking-widest text-fg">AC-{code ?? "…"}</code>
              <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => attempt(async () => setCode((await api<{ code: string }>(`/automations/${id}/test-code`, { body: {} })).code))}>
                New code
              </Button>
            </div>
          </div>
        </li>
        <li className="flex gap-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full brand-gradient text-[12px] font-semibold">3</span>
          <span>The whole flow runs for that account. Comment triggers send the first message as a normal DM in tests. Repeat as often as you like.</span>
        </li>
      </ol>
    </Modal>
  );
}

function StatsPanel({ s }: { s: { totals: Record<string, number>; people: { contact_id: string; username: string; name: string; picture: string; at: number }[] } }) {
  const t = s.totals;
  const tiles: [string, string][] = [
    ["Triggered", fmtNum(t.triggered)],
    ["Unique people", fmtNum(t.uniq)],
    ["Messages sent", fmtNum(t.sent)],
    ["Opened", t.messages ? fmtPct(t.opened / t.messages) : "—"],
    ["Button taps", fmtNum(t.clicked)],
    ["Link clicks", fmtNum(t.linkClicks)],
    ["CTR", t.sent ? fmtPct((t.linkClicks + t.clicked) / t.sent) : "—"],
    ["Completed", fmtNum(t.completed)],
    ["Answers collected", fmtNum(t.inputs)],
    ["Failed", fmtNum(t.failed)],
  ];
  return (
    <div>
      <div className="border-b border-line px-5 py-4">
        <div className="font-semibold">Key metrics</div>
        <div className="text-[12px] text-faint">All time · opened counts read receipts only</div>
      </div>
      <div className="grid grid-cols-2 gap-2.5 p-5">
        {tiles.map(([k, v]) => (
          <div key={k} className="rounded-xl border border-line bg-panel-2 p-3">
            <div className="text-lg font-semibold tabular-nums">{v}</div>
            <div className="text-[12px] text-muted">{k}</div>
          </div>
        ))}
      </div>
      <div className="px-5 pb-5">
        <div className="mb-2 text-[13px] font-semibold">Recent people</div>
        <div className="space-y-1">
          {s.people.map((p) => (
            <Link key={p.contact_id} to={`/inbox/${p.contact_id}`} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-fg/5">
              <Avatar src={p.picture} name={p.username ?? p.name} size={28} />
              <span className="flex-1 truncate text-[13px]">{p.username ? `@${p.username}` : (p.name ?? "Instagram user")}</span>
              <span className="text-[11px] text-faint">{ago(p.at)}</span>
            </Link>
          ))}
          {!s.people.length && <p className="text-[13px] text-faint">Nobody yet.</p>}
        </div>
      </div>
    </div>
  );
}
