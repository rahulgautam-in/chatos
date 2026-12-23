import { ArrowDown, ArrowUp, Image as ImageIcon, LayoutTemplate, Link2, Loader2, MousePointerClick, Plus, Sparkles, Trash2, Type, Video, Wand2, X } from "lucide-react";
import { useState } from "react";
import type { ActionItem, Bubble, Button as Btn, ConditionRule, MatchMode, MessageData, NodeDataMap, NodeType, QuickReply, TriggerConfig, TriggerType } from "@shared/flow";
import { LIMITS, TRIGGER_LABELS } from "@shared/flow";
import { api, useApi } from "../../lib/api";
import { uid } from "../../lib/format";
import { Badge, Button, Field, Input, KeywordInput, Modal, Select, Textarea, Toggle, cx, useToast } from "../ui";
import { NODE_META } from "./nodes";
import { MediaPicker, SelectedMedia, TRIGGER_DESC, TRIGGER_ICON } from "../media";

const VARS = [
  ["{{first_name}}", "First name"],
  ["{{username}}", "Username"],
  ["{{name}}", "Full name"],
  ["{{email}}", "Email"],
];

export function Section({ title, children, hint }: { title: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="space-y-3 border-b border-line px-5 py-4 last:border-0">
      <div>
        <div className="text-[12px] font-semibold uppercase tracking-wider text-faint">{title}</div>
        {hint && <p className="mt-1 text-[12px] text-faint">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- Trigger
interface Story {
  id: string;
  media_url?: string;
  thumbnail_url?: string;
  media_type?: string;
  timestamp?: string;
}

const PICKABLE: TriggerType[] = ["comment", "dm_keyword", "story_reply", "story_mention", "live_comment", "welcome", "default", "ref_url", "ice_breaker", "none"];
const DAYS = ["S", "M", "T", "W", "T", "F", "S"];

export interface TriggerPanelProps {
  type: TriggerType;
  cfg: TriggerConfig;
  onType: (t: TriggerType) => void;
  onCfg: (c: TriggerConfig) => void;
  runOnce: boolean;
  onRunOnce: (v: boolean) => void;
  priority: number;
  onPriority: (v: number) => void;
  live: boolean;
}

export function TriggerPanel({ type, cfg, onType, onCfg, runOnce, onRunOnce, priority, onPriority, live }: TriggerPanelProps) {
  const set = (p: Partial<TriggerConfig>) => onCfg({ ...cfg, ...p });
  const [picker, setPicker] = useState<"posts" | "stories" | null>(null);
  const [choosing, setChoosing] = useState(false);
  const keywordTrigger = type === "comment" || type === "live_comment" || type === "dm_keyword" || type === "story_reply";
  const sched = cfg.schedule ?? { enabled: false, days: [1, 2, 3, 4, 5, 6, 0], start: "09:00", end: "21:00", tz: "Asia/Kolkata" };
  return (
    <>
      <Section title="Trigger" hint={live ? "Changes here go live when you press Publish." : undefined}>
        <button onClick={() => setChoosing(!choosing)} className="flex w-full items-center gap-3 rounded-2xl border border-line-2 bg-panel-2 p-3 text-left transition hover:border-fg/30">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl brand-gradient [&>svg]:size-5">{TRIGGER_ICON[type]}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold">{TRIGGER_LABELS[type]}</span>
            <span className="block truncate text-[12px] text-muted">{TRIGGER_DESC[type]}</span>
          </span>
          <span className="text-[12px] text-muted">{choosing ? "Close" : "Change"}</span>
        </button>
        {choosing && (
          <div className="grid grid-cols-2 gap-1.5 animate-in">
            {PICKABLE.map((t) => (
              <button
                key={t}
                onClick={() => {
                  onType(t);
                  setChoosing(false);
                }}
                className={cx("flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-[12.5px] transition", t === type ? "border-fg/50 bg-fg/[0.06] text-fg" : "border-line text-muted hover:border-line-2 hover:text-fg")}
              >
                <span className="[&>svg]:size-4">{TRIGGER_ICON[t]}</span>
                <span className="truncate">{TRIGGER_LABELS[t]}</span>
              </button>
            ))}
          </div>
        )}
      </Section>

      {type === "comment" && (
        <Section title="Which posts & reels" hint="Specific posts win over 'any post' automations with the same keyword.">
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ["any", "Any post"],
                ["specific", "Specific"],
                ["next", "Next post"],
              ] as const
            ).map(([v, l]) => (
              <button
                key={v}
                onClick={() => {
                  set({ postScope: v });
                  if (v === "specific" && !(cfg.mediaIds ?? []).length) setPicker("posts");
                }}
                className={cx("h-9 rounded-xl border text-[13px] font-medium", (cfg.postScope ?? "any") === v ? "border-fg/50 bg-fg/[0.07] text-fg" : "border-line text-muted hover:text-fg")}
              >
                {l}
              </button>
            ))}
          </div>
          {cfg.postScope === "specific" && (
            <div className="space-y-2.5 rounded-2xl border border-line bg-panel-2/60 p-3">
              <SelectedMedia ids={cfg.mediaIds ?? []} onRemove={(id) => set({ mediaIds: (cfg.mediaIds ?? []).filter((x) => x !== id) })} />
              <Button size="sm" variant={cfg.mediaIds?.length ? "outline" : "primary"} className="w-full" icon={<ImageIcon className="size-3.5" />} onClick={() => setPicker("posts")}>
                {cfg.mediaIds?.length ? `${cfg.mediaIds.length} selected · add or change` : "Pick the reel or post"}
              </Button>
            </div>
          )}
          {cfg.postScope === "next" && (
            <>
              <p className="text-[12px] text-muted">Binds to the first post or reel you publish after this automation goes live.</p>
              {(cfg.mediaIds?.length ?? 0) > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11.5px] text-faint">Bound to:</div>
                  <SelectedMedia ids={cfg.mediaIds ?? []} />
                </div>
              )}
            </>
          )}
        </Section>
      )}

      {type === "story_reply" && (
        <Section title="Which stories">
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ["any", "Any story"],
                ["specific", "Specific story"],
              ] as const
            ).map(([v, l]) => (
              <button key={v} onClick={() => set({ storyScope: v })} className={cx("h-9 rounded-xl border text-[13px] font-medium", (cfg.storyScope ?? "any") === v ? "border-fg/50 bg-fg/[0.07] text-fg" : "border-line text-muted")}>
                {l}
              </button>
            ))}
          </div>
          {cfg.storyScope === "specific" && (
            <Button size="sm" variant="outline" className="w-full" onClick={() => setPicker("stories")}>
              {cfg.storyIds?.length ? `${cfg.storyIds.length} story(s) selected` : "Choose from active stories"}
            </Button>
          )}
        </Section>
      )}

      {keywordTrigger && (
        <Section title="Keywords" hint="Whole words, any capitalisation. GUIDE matches 'guide!!' but not 'guides'.">
          <Select value={cfg.matchMode ?? "contains"} onChange={(e) => set({ matchMode: e.target.value as MatchMode })}>
            <option value="contains">Message contains a keyword</option>
            <option value="exact">Message is exactly a keyword</option>
            <option value="any">Any {type === "dm_keyword" ? "message" : type === "story_reply" ? "reply" : "comment"}</option>
            <option value="ai_intent">🤖 AI understands the intent</option>
          </Select>
          {(cfg.matchMode === "contains" || cfg.matchMode === "exact" || !cfg.matchMode) && <KeywordInput value={cfg.keywords ?? []} onChange={(k) => set({ keywords: k })} placeholder="e.g. LINK, guide, price" />}
          {cfg.matchMode === "ai_intent" && <IntentField value={cfg.intent ?? ""} onChange={(v) => set({ intent: v })} />}
          <Field label="Exclude if it contains" hint="optional">
            <KeywordInput value={cfg.excludeKeywords ?? []} onChange={(k) => set({ excludeKeywords: k })} placeholder="e.g. scam, spam" />
          </Field>
        </Section>
      )}

      {(type === "comment" || type === "live_comment") && (
        <Section title="Public reply under the comment" hint="One is picked at random each time so it looks natural.">
          <Toggle checked={cfg.replyToComment !== false} onChange={(v) => set({ replyToComment: v })} label="Reply publicly" />
          {cfg.replyToComment !== false && <ListEditor value={cfg.publicReplies ?? []} onChange={(v) => set({ publicReplies: v })} placeholder="Sent you a DM 📩" max={10} />}
          <Toggle checked={Boolean(cfg.hideComment)} onChange={(v) => set({ hideComment: v })} label="Hide the comment after replying" />
        </Section>
      )}

      {type === "ref_url" && (
        <Section title="Ref link" hint="Put this link in your bio, stories or ads.">
          <Input value={cfg.ref ?? ""} onChange={(e) => set({ ref: e.target.value.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60) })} placeholder="start" />
          {cfg.ref && <code className="block break-all rounded-lg bg-panel-3 px-3 py-2 text-[12px] text-fg/85">https://ig.me/m/YOUR_USERNAME?ref={cfg.ref}</code>}
        </Section>
      )}

      {type === "ice_breaker" && <Section title="Conversation starter" hint="Add this automation as a starter in Settings → Conversation starters." children={null} />}
      {type === "welcome" && <Section title="First message" hint="Runs once, the very first time someone DMs you (and no keyword matched)." children={null} />}
      {type === "default" && <Section title="Default reply" hint="Runs when no other automation matches. At most once every 12 hours per person." children={null} />}

      <Section title="Rules" hint="Fine-tune who gets this automation and when.">
        <Toggle checked={runOnce} onChange={onRunOnce} label="Run once per person" />
        {!runOnce && (
          <Field label="Cooldown per person" hint="hours, 0 = none">
            <Input type="number" min={0} max={720} value={cfg.cooldownHours ?? 0} onChange={(e) => set({ cooldownHours: Math.max(0, Math.min(720, Number(e.target.value) || 0)) })} className="h-9" />
          </Field>
        )}
        <Toggle checked={Boolean(cfg.followersOnly)} onChange={(v) => set({ followersOnly: v })} label="Only people who follow me" />
        <Field label="Skip people tagged" hint="optional">
          <KeywordInput value={cfg.excludeTags ?? []} onChange={(k) => set({ excludeTags: k })} placeholder="e.g. customer, no-bot" />
        </Field>
        <div className="space-y-2 rounded-xl border border-line bg-panel-2/60 p-3">
          <Toggle checked={sched.enabled} onChange={(v) => set({ schedule: { ...sched, enabled: v } })} label="Active hours only" />
          {sched.enabled && (
            <>
              <div className="flex gap-1">
                {DAYS.map((d, i) => {
                  const on = sched.days.includes(i);
                  return (
                    <button key={i} onClick={() => set({ schedule: { ...sched, days: on ? sched.days.filter((x) => x !== i) : [...sched.days, i] } })} className={cx("size-8 rounded-lg text-[12px] font-semibold", on ? "brand-gradient" : "bg-panel-3 text-muted")}>
                      {d}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-2 text-[12.5px] text-muted">
                <Input type="time" value={sched.start} onChange={(e) => set({ schedule: { ...sched, start: e.target.value } })} className="h-9" />
                to
                <Input type="time" value={sched.end} onChange={(e) => set({ schedule: { ...sched, end: e.target.value } })} className="h-9" />
              </div>
              <p className="text-[11.5px] text-faint">India time (IST). Outside these hours the next automation or the AI agent handles the message.</p>
            </>
          )}
        </div>
        <Field label="Stop automatically on" hint="optional">
          <Input
            type="date"
            value={cfg.activeUntil ? new Date(cfg.activeUntil).toISOString().slice(0, 10) : ""}
            onChange={(e) => set({ activeUntil: e.target.value ? Date.parse(`${e.target.value}T23:59:59+05:30`) : null })}
            className="h-9"
          />
        </Field>
        <Field label="Priority" hint="higher wins when two automations match">
          <Select value={String(priority)} onChange={(e) => onPriority(Number(e.target.value))}>
            <option value="10">High</option>
            <option value="0">Normal</option>
            <option value="-10">Low</option>
          </Select>
        </Field>
      </Section>

      {picker === "posts" && <MediaPicker selected={cfg.mediaIds ?? []} onClose={() => setPicker(null)} onSave={(ids) => set({ mediaIds: ids })} />}
      {picker === "stories" && <StoryPicker selected={cfg.storyIds ?? []} onClose={() => setPicker(null)} onSave={(ids) => set({ storyIds: ids })} />}
    </>
  );
}

function IntentField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [test, setTest] = useState("");
  const [res, setRes] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-2">
      <Textarea value={value} onChange={(e) => onChange(e.target.value)} placeholder="e.g. asking about price, cost or how to buy" className="min-h-[70px]" maxLength={500} />
      <div className="flex gap-2">
        <Input value={test} onChange={(e) => setTest(e.target.value)} placeholder="Try a message…" className="h-9 text-[13px]" />
        <Button
          size="sm"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              setRes((await api<{ match: boolean }>("/ai/classify-test", { body: { text: test, intent: value } })).match);
            } finally {
              setBusy(false);
            }
          }}
        >
          Test
        </Button>
      </div>
      {res !== null && <Badge color={res ? "green" : "gray"}>{res ? "✓ Would trigger" : "✕ Would not trigger"}</Badge>}
    </div>
  );
}

