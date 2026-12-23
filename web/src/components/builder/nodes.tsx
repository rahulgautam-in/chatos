import { BaseEdge, EdgeLabelRenderer, getBezierPath, Handle, Position, useReactFlow, type EdgeProps, type NodeProps } from "@xyflow/react";
import { Bot, Clock, ExternalLink, GitBranch, Hand, Keyboard, MessageSquare, Shuffle, UserCheck, Workflow, Zap } from "lucide-react";
import type { ReactNode } from "react";
import type { Flow, MessageData, NodeDataMap, NodeType, TriggerConfig, TriggerType } from "@shared/flow";
import { TRIGGER_LABELS } from "@shared/flow";
import { cx } from "../ui";
import { SelectedMedia } from "../media";

export interface BuilderCtx {
  triggerType: TriggerType;
  triggerConfig: TriggerConfig;
  stats?: Record<string, { sent: number; clicked: number }>;
  live?: boolean; // animate the connections
  editable?: boolean;
  itemStats?: Record<string, number>; // `${node}:${item}` -> clicks
}
export const ctxRef: { current: BuilderCtx } = { current: { triggerType: "dm_keyword", triggerConfig: {} } };

export const NODE_META: Record<NodeType, { label: string; icon: ReactNode; color: string; desc: string }> = {
  trigger: { label: "When…", icon: <Zap />, color: "from-white to-zinc-300 !text-black", desc: "" },
  message: { label: "Send message", icon: <MessageSquare />, color: "from-zinc-700 to-zinc-900 ring-1 ring-fg/10", desc: "Text, image, card, buttons, quick replies" },
  input: { label: "Ask a question", icon: <Keyboard />, color: "from-zinc-700 to-zinc-900 ring-1 ring-fg/10", desc: "Collect an email, phone or answer" },
  condition: { label: "Condition", icon: <GitBranch />, color: "from-zinc-700 to-zinc-900 ring-1 ring-fg/10", desc: "Branch on tags, fields, follow status" },
  delay: { label: "Smart delay", icon: <Clock />, color: "from-zinc-700 to-zinc-900 ring-1 ring-fg/10", desc: "Wait seconds to days" },
  action: { label: "Actions", icon: <Workflow />, color: "from-zinc-700 to-zinc-900 ring-1 ring-fg/10", desc: "Tag, set field, notify, webhook" },
  randomizer: { label: "A/B split", icon: <Shuffle />, color: "from-zinc-700 to-zinc-900 ring-1 ring-fg/10", desc: "Split traffic between paths" },
  ai: { label: "AI step", icon: <Bot />, color: "from-zinc-700 to-zinc-900 ring-1 ring-fg/10", desc: "AI reply, classify or extract" },
  follow_gate: { label: "Follow gate", icon: <UserCheck />, color: "from-zinc-700 to-zinc-900 ring-1 ring-fg/10", desc: "Continue only if they follow you" },
  goto: { label: "Start automation", icon: <ExternalLink />, color: "from-zinc-700 to-zinc-900 ring-1 ring-fg/10", desc: "Jump into another automation" },
};

function Shell({ type, selected, title, children, id, noTarget }: { type: NodeType; selected?: boolean; title?: ReactNode; children?: ReactNode; id: string; noTarget?: boolean }) {
  const m = NODE_META[type];
  const st = ctxRef.current.stats?.[id];
  return (
    <div className={cx("w-[270px] rounded-2xl border bg-panel shadow-xl transition-shadow", selected ? "border-zinc-400/70 shadow-zinc-400/20 ring-2 ring-zinc-400/25" : "border-line-2 shadow-black/40")}>
      {!noTarget && <Handle type="target" position={Position.Left} className="!-left-[7px] !top-[26px]" />}
      <div className="flex items-center gap-2.5 px-3.5 pt-3 pb-2">
        <span className={cx("grid size-7 place-items-center rounded-lg bg-gradient-to-br text-white [&>svg]:size-3.5", m.color)}>{m.icon}</span>
        <span className="flex-1 truncate text-[13px] font-semibold">{title ?? m.label}</span>
        {st && (st.sent > 0 || st.clicked > 0) && (
          <span className="rounded-md bg-fg/5 px-1.5 py-0.5 text-[10.5px] text-muted tabular-nums" title="Sent · Clicked">
            {st.sent}↗ {st.clicked ? `· ${st.clicked}👆` : ""}
          </span>
        )}
      </div>
      <div className="px-3.5 pb-3">{children}</div>
    </div>
  );
}

