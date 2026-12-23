import { AtSign, Check, ExternalLink, Film, Hand, Heart, Images, Link2, Loader2, MessageCircle, MessageSquareReply, MessagesSquare, Play, Radio, RefreshCw, Search, Sparkles, Workflow } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { TriggerConfig, TriggerType } from "@shared/flow";
import { api, setCached, useApi } from "../lib/api";
import { compact, dateOnly } from "../lib/format";
import { Button, Input, Modal, cx } from "./ui";

export const TRIGGER_ICON: Record<TriggerType, ReactNode> = {
  comment: <MessageSquareReply />,
  live_comment: <Radio />,
  dm_keyword: <MessageCircle />,
  story_reply: <Film />,
  story_mention: <AtSign />,
  welcome: <Hand />,
  default: <MessagesSquare />,
  ref_url: <Link2 />,
  ice_breaker: <Sparkles />,
  none: <Workflow />,
};

export const TRIGGER_DESC: Record<TriggerType, string> = {
  comment: "Someone comments on a post or reel",
  live_comment: "Someone comments during your live",
  dm_keyword: "Someone DMs you a keyword or intent",
  story_reply: "Someone replies to your story",
  story_mention: "Someone mentions you in their story",
  welcome: "Someone DMs you for the first time",
  default: "A DM no other automation handled",
  ref_url: "Someone opens your ig.me link",
  ice_breaker: "Someone taps a conversation starter",
  none: "Only started by other automations",
};

export function triggerSummary(t: TriggerType, c: TriggerConfig): string {
  const scope = c.postScope === "specific" ? `${c.mediaIds?.length ?? 0} post(s)` : c.postScope === "next" ? "next post" : "all posts";
  if (t === "comment" || t === "live_comment" || t === "dm_keyword" || t === "story_reply") {
    if (c.matchMode === "any") return t === "comment" ? `Any comment · ${scope}` : "Any message";
    if (c.matchMode === "ai_intent") return `AI intent: ${c.intent ?? ""}`;
    const k = (c.keywords ?? []).join(", ");
    return `${k || "no keywords yet"}${t === "comment" ? ` · ${scope}` : ""}`;
  }
  if (t === "ref_url") return `ref=${c.ref ?? ""}`;
  return TRIGGER_DESC[t];
}

// ---------------------------------------------------------------- Posts & reels
export interface Media {
  id: string;
  caption: string | null;
  media_type: string | null; // IMAGE | VIDEO | CAROUSEL_ALBUM
  product_type: string | null; // FEED | REELS | STORY
  media_url: string | null;
  thumbnail_url: string | null;
  permalink: string | null;
  posted_at: number | null;
  like_count: number | null;
  comments_count: number | null;
}
export interface MediaResponse {
  media: Media[];
  usage: Record<string, { id: number; name: string; status: string }[]>;
  everyPost: { id: number; name: string; status: string }[];
  fetchedAt: number;
  error?: string;
}

export const thumbOf = (m: Pick<Media, "thumbnail_url" | "media_url" | "media_type">) => m.thumbnail_url ?? (m.media_type === "VIDEO" ? null : m.media_url);
export const isReel = (m: Pick<Media, "product_type" | "media_type">) => m.product_type === "REELS" || (m.media_type === "VIDEO" && m.product_type !== "STORY");
export const kindLabel = (m: Pick<Media, "product_type" | "media_type">) => (isReel(m) ? "Reel" : m.media_type === "CAROUSEL_ALBUM" ? "Carousel" : "Post");

export function useMedia(enabled = true) {
  return useApi<MediaResponse>(enabled ? "/instagram/media" : null);
}