function StoryPicker({ selected, onClose, onSave }: { selected: string[]; onClose: () => void; onSave: (ids: string[]) => void }) {
  const r = useApi<{ stories?: Story[]; error?: string }>("/instagram/stories");
  const [sel, setSel] = useState(new Set(selected));
  const items = r.data?.stories ?? [];
  return (
    <Modal
      open
      onClose={onClose}
      wide
      title="Choose stories"
      subtitle="Only stories that are live right now can be picked."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              onSave([...sel]);
              onClose();
            }}
          >
            Use {sel.size} selected
          </Button>
        </>
      }
    >
      {r.loading && <Loader2 className="mx-auto size-6 animate-spin text-muted" />}
      {r.data?.error && <p className="text-sm text-red-300">{r.data.error}</p>}
      {!r.loading && !items.length && <p className="py-8 text-center text-sm text-muted">No active stories right now.</p>}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {items.map((m) => {
          const on = sel.has(m.id);
          return (
            <button
              key={m.id}
              onClick={() => {
                const n = new Set(sel);
                if (on) n.delete(m.id);
                else n.add(m.id);
                setSel(n);
              }}
              className={cx("relative aspect-[9/16] overflow-hidden rounded-xl bg-panel-3", on ? "ring-2 ring-fg" : "ring-1 ring-line")}
            >
              {(m.thumbnail_url || m.media_url) && <img src={m.thumbnail_url ?? m.media_url} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />}
              {on && <span className="absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-white text-[11px] text-black">✓</span>}
            </button>
          );
        })}
      </div>
    </Modal>
  );
}


