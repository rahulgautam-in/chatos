import { ArrowLeft, Bot, CheckCheck, CheckCircle2, Clock, ExternalLink, Image as ImageIcon, Inbox as InboxIcon, Mail, MailOpen, MessageCircle, MessagesSquare, PanelRight, Pause, Play, RotateCcw, Search, Send, Sparkles, Tag, User, Wand2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { Link, useAppPath, useNavigate } from "../lib/brandRoutes";
import { ApiError, api, prefetch, unreadChanged, useApi, useBrandId, useOnUnreadChange } from "../lib/api";
import { useAuth } from "../lib/auth";
import { ago, agoText, dateTime, windowLeft } from "../lib/format";
import { Avatar, Badge, Button, Empty, Input, Spinner, Textarea, Toggle, cx, useToast, useTry, TagPill } from "../components/ui";

interface Conv {
  id: string;
  username: string | null;
  name: string | null;
  picture: string | null;
  last_message_preview: string | null;
  last_interaction_at: number;
  last_inbound_at: number | null;
  unread: number;
  conversation_status: string;
  automation_paused_until: number | null;
  follows_me: number | null;
}
interface Msg {
  id: number;
  direction: "in" | "out";
  text: string | null;
  attachments: string | null;
  source: string;
  status: string;
  error: string | null;
  read_at: number | null;
  reaction: string | null;
  created_at: number;
  automation_name: string | null;
  sent_by_name: string | null;
}
interface Thread {
  contact: Conv & { email: string | null; phone: string | null; notes: string | null; ai_enabled: number; ai_summary: string | null; follower_count: number | null; source: string | null; first_seen_at: number; status: string };
  messages: Msg[];
  tags: { id: number; name: string; color: string }[];
  fields: { key: string; name: string; value: string }[];
  runs: { id: number; status: string; name: string; created_at: number }[];
  now: number;
}

const FILTERS = [
  { v: "all", l: "All" },
  { v: "unread", l: "Unread" },
  { v: "open", l: "Open" },
  { v: "needs_human", l: "Needs human" },
  { v: "paused", l: "Live chat" },
  { v: "mine", l: "Mine" },
  { v: "done", l: "Done" },
];

interface Cmt {
  id: string;
  text: string | null;
  created_at: number;
  read_at: number | null;
  parent_id: string | null;
  replied: number;
  dm_sent: number;
  media_id: string | null;
  contact_id: string | null;
  username: string | null;
  name: string | null;
  picture: string | null;
  message_count: number | null;
  thumbnail_url: string | null;
  media_url: string | null;
  media_type: string | null;
  permalink: string | null;
  caption: string | null;
  automation_name: string | null;
}
type UnreadCounts = { unread: number; comments: number };
type Counts = ReturnType<typeof useApi<UnreadCounts>>;

export default function InboxPage() {
  const path = useAppPath();
  const brandId = useBrandId();
  // Same path as the sidebar badge, so both share one request and agree.
  const counts = useApi<UnreadCounts>(`/inbox/unread?b=${brandId ?? ""}`, { poll: 20000 });
  useOnUnreadChange(() => void counts.reload(true));
  return <div className="flex h-full min-h-0">{path.startsWith("/inbox/comments") ? <CommentsPane counts={counts} /> : <DmPane counts={counts} />}</div>;
}

// Header of the list column: title, DMs | Comments switch, "Mark all read".
function ListHeader({ mode, counts, onMarkAll, marking, loading, children }: { mode: "dms" | "comments"; counts: Counts; onMarkAll: () => void; marking: boolean; loading: boolean; children: ReactNode }) {
  const { can } = useAuth();
  const unreadHere = mode === "dms" ? (counts.data?.unread ?? 0) : (counts.data?.comments ?? 0);
  const tabs = [
    { m: "dms", to: "/inbox", label: "DMs", Icon: MessageCircle, n: counts.data?.unread ?? 0 },
    { m: "comments", to: "/inbox/comments", label: "Comments", Icon: MessagesSquare, n: counts.data?.comments ?? 0 },
  ] as const;
  return (
    <div className="space-y-3 border-b border-line p-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-lg font-semibold">
          Live Chat {loading && <Spinner className="size-4" />}
        </h1>
        {can("agent") && (
          <Button size="sm" variant="ghost" icon={<CheckCheck className="size-4" />} loading={marking} disabled={!unreadHere} onClick={onMarkAll} title={mode === "dms" ? "Mark every chat as read" : "Mark every comment as read"}>
            Mark all read
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-panel-2 p-1">
        {tabs.map(({ m, to, label, Icon, n }) => (
          <Link key={m} to={to} className={cx("flex h-8 items-center justify-center gap-2 rounded-lg text-[13px] font-medium transition-colors", mode === m ? "bg-fg/[0.09] text-fg" : "text-muted hover:text-fg")}>
            <Icon className="size-4" />
            {label}
            {n > 0 && <span className="rounded-full bg-fg px-1.5 text-[11px] font-semibold leading-[18px] text-bg tabular-nums">{n}</span>}
          </Link>
        ))}
      </div>
      {children}
    </div>
  );
}

// Envelope button on a row: read <-> unread, like email. Stops the click from opening the row.
function ReadToggle({ unread, onToggle }: { unread: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      title={unread ? "Mark as read" : "Mark as unread"}
      aria-label={unread ? "Mark as read" : "Mark as unread"}
      className="grid size-7 shrink-0 place-items-center self-center rounded-lg text-faint opacity-60 transition hover:bg-fg/10 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 md:opacity-0"
    >
      {unread ? <MailOpen className="size-4" /> : <Mail className="size-4" />}
    </button>
  );
}

function DmPane({ counts }: { counts: Counts }) {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState(() => new URLSearchParams(window.location.search).get("filter") ?? "all");
  const [debounced, setDebounced] = useState("");
  const [marking, setMarking] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  const list = useApi<{ conversations: Conv[]; now: number }>(`/inbox/conversations?filter=${filter}&q=${encodeURIComponent(debounced)}`, { poll: 5000 });
  const setUnread = (cid: string, n: number) => list.setData((d) => (d ? { ...d, conversations: d.conversations.map((x) => (x.id === cid ? { ...x, unread: n } : x)) } : d));

  async function toggleRead(c: Conv) {
    const unread = !c.unread;
    setUnread(c.id, unread ? 1 : 0);
    try {
      await api(`/inbox/conversations/${c.id}`, { method: "PATCH", body: { unread } });
      unreadChanged();
    } catch (e) {
      setUnread(c.id, c.unread);
      toast((e as Error).message, "error");
    }
  }
  async function markAll() {
    setMarking(true);
    try {
      const r = await api<{ changed: number }>("/inbox/read-all", { body: {} });
      list.setData((d) => (d ? { ...d, conversations: d.conversations.map((x) => ({ ...x, unread: 0 })) } : d));
      counts.setData((d) => (d ? { ...d, unread: 0 } : d));
      unreadChanged();
      void list.reload(true);
      toast(r.changed ? `Marked ${r.changed} chat${r.changed === 1 ? "" : "s"} as read` : "Everything was already read");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setMarking(false);
    }
  }

  return (
    <>
      <div className={cx("flex min-h-0 w-full flex-col border-r border-line md:w-[340px] md:shrink-0", id && "hidden md:flex")}>
        <ListHeader mode="dms" counts={counts} onMarkAll={() => void markAll()} marking={marking} loading={list.loading}>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people or messages" className="pl-9" />
          </div>
          <div className="flex gap-1.5 overflow-x-auto scroll-thin pb-1">
            {FILTERS.map((f) => (
              <button key={f.v} onClick={() => setFilter(f.v)} className={cx("h-7 shrink-0 rounded-full px-3 text-[12.5px] font-medium", filter === f.v ? "bg-zinc-400/15 text-fg ring-1 ring-zinc-400/30" : "text-muted hover:bg-fg/5")}>
                {f.l}
              </button>
            ))}
          </div>
        </ListHeader>
        <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
          {!list.data && !list.error && <ListSkeleton />}
          {list.data?.conversations.length === 0 && <Empty icon={<InboxIcon />} title="No conversations" text="When people DM you, their conversations show up here in real time." />}
          {list.data?.conversations.map((c) => {
            const w = windowLeft(c.last_inbound_at, list.data!.now);
            const paused = c.automation_paused_until && c.automation_paused_until > list.data!.now;
            const open = () => {
              if (c.unread) setUnread(c.id, 0);
              nav(`/inbox/${c.id}`);
            };
            return (
              <div
                key={c.id}
                role="button"
                tabIndex={0}
                onMouseEnter={() => prefetch(`/inbox/conversations/${c.id}`)}
                onClick={open}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    open();
                  }
                }}
                className={cx("group flex w-full cursor-pointer gap-3 border-b border-line px-4 py-3 text-left transition-colors", id === c.id ? "bg-fg/[0.06]" : "hover:bg-fg/[0.03]")}
              >
                <div className="relative">
                  <Avatar src={c.picture} name={c.username ?? c.name} size={42} />
                  {w.open && <span className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full bg-zinc-400 ring-2 ring-bg" title={w.label} />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className={cx("truncate text-sm", c.unread ? "font-semibold text-fg" : "font-medium text-fg/90")}>{c.username ? `@${c.username}` : (c.name ?? "Instagram user")}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-faint">{ago(c.last_interaction_at, list.data!.now)}</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2">
                    <span className={cx("truncate text-[13px]", c.unread ? "text-fg/85" : "text-muted")}>{c.last_message_preview}</span>
                    {c.unread > 0 && <span className="ml-auto grid size-5 shrink-0 place-items-center rounded-full brand-gradient text-[10.5px] font-semibold text-white">{c.unread}</span>}
                  </div>
                  {(paused || c.conversation_status === "done") && (
                    <div className="mt-1 flex gap-1.5">
                      {paused && <Badge color="yellow">Live chat</Badge>}
                      {c.conversation_status === "done" && <Badge color="green">Done</Badge>}
                    </div>
                  )}
                </div>
                {can("agent") && <ReadToggle unread={c.unread > 0} onToggle={() => void toggleRead(c)} />}
              </div>
            );
          })}
        </div>
      </div>
      {id ? (
        <ThreadView
          id={id}
          onChanged={() => {
            void list.reload(true);
            unreadChanged();
          }}
        />
      ) : (
        <div className="hidden flex-1 place-items-center md:grid">
          <Empty icon={<InboxIcon />} title="Pick a conversation" text="Reply by hand any time. Replying pauses automations for that person so you never talk over each other." />
        </div>
      )}
    </>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-px">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="flex gap-3 px-4 py-3">
          <div className="size-[42px] animate-pulse rounded-full bg-panel-3" />
          <div className="flex-1 space-y-2 py-1">
            <div className="h-3 w-1/2 animate-pulse rounded bg-panel-3" />
            <div className="h-3 w-3/4 animate-pulse rounded bg-panel-3/70" />
          </div>
        </div>
      ))}
    </div>
  );
}