export function MediaThumb({ m, size = 56, className, showKind = true }: { m: Media | undefined; size?: number | "fill"; className?: string; showKind?: boolean }) {
  const [broken, setBroken] = useState(false);
  const src = m ? thumbOf(m) : null;
  const style = size === "fill" ? undefined : { width: size, height: size };
  return (
    <div style={style} className={cx("relative shrink-0 overflow-hidden rounded-xl bg-panel-3 ring-1 ring-line", size === "fill" && "h-full w-full", className)}>
      {src && !broken ? (
        <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="h-full w-full object-cover" />
      ) : (
        <div className="grid h-full w-full place-items-center text-faint">{m && isReel(m) ? <Play className="size-4" /> : <Images className="size-4" />}</div>
      )}
      {m && showKind && isReel(m) && (
        <span className="absolute right-1 top-1 grid size-4 place-items-center rounded-full bg-black/60 text-white">
          <Play className="size-2.5 fill-current" />
        </span>
      )}
    </div>
  );
}

type Filter = "all" | "reels" | "posts" | "carousels" | "selected";

export function MediaPicker({ selected, onClose, onSave, title = "Choose posts & reels" }: { selected: string[]; onClose: () => void; onSave: (ids: string[]) => void; title?: string }) {
  const r = useMedia();
  const [sel, setSel] = useState(() => new Set(selected));
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const items = useMemo(() => {
    const all = r.data?.media ?? [];
    const query = q.trim().toLowerCase();
    return all.filter((m) => {
      if (filter === "reels" && !isReel(m)) return false;
      if (filter === "posts" && (isReel(m) || m.media_type === "CAROUSEL_ALBUM")) return false;
      if (filter === "carousels" && m.media_type !== "CAROUSEL_ALBUM") return false;
      if (filter === "selected" && !sel.has(m.id)) return false;
      return !query || (m.caption ?? "").toLowerCase().includes(query);
    });
  }, [r.data, filter, q, sel]);
  const count = (f: Filter) => (r.data?.media ?? []).filter((m) => (f === "reels" ? isReel(m) : f === "carousels" ? m.media_type === "CAROUSEL_ALBUM" : f === "posts" ? !isReel(m) && m.media_type !== "CAROUSEL_ALBUM" : f === "selected" ? sel.has(m.id) : true)).length;

  return (
    <Modal
      open
      onClose={onClose}
      wide="xl"
      title={title}
      subtitle="Tap to select. The automation only runs on comments under the posts you pick."
      footer={
        <>
          <span className="mr-auto self-center text-[12.5px] text-muted">{sel.size} selected</span>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon={<Check className="size-4" />}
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
      <div className="sticky -top-5 z-10 -mx-6 -mt-5 mb-4 flex flex-wrap items-center gap-2 border-b border-line bg-panel/95 px-6 py-3 backdrop-blur">
        <div className="inline-flex rounded-xl border border-line bg-panel-2 p-0.5">
          {(
            [
              ["all", "All"],
              ["reels", "Reels"],
              ["posts", "Posts"],
              ["carousels", "Carousels"],
              ["selected", "Selected"],
            ] as const
          ).map(([v, l]) => (
            <button key={v} onClick={() => setFilter(v)} className={cx("h-8 rounded-lg px-3 text-[12.5px] font-medium", filter === v ? "bg-panel-3 text-fg ring-1 ring-line-2" : "text-muted hover:text-fg")}>
              {l}
              <span className="ml-1 text-faint">{count(v)}</span>
            </button>
          ))}
        </div>
        <div className="relative min-w-[180px] flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search captions" className="h-9 pl-9" />
        </div>
        <Button
          size="sm"
          variant="ghost"
          loading={refreshing}
          icon={<RefreshCw className="size-3.5" />}
          onClick={async () => {
            setRefreshing(true);
            try {
              const d = await api<MediaResponse>("/instagram/media?refresh=1");
              setCached("/instagram/media", d);
              r.setData(d);
            } finally {
              setRefreshing(false);
            }
          }}
        >
          Refresh
        </Button>
      </div>
      {r.loading && !r.data && (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="aspect-[4/5] animate-pulse rounded-xl bg-panel-3" />
          ))}
        </div>
      )}
      {r.data?.error && <p className="mb-3 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-300">Instagram: {r.data.error}</p>}
      {r.data && !items.length && <p className="py-10 text-center text-sm text-muted">{r.data.media.length ? "Nothing matches." : "No posts found. Is Instagram connected?"}</p>}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
        {items.map((m) => {
          const on = sel.has(m.id);
          const used = r.data?.usage[m.id] ?? [];
          return (
            <button
              key={m.id}
              onClick={() => {
                const n = new Set(sel);
                if (on) n.delete(m.id);
                else n.add(m.id);
                setSel(n);
              }}
              className={cx("group relative aspect-[4/5] overflow-hidden rounded-xl bg-panel-3 text-left outline-none ring-offset-2 ring-offset-panel transition", on ? "ring-2 ring-fg" : "ring-1 ring-line hover:ring-line-2")}
            >
              <MediaThumb m={m} size="fill" className="!rounded-none !ring-0" showKind={false} />
              <div className="absolute inset-x-0 top-0 flex items-center justify-between p-1.5">
                <span className="rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur">{kindLabel(m)}</span>
                <span className={cx("grid size-5 place-items-center rounded-full border text-[11px] transition", on ? "border-transparent bg-white text-black" : "border-white/60 bg-black/30 text-transparent group-hover:text-white/70")}>✓</span>
              </div>
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent p-2 pt-6">
                <div className="line-clamp-2 text-[11px] leading-snug text-white/90">{m.caption || <span className="text-white/50">No caption</span>}</div>
                <div className="mt-1 flex items-center gap-2 text-[10px] text-white/60">
                  {m.like_count != null && (
                    <span className="inline-flex items-center gap-0.5">
                      <Heart className="size-2.5" />
                      {compact(m.like_count)}
                    </span>
                  )}
                  {m.comments_count != null && (
                    <span className="inline-flex items-center gap-0.5">
                      <MessageCircle className="size-2.5" />
                      {compact(m.comments_count)}
                    </span>
                  )}
                  <span className="ml-auto">{m.posted_at ? dateOnly(m.posted_at) : ""}</span>
                </div>
                {used.length > 0 && <div className="mt-1 truncate rounded bg-white/15 px-1 py-0.5 text-[9.5px] text-white">⚡ {used.map((u) => u.name).join(", ")}</div>}
              </div>
              {m.permalink && (
                <a
                  href={m.permalink}
                  target="_blank"
                  rel="noreferrer noopener"
                  onClick={(e) => e.stopPropagation()}
                  className="absolute bottom-14 right-1.5 hidden size-6 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80 group-hover:grid"
                  title="Open on Instagram"
                >
                  <ExternalLink className="size-3" />
                </a>
              )}
            </button>
          );
        })}
      </div>
      {refreshing && <Loader2 className="mx-auto mt-4 size-5 animate-spin text-muted" />}
    </Modal>
  );
}

// Strip of the selected posts, shown in the trigger panel and on the canvas.
export function SelectedMedia({ ids, onRemove, size = 52, max = 8 }: { ids: string[]; onRemove?: (id: string) => void; size?: number; max?: number }) {
  const r = useMedia(ids.length > 0);
  const byId = useMemo(() => new Map((r.data?.media ?? []).map((m) => [m.id, m])), [r.data]);
  if (!ids.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {ids.slice(0, max).map((id) => {
        const m = byId.get(id);
        return (
          <div key={id} className="group relative" title={m?.caption ?? id}>
            <MediaThumb m={m} size={size} />
            {onRemove && (
              <button onClick={() => onRemove(id)} className="absolute -right-1.5 -top-1.5 hidden size-5 place-items-center rounded-full bg-fg text-[11px] font-bold text-bg shadow group-hover:grid" aria-label="Remove">
                ×
              </button>
            )}
          </div>
        );
      })}
      {ids.length > max && <div style={{ width: size, height: size }} className="grid place-items-center rounded-xl bg-panel-3 text-[12px] text-muted ring-1 ring-line">+{ids.length - max}</div>}
    </div>
  );
}