function ListEditor({ value, onChange, placeholder, max }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; max: number }) {
  return (
    <div className="space-y-2">
      {value.map((v, i) => (
        <div key={i} className="flex gap-2">
          <Input value={v} onChange={(e) => onChange(value.map((x, j) => (j === i ? e.target.value : x)))} placeholder={placeholder} className="h-9 text-[13px]" maxLength={300} />
          <Button size="sm" variant="ghost" onClick={() => onChange(value.filter((_, j) => j !== i))}>
            <X className="size-3.5" />
          </Button>
        </div>
      ))}
      {value.length < max && (
        <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => onChange([...value, ""])}>
          Add variation
        </Button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Node editors

export function NodeEditor({ type, data, onChange, automations }: { type: NodeType; data: unknown; onChange: (d: unknown) => void; automations: { id: number; name: string }[] }) {
  switch (type) {
    case "message":
      return <MessageEditor d={data as MessageData} on={onChange} />;
    case "delay":
      return <DelayEditor d={data as NodeDataMap["delay"]} on={onChange} />;
    case "condition":
      return <ConditionEditor d={data as NodeDataMap["condition"]} on={onChange} />;
    case "action":
      return <ActionEditor d={data as NodeDataMap["action"]} on={onChange} automations={automations} />;
    case "randomizer":
      return <RandomizerEditor d={data as NodeDataMap["randomizer"]} on={onChange} />;
    case "input":
      return <InputEditor d={data as NodeDataMap["input"]} on={onChange} />;
    case "ai":
      return <AIEditor d={data as NodeDataMap["ai"]} on={onChange} />;
    case "follow_gate":
      return <FollowGateEditor d={data as NodeDataMap["follow_gate"]} on={onChange} />;
    case "goto":
      return (
        <Section title="Automation to start">
          <Select value={(data as NodeDataMap["goto"]).automationId} onChange={(e) => onChange({ automationId: Number(e.target.value) })}>
            <option value={0}>Choose…</option>
            {automations.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        </Section>
      );
    default:
      return null;
  }
}

function TextWithVars({ value, onChange, max = LIMITS.textLength, placeholder }: { value: string; onChange: (v: string) => void; max?: number; placeholder?: string }) {
  const [ai, setAi] = useState(false);
  return (
    <div>
      <Textarea value={value} onChange={(e) => onChange(e.target.value)} maxLength={max} placeholder={placeholder ?? "Write your message…"} className="min-h-[96px] text-[13.5px]" />
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        {VARS.map(([v, l]) => (
          <button key={v} type="button" onClick={() => onChange(`${value}${value && !value.endsWith(" ") ? " " : ""}${v}`)} className="rounded-md bg-fg/5 px-1.5 py-0.5 text-[11px] text-muted hover:bg-fg/10 hover:text-fg">
            + {l}
          </button>
        ))}
        <button type="button" onClick={() => setAi(true)} className="rounded-md bg-zinc-400/10 px-1.5 py-0.5 text-[11px] text-fg hover:bg-zinc-400/20">
          <Wand2 className="mr-0.5 inline size-3" /> Write with AI
        </button>
        <span className={cx("ml-auto text-[11px] tabular-nums", value.length > max * 0.9 ? "text-fg/85" : "text-faint")}>
          {value.length}/{max}
        </span>
      </div>
      {ai && <AIWriter onPick={(t) => onChange(t)} onClose={() => setAi(false)} />}
    </div>
  );
}

function AIWriter({ onPick, onClose }: { onPick: (t: string) => void; onClose: () => void }) {
  const [brief, setBrief] = useState("");
  const [tone, setTone] = useState("friendly");
  const [opts, setOpts] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <Modal open onClose={onClose} title="Write with AI" subtitle="Describe what this DM should say">
      <div className="space-y-3">
        <Textarea value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="e.g. Thank them for commenting and send my free Notion template, ask them to follow for more" />
        <div className="flex gap-2">
          <Select value={tone} onChange={(e) => setTone(e.target.value)} className="flex-1">
            {["friendly", "hype & energetic", "professional", "playful", "short & direct", "casual"].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </Select>
          <Button
            variant="primary"
            loading={busy}
            icon={<Sparkles className="size-4" />}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await api<{ options: string[] }>("/ai/write", { body: { brief, tone } });
                setOpts(r.options);
                if (!r.options.length) toast("No result. Check the AI key in AI Studio.", "info");
              } catch (e) {
                toast((e as Error).message, "error");
              } finally {
                setBusy(false);
              }
            }}
          >
            Generate
          </Button>
        </div>
        {opts.map((o, i) => (
          <button
            key={i}
            onClick={() => {
              onPick(o);
              onClose();
            }}
            className="block w-full whitespace-pre-wrap rounded-xl border border-line bg-panel-2 p-3 text-left text-[13px] hover:border-zinc-400/40"
          >
            {o}
          </button>
        ))}
      </div>
    </Modal>
  );
}

function ButtonsEditor({ value, onChange }: { value: Btn[]; onChange: (b: Btn[]) => void }) {
  return (
    <div className="space-y-2">
      {value.map((b, i) => (
        <div key={b.id} className="space-y-2 rounded-xl border border-line bg-panel-2 p-2.5">
          <div className="flex gap-2">
            <Input value={b.title} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, title: e.target.value.slice(0, LIMITS.buttonTitle) } : x)))} placeholder="Button title" className="h-9 text-[13px]" />
            <button onClick={() => onChange(value.filter((_, j) => j !== i))} className="px-1 text-faint hover:text-red-400">
              <Trash2 className="size-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button onClick={() => onChange(value.map((x, j) => (j === i ? { ...x, type: "url", url: x.url ?? "https://" } : x)))} className={cx("h-8 rounded-lg text-[12px]", b.type === "url" ? "bg-zinc-400/15 text-fg" : "text-muted hover:bg-fg/5")}>
              <Link2 className="mr-1 inline size-3" /> Open link
            </button>
            <button onClick={() => onChange(value.map((x, j) => (j === i ? { ...x, type: "postback" } : x)))} className={cx("h-8 rounded-lg text-[12px]", b.type === "postback" ? "bg-zinc-400/15 text-fg" : "text-muted hover:bg-fg/5")}>
              <MousePointerClick className="mr-1 inline size-3" /> Next step
            </button>
          </div>
          {b.type === "url" && <Input value={b.url ?? ""} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} placeholder="https://…" className="h-9 text-[13px]" />}
          {b.type === "postback" && <p className="text-[11.5px] text-faint">Connect this button's dot on the canvas to the step it should start.</p>}
        </div>
      ))}
      {value.length < LIMITS.buttonsPerMessage && (
        <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => onChange([...value, { id: uid("btn"), title: "", type: "url", url: "https://" }])}>
          Add button
        </Button>
      )}
    </div>
  );
}

