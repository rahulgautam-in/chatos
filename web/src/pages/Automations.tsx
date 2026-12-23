import { Bot, Copy, ExternalLink, Folder, Heart, LayoutGrid, List, MessageCircle, MoreHorizontal, Plus, RefreshCw, Search, Trash2, Clapperboard, Zap, Play, Pencil } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "../lib/brandRoutes";
import { api, prefetch, setCached, useApi } from "../lib/api";
import { useAuth } from "../lib/auth";
import { agoText, compact, dateOnly, fmtNum, fmtPct } from "../lib/format";
import { Badge, Button, Card, Confirm, Empty, Input, Modal, PageHeader, PageLoader, StatusBadge, Tabs, Toggle, cx, useToast, useTry } from "../components/ui";
import { TRIGGER_LABELS, type TriggerConfig, type TriggerType } from "@shared/flow";
import { BrandChip } from "../components/BrandSwitcher";
import { MediaThumb, TRIGGER_DESC, TRIGGER_ICON, isReel, kindLabel, triggerSummary, useMedia, type Media, type MediaResponse } from "../components/media";

interface A {
  id: number;
  name: string;
  status: string;
  trigger_type: TriggerType;
  trigger_config: TriggerConfig;
  folder_id: number | null;
  updated_at: number;
  runs: number;
  runs30: number;
  sent: number;
  clicks: number;
}
type View = "list" | "cards" | "posts";