function Port({ id, label, tone = "default", clicks }: { id: string; label: ReactNode; tone?: "default" | "yes" | "no" | "muted"; clicks?: number }) {
  return (
    <div className="relative mt-1.5">
      <div
        className={cx(
          "rounded-lg px-2.5 py-1.5 text-[12px] font-medium",
          tone === "yes" && "bg-zinc-400/10 text-fg/85",
          tone === "no" && "bg-red-500/10 text-red-300",
          tone === "muted" && "bg-fg/[0.03] text-faint",
          tone === "default" && "bg-panel-3 text-fg/90 ring-1 ring-line",
        )}
      >
        <span className="truncate">{label}</span>
        {clicks ? <span className="float-right text-[10.5px] text-faint tabular-nums">{clicks}</span> : null}
      </div>
      <Handle type="source" position={Position.Right} id={id} className="!-right-[21px]" />
    </div>
  );
}

const Next = ({ label = "Next step" }: { label?: string }) => <Port id="next" label={label} tone="muted" />;

function TriggerNode({ id, selected }: NodeProps) {
  const { triggerType: t, triggerConfig: c } = ctxRef.current;
  const kws = c.keywords ?? [];
  return (
    <Shell type="trigger" id={id} selected={selected} title="When this happens" noTarget>
      <div className="rounded-xl border border-zinc-400/25 bg-zinc-400/[0.07] p-2.5">
        <div className="text-[12.5px] font-medium text-fg">{TRIGGER_LABELS[t]}</div>
        {(t === "comment" || t === "live_comment" || t === "dm_keyword" || t === "story_reply") && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {c.matchMode === "any" ? (
              <span className="text-[11.5px] text-muted">{t === "dm_keyword" ? "Any message" : "Any comment / reply"}</span>
            ) : c.matchMode === "ai_intent" ? (
              <span className="text-[11.5px] text-fg">🤖 {c.intent || "describe the intent"}</span>
            ) : kws.length ? (
              kws.slice(0, 6).map((k) => (
                <span key={k} className="rounded-md bg-fg/10 px-1.5 py-0.5 text-[11px]">
                  {k}
                </span>
              ))
            ) : (
              <span className="text-[11.5px] text-fg/85">Add keywords</span>
            )}
          </div>
        )}
        {t === "comment" && (
          <div className="mt-2">
            {c.postScope === "specific" && (c.mediaIds?.length ?? 0) > 0 ? (
              <SelectedMedia ids={c.mediaIds ?? []} size={40} max={5} />
            ) : (
              <div className="text-[11px] text-faint">{c.postScope === "specific" ? "Pick a reel or post →" : c.postScope === "next" ? "Your next post" : "Any post or reel"}</div>
            )}
          </div>
        )}
        {t === "ref_url" && <div className="mt-1 text-[11px] text-faint">ref={c.ref || "…"}</div>}
      </div>
      <Next label="Then" />
    </Shell>
  );
}