function MessageEditor({ d, on }: { d: MessageData; on: (d: MessageData) => void }) {
  const bubbles = d.bubbles ?? [];
  const setB = (i: number, b: Bubble) => on({ ...d, bubbles: bubbles.map((x, j) => (j === i ? b : x)) });
  const move = (i: number, dir: -1 | 1) => {
    const n = [...bubbles];
    const [x] = n.splice(i, 1);
    n.splice(i + dir, 0, x);
    on({ ...d, bubbles: n });
  };
  const qrs = d.quickReplies ?? [];
  return (
    <>
      <Section title="Message" hint="Each block is sent as its own DM bubble. Buttons and quick replies show in the Instagram app (not on desktop).">
        {bubbles.map((b, i) => (
          <div key={b.id} className="rounded-2xl border border-line bg-panel-2/60 p-3">
            <div className="mb-2 flex items-center gap-1 text-[11.5px] font-medium uppercase tracking-wider text-faint">
              {b.type}
              <span className="ml-auto flex gap-0.5">
                {i > 0 && (
                  <button onClick={() => move(i, -1)} className="rounded p-1 hover:bg-fg/5">
                    <ArrowUp className="size-3.5" />
                  </button>
                )}
                {i < bubbles.length - 1 && (
                  <button onClick={() => move(i, 1)} className="rounded p-1 hover:bg-fg/5">
                    <ArrowDown className="size-3.5" />
                  </button>
                )}
                {bubbles.length > 1 && (
                  <button onClick={() => on({ ...d, bubbles: bubbles.filter((_, j) => j !== i) })} className="rounded p-1 hover:bg-fg/5 hover:text-red-400">
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </span>
            </div>
            {b.type === "text" && (
              <div className="space-y-2">
                <TextWithVars value={b.text} onChange={(t) => setB(i, { ...b, text: t })} max={b.buttons?.length ? 640 : 1000} />
                <ButtonsEditor value={b.buttons ?? []} onChange={(btns) => setB(i, { ...b, buttons: btns })} />
              </div>
            )}
            {(b.type === "image" || b.type === "video") && <Input value={b.url} onChange={(e) => setB(i, { ...b, url: e.target.value })} placeholder={`https://… public ${b.type} URL`} />}
            {b.type === "card" && (
              <div className="space-y-2">
                <Input value={b.title} onChange={(e) => setB(i, { ...b, title: e.target.value.slice(0, 80) })} placeholder="Title" />
                <Input value={b.subtitle ?? ""} onChange={(e) => setB(i, { ...b, subtitle: e.target.value.slice(0, 80) })} placeholder="Subtitle (optional)" />
                <Input value={b.image ?? ""} onChange={(e) => setB(i, { ...b, image: e.target.value })} placeholder="Image URL (https://)" />
                <Input value={b.url ?? ""} onChange={(e) => setB(i, { ...b, url: e.target.value })} placeholder="Link when tapped (optional)" />
                <ButtonsEditor value={b.buttons ?? []} onChange={(btns) => setB(i, { ...b, buttons: btns })} />
              </div>
            )}
          </div>
        ))}
        <div className="grid grid-cols-4 gap-1.5">
          {(
            [
              ["text", <Type key="t" />, "Text"],
              ["image", <ImageIcon key="i" />, "Image"],
              ["video", <Video key="v" />, "Video"],
              ["card", <LayoutTemplate key="c" />, "Card"],
            ] as const
          ).map(([t, icon, l]) => (
            <button
              key={t}
              onClick={() => {
                const id = uid("b");
                const nb: Bubble = t === "text" ? { id, type: "text", text: "" } : t === "card" ? { id, type: "card", title: "" } : { id, type: t, url: "" };
                on({ ...d, bubbles: [...bubbles, nb] });
              }}
              className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-line-2 py-2 text-[11.5px] text-muted hover:border-zinc-400/40 hover:text-fg [&>svg]:size-4"
            >
              {icon}
              {l}
            </button>
          ))}
        </div>
      </Section>
      <Section title="Quick replies" hint="Tappable chips under the last bubble. Each one can lead to a different step.">
        {qrs.map((q, i) => (
          <div key={q.id} className="flex gap-2">
            <Input value={q.title} onChange={(e) => on({ ...d, quickReplies: qrs.map((x, j) => (j === i ? { ...x, title: e.target.value.slice(0, LIMITS.quickReplyTitle) } : x)) })} placeholder="Reply text" className="h-9 text-[13px]" />
            <button onClick={() => on({ ...d, quickReplies: qrs.filter((_, j) => j !== i) })} className="px-1 text-faint hover:text-red-400">
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}
        {qrs.length < LIMITS.quickReplies && (
          <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => on({ ...d, quickReplies: [...qrs, { id: uid("q"), title: "" } as QuickReply] })}>
            Add quick reply
          </Button>
        )}
      </Section>
      <Section title="Behaviour">
        <Toggle checked={d.typing !== false} onChange={(v) => on({ ...d, typing: v })} label="Show typing dots first" />
        <Toggle checked={Boolean(d.waitForReply)} onChange={(v) => on({ ...d, waitForReply: v })} label="Wait for any reply before continuing" />
      </Section>
    </>
  );
}

function DelayEditor({ d, on }: { d: NodeDataMap["delay"]; on: (d: NodeDataMap["delay"]) => void }) {
  return (
    <Section title="Wait" hint="Messages after a delay still need the person inside Instagram's 24-hour window.">
      <div className="flex gap-2">
        <Input type="number" min={1} max={10000} value={d.amount} onChange={(e) => on({ ...d, amount: Math.max(1, Number(e.target.value) || 1) })} className="w-24" />
        <Select value={d.unit} onChange={(e) => on({ ...d, unit: e.target.value as NodeDataMap["delay"]["unit"] })} className="flex-1">
          {["seconds", "minutes", "hours", "days"].map((u) => (
            <option key={u}>{u}</option>
          ))}
        </Select>
      </div>
    </Section>
  );
}

const FIELDS: { v: ConditionRule["field"]; l: string; ops: ConditionRule["op"][]; needs?: "value" | "key" }[] = [
  { v: "tag", l: "Has tag", ops: ["has", "not_has"], needs: "value" },
  { v: "follows", l: "Follows you", ops: ["true", "false"] },
  { v: "email", l: "Email", ops: ["set", "unset"] },
  { v: "phone", l: "Phone", ops: ["set", "unset"] },
  { v: "custom_field", l: "Custom field", ops: ["eq", "neq", "contains", "set", "unset", "gt", "lt"], needs: "key" },
  { v: "last_text", l: "Last message", ops: ["contains", "eq", "neq"], needs: "value" },
  { v: "message_count", l: "Messages sent", ops: ["gt", "lt"], needs: "value" },
  { v: "source", l: "Came from", ops: ["eq", "neq"], needs: "value" },
  { v: "verified", l: "Verified account", ops: ["true", "false"] },
];
const OP_LABEL: Record<string, string> = { has: "has", not_has: "doesn't have", true: "is true", false: "is false", set: "is set", unset: "is empty", eq: "equals", neq: "doesn't equal", contains: "contains", gt: "greater than", lt: "less than" };

function ConditionEditor({ d, on }: { d: NodeDataMap["condition"]; on: (d: NodeDataMap["condition"]) => void }) {
  const rules = d.rules ?? [];
  const setR = (i: number, r: ConditionRule) => on({ ...d, rules: rules.map((x, j) => (j === i ? r : x)) });
  return (
    <Section title="Conditions">
      <Select value={d.match} onChange={(e) => on({ ...d, match: e.target.value as "all" | "any" })}>
        <option value="all">All rules must match</option>
        <option value="any">Any rule can match</option>
      </Select>
      {rules.map((r, i) => {
        const meta = FIELDS.find((f) => f.v === r.field) ?? FIELDS[0];
        const needsValue = meta.needs === "value" || (meta.needs === "key" && !["set", "unset"].includes(r.op));
        return (
          <div key={i} className="space-y-2 rounded-xl border border-line bg-panel-2 p-2.5">
            <div className="flex gap-2">
              <Select value={r.field} onChange={(e) => setR(i, { field: e.target.value as ConditionRule["field"], op: FIELDS.find((f) => f.v === e.target.value)!.ops[0] })} className="flex-1">
                {FIELDS.map((f) => (
                  <option key={f.v} value={f.v}>
                    {f.l}
                  </option>
                ))}
              </Select>
              <button onClick={() => on({ ...d, rules: rules.filter((_, j) => j !== i) })} className="px-1 text-faint hover:text-red-400">
                <Trash2 className="size-4" />
              </button>
            </div>
            {meta.needs === "key" && <Input value={r.key ?? ""} onChange={(e) => setR(i, { ...r, key: e.target.value })} placeholder="field key, e.g. city" className="h-9 text-[13px]" />}
            <Select value={r.op} onChange={(e) => setR(i, { ...r, op: e.target.value as ConditionRule["op"] })}>
              {meta.ops.map((o) => (
                <option key={o} value={o}>
                  {OP_LABEL[o]}
                </option>
              ))}
            </Select>
            {needsValue && <Input value={r.value ?? ""} onChange={(e) => setR(i, { ...r, value: e.target.value })} placeholder={r.field === "source" ? "comment, dm, story_reply…" : "value"} className="h-9 text-[13px]" />}
          </div>
        );
      })}
      <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => on({ ...d, rules: [...rules, { field: "tag", op: "has", value: "" }] })}>
        Add rule
      </Button>
    </Section>
  );
}

const ACTIONS: { v: ActionItem["type"]; l: string }[] = [
  { v: "add_tag", l: "Add tag" },
  { v: "remove_tag", l: "Remove tag" },
  { v: "set_field", l: "Set custom field" },
  { v: "clear_field", l: "Clear custom field" },
  { v: "notify_team", l: "Notify team" },
  { v: "pause_automations", l: "Pause automations (live chat)" },
  { v: "enable_ai", l: "Turn AI on for contact" },
  { v: "disable_ai", l: "Turn AI off for contact" },
  { v: "mark_done", l: "Mark conversation done" },
  { v: "subscribe", l: "Subscribe" },
  { v: "unsubscribe", l: "Unsubscribe" },
  { v: "start_automation", l: "Start another automation" },
  { v: "webhook", l: "Send to webhook (Zapier/Make/n8n)" },
];

function ActionEditor({ d, on, automations }: { d: NodeDataMap["action"]; on: (d: NodeDataMap["action"]) => void; automations: { id: number; name: string }[] }) {
  const list = d.actions ?? [];
  const setA = (i: number, a: ActionItem) => on({ actions: list.map((x, j) => (j === i ? a : x)) });
  const blank = (t: ActionItem["type"]): ActionItem =>
    t === "add_tag" || t === "remove_tag"
      ? { type: t, value: "" }
      : t === "set_field"
        ? { type: t, key: "", value: "" }
        : t === "clear_field"
          ? { type: t, key: "" }
          : t === "notify_team"
            ? { type: t, text: "" }
            : t === "pause_automations"
              ? { type: t, hours: 24 }
              : t === "start_automation"
                ? { type: t, automationId: 0 }
                : t === "webhook"
                  ? { type: t, url: "https://" }
                  : t === "assign"
                    ? { type: t, userId: null }
                    : ({ type: t } as ActionItem);
  return (
    <Section title="Actions" hint="Run in order, instantly.">
      {list.map((a, i) => (
        <div key={i} className="space-y-2 rounded-xl border border-line bg-panel-2 p-2.5">
          <div className="flex gap-2">
            <Select value={a.type} onChange={(e) => setA(i, blank(e.target.value as ActionItem["type"]))} className="flex-1">
              {ACTIONS.map((x) => (
                <option key={x.v} value={x.v}>
                  {x.l}
                </option>
              ))}
            </Select>
            <button onClick={() => on({ actions: list.filter((_, j) => j !== i) })} className="px-1 text-faint hover:text-red-400">
              <Trash2 className="size-4" />
            </button>
          </div>
          {(a.type === "add_tag" || a.type === "remove_tag") && <Input value={a.value} onChange={(e) => setA(i, { ...a, value: e.target.value })} placeholder="tag name" className="h-9 text-[13px]" />}
          {a.type === "set_field" && (
            <div className="grid grid-cols-2 gap-2">
              <Input value={a.key} onChange={(e) => setA(i, { ...a, key: e.target.value })} placeholder="field key" className="h-9 text-[13px]" />
              <Input value={a.value} onChange={(e) => setA(i, { ...a, value: e.target.value })} placeholder="value" className="h-9 text-[13px]" />
            </div>
          )}
          {a.type === "clear_field" && <Input value={a.key} onChange={(e) => setA(i, { ...a, key: e.target.value })} placeholder="field key" className="h-9 text-[13px]" />}
          {a.type === "notify_team" && <Input value={a.text} onChange={(e) => setA(i, { ...a, text: e.target.value })} placeholder="Notification text" className="h-9 text-[13px]" />}
          {a.type === "pause_automations" && <Input type="number" value={a.hours} onChange={(e) => setA(i, { ...a, hours: Number(e.target.value) || 1 })} className="h-9 text-[13px]" />}
          {a.type === "start_automation" && (
            <Select value={a.automationId} onChange={(e) => setA(i, { ...a, automationId: Number(e.target.value) })}>
              <option value={0}>Choose…</option>
              {automations.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          )}
          {a.type === "webhook" && <Input value={a.url} onChange={(e) => setA(i, { ...a, url: e.target.value })} placeholder="https://hooks.zapier.com/…" className="h-9 text-[13px]" />}
        </div>
      ))}
      <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => on({ actions: [...list, { type: "add_tag", value: "" }] })}>
        Add action
      </Button>
    </Section>
  );
}

function RandomizerEditor({ d, on }: { d: NodeDataMap["randomizer"]; on: (d: NodeDataMap["randomizer"]) => void }) {
  const br = d.branches ?? [];
  return (
    <Section title="Split" hint="Each person is sent down one path at random, by weight.">
      {br.map((b, i) => (
        <div key={b.id} className="flex items-center gap-2">
          <Input value={b.label} onChange={(e) => on({ branches: br.map((x, j) => (j === i ? { ...x, label: e.target.value.slice(0, 20) } : x)) })} className="h-9 flex-1 text-[13px]" />
          <Input type="number" min={0} max={100} value={b.weight} onChange={(e) => on({ branches: br.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) || 0 } : x)) })} className="h-9 w-20 text-[13px]" />
          {br.length > 2 && (
            <button onClick={() => on({ branches: br.filter((_, j) => j !== i) })} className="px-1 text-faint hover:text-red-400">
              <Trash2 className="size-4" />
            </button>
          )}
        </div>
      ))}
      {br.length < 6 && (
        <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => on({ branches: [...br, { id: uid("r"), label: String.fromCharCode(65 + br.length), weight: 50 }] })}>
          Add path
        </Button>
      )}
    </Section>
  );
}