export default function AutomationsPage() {
  const list = useApi<{ automations: A[]; folders: { id: number; name: string }[]; media: Media[] }>("/automations");
  const { can } = useAuth();
  const toast = useToast();
  const attempt = useTry();
  const [tab, setTab] = useState<"all" | "live" | "draft" | "paused">("all");
  const [view, setView] = useState<View>(() => (localStorage.getItem("ac_auto_view") as View) ?? "list");
  const [q, setQ] = useState("");
  const [folder, setFolder] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [del, setDel] = useState<A | null>(null);
  const nav = useNavigate();
  useEffect(() => localStorage.setItem("ac_auto_view", view), [view]);
  const media = useMedia();
  const mediaById = useMemo(() => new Map([...(list.data?.media ?? []), ...(media.data?.media ?? [])].map((m) => [m.id, m])), [list.data, media.data]);

  const items = (list.data?.automations ?? []).filter((a) => (tab === "all" || a.status === tab) && (!q || `${a.name} ${(a.trigger_config.keywords ?? []).join(" ")}`.toLowerCase().includes(q.toLowerCase())) && (folder === null || a.folder_id === folder));
  const counts = (s: string) => list.data?.automations.filter((a) => a.status === s).length ?? 0;

  async function setStatus(a: A, live: boolean) {
    // Optimistic: flip the switch now, roll back if the server says no.
    list.setData((d) => (d ? { ...d, automations: d.automations.map((x) => (x.id === a.id ? { ...x, status: live ? "live" : "paused" } : x)) } : d));
    try {
      await api(`/automations/${a.id}/status`, { body: { status: live ? "live" : "paused" } });
      toast(live ? `"${a.name}" is live` : `"${a.name}" paused`);
    } catch (e) {
      toast((e as Error).message, "error");
      void list.reload(true);
    }
  }
  const open = (a: A) => nav(`/automations/${a.id}`);
  const warm = (a: A) => prefetch(`/automations/${a.id}`);
  const thumbsFor = (a: A) => (a.trigger_type === "comment" || a.trigger_type === "live_comment") && a.trigger_config.postScope !== "any" ? (a.trigger_config.mediaIds ?? []).map((id) => mediaById.get(id) ?? ({ id } as Media)) : [];
  // Reels and posts that have a live automation, newest first: the "what's running where" strip.
  const liveOnReels = useMemo(() => {
    const out: { m: Media; a: A }[] = [];
    for (const a of list.data?.automations ?? []) {
      if (a.status !== "live" || (a.trigger_type !== "comment" && a.trigger_type !== "live_comment") || a.trigger_config.postScope === "any") continue;
      for (const id of a.trigger_config.mediaIds ?? []) {
        const m = mediaById.get(id);
        if (m) out.push({ m, a });
      }
    }
    return out.sort((x, y) => (y.m.posted_at ?? 0) - (x.m.posted_at ?? 0)).slice(0, 24);
  }, [list.data, mediaById]);
  const menu = (a: A) =>
    can("manager") && (
      <RowMenu
        onOpen={() => open(a)}
        onDuplicate={async () => {
          await attempt(async () => {
            const r = await api<{ id: number }>(`/automations/${a.id}/duplicate`, { body: {} });
            nav(`/automations/${r.id}`);
          });
        }}
        onDelete={() => setDel(a)}
      />
    );

  return (
    <div>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2.5">
            Automations <BrandChip />
          </span>
        }
        subtitle="Each person runs a comment automation once, so nobody gets spammed."
        actions={
          can("manager") && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
              New automation
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        {view !== "posts" && (
          <Tabs
            value={tab}
            onChange={setTab}
            items={[
              { value: "all", label: "All", count: list.data?.automations.length },
              { value: "live", label: "Live", count: counts("live") },
              { value: "draft", label: "Drafts", count: counts("draft") },
              { value: "paused", label: "Paused", count: counts("paused") },
            ]}
          />
        )}
        <div className="inline-flex rounded-xl border border-line bg-panel-2 p-0.5">
          {(
            [
              ["list", <List key="l" className="size-4" />, "List"],
              ["cards", <LayoutGrid key="c" className="size-4" />, "Cards"],
              ["posts", <Clapperboard key="p" className="size-4" />, "By reel"],
            ] as const
          ).map(([v, icon, l]) => (
            <button key={v} onClick={() => setView(v)} className={cx("flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium", view === v ? "bg-panel-3 text-fg ring-1 ring-line-2" : "text-muted hover:text-fg")}>
              {icon}
              {l}
            </button>
          ))}
        </div>
        {view !== "posts" && (list.data?.folders.length ?? 0) > 0 && (
          <div className="flex gap-1.5">
            <button onClick={() => setFolder(null)} className={cx("h-8 rounded-lg px-3 text-[13px]", folder === null ? "bg-fg/10 text-fg" : "text-muted")}>
              All folders
            </button>
            {list.data!.folders.map((f) => (
              <button key={f.id} onClick={() => setFolder(f.id)} className={cx("inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px]", folder === f.id ? "bg-fg/10 text-fg" : "text-muted")}>
                <Folder className="size-3.5" /> {f.name}
              </button>
            ))}
          </div>
        )}
        {view !== "posts" && (
          <div className="relative ml-auto w-64">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or keyword" className="pl-9" />
          </div>
        )}
      </div>

      {view !== "posts" && tab !== "draft" && tab !== "paused" && liveOnReels.length > 0 && (
        <div className="mb-5">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-[13px] font-semibold">
              Live on your reels <span className="font-normal text-faint">· {liveOnReels.length}</span>
            </div>
            <button onClick={() => setView("posts")} className="text-[12.5px] text-muted hover:text-fg">
              See every reel →
            </button>
          </div>
          <div className="flex gap-3 overflow-x-auto scroll-thin pb-2">
            {liveOnReels.map(({ m, a }) => (
              <button key={`${m.id}-${a.id}`} onClick={() => open(a)} onMouseEnter={() => warm(a)} className="group w-[116px] shrink-0 text-left" title={`${a.name} · ${m.caption ?? ""}`}>
                <div className="relative aspect-[9/14] overflow-hidden rounded-xl ring-1 ring-line transition group-hover:ring-fg/40">
                  <MediaThumb m={m} size="fill" className="!rounded-none !ring-0" showKind={false} />
                  <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-md bg-white px-1.5 py-0.5 text-[10px] font-semibold text-black">
                    <span className="size-1.5 animate-pulse rounded-full bg-black" /> LIVE
                  </span>
                  {isReel(m) && (
                    <span className="absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-black/60 text-white">
                      <Play className="size-2.5 fill-current" />
                    </span>
                  )}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent p-2 pt-6 text-[10.5px] text-white/80">{dateOnly(m.posted_at)}</div>
                </div>
                <div className="mt-1.5 truncate text-[12px] font-medium">{a.name}</div>
                <div className="truncate text-[11px] text-faint">{(a.trigger_config.keywords ?? []).join(", ") || (a.trigger_config.matchMode === "any" ? "any comment" : "")}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      {view === "posts" ? (
        <PostsView automations={list.data?.automations ?? []} />
      ) : !list.data ? (
        <PageLoader />
      ) : items.length === 0 ? (
        <Card>
          <Empty
            icon={<Zap />}
            title={list.data.automations.length ? "Nothing here" : "Create your first automation"}
            text="Start from a proven template like Comment → DM link, or build your own flow from scratch."
            action={
              can("manager") && (
                <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
                  New automation
                </Button>
              )
            }
          />
        </Card>
      ) : view === "cards" ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((a) => {
            const ms = thumbsFor(a);
            return (
              <div key={a.id} role="button" tabIndex={0} onClick={() => open(a)} onKeyDown={(e) => e.key === "Enter" && open(a)} onMouseEnter={() => warm(a)} className="group relative cursor-pointer rounded-2xl border border-line bg-panel p-4 transition hover:-translate-y-0.5 hover:border-line-2">
                <div className="flex items-start gap-3">
                  <TargetThumb a={a} ms={ms} size={56} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{a.name}</div>
                    <div className="mt-0.5 line-clamp-2 text-[12.5px] text-muted">
                      {TRIGGER_LABELS[a.trigger_type]} · {triggerSummary(a.trigger_type, a.trigger_config)}
                    </div>
                  </div>
                  <div onClick={(e) => e.stopPropagation()}>{menu(a)}</div>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                  {[
                    [fmtNum(a.runs30), "Runs 30d"],
                    [fmtNum(a.runs), "All runs"],
                    [a.sent ? fmtPct(a.clicks / a.sent) : "—", "CTR"],
                  ].map(([v, k]) => (
                    <div key={k} className="rounded-xl bg-panel-2 py-2">
                      <div className="text-[14px] font-semibold tabular-nums">{v}</div>
                      <div className="text-[10.5px] text-faint">{k}</div>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex items-center justify-between" onClick={(e) => e.stopPropagation()}>
                  {a.status === "draft" ? <StatusBadge status="draft" /> : <Toggle checked={a.status === "live"} onChange={(v) => setStatus(a, v)} disabled={!can("manager")} label={<StatusBadge status={a.status} />} />}
                  <span className="text-[11.5px] text-faint">edited {agoText(a.updated_at)}</span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-[12px] text-faint">
                <th className="px-5 py-3 font-medium">Automation</th>
                <th className="hidden whitespace-nowrap px-3 py-3 font-medium lg:table-cell">Runs (30d)</th>
                <th className="hidden whitespace-nowrap px-3 py-3 font-medium md:table-cell">Total runs</th>
                <th className="hidden whitespace-nowrap px-3 py-3 font-medium md:table-cell">CTR</th>
                <th className="hidden whitespace-nowrap px-3 py-3 font-medium lg:table-cell">Edited</th>
                <th className="px-3 py-3 font-medium">Status</th>
                <th className="w-12" />
              </tr>
            </thead>
            <tbody>
              {items.map((a) => {
                const ms = thumbsFor(a);
                return (
                  <tr key={a.id} onClick={() => open(a)} onMouseEnter={() => warm(a)} className="cursor-pointer border-b border-line last:border-0 hover:bg-fg/[0.025]">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <TargetThumb a={a} ms={ms} size={44} />
                        <div className="min-w-0">
                          <div className="truncate font-medium">{a.name}</div>
                          <div className="truncate text-[12px] text-faint">
                            {TRIGGER_LABELS[a.trigger_type]} · {triggerSummary(a.trigger_type, a.trigger_config)}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="hidden px-3 py-3 tabular-nums lg:table-cell">{fmtNum(a.runs30)}</td>
                    <td className="hidden px-3 py-3 tabular-nums md:table-cell">{fmtNum(a.runs)}</td>
                    <td className="hidden px-3 py-3 tabular-nums md:table-cell">{a.sent ? fmtPct(a.clicks / a.sent) : "—"}</td>
                    <td className="hidden whitespace-nowrap px-3 py-3 text-muted lg:table-cell">{agoText(a.updated_at)}</td>
                    <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                      {a.status === "draft" ? <StatusBadge status="draft" /> : <Toggle checked={a.status === "live"} onChange={(v) => setStatus(a, v)} disabled={!can("manager")} label={<StatusBadge status={a.status} />} />}
                    </td>
                    <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                      {menu(a)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      <NewAutomation open={creating} onClose={() => setCreating(false)} />
      <Confirm
        open={Boolean(del)}
        danger
        title="Delete automation?"
        text={`"${del?.name}" will stop running and move to trash. Its stats stay in your reports.`}
        confirmLabel="Delete"
        onClose={() => setDel(null)}
        onConfirm={async () => {
          await attempt(() => api(`/automations/${del!.id}/status`, { body: { status: "trash" } }), "Deleted");
          void list.reload(true);
        }}
      />
    </div>
  );
}

// Your posts and reels, each with the automations that run on it. One click adds an automation to a reel.
function PostsView({ automations }: { automations: A[] }) {
  const r = useMedia();
  const nav = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const [filter, setFilter] = useState<"all" | "reels" | "posts" | "automated" | "free">("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const statusOf = useMemo(() => new Map(automations.map((a) => [a.id, a.status])), [automations]);
  const media = (r.data?.media ?? []).filter((m) => {
    const used = (r.data?.usage[m.id] ?? []).length > 0;
    if (filter === "reels") return isReel(m);
    if (filter === "posts") return !isReel(m);
    if (filter === "automated") return used;
    if (filter === "free") return !used;
    return true;
  });
  const every = (r.data?.everyPost ?? []).filter((a) => (statusOf.get(a.id) ?? a.status) !== "trash");

  async function addFor(m: Media) {
    setBusy(m.id);
    try {
      const x = await api<{ id: number }>("/automations", { body: { template: "comment_link", mediaIds: [m.id], name: `${kindLabel(m)}: ${(m.caption ?? "").split("\n")[0].slice(0, 40) || dateOnly(m.posted_at)}` } });
      nav(`/automations/${x.id}`);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl border border-line bg-panel-2 p-0.5">
          {(
            [
              ["all", "All"],
              ["reels", "Reels"],
              ["posts", "Posts"],
              ["automated", "With automation"],
              ["free", "Without"],
            ] as const
          ).map(([v, l]) => (
            <button key={v} onClick={() => setFilter(v)} className={cx("h-8 rounded-lg px-3 text-[12.5px] font-medium", filter === v ? "bg-panel-3 text-fg ring-1 ring-line-2" : "text-muted hover:text-fg")}>
              {l}
            </button>
          ))}
        </div>
        {every.length > 0 && (
          <span className="rounded-xl border border-line bg-panel-2 px-3 py-1.5 text-[12.5px] text-muted">
            ⚡ Running on every post: {every.map((a) => a.name).join(", ")}
          </span>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto"
          loading={refreshing}
          icon={<RefreshCw className="size-3.5" />}
          onClick={async () => {
            setRefreshing(true);
            try {
              const d = await api<MediaResponse>("/instagram/media?refresh=1");
              setCached("/instagram/media", d);
              r.setData(d);
            } catch (e) {
              toast((e as Error).message, "error");
            } finally {
              setRefreshing(false);
            }
          }}
        >
          Refresh from Instagram
        </Button>
      </div>
      {r.data?.error && <p className="mb-3 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-300">Instagram: {r.data.error}</p>}
      {!r.data ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="aspect-[4/5] animate-pulse rounded-2xl bg-panel-3" />
          ))}
        </div>
      ) : !media.length ? (
        <Card>
          <Empty icon={<Clapperboard />} title="No posts here" text="Connect Instagram in Settings, or change the filter." />
        </Card>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
          {media.map((m) => {
            const used = r.data!.usage[m.id] ?? [];
            return (
              <div key={m.id} className="group overflow-hidden rounded-2xl border border-line bg-panel transition hover:border-line-2">
                <div className="relative aspect-[4/5]">
                  <MediaThumb m={m} size="fill" className="!rounded-none !ring-0" showKind={false} />
                  <div className="absolute inset-x-0 top-0 flex items-center justify-between p-2">
                    <span className="rounded-md bg-black/60 px-1.5 py-0.5 text-[10.5px] font-medium text-white backdrop-blur">{kindLabel(m)}</span>
                    {used.some((u) => (statusOf.get(u.id) ?? u.status) === "live") && <span className="rounded-md bg-white px-1.5 py-0.5 text-[10.5px] font-semibold text-black">⚡ Live</span>}
                  </div>
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent p-2.5 pt-10">
                    <div className="line-clamp-2 text-[11.5px] leading-snug text-white/90">{m.caption || "No caption"}</div>
                    <div className="mt-1 flex items-center gap-2.5 text-[10.5px] text-white/65">
                      {m.like_count != null && (
                        <span className="inline-flex items-center gap-0.5">
                          <Heart className="size-3" />
                          {compact(m.like_count)}
                        </span>
                      )}
                      {m.comments_count != null && (
                        <span className="inline-flex items-center gap-0.5">
                          <MessageCircle className="size-3" />
                          {compact(m.comments_count)}
                        </span>
                      )}
                      <span className="ml-auto">{dateOnly(m.posted_at)}</span>
                      {m.permalink && (
                        <a href={m.permalink} target="_blank" rel="noreferrer noopener" className="text-white/80 hover:text-white" title="Open on Instagram">
                          <ExternalLink className="size-3" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
                <div className="space-y-1.5 p-2.5">
                  {used.map((u) => (
                    <button key={u.id} onClick={() => nav(`/automations/${u.id}`)} onMouseEnter={() => prefetch(`/automations/${u.id}`)} className="flex w-full items-center gap-2 rounded-lg bg-panel-2 px-2 py-1.5 text-left text-[12px] hover:bg-panel-3">
                      <span className={cx("size-1.5 shrink-0 rounded-full", (statusOf.get(u.id) ?? u.status) === "live" ? "bg-fg" : "bg-zinc-600")} />
                      <span className="truncate">{u.name}</span>
                    </button>
                  ))}
                  {can("manager") && (
                    <button disabled={busy === m.id} onClick={() => addFor(m)} className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-line-2 py-1.5 text-[12px] text-muted transition hover:border-fg/40 hover:text-fg disabled:opacity-50">
                      <Plus className="size-3.5" /> {busy === m.id ? "Creating…" : used.length ? "Add another" : "Automate this"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// What an automation listens to, as a picture: the reel/post thumbnails it's bound to (stacked), an
// "all posts" tile, or the trigger icon.
function TargetThumb({ a, ms, size }: { a: A; ms: Media[]; size: number }) {
  const isComment = a.trigger_type === "comment" || a.trigger_type === "live_comment";
  if (ms.length) {
    const shown = ms.slice(0, 3);
    const more = ms.length - shown.length;
    return (
      <div className="relative shrink-0" style={{ width: size + (shown.length - 1) * 10, height: size }}>
        {shown.map((m, i) => (
          <div key={m.id} className="absolute top-0" style={{ left: i * 10, zIndex: 3 - i }}>
            <MediaThumb m={m} size={size} className={cx(i > 0 && "ring-2 !ring-panel opacity-80")} showKind={i === 0} />
          </div>
        ))}
        {more > 0 && <span className="absolute -bottom-1 -right-1 z-10 rounded-md bg-fg px-1 text-[10px] font-semibold text-bg">+{more}</span>}
      </div>
    );
  }
  if (isComment)
    return (
      <span title={a.trigger_config.postScope === "next" ? "Your next post" : "Every post and reel"} style={{ width: size, height: size }} className="grid shrink-0 place-items-center rounded-xl bg-fg/5 text-center text-[9.5px] font-semibold uppercase leading-tight tracking-wide text-muted ring-1 ring-line">
        {a.trigger_config.postScope === "next" ? (
          <span>
            Next
            <br />
            post
          </span>
        ) : (
          <span>
            All
            <br />
            posts
          </span>
        )}
      </span>
    );
  return (
    <span style={{ width: size, height: size }} className="grid shrink-0 place-items-center rounded-xl bg-fg/5 text-fg ring-1 ring-line [&>svg]:size-[18px]">
      {TRIGGER_ICON[a.trigger_type]}
    </span>
  );
}

function RowMenu({ onDuplicate, onDelete, onOpen }: { onDuplicate: () => void; onDelete: () => void; onOpen?: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen(!open)} className="rounded-lg p-1.5 text-muted hover:bg-fg/5 hover:text-fg" aria-label="More">
        <MoreHorizontal className="size-4" />
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 w-44 overflow-hidden rounded-xl border border-line-2 bg-panel p-1 shadow-2xl shadow-black/40 animate-in">
          {onOpen && (
            <button onClick={() => (setOpen(false), onOpen())} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] hover:bg-fg/[0.06]">
              <Pencil className="size-3.5 text-muted" /> Edit
            </button>
          )}
          <button onClick={() => (setOpen(false), onDuplicate())} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] hover:bg-fg/[0.06]">
            <Copy className="size-3.5 text-muted" /> Duplicate
          </button>
          <div className="my-1 h-px bg-line" />
          <button onClick={() => (setOpen(false), onDelete())} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-red-400 hover:bg-red-500/10">
            <Trash2 className="size-3.5" /> Delete
          </button>
        </div>
      )}
    </div>
  );
}

interface Tpl {
  id: string;
  name: string;
  description: string;
  trigger_type: TriggerType;
  category: string;
}

function NewAutomation({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useApi<{ templates: Tpl[] }>(open ? "/automations/templates" : null);
  const nav = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [cat, setCat] = useState("All");
  const create = async (body: object, key: string) => {
    setBusy(key);
    try {
      const r = await api<{ id: number }>("/automations", { body });
      nav(`/automations/${r.id}`);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };
  const cats = ["All", "Grow", "Convert", "Engage", "AI"];
  return (
    <Modal open={open} onClose={onClose} title="New automation" subtitle="Start from a template or build from scratch" wide="xl">
      <div className="mb-4 flex gap-1.5">
        {cats.map((c) => (
          <button key={c} onClick={() => setCat(c)} className={cx("h-8 rounded-full px-3.5 text-[13px] font-medium", cat === c ? "bg-fg/10 text-fg ring-1 ring-line-2" : "text-muted hover:bg-fg/5")}>
            {c === "AI" ? (
              <>
                <Bot className="mr-1 inline size-3.5" />
                AI
              </>
            ) : (
              c
            )}
          </button>
        ))}
      </div>
      {!t.data ? (
        <PageLoader />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {t.data.templates
            .filter((x) => cat === "All" || x.category === cat)
            .map((x) => (
              <button key={x.id} disabled={Boolean(busy)} onClick={() => create({ template: x.id }, x.id)} className="group rounded-2xl border border-line bg-panel-2 p-4 text-left transition hover:-translate-y-0.5 hover:border-line-2 hover:bg-panel-3">
                <div className="flex items-center justify-between">
                  <span className="grid size-9 place-items-center rounded-xl brand-gradient [&>svg]:size-4">{TRIGGER_ICON[x.trigger_type]}</span>
                  <Badge color={x.category === "AI" ? "pink" : "purple"}>{x.category}</Badge>
                </div>
                <div className="mt-3 font-medium">{x.name}</div>
                <p className="mt-1 text-[13px] leading-relaxed text-muted">{x.description}</p>
                {busy === x.id && <div className="mt-2 text-[12px] text-fg/85">Creating…</div>}
              </button>
            ))}
        </div>
      )}
      <div className="mt-6">
        <div className="mb-3 text-[13px] font-semibold text-muted">Or start from scratch with a trigger</div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(TRIGGER_LABELS) as TriggerType[])
            .filter((k) => k !== "none")
            .map((k) => (
              <button key={k} disabled={Boolean(busy)} onClick={() => create({ trigger_type: k, name: TRIGGER_LABELS[k] }, k)} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2.5 text-left hover:border-line-2 hover:bg-fg/[0.03]">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-fg/5 text-fg [&>svg]:size-4">{TRIGGER_ICON[k]}</span>
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-medium">{TRIGGER_LABELS[k]}</span>
                  <span className="block truncate text-[12px] text-faint">{TRIGGER_DESC[k]}</span>
                </span>
              </button>
            ))}
        </div>
      </div>
    </Modal>
  );
}
