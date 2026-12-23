import { BookOpen, Bot, ChevronDown, KeyRound, MessageSquare, Mic, Plus, RotateCcw, Save, Send, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "../lib/brandRoutes";
import { api, useApi } from "../lib/api";
import { useAuth } from "../lib/auth";
import { ago, compact } from "../lib/format";
import { brandName, useBrands } from "../lib/brands";
import { McpConnect } from "../components/McpConnect";
import { BrandChip } from "../components/BrandSwitcher";
import { Badge, Button, Card, CardHeader, Field, Input, KeywordInput, Modal, PageHeader, PageLoader, Select, Textarea, Toggle, Confirm, cx, useToast, useTry } from "../components/ui";

interface Settings {
  enabled: boolean;
  model: string;
  persona: string;
  rules: string;
  handoffText: string;
  allowedTags: string[];
  disclose: boolean;
  maxRepliesPerDay: number;
}
interface Knowledge {
  id: number;
  title: string;
  content: string;
  enabled: number;
  updated_at: number;
  account_id: string | null;
}
interface Data {
  settings: Settings;
  status: { provider: string; hasKey: boolean; calls30d: number; inputTokens30d: number; outputTokens30d: number; keySetInEnv: boolean; keyHint: string | null };
  knowledge: Knowledge[];
  recent: { contact_id: string; text: string; created_at: number; username: string | null }[];
  handoffs: number;
  models: string[];
}

const MODEL_LABEL: Record<string, string> = {
  "claude-opus-5-6": "Claude Opus 5.6 · newest, smartest",
  "claude-sonnet-5-6": "Claude Sonnet 5.6 · fast and smart",
  "claude-haiku-5-5": "Claude Haiku 5.5 · fastest, cheapest",
  "claude-opus-5-5": "Claude Opus 5.5",
  "claude-sonnet-5-5": "Claude Sonnet 5.5",
};

// A numbered step card: the page reads top to bottom as 1 → 2 → 3.
function Step({ n, title, hint, action, children, className }: { n: number; title: string; hint: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card className={className}>
      <div className="flex items-start gap-3 p-5 pb-4">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-fg text-[13px] font-semibold text-bg">{n}</span>
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{title}</div>
          <p className="mt-0.5 text-[13px] text-muted">{hint}</p>
        </div>
        {action}
      </div>
      <div className="px-5 pb-5">{children}</div>
    </Card>
  );
}

export default function AIStudioPage() {
  const d = useApi<Data>("/ai");
  const { current } = useBrands();
  const { can } = useAuth();
  const toast = useToast();
  const [s, setS] = useState<Settings | null>(null);
  const base = useRef<Settings | null>(null);
  const [del, setDel] = useState<Knowledge | null>(null);
  const attempt = useTry();
  const [saving, setSaving] = useState(false);
  const [kb, setKb] = useState<{ id?: number; title: string; content: string; shared: boolean } | null>(null);
  const [keyOpen, setKeyOpen] = useState(false);
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (!d.data) return;
    // Follow the server unless there are unsaved edits here.
    const before = JSON.stringify(base.current);
    base.current = d.data.settings;
    const next = d.data.settings;
    setS((cur) => (!cur || JSON.stringify(cur) === before ? next : cur));
  }, [d.data]);
  if (d.error && !d.data) return <Card className="p-6 text-sm text-muted">{d.error}</Card>;
  if (!d.data || !s) return <PageLoader />;
  const st = d.data.status;
  const name = current ? brandName(current) : "this brand";
  const dirty = JSON.stringify(s) !== JSON.stringify(d.data.settings);

  async function save(next = s!) {
    setSaving(true);
    try {
      await api("/ai/settings", { method: "PUT", body: next });
      toast("Saved");
      base.current = next;
      void d.reload(true);
      return true;
    } catch (e) {
      toast((e as Error).message, "error");
      return false;
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2.5">
            AI Studio <BrandChip />
          </span>
        }
        subtitle="Answers DMs that no automation handled, in your voice. Hands the chat to you when it isn't sure."
        actions={
          can("admin") && (
            <Button variant={dirty ? "primary" : "outline"} loading={saving} disabled={!dirty} icon={<Save className="size-4" />} onClick={() => save()}>
              {dirty ? "Save changes" : "Saved"}
            </Button>
          )
        }
      />

      {/* On / off for this brand */}
      <Card className={cx("p-5", s.enabled && "glow")}>
        <div className="flex flex-wrap items-center gap-4">
          <span className={cx("grid size-12 place-items-center rounded-2xl", s.enabled ? "brand-gradient" : "bg-panel-3 text-muted")}>
            <Bot className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-semibold">
              AI replies are {s.enabled ? "on" : "off"} for {name}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted">
              <span>{compact(st.calls30d)} AI answers in 30 days</span>
              <Link to="/inbox" className="hover:text-fg hover:underline">
                {d.data.handoffs} waiting for you
              </Link>
              <span className="inline-flex items-center gap-1">
                <span className={cx("size-1.5 rounded-full", st.hasKey ? "bg-fg" : "bg-amber-400")} />
                {st.hasKey ? `Claude ${st.keyHint ?? ""}` : "Basic model (add a Claude key for better answers)"}
              </span>
              {can("owner") && !st.keySetInEnv && (
                <button onClick={() => setKeyOpen(true)} className="inline-flex items-center gap-1 text-fg/80 hover:underline">
                  <KeyRound className="size-3" />
                  {st.hasKey ? "Change key" : "Add key"}
                </button>
              )}
            </div>
          </div>
          <Toggle
            checked={s.enabled}
            disabled={!can("admin")}
            onChange={(v) => {
              setS({ ...s, enabled: v });
              // The switch saves by itself; other unsaved edits wait for Save.
              void save({ ...d.data!.settings, enabled: v }).then((ok) => !ok && setS((cur) => cur && { ...cur, enabled: !v }));
            }}
          />
        </div>
      </Card>

      <div className="grid gap-5 xl:grid-cols-[1.25fr_1fr]">
        <div className="space-y-5">
          <Step n={1} title="How should it talk?" hint={`Who ${name} is, what you offer, and how you text. Paste 5–10 of your real DMs so it copies your voice.`}>
            <Textarea
              value={s.persona}
              onChange={(e) => setS({ ...s, persona: e.target.value })}
              disabled={!can("admin")}
              className="min-h-[170px]"
              maxLength={8000}
              placeholder={`I'm the assistant for Sunny Studio on Instagram. We make short video tutorials.\nGoal: help people and send the course link to people who are a fit.\nVoice: casual and friendly, short messages, 1 emoji max, never pushy.\n\nHow we text:\n- "yes, this one is for you 👇"`}
            />
          </Step>

          <Step
            n={2}
            title="What should it know?"
            hint="Your offers, prices, links and top questions. It only shares facts and links from here."
            action={
              can("manager") && (
                <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setKb({ title: "", content: "", shared: false })}>
                  Add
                </Button>
              )
            }
          >
            <div className="space-y-2">
              {!d.data.knowledge.length && (
                <button onClick={() => can("manager") && setKb({ title: "", content: "", shared: false })} className="w-full rounded-xl border border-dashed border-line-2 p-5 text-center text-[13px] text-muted hover:border-fg/30 hover:text-fg">
                  <BookOpen className="mx-auto mb-1.5 size-5" />
                  Add your first fact, e.g. "Course price & link"
                </button>
              )}
              {d.data.knowledge.map((k) => (
                <div key={k.id} className="flex items-center gap-3 rounded-xl border border-line bg-panel-2/60 p-3">
                  <div className="min-w-0 flex-1 cursor-pointer" onClick={() => can("manager") && setKb({ id: k.id, title: k.title, content: k.content, shared: k.account_id === null })}>
                    <div className="flex items-center gap-2 text-[13.5px] font-medium">
                      {k.title}
                      {k.account_id === null && <Badge>All brands</Badge>}
                    </div>
                    <p className="mt-0.5 line-clamp-1 text-[12.5px] text-muted">{k.content}</p>
                  </div>
                  {can("manager") && (
                    <>
                      <button onClick={() => setDel(k)} className="rounded-lg p-1.5 text-muted hover:bg-red-500/10 hover:text-red-400" title="Delete" aria-label={`Delete ${k.title}`}>
                        <Trash2 className="size-4" />
                      </button>
                      <Toggle checked={Boolean(k.enabled)} onChange={(v) => void attempt(() => api(`/ai/knowledge/${k.id}`, { method: "PUT", body: { enabled: v } })).then(() => d.reload(true))} />
                    </>
                  )}
                </div>
              ))}
            </div>
          </Step>

          {/* Everything else, folded away */}
          <Card>
            <button onClick={() => setMore(!more)} className="flex w-full items-center gap-3 p-5 text-left">
              <Mic className="size-4 text-muted" />
              <span className="flex-1">
                <span className="block font-semibold">More settings</span>
                <span className="block text-[13px] text-muted">Model, daily limit, handoff message, rules and tags. Shared by all brands.</span>
              </span>
              <ChevronDown className={cx("size-4 text-muted transition-transform", more && "rotate-180")} />
            </button>
            {more && (
              <div className="space-y-4 border-t border-line px-5 py-5">
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="Model">
                    <Select value={s.model} onChange={(e) => setS({ ...s, model: e.target.value })} disabled={!can("admin")}>
                      {d.data.models.map((m) => (
                        <option key={m} value={m}>
                          {MODEL_LABEL[m] ?? m}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Max AI replies per person per day">
                    <Input type="number" min={1} max={200} value={s.maxRepliesPerDay} onChange={(e) => setS({ ...s, maxRepliesPerDay: Number(e.target.value) || 30 })} disabled={!can("admin")} />
                  </Field>
                </div>
                <Field label="Handoff message" hint="sent when it passes a chat to you">
                  <Input value={s.handoffText} onChange={(e) => setS({ ...s, handoffText: e.target.value })} disabled={!can("admin")} maxLength={500} />
                </Field>
                <Field label="Rules" hint="always / never">
                  <Textarea value={s.rules} onChange={(e) => setS({ ...s, rules: e.target.value })} disabled={!can("admin")} maxLength={8000} placeholder={"- Never promise discounts\n- If someone asks for a collaboration, hand off"} />
                </Field>
                <Field label="Tags it may add" hint="it can't invent others">
                  <KeywordInput value={s.allowedTags} onChange={(v) => setS({ ...s, allowedTags: v })} />
                </Field>
                <Toggle checked={s.disclose} onChange={(v) => setS({ ...s, disclose: v })} disabled={!can("admin")} label="Tell people they're chatting with an AI (first reply)" />
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-5">
          <Playground brand={name} />
          <Card className="p-5">
            <div className="font-semibold">Run ChatOS from Claude or ChatGPT</div>
            <p className="mb-4 mt-0.5 text-[13px] text-muted">Connect once, then manage automations, chats, facts and broadcasts by asking.</p>
            <McpConnect />
          </Card>
          <p className="flex items-start gap-2 px-1 text-[12.5px] text-faint">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
            It only sends links from your facts and stops when you reply yourself. Tag someone "no-ai" to skip them.
          </p>
          {d.data.recent.length > 0 && (
            <Card>
              <div className="flex items-center gap-2 px-5 pt-4 text-[13px] font-semibold">
                <MessageSquare className="size-4 text-muted" /> Latest AI replies
              </div>
              <div className="space-y-0.5 p-2.5">
                {d.data.recent.slice(0, 6).map((r, i) => (
                  <Link key={i} to={`/inbox/${r.contact_id}`} className="block rounded-lg px-2.5 py-2 hover:bg-fg/5">
                    <div className="flex justify-between text-[12px] text-faint">
                      <span>@{r.username ?? "user"}</span>
                      <span>{ago(r.created_at)}</span>
                    </div>
                    <div className="truncate text-[13px] text-fg/85">{r.text}</div>
                  </Link>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>

      {kb && (
        <Modal
          open
          onClose={() => setKb(null)}
          wide
          title={kb.id ? "Edit fact" : "Add a fact"}
          subtitle="One topic per fact works best: a product, a price, a link, an FAQ."
          footer={
            <>
              <Button variant="ghost" onClick={() => setKb(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={async () => {
                  try {
                    if (kb.id) await api(`/ai/knowledge/${kb.id}`, { method: "PUT", body: { title: kb.title, content: kb.content, shared: kb.shared } });
                    else await api("/ai/knowledge", { body: { title: kb.title, content: kb.content, shared: kb.shared } });
                    setKb(null);
                    void d.reload(true);
                  } catch (e) {
                    toast((e as Error).message, "error");
                  }
                }}
              >
                Save
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <Field label="Title">
              <Input value={kb.title} onChange={(e) => setKb({ ...kb, title: e.target.value })} placeholder="e.g. AI Mastery course: price & link" />
            </Field>
            <Field label="Details">
              <Textarea value={kb.content} onChange={(e) => setKb({ ...kb, content: e.target.value })} className="min-h-[220px]" maxLength={20000} placeholder={"Price: $29 (one-time)\nLink: https://example.com/course\nIncludes: 40 lessons, templates, community\nRefunds: 7 days"} />
            </Field>
            <Toggle checked={kb.shared} onChange={(v) => setKb({ ...kb, shared: v })} label={`Use for all brands (off = only ${name})`} />
          </div>
        </Modal>
      )}
      <Confirm
        open={Boolean(del)}
        danger
        title={`Delete "${del?.title}"?`}
        text="The AI stops using it. This can't be undone."
        confirmLabel="Delete"
        onClose={() => setDel(null)}
        onConfirm={async () => {
          await attempt(() => api(`/ai/knowledge/${del!.id}`, { method: "DELETE" }), "Deleted");
          void d.reload(true);
        }}
      />
      <KeyModal hasKey={st.hasKey} open={keyOpen} onClose={() => setKeyOpen(false)} onSaved={() => d.reload(true)} />
    </div>
  );
}

function KeyModal({ open, hasKey, onClose, onSaved }: { open: boolean; hasKey: boolean; onClose: () => void; onSaved: () => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const attempt = useTry();
  const submit = async (value: string) => {
    setBusy(true);
    const ok = await attempt(() => api("/ai/key", { body: { key: value } }), value ? "Key saved" : "Key removed");
    setBusy(false);
    if (!ok) return;
    setKey("");
    onSaved();
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Anthropic API key"
      subtitle="Stored encrypted and never shown again."
      footer={
        <>
          {hasKey && (
            <Button variant="danger" className="mr-auto" disabled={busy} onClick={() => submit("")}>
              Remove key
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={!key} onClick={() => submit(key)}>
            Save key
          </Button>
        </>
      }
    >
      <Field label="API key" hint="from console.anthropic.com → API keys">
        <Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value.trim())} placeholder="sk-ant-…" />
      </Field>
    </Modal>
  );
}

function Playground({ brand }: { brand: string }) {
  const [history, setHistory] = useState<{ role: "them" | "us"; text: string; meta?: string }[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function send() {
    if (!text.trim()) return;
    const h = [...history, { role: "them" as const, text }];
    setHistory(h);
    setText("");
    setBusy(true);
    try {
      const r = await api<{ reply: { action: string; messages: string[]; add_tags: string[]; summary: string } }>("/ai/playground", { body: { history: h.map(({ role, text }) => ({ role, text })) } });
      const meta = [r.reply.action !== "reply" ? `action: ${r.reply.action}` : "", r.reply.add_tags.length ? `tags: ${r.reply.add_tags.join(", ")}` : ""].filter(Boolean).join(" · ");
      setHistory([...h, ...r.reply.messages.map((m, i) => ({ role: "us" as const, text: m, meta: i === r.reply.messages.length - 1 ? meta : undefined }))]);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="flex h-[520px] flex-col">
      <CardHeader
        icon={<span className="grid size-7 place-items-center rounded-full bg-fg text-[13px] font-semibold text-bg">3</span>}
        title="Try it"
        subtitle={`Chat as a follower of ${brand}. Nothing is sent to Instagram.`}
        action={
          <button onClick={() => setHistory([])} className="rounded-lg p-1.5 text-muted hover:bg-fg/5" title="Reset">
            <RotateCcw className="size-4" />
          </button>
        }
      />
      <div className="flex-1 space-y-2 overflow-y-auto scroll-thin px-5">
        {!history.length && <p className="pt-10 text-center text-[13px] text-faint">Try: "hey what's the price of your course?"</p>}
        {history.map((m, i) => (
          <div key={i} className={cx("flex flex-col", m.role === "us" ? "items-start" : "items-end")}>
            <div className={cx("max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-[13.5px]", m.role === "us" ? "bg-fg/[0.08]" : "bg-fg text-bg")}>{m.text}</div>
            {m.meta && <span className="mt-0.5 text-[11px] text-faint">{m.meta}</span>}
          </div>
        ))}
        {busy && <div className="text-[12px] text-faint">typing…</div>}
      </div>
      <div className="flex gap-2 border-t border-line p-4">
        <Input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} placeholder="Message as a follower…" />
        <Button variant="primary" onClick={send} loading={busy} icon={<Send className="size-4" />} />
      </div>
    </Card>
  );
}