// ---- Comments ------------------------------------------------------------------------------------

function CommentsPane({ counts }: { counts: Counts }) {
  const { commentId } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [marking, setMarking] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  const list = useApi<{ comments: Cmt[]; now: number }>(`/inbox/comments?filter=${filter}&q=${encodeURIComponent(debounced)}`, { poll: 10000 });
  // Keep the open comment on screen even after it drops out of the "Unread" list.
  const [selected, setSelected] = useState<Cmt | null>(null);
  const fromList = list.data?.comments.find((x) => x.id === commentId) ?? null;
  useEffect(() => {
    if (fromList) setSelected(fromList);
    else if (!commentId) setSelected(null);
  }, [fromList, commentId]);
  const shown = commentId ? (fromList ?? (selected?.id === commentId ? selected : null)) : null;

  const patchLocal = (ids: string[] | null, read: boolean) => {
    const at = read ? Date.now() : null;
    list.setData((d) => (d ? { ...d, comments: d.comments.map((x) => (!ids || ids.includes(x.id) ? { ...x, read_at: at } : x)) } : d));
    setSelected((s) => (s && (!ids || ids.includes(s.id)) ? { ...s, read_at: at } : s));
  };
  async function setRead(ids: string[] | null, read: boolean, quiet = false) {
    patchLocal(ids, read);
    try {
      const r = await api<{ changed: number }>("/inbox/comments/read", { body: { ids: ids ?? undefined, read } });
      unreadChanged();
      if (!ids && !quiet) toast(r.changed ? `Marked ${r.changed} comment${r.changed === 1 ? "" : "s"} as read` : "Everything was already read");
    } catch (e) {
      void list.reload(true);
      toast((e as Error).message, "error");
    }
  }
  function open(c: Cmt) {
    setSelected(c);
    if (!c.read_at && can("agent")) void setRead([c.id], true, true);
    nav(`/inbox/comments/${c.id}`);
  }

  return (
    <>
      <div className={cx("flex min-h-0 w-full flex-col border-r border-line md:w-[340px] md:shrink-0", commentId && "hidden md:flex")}>
        <ListHeader
          mode="comments"
          counts={counts}
          marking={marking}
          loading={list.loading}
          onMarkAll={async () => {
            setMarking(true);
            await setRead(null, true);
            setMarking(false);
          }}
        >
          <div className="relative">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search comments or people" className="pl-9" />
          </div>
          <div className="flex gap-1.5">
            {(["all", "unread"] as const).map((f) => (
              <button key={f} onClick={() => setFilter(f)} className={cx("h-7 shrink-0 rounded-full px-3 text-[12.5px] font-medium capitalize", filter === f ? "bg-zinc-400/15 text-fg ring-1 ring-zinc-400/30" : "text-muted hover:bg-fg/5")}>
                {f}
              </button>
            ))}
          </div>
        </ListHeader>
        <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
          {!list.data && !list.error && <ListSkeleton />}
          {list.error && <p className="p-4 text-sm text-muted">{list.error}</p>}
          {list.data?.comments.length === 0 && <Empty icon={<MessagesSquare />} title={filter === "unread" ? "No unread comments" : "No comments yet"} text="Comments on this brand's posts and reels show up here as they come in." />}
          {list.data?.comments.map((c) => {
            const unread = !c.read_at;
            const thumb = c.thumbnail_url || (c.media_type !== "VIDEO" ? c.media_url : null);
            return (
              <div
                key={c.id}
                role="button"
                tabIndex={0}
                onClick={() => open(c)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    open(c);
                  }
                }}
                className={cx("group flex w-full cursor-pointer gap-3 border-b border-line px-4 py-3 text-left transition-colors", commentId === c.id ? "bg-fg/[0.06]" : "hover:bg-fg/[0.03]")}
              >
                <div className="relative">
                  <Avatar src={c.picture} name={c.username ?? c.name} size={42} />
                  {unread && <span className="absolute -left-1.5 top-1/2 size-2 -translate-y-1/2 rounded-full bg-fg" title="Unread" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className={cx("truncate text-sm", unread ? "font-semibold text-fg" : "font-medium text-fg/90")}>{c.username ? `@${c.username}` : (c.name ?? "Instagram user")}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-faint">{ago(c.created_at, list.data!.now)}</span>
                  </div>
                  <div className={cx("mt-0.5 line-clamp-2 text-[13px]", unread ? "text-fg/85" : "text-muted")}>{c.text || "(no text)"}</div>
                  {(c.dm_sent > 0 || c.parent_id) && (
                    <div className="mt-1 flex gap-1.5">
                      {c.dm_sent > 0 && <Badge color="purple">DM sent</Badge>}
                      {c.parent_id && <Badge>Reply</Badge>}
                    </div>
                  )}
                </div>
                {thumb && <img src={thumb} alt="" referrerPolicy="no-referrer" className="size-11 shrink-0 self-center rounded-lg border border-line object-cover" />}
                {can("agent") && <ReadToggle unread={unread} onToggle={() => void setRead([c.id], unread)} />}
              </div>
            );
          })}
        </div>
      </div>
      {shown ? (
        <CommentView
          c={shown}
          now={list.data?.now ?? Date.now()}
          onRead={() => void setRead([shown.id], true)}
          onUnreadAndClose={() => {
            void setRead([shown.id], false);
            nav("/inbox/comments");
          }}
        />
      ) : commentId && !list.data ? (
        <div className="grid flex-1 place-items-center">
          <Spinner />
        </div>
      ) : (
        <div className={cx("flex-1 place-items-center", commentId ? "grid" : "hidden md:grid")}>
          <Empty icon={<MessagesSquare />} title={commentId ? "Comment not found" : "Pick a comment"} text="Open a comment to see the post it's on. Mark comments read or unread, just like email." />
        </div>
      )}
    </>
  );
}