function InputEditor({ d, on }: { d: NodeDataMap["input"]; on: (d: NodeDataMap["input"]) => void }) {
  const fields = useApi<{ fields: { key: string; name: string }[] }>("/settings/fields");
  return (
    <>
      <Section title="Question">
        <TextWithVars value={d.question} onChange={(t) => on({ ...d, question: t })} />
      </Section>
      <Section title="Save the answer">
        <Field label="Answer type">
          <Select value={d.validation} onChange={(e) => on({ ...d, validation: e.target.value as NodeDataMap["input"]["validation"] })}>
            <option value="text">Any text</option>
            <option value="email">Email</option>
            <option value="phone">Phone number</option>
            <option value="number">Number</option>
            <option value="url">Website / link</option>
          </Select>
        </Field>
        <Field label="Save to field">
          <Select value={d.fieldKey} onChange={(e) => on({ ...d, fieldKey: e.target.value })}>
            <option value="email">Email (built-in)</option>
            <option value="phone">Phone (built-in)</option>
            {fields.data?.fields.map((f) => (
              <option key={f.key} value={f.key}>
                {f.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="If the answer is invalid">
          <Input value={d.retryText ?? ""} onChange={(e) => on({ ...d, retryText: e.target.value })} />
        </Field>
        <Field label="Stop waiting after" hint="hours">
          <Input type="number" min={1} max={168} value={d.timeoutHours ?? 24} onChange={(e) => on({ ...d, timeoutHours: Number(e.target.value) || 24 })} />
        </Field>
      </Section>
    </>
  );
}

function AIEditor({ d, on }: { d: NodeDataMap["ai"]; on: (d: NodeDataMap["ai"]) => void }) {
  const cats = d.categories ?? [];
  return (
    <>
      <Section title="AI mode">
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              ["reply", "Reply"],
              ["classify", "Classify"],
              ["extract", "Extract"],
            ] as const
          ).map(([v, l]) => (
            <button key={v} onClick={() => on({ ...d, mode: v, categories: v === "classify" && !cats.length ? [{ id: uid("c"), label: "Interested" }] : d.categories })} className={cx("h-9 rounded-xl border text-[13px] font-medium", d.mode === v ? "border-zinc-400/50 bg-zinc-400/10 text-fg" : "border-line text-muted")}>
              {l}
            </button>
          ))}
        </div>
        <p className="text-[12px] text-faint">
          {d.mode === "reply" && "The AI writes and sends a reply using your persona and knowledge base (AI Studio)."}
          {d.mode === "classify" && "The AI reads their last message and picks a path. Connect each category to a step."}
          {d.mode === "extract" && "The AI pulls a value (like a city or budget) from their last message into a field."}
        </p>
      </Section>
      <Section title={d.mode === "extract" ? "What to extract" : "Instructions"}>
        <Textarea value={d.instructions} onChange={(e) => on({ ...d, instructions: e.target.value })} maxLength={3000} placeholder={d.mode === "extract" ? "Their city" : "e.g. Answer questions about the course, keep it short, then share the link."} className="min-h-[110px]" />
        {d.mode === "extract" && <Input value={d.fieldKey ?? ""} onChange={(e) => on({ ...d, fieldKey: e.target.value })} placeholder="save to field key, e.g. city" />}
      </Section>
      {d.mode === "classify" && (
        <Section title="Categories">
          {cats.map((c, i) => (
            <div key={c.id} className="flex gap-2">
              <Input value={c.label} onChange={(e) => on({ ...d, categories: cats.map((x, j) => (j === i ? { ...x, label: e.target.value.slice(0, 120) } : x)) })} className="h-9 text-[13px]" placeholder="e.g. Wants pricing" />
              <button onClick={() => on({ ...d, categories: cats.filter((_, j) => j !== i) })} className="px-1 text-faint hover:text-red-400">
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          {cats.length < 8 && (
            <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => on({ ...d, categories: [...cats, { id: uid("c"), label: "" }] })}>
              Add category
            </Button>
          )}
        </Section>
      )}
    </>
  );
}

function FollowGateEditor({ d, on }: { d: NodeDataMap["follow_gate"]; on: (d: NodeDataMap["follow_gate"]) => void }) {
  return (
    <Section title="Follow gate" hint="Checks if they follow you. If not, asks them to follow and tap the button, then checks again.">
      <Field label="Ask to follow">
        <Textarea value={d.askText} onChange={(e) => on({ ...d, askText: e.target.value })} />
      </Field>
      <Field label="Button" hint="max 20 characters">
        <Input value={d.buttonTitle} onChange={(e) => on({ ...d, buttonTitle: e.target.value.slice(0, 20) })} />
      </Field>
      <Field label="If they still don't follow">
        <Textarea value={d.notYetText ?? ""} onChange={(e) => on({ ...d, notYetText: e.target.value })} />
      </Field>
    </Section>
  );
}

export function StepPicker({ onPick }: { onPick: (t: NodeType) => void }) {
  return (
    <div className="grid grid-cols-1 gap-1 p-1.5">
      {(Object.keys(NODE_META) as NodeType[])
        .filter((t) => t !== "trigger")
        .map((t) => (
          <button key={t} onClick={() => onPick(t)} className="flex items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-fg/5">
            <span className={cx("grid size-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br text-white [&>svg]:size-4", NODE_META[t].color)}>{NODE_META[t].icon}</span>
            <span>
              <span className="block text-[13px] font-medium">{NODE_META[t].label}</span>
              <span className="block text-[11.5px] text-faint">{NODE_META[t].desc}</span>
            </span>
          </button>
        ))}
    </div>
  );
}