function MessageNode({ id, data, selected }: NodeProps) {
  const d = data as unknown as MessageData;
  const items = ctxRef.current.itemStats ?? {};
  const ports: { id: string; label: string; url?: boolean }[] = [];
  return (
    <Shell type="message" id={id} selected={selected}>
      <div className="space-y-1.5">
        {(d.bubbles ?? []).map((b) => (
          <div key={b.id}>
            {b.type === "text" && <div className="line-clamp-4 whitespace-pre-wrap rounded-xl rounded-tl-sm bg-panel-3 px-2.5 py-2 text-[12.5px] leading-snug text-fg/90">{b.text || <span className="text-faint">Empty message</span>}</div>}
            {b.type === "image" && <div className="grid h-20 place-items-center overflow-hidden rounded-xl bg-panel-3 text-[11px] text-faint">{b.url ? <img src={b.url} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" /> : "Image"}</div>}
            {b.type === "video" && <div className="grid h-14 place-items-center rounded-xl bg-panel-3 text-[11px] text-faint">🎬 Video</div>}
            {b.type === "card" && (
              <div className="overflow-hidden rounded-xl bg-panel-3">
                {b.image && <img src={b.image} alt="" className="h-20 w-full object-cover" referrerPolicy="no-referrer" />}
                <div className="px-2.5 py-1.5 text-[12px] font-medium">{b.title || "Card title"}</div>
                {b.subtitle && <div className="px-2.5 pb-1.5 text-[11px] text-muted">{b.subtitle}</div>}
              </div>
            )}
            {"buttons" in b &&
              (b.buttons ?? []).map((btn) => {
                if (btn.type === "postback") ports.push({ id: btn.id, label: btn.title });
                return btn.type === "url" ? (
                  <div key={btn.id} className="mt-1 rounded-lg bg-fg/[0.04] px-2.5 py-1.5 text-center text-[12px] text-fg/85 ring-1 ring-line">
                    🔗 {btn.title || "Button"}
                  </div>
                ) : null;
              })}
          </div>
        ))}
      </div>
      {ports.map((p) => (
        <Port key={p.id} id={p.id} label={`👆 ${p.label || "Button"}`} clicks={items[`${id}:${p.id}`]} />
      ))}
      {(d.quickReplies ?? []).map((q) => (
        <Port key={q.id} id={q.id} label={`💬 ${q.title || "Quick reply"}`} clicks={items[`${id}:${q.id}`]} />
      ))}
      <Next label={d.waitForReply ? "When they reply" : "Next step"} />
    </Shell>
  );
}

function DelayNode({ id, data, selected }: NodeProps) {
  const d = data as unknown as NodeDataMap["delay"];
  return (
    <Shell type="delay" id={id} selected={selected}>
      <div className="text-[13px] text-muted">
        Wait <span className="font-semibold text-fg">{d.amount} {d.unit}</span>
      </div>
      <Next label="Then" />
    </Shell>
  );
}

function ConditionNode({ id, data, selected }: NodeProps) {
  const d = data as unknown as NodeDataMap["condition"];
  return (
    <Shell type="condition" id={id} selected={selected}>
      <div className="space-y-1 text-[12px] text-muted">
        {(d.rules ?? []).length === 0 && <span className="text-fg/85">Add a rule</span>}
        {(d.rules ?? []).map((r, i) => (
          <div key={i} className="truncate rounded-md bg-fg/[0.04] px-2 py-1">
            {i > 0 && <span className="mr-1 text-faint">{d.match === "any" ? "or" : "and"}</span>}
            {r.field.replace("_", " ")} {r.key ? `(${r.key})` : ""} {r.op.replace("_", " ")} {r.value ?? ""}
          </div>
        ))}
      </div>
      <Port id="yes" label="✓ Yes" tone="yes" />
      <Port id="no" label="✕ No" tone="no" />
    </Shell>
  );
}

function ActionNode({ id, data, selected }: NodeProps) {
  const d = data as unknown as NodeDataMap["action"];
  const label = (a: NodeDataMap["action"]["actions"][number]) => {
    switch (a.type) {
      case "add_tag":
        return `🏷️ Add tag "${a.value}"`;
      case "remove_tag":
        return `Remove tag "${a.value}"`;
      case "set_field":
        return `Set ${a.key} = ${a.value}`;
      case "clear_field":
        return `Clear ${a.key}`;
      case "notify_team":
        return `🔔 Notify team`;
      case "pause_automations":
        return `⏸ Pause bot ${a.hours}h`;
      case "webhook":
        return `🌐 Webhook`;
      case "start_automation":
        return `▶ Start automation #${a.automationId}`;
      case "assign":
        return "Assign to teammate";
      default:
        return a.type.replace("_", " ");
    }
  };
  return (
    <Shell type="action" id={id} selected={selected}>
      <div className="space-y-1">
        {(d.actions ?? []).length === 0 && <span className="text-[12px] text-fg/85">Add an action</span>}
        {(d.actions ?? []).map((a, i) => (
          <div key={i} className="truncate rounded-md bg-fg/[0.04] px-2 py-1 text-[12px] text-fg/85">
            {label(a)}
          </div>
        ))}
      </div>
      <Next />
    </Shell>
  );
}

function RandomizerNode({ id, data, selected }: NodeProps) {
  const d = data as unknown as NodeDataMap["randomizer"];
  const total = (d.branches ?? []).reduce((s, b) => s + b.weight, 0) || 1;
  return (
    <Shell type="randomizer" id={id} selected={selected}>
      {(d.branches ?? []).map((b) => (
        <Port key={b.id} id={b.id} label={`${b.label} · ${Math.round((b.weight / total) * 100)}%`} />
      ))}
    </Shell>
  );
}

function InputNode({ id, data, selected }: NodeProps) {
  const d = data as unknown as NodeDataMap["input"];
  return (
    <Shell type="input" id={id} selected={selected}>
      <div className="rounded-xl rounded-tl-sm bg-panel-3 px-2.5 py-2 text-[12.5px] text-fg/90">{d.question || <span className="text-faint">Your question</span>}</div>
      <div className="mt-1.5 text-[11.5px] text-muted">
        Saves to <span className="font-mono text-fg/85">{d.fieldKey || "?"}</span> · {d.validation}
      </div>
      <Port id="next" label="Answered" tone="yes" />
      <Port id="invalid" label="Invalid after retries" tone="muted" />
    </Shell>
  );
}

function AINode({ id, data, selected }: NodeProps) {
  const d = data as unknown as NodeDataMap["ai"];
  return (
    <Shell type="ai" id={id} selected={selected} title={d.mode === "classify" ? "AI: classify" : d.mode === "extract" ? "AI: extract" : "AI: reply"}>
      <div className="line-clamp-3 rounded-xl border border-zinc-400/20 bg-zinc-400/[0.07] px-2.5 py-2 text-[12px] text-fg/90">{d.instructions || "Instructions…"}</div>
      {d.mode === "classify" ? (
        <>
          {(d.categories ?? []).map((c) => (
            <Port key={c.id} id={c.id} label={c.label} />
          ))}
          <Port id="other" label="Anything else" tone="muted" />
        </>
      ) : d.mode === "extract" ? (
        <>
          <Port id="next" label="Found" tone="yes" />
          <Port id="not_found" label="Not found" tone="no" />
        </>
      ) : (
        <>
          <Port id="next" label="Replied" tone="yes" />
          <Port id="handoff" label="Handed to a human" tone="muted" />
        </>
      )}
    </Shell>
  );
}

function FollowGateNode({ id, data, selected }: NodeProps) {
  const d = data as unknown as NodeDataMap["follow_gate"];
  return (
    <Shell type="follow_gate" id={id} selected={selected}>
      <div className="text-[12px] text-muted">If they don't follow you yet:</div>
      <div className="mt-1 rounded-xl rounded-tl-sm bg-panel-3 px-2.5 py-2 text-[12.5px]">{d.askText}</div>
      <div className="mt-1 rounded-lg bg-fg/[0.04] px-2.5 py-1.5 text-center text-[12px] text-fg ring-1 ring-line">{d.buttonTitle}</div>
      <Port id="next" label="✓ Follows you" tone="yes" />
    </Shell>
  );
}

function GotoNode({ id, data, selected }: NodeProps) {
  const d = data as unknown as NodeDataMap["goto"];
  return (
    <Shell type="goto" id={id} selected={selected}>
      <div className="text-[12.5px] text-muted">Starts automation #{d.automationId || "?"}</div>
    </Shell>
  );
}

export const nodeTypes = {
  trigger: TriggerNode,
  message: MessageNode,
  delay: DelayNode,
  condition: ConditionNode,
  action: ActionNode,
  randomizer: RandomizerNode,
  input: InputNode,
  ai: AINode,
  follow_gate: FollowGateNode,
  goto: GotoNode,
};

export function defaultData(t: NodeType): unknown {
  const id = () => Math.random().toString(36).slice(2, 8);
  switch (t) {
    case "message":
      return { bubbles: [{ id: id(), type: "text", text: "" }], quickReplies: [] } satisfies MessageData;
    case "delay":
      return { amount: 5, unit: "minutes" };
    case "condition":
      return { match: "all", rules: [{ field: "follows", op: "true" }] };
    case "action":
      return { actions: [{ type: "add_tag", value: "" }] };
    case "randomizer":
      return { branches: [{ id: `a${id()}`, label: "A", weight: 50 }, { id: `b${id()}`, label: "B", weight: 50 }] };
    case "input":
      return { question: "What's your email? 📧", fieldKey: "email", validation: "email", retryText: "Hmm, that doesn't look like an email. Try again?" };
    case "ai":
      return { mode: "reply", instructions: "Answer their question using the knowledge base.", useKnowledge: true };
    case "follow_gate":
      return { askText: "Follow the account first, then tap below 👇", buttonTitle: "I followed ✅", notYetText: "I can't see the follow yet 👀 Follow and tap again." };
    case "goto":
      return { automationId: 0 };
    default:
      return {};
  }
}

export type { Flow };
export { Hand };

// Curved connection with a flowing dot (when live) and a delete button at its middle.
function FlowEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, markerEnd }: EdgeProps) {
  const rf = useReactFlow();
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, curvature: 0.42 });
  const { live, editable } = ctxRef.current;
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={24} style={{ strokeWidth: selected ? 2.6 : 2, stroke: selected ? "var(--color-fg)" : "var(--edge-color)" }} />
      {live && (
        <circle r="3.2" fill="var(--color-fg)" opacity="0.9">
          <animateMotion dur="2.4s" repeatCount="indefinite" path={path} />
        </circle>
      )}
      {editable && (
        <EdgeLabelRenderer>
          <button
            onClick={(e) => {
              e.stopPropagation();
              rf.deleteElements({ edges: [{ id }] });
            }}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
            className={cx("nodrag nopan absolute grid size-6 place-items-center rounded-full border border-line-2 bg-panel text-[13px] leading-none text-muted shadow-lg transition hover:border-red-500/50 hover:bg-red-500/15 hover:text-red-300", selected ? "opacity-100" : "opacity-50 hover:opacity-100")}
            title="Remove connection"
          >
            ×
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const edgeTypes = { flow: FlowEdge };