function CommentView({ c, now: t, onRead, onUnreadAndClose }: { c: Cmt; now: number; onRead: () => void; onUnreadAndClose: () => void }) {
  const nav = useNavigate();
  const { can } = useAuth();
  const thumb = c.thumbnail_url || (c.media_type !== "VIDEO" ? c.media_url : null);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-16 shrink-0 items-center gap-3 border-b border-line px-4 md:px-5">
        <button onClick={() => nav("/inbox/comments")} className="text-muted md:hidden" aria-label="Back">
          <ArrowLeft className="size-5" />
        </button>
        <Avatar src={c.picture} name={c.username ?? c.name} size={36} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{c.name || (c.username ? `@${c.username}` : "Instagram user")}</div>
          <div className="truncate text-[12px] text-muted">
            {c.username && <span>@{c.username} · </span>}commented {agoText(c.created_at, t)}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {can("agent") &&
            (c.read_at ? (
              <Button size="sm" variant="outline" icon={<Mail className="size-3.5" />} onClick={onUnreadAndClose} title="Mark unread">
                <span className="hidden sm:inline">Mark unread</span>
              </Button>
            ) : (
              <Button size="sm" variant="outline" icon={<MailOpen className="size-3.5" />} onClick={onRead} title="Mark read">
                <span className="hidden sm:inline">Mark read</span>
              </Button>
            ))}
          {c.contact_id && (c.message_count ?? 0) > 0 && (
            <Button size="sm" variant="secondary" icon={<MessageCircle className="size-3.5" />} onClick={() => nav(`/inbox/${c.contact_id}`)} title="Open their DMs">
              <span className="hidden sm:inline">Open DM</span>
            </Button>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin p-4 md:p-6">
        <div className="mx-auto max-w-xl space-y-4">
          <div className="overflow-hidden rounded-2xl border border-line bg-panel-2">
            <div className="flex gap-3 p-3">
              {thumb ? (
                <img src={thumb} alt="" referrerPolicy="no-referrer" className="size-20 shrink-0 rounded-xl object-cover" />
              ) : (
                <div className="grid size-20 shrink-0 place-items-center rounded-xl bg-panel-3 text-faint">
                  <ImageIcon className="size-6" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-medium text-faint">{c.parent_id ? "Reply under your post" : "On your post"}</div>
                <p className="mt-1 line-clamp-3 text-[13px] text-fg/80">{c.caption || "No caption"}</p>
                {c.permalink && (
                  <a href={c.permalink} target="_blank" rel="noreferrer noopener" className="mt-1.5 inline-flex items-center gap-1 text-[12.5px] text-fg/85 hover:underline">
                    View on Instagram <ExternalLink className="size-3" />
                  </a>
                )}
              </div>
            </div>
          </div>
          <div className="flex gap-3">
            <Avatar src={c.picture} name={c.username ?? c.name} size={32} />
            <div className="min-w-0 flex-1">
              <div className="inline-block max-w-full whitespace-pre-wrap break-words rounded-2xl rounded-tl-md bg-panel-3 px-3.5 py-2 text-[14px] leading-relaxed">{c.text || "(no text)"}</div>
              <div className="mt-1 text-[11px] text-faint">{dateTime(c.created_at)}</div>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {c.read_at ? <Badge>Read</Badge> : <Badge color="blue">Unread</Badge>}
            {c.dm_sent > 0 && <Badge color="purple">{c.automation_name ? `DM sent by “${c.automation_name}”` : "DM sent by an automation"}</Badge>}
            {c.replied > 0 && <Badge color="green">Replied publicly</Badge>}
          </div>
          {c.contact_id && (
            <Link to={`/contacts/${c.contact_id}`} className="inline-flex items-center gap-1 text-[12.5px] text-muted hover:text-fg">
              <User className="size-3.5" /> Full profile
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

function ThreadView({ id, onChanged }: { id: string; onChanged: () => void }) {
  const [details, setDetails] = useState(false);
  useEffect(() => setDetails(false), [id]);
  const { can } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const t = useApi<Thread>(`/inbox/conversations/${id}`, { poll: 3000 });
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [humanAgent, setHumanAgent] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true); // keep pinned to the newest message unless the user scrolled up
  const [pending, setPending] = useState<{ key: string; text: string; failed?: string }[]>([]);
  const count = (t.data?.messages.length ?? 0) + pending.length;
  useEffect(() => {
    stick.current = true;
    setPending([]);
  }, [id]);
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [count, id, Boolean(t.data)]);
  useEffect(() => {
    setSuggestions([]);
    setText("");
  }, [id]);
  // An open chat is a read chat: mark it read when it opens and when new messages arrive while it's open.
  const unreadNow = t.data?.contact.id === id ? t.data.contact.unread : 0;
  const markedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!unreadNow) {
      markedFor.current = null;
      return;
    }
    const k = `${id}:${t.data?.messages.length ?? 0}`;
    if (markedFor.current === k) return;
    markedFor.current = k;
    t.setData((d) => (d ? { ...d, contact: { ...d.contact, unread: 0 } } : d));
    void api(`/inbox/conversations/${id}`, { method: "PATCH", body: { unread: false } })
      .then(onChanged)
      .catch(() => undefined);
  }, [unreadNow, id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!t.data) return <div className="grid flex-1 place-items-center">{t.error ? <p className="text-sm text-muted">{t.error}</p> : <Spinner />}</div>;
  const c = t.data.contact;
  const w = windowLeft(c.last_inbound_at, t.data.now);
  const within7d = c.last_inbound_at && t.data.now - c.last_inbound_at < 7 * 86_400_000;
  const paused = c.automation_paused_until && c.automation_paused_until > t.data.now;

  // Optimistic send: the bubble appears instantly, then the real message replaces it.
  async function send(body = text) {
    const msg = body.trim();
    if (!msg || sending) return;
    const key = `p${Date.now()}`;
    setPending((p) => [...p, { key, text: msg }]);
    setText("");
    setSuggestions([]);
    stick.current = true;
    setSending(true);
    try {
      await api(`/inbox/conversations/${id}/send`, { body: { text: msg, humanAgent: !w.open && humanAgent } });
      await t.reload(true);
      setPending((p) => p.filter((x) => x.key !== key));
      onChanged();
    } catch (e) {
      const m = (e as Error).message;
      // 502 = Instagram rejected it; the server already saved it as a failed message in the thread.
      if (e instanceof ApiError && e.status === 502) {
        await t.reload(true);
        setPending((p) => p.filter((x) => x.key !== key));
      } else setPending((p) => p.map((x) => (x.key === key ? { ...x, failed: m } : x)));
      toast(m, "error");
    } finally {
      setSending(false);
    }
  }
  async function patch(body: object, msg?: string) {
    try {
      await api(`/inbox/conversations/${id}`, { method: "PATCH", body });
      await t.reload(true);
      onChanged();
      if (msg) toast(msg);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex h-16 shrink-0 items-center gap-3 border-b border-line px-4 md:px-5">
          <button onClick={() => nav("/inbox")} className="md:hidden text-muted">
            <X className="size-5" />
          </button>
          <Avatar src={c.picture} name={c.username ?? c.name} size={36} />
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{c.name || (c.username ? `@${c.username}` : "Instagram user")}</div>
            <div className="flex items-center gap-2 overflow-hidden whitespace-nowrap text-[12px] text-muted">
              {c.username && <span>@{c.username}</span>}
              <span className={cx("flex items-center gap-1", w.open ? "text-fg/85" : "text-faint")}>
                <Clock className="size-3" />
                {w.label}
              </span>
            </div>
          </div>
          {can("agent") && (
            <div className="flex items-center gap-1 sm:gap-2">
              <Button
                size="sm"
                variant="ghost"
                icon={<Mail className="size-3.5" />}
                title="Mark unread and go back to the list"
                onClick={async () => {
                  // Like email: mark unread and leave, so opening the chat doesn't mark it read again.
                  try {
                    await api(`/inbox/conversations/${id}`, { method: "PATCH", body: { unread: true } });
                    onChanged();
                    nav("/inbox");
                  } catch (e) {
                    toast((e as Error).message, "error");
                  }
                }}
              >
                <span className="hidden 2xl:inline">Mark unread</span>
              </Button>
              {paused ? (
                <Button size="sm" variant="outline" icon={<Play className="size-3.5" />} onClick={() => patch({ pauseHours: 0 }, "Automations resumed")}>
                  <span className="hidden sm:inline">Resume bot</span>
                </Button>
              ) : (
                <Button size="sm" variant="outline" icon={<Pause className="size-3.5" />} onClick={() => patch({ pauseHours: 24 }, "Paused for 24h: you're in live chat")}>
                  <span className="hidden sm:inline">Pause bot</span>
                </Button>
              )}
              {c.conversation_status === "done" ? (
                <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => patch({ status: "open" })}>
                  <span className="hidden sm:inline">Reopen</span>
                </Button>
              ) : (
                <Button size="sm" variant="secondary" icon={<CheckCircle2 className="size-3.5" />} onClick={() => patch({ status: "done" }, "Marked as done")}>
                  <span className="hidden sm:inline">Done</span>
                </Button>
              )}
            </div>
          )}
          <button type="button" aria-label="Contact details" title="Contact details" onClick={() => setDetails(true)} className="rounded-lg p-2 text-muted hover:bg-fg/5 hover:text-fg xl:hidden">
            <PanelRight className="size-5" />
          </button>
        </div>

        <div
          ref={scroller}
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
          }}
          className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain scroll-thin px-4 py-5 md:px-6"
        >
          {t.data.messages.length === 0 && !pending.length && <div className="py-16 text-center text-sm text-faint">No messages yet.</div>}
          {t.data.messages.map((m, i) => {
            const prev = t.data!.messages[i - 1];
            const showTime = !prev || m.created_at - prev.created_at > 30 * 60_000;
            return (
              <div key={m.id}>
                {showTime && <div className="my-4 text-center text-[11px] text-faint">{dateTime(m.created_at)}</div>}
                <Bubble m={m} />
              </div>
            );
          })}
          {pending.map((p) => (
            <div key={p.key} className="flex justify-end">
              <div className="max-w-[78%] text-right">
                <div className={cx("inline-block whitespace-pre-wrap break-words rounded-2xl rounded-br-md px-3.5 py-2 text-left text-[14px] leading-relaxed", p.failed ? "bg-red-500/15 text-red-200 ring-1 ring-red-500/30" : "brand-gradient opacity-70")}>{p.text}</div>
                <div className="mt-0.5 text-[10.5px] text-faint">
                  {p.failed ? (
                    <span className="text-red-400">
                      Not sent ·{" "}
                      <button
                        className="underline"
                        onClick={() => {
                          setPending((x) => x.filter((y) => y.key !== p.key));
                          void send(p.text);
                        }}
                      >
                        retry
                      </button>
                    </span>
                  ) : (
                    "Sending…"
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>

        {can("agent") && (
          <div className="shrink-0 border-t border-line bg-panel/60 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:p-4">
            {suggestions.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-2">
                {suggestions.map((s, i) => (
                  <button key={i} onClick={() => setText(s)} className="max-w-full truncate rounded-xl border border-zinc-400/25 bg-zinc-400/10 px-3 py-1.5 text-left text-[13px] text-fg hover:bg-zinc-400/20">
                    <Sparkles className="mr-1.5 inline size-3.5" />
                    {s}
                  </button>
                ))}
              </div>
            )}
            {!w.open && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-400/20 bg-zinc-400/10 px-3 py-2 text-[13px] text-fg">
                <span>The 24-hour window is closed. {within7d ? "You can still reply as a human agent (up to 7 days)." : "Wait for them to message again, or reply from the Instagram app."}</span>
                {within7d && <Toggle checked={humanAgent} onChange={setHumanAgent} label={<span className="text-[13px]">Human agent tag</span>} />}
              </div>
            )}
            <div className="flex items-end gap-2">
              <Textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send();
                  }
                }}
                placeholder={w.open || humanAgent ? "Write a reply… (Enter to send, Shift+Enter for a new line)" : "Window closed"}
                disabled={!w.open && !humanAgent}
                maxLength={1000}
                className="min-h-[46px] max-h-40 flex-1"
                rows={1}
              />
              <Button
                variant="outline"
                title="Suggest a reply with AI"
                loading={suggesting}
                icon={<Wand2 className="size-4" />}
                onClick={async () => {
                  setSuggesting(true);
                  try {
                    const r = await api<{ suggestions: string[] }>(`/inbox/conversations/${id}/suggest`, { body: {} });
                    setSuggestions(r.suggestions);
                    if (!r.suggestions.length) toast("No suggestion. Check AI Studio for the API key.", "info");
                  } catch (e) {
                    toast((e as Error).message, "error");
                  } finally {
                    setSuggesting(false);
                  }
                }}
              />
              <Button variant="primary" loading={sending} onClick={() => void send()} disabled={!text.trim() || (!w.open && !humanAgent)} icon={<Send className="size-4" />}>
                Send
              </Button>
            </div>
          </div>
        )}
      </div>
      <ContactPanel t={t.data} reload={() => t.reload(true)} open={details} onClose={() => setDetails(false)} />
    </div>
  );
}

function Bubble({ m }: { m: Msg }) {
  const mine = m.direction === "out";
  const atts = useMemo(() => {
    try {
      return m.attachments ? (JSON.parse(m.attachments) as { type: string; url: string | null }[]) : [];
    } catch {
      return [];
    }
  }, [m.attachments]);
  const label = m.source === "automation" ? (m.automation_name ?? "Automation") : m.source === "ai" ? "AI" : m.source === "manual" ? (m.sent_by_name ?? "You") : m.source === "echo" ? "Instagram app" : m.source === "broadcast" ? "Broadcast" : null;
  return (
    <div className={cx("flex", mine ? "justify-end" : "justify-start")}>
      <div className={cx("max-w-[72%]", mine && "items-end text-right")}>
        {atts
          .filter((a) => a.url && (a.type === "image" || a.type === "story"))
          .map((a, i) => (
            <a key={i} href={a.url!} target="_blank" rel="noreferrer noopener" className="mb-1 block">
              <img src={a.url!} alt="" referrerPolicy="no-referrer" className="max-h-60 rounded-2xl border border-line object-cover" />
            </a>
          ))}
        <div
          className={cx(
            "inline-block whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-left text-[14px] leading-relaxed",
            mine ? (m.status === "failed" ? "bg-red-500/15 text-red-200 ring-1 ring-red-500/30" : m.source === "ai" ? "bg-gradient-to-br from-zinc-400/25 to-zinc-400/25 ring-1 ring-zinc-400/20" : "brand-gradient text-white") : "bg-panel-3 text-fg",
          )}
        >
          {m.text}
          {m.reaction && <span className="ml-1">{m.reaction}</span>}
        </div>
        {mine && (
          <div className="mt-0.5 flex items-center justify-end gap-1.5 text-[10.5px] text-faint">
            {m.source === "ai" && <Bot className="size-3" />}
            {label}
            {m.status === "failed" ? <span className="text-red-400" title={m.error ?? ""}>· failed</span> : m.read_at ? <CheckCheck className="size-3 text-fg/85" /> : null}
          </div>
        )}
      </div>
    </div>
  );
}

function ContactPanel({ t, reload, open, onClose }: { t: Thread; reload: () => void; open: boolean; onClose: () => void }) {
  const c = t.contact;
  const toast = useToast();
  const { can } = useAuth();
  const [tag, setTag] = useState("");
  const [notes, setNotes] = useState(c.notes ?? "");
  useEffect(() => setNotes(c.notes ?? ""), [c.id, c.notes]);
  const attempt = useTry();
  const addTag = async () => {
    if (!tag.trim() || !(await attempt(() => api(`/contacts/${c.id}/tags`, { body: { add: [tag.trim()] } })))) return;
    setTag("");
    reload();
  };
  return (
    <>
    {open && <div className="fixed inset-0 z-40 bg-black/50 xl:hidden" onClick={onClose} />}
    <aside className={cx("min-h-0 w-[300px] shrink-0 overflow-y-auto scroll-thin border-l border-line xl:block", open ? "max-xl:fixed max-xl:inset-y-0 max-xl:right-0 max-xl:z-50 max-xl:w-[320px] max-xl:max-w-[88vw] max-xl:bg-panel max-xl:shadow-2xl" : "max-xl:hidden")}>
      <button type="button" onClick={onClose} aria-label="Close details" className="absolute right-3 top-3 rounded-lg p-2 text-muted hover:bg-fg/5 xl:hidden">
        <X className="size-4" />
      </button>
      <div className="flex flex-col items-center border-b border-line px-5 py-6 text-center">
        <Avatar src={c.picture} name={c.username ?? c.name} size={72} />
        <div className="mt-3 font-semibold">{c.name || "Instagram user"}</div>
        {c.username && (
          <a href={`https://instagram.com/${c.username}`} target="_blank" rel="noreferrer noopener" className="mt-0.5 inline-flex items-center gap-1 text-[13px] text-fg/85 hover:underline">
            @{c.username} <ExternalLink className="size-3" />
          </a>
        )}
        <div className="mt-3 flex flex-wrap justify-center gap-1.5">
          {c.follows_me ? <Badge color="green">Follows you</Badge> : <Badge>Not following</Badge>}
          {c.follower_count != null && <Badge color="blue">{c.follower_count.toLocaleString()} followers</Badge>}
          <Badge color="purple" className="capitalize">{(c.source ?? "dm").replace("_", " ")}</Badge>
        </div>
        <Link to={`/contacts/${c.id}`} className="mt-3 text-[12.5px] text-muted hover:text-fg">
          <User className="mr-1 inline size-3.5" />
          Full profile
        </Link>
      </div>

      <div className="space-y-5 p-5">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[13px] font-medium">AI replies</div>
            <div className="text-[12px] text-faint">For this person</div>
          </div>
          <Toggle
            checked={Boolean(c.ai_enabled)}
            disabled={!can("agent")}
            onChange={async (v) => {
              await attempt(() => api(`/inbox/conversations/${c.id}`, { method: "PATCH", body: { aiEnabled: v } }));
              reload();
            }}
          />
        </div>

        {c.ai_summary && (
          <div className="rounded-xl border border-zinc-400/20 bg-zinc-400/[0.06] p-3">
            <div className="mb-1 flex items-center gap-1.5 text-[12px] font-medium text-fg">
              <Sparkles className="size-3.5" /> AI memory
            </div>
            <p className="text-[13px] leading-relaxed text-fg/80">{c.ai_summary}</p>
          </div>
        )}

        <div>
          <div className="mb-2 flex items-center gap-1.5 text-[13px] font-medium">
            <Tag className="size-3.5" /> Tags
          </div>
          <div className="flex flex-wrap gap-1.5">
            {t.tags.map((x) => (
              <TagPill
                key={x.id}
                name={x.name}
                color={x.color}
                onRemove={can("agent") ? () => void attempt(() => api(`/contacts/${c.id}/tags`, { body: { remove: [x.name] } })).then(reload) : undefined}
              />
            ))}
            {!t.tags.length && <span className="text-[12px] text-faint">No tags</span>}
          </div>
          {can("agent") && (
            <div className="mt-2 flex gap-1.5">
              <Input value={tag} onChange={(e) => setTag(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addTag()} placeholder="Add tag" className="h-8 text-[13px]" />
              <Button size="sm" onClick={addTag}>
                Add
              </Button>
            </div>
          )}
        </div>

        <div className="space-y-1.5 text-[13px]">
          <div className="font-medium">Details</div>
          <Row k="Email" v={c.email} />
          <Row k="Phone" v={c.phone} />
          {t.fields.map((f) => (
            <Row key={f.key} k={f.name} v={f.value} />
          ))}
          <Row k="First seen" v={dateTime(c.first_seen_at)} />
        </div>

        <div>
          <div className="mb-1.5 text-[13px] font-medium">Notes</div>
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={async () => {
              if (notes === (c.notes ?? "")) return;
              if (await attempt(() => api(`/contacts/${c.id}`, { method: "PATCH", body: { notes } }), "Notes saved")) reload();
            }}
            placeholder="Private notes for your team"
            disabled={!can("agent")}
            className="min-h-[80px] text-[13px]"
          />
        </div>

        {t.runs.length > 0 && (
          <div>
            <div className="mb-2 text-[13px] font-medium">Automations</div>
            <div className="space-y-1.5">
              {t.runs.map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-2 text-[12.5px]">
                  <span className="truncate text-muted">{r.name}</span>
                  <Badge color={r.status === "done" ? "green" : r.status === "failed" ? "red" : r.status === "waiting" ? "yellow" : "gray"}>{r.status}</Badge>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
    </>
  );
}

function Row({ k, v }: { k: string; v: string | null | undefined }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-faint">{k}</span>
      <span className="truncate text-right text-fg/85">{v || "—"}</span>
    </div>
  );
}

export { ImageIcon };
