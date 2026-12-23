import { BadgeCheck, Download, ExternalLink, Grid2x2, LayoutGrid, List, MessageCircle, Search, SlidersHorizontal, Tag, Trash2, Users, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Link, useNavigate } from "../lib/brandRoutes";
import { api, getBrand, prefetch, useApi } from "../lib/api";
import { BrandChip } from "../components/BrandSwitcher";
import { useAuth } from "../lib/auth";
import { ago, dateTime, fmtNum } from "../lib/format";
import { Avatar, Badge, Button, Card, Confirm, Empty, Field, Input, PageHeader, PageLoader, Select, Textarea, TagPill, Toggle, cx, useToast, useTry } from "../components/ui";
import { TagsFieldsModal } from "./settings/TagsFields";

interface Row {
  id: string;
  username: string | null;
  name: string | null;
  picture: string | null;
  status: string;
  source: string | null;
  follows_me: number | null;
  follower_count: number | null;
  email: string | null;
  phone: string | null;
  first_seen_at: number;
  last_interaction_at: number | null;
  last_inbound_at: number | null;
  message_count: number;
  tags: string[];
}

const sourceLabel = (v: string | null) => (!v || v === "dm" ? "DM" : v.charAt(0).toUpperCase() + v.slice(1).replace(/_/g, " "));

export default function ContactsPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ q: "", tag: new URLSearchParams(window.location.search).get("tag") ?? "", source: "", follows: "", window: "", hasEmail: "", status: "", sort: "recent" });
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulkTag, setBulkTag] = useState("");
  const [q, setQ] = useState("");
  const [view, setView] = useState<View>(() => (localStorage.getItem("ac_contacts_view") as View) ?? "list");
  useEffect(() => localStorage.setItem("ac_contacts_view", view), [view]);
  const toggle = (cid: string, on: boolean) => {
    const n = new Set(sel);
    if (on) n.add(cid);
    else n.delete(cid);
    setSel(n);
  };
  useEffect(() => {
    const t = setTimeout(() => {
      setF((x) => (x.q === q ? x : { ...x, q }));
      setPage((p) => (f.q === q ? p : 0));
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  const qs = new URLSearchParams(Object.entries({ ...f, page: String(page) }).filter(([, v]) => v)).toString();
  const fresh = useApi<{ contacts: Row[]; total: number }>(`/contacts?${qs}`);
  // Keep the last results on screen while a new search loads.
  const last = useRef(fresh.data);
  if (fresh.data) last.current = fresh.data;
  const list = { ...fresh, data: fresh.data ?? last.current };
  const attempt = useTry();
  const [params, setParams] = useSearchParams();
  const [manage, setManage] = useState(params.get("manage") === "1");
  useEffect(() => {
    if (params.get("manage")) setParams({}, { replace: true });
  }, [params, setParams]);
  const active = [f.tag, f.source, f.follows, f.status, f.window, f.hasEmail].filter(Boolean).length;
  const [filters, setFilters] = useState(active > 0);
  const bulk = async (change: { addTag?: string; removeTag?: string }, done: string) => {
    if (!(await attempt(() => api("/contacts/bulk", { body: { ids: [...sel], ...change } }), done))) return;
    setSel(new Set());
    setBulkTag("");
    void fresh.reload(true);
    void tags.reload(true);
  };
  const tags = useApi<{ tags: { id: number; name: string; count: number }[] }>("/settings/tags");
  const set = (k: keyof typeof f) => (v: string) => {
    setPage(0);
    setF({ ...f, [k]: v });
  };

  return (
    <div>
      <TagsFieldsModal open={manage} onClose={() => setManage(false)} onChanged={() => (void tags.reload(true), void fresh.reload(true))} />
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2.5">
            Contacts <BrandChip />
          </span>
        }
        subtitle={list.data ? `${fmtNum(list.data.total)} ${list.data.total === 1 ? "person" : "people"}` : undefined}
        actions={
          <>
            <Button variant="outline" icon={<Tag className="size-4" />} onClick={() => setManage(true)}>
              Tags and fields
            </Button>
            {can("manager") && (
            <a href={`/api/contacts/export?${qs}&brand=${getBrand() ?? ""}`}>
              <Button icon={<Download className="size-4" />}>Export</Button>
            </a>
            )}
          </>
        }
      />
      <Card>
        <div className="space-y-3 border-b border-line p-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, username, email, phone" className="pl-9" />
            </div>
            <Select value={f.sort} onChange={(e) => set("sort")(e.target.value)} className="w-44" aria-label="Sort by">
              <option value="recent">Recent activity</option>
              <option value="new">Newest</option>
              <option value="messages">Most messages</option>
              <option value="name">Username A-Z</option>
            </Select>
            <Button variant={active ? "secondary" : "outline"} aria-expanded={filters} icon={<SlidersHorizontal className="size-4" />} onClick={() => setFilters(!filters)}>
              Filters{active ? ` (${active})` : ""}
            </Button>
            <ViewSwitch value={view} onChange={setView} />
          </div>
          {filters && (
            <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
              <Select value={f.tag} onChange={(e) => set("tag")(e.target.value)} aria-label="Tag">
                <option value="">All tags</option>
                {tags.data?.tags.map((t) => (
                  <option key={t.id} value={t.id}>
                    {`${t.name} (${t.count})`}
                  </option>
                ))}
              </Select>
              <Select value={f.source} onChange={(e) => set("source")(e.target.value)} aria-label="Source">
                <option value="">Any source</option>
                <option value="comment">Comment</option>
                <option value="dm">DM</option>
                <option value="story_reply">Story reply</option>
                <option value="ref">Ref link</option>
              </Select>
              <Select value={f.follows} onChange={(e) => set("follows")(e.target.value)} aria-label="Follow status">
                <option value="">Followers and others</option>
                <option value="1">Follows you</option>
                <option value="0">Not following</option>
              </Select>
              <Select value={f.status} onChange={(e) => set("status")(e.target.value)} aria-label="Status">
                <option value="">Any status</option>
                <option value="subscribed">Subscribed</option>
                <option value="unsubscribed">Unsubscribed</option>
                <option value="blocked">Blocked</option>
              </Select>
              <Select value={f.window} onChange={(e) => set("window")(e.target.value)} aria-label="Reply window">
                <option value="">Any time</option>
                <option value="1">Can message now (24h)</option>
              </Select>
              <Select value={f.hasEmail} onChange={(e) => set("hasEmail")(e.target.value)} aria-label="Email">
                <option value="">With or without email</option>
                <option value="1">Has email</option>
              </Select>
              {active > 0 && (
                <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => (setPage(0), setF({ ...f, tag: "", source: "", follows: "", status: "", window: "", hasEmail: "" }))}>
                  Clear filters
                </Button>
              )}
            </div>
          )}
        </div>

        {sel.size > 0 && can("manager") && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-zinc-400/[0.06] px-4 py-2.5 text-sm">
            <span className="font-medium">{sel.size} selected</span>
            <Input value={bulkTag} onChange={(e) => setBulkTag(e.target.value)} placeholder="Tag name" className="h-8 w-40 text-[13px]" />
            <Button
              size="sm"
              icon={<Tag className="size-3.5" />}
              disabled={!bulkTag.trim()}
              onClick={() => bulk({ addTag: bulkTag.trim() }, `Tagged ${sel.size} contacts`)}
            >
              Add tag
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!bulkTag.trim()}
              onClick={() => bulk({ removeTag: bulkTag.trim() }, "Tag removed")}
            >
              Remove tag
            </Button>
            <button className="ml-auto text-muted hover:text-fg" onClick={() => setSel(new Set())}>
              <X className="size-4" />
            </button>
          </div>
        )}

        {!list.data ? (
          <PageLoader />
        ) : list.data.contacts.length === 0 ? (
          <Empty icon={<Users />} title="No contacts match" text="People show up here once they comment or send you a DM." />
        ) : view === "grid" ? (
          <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {list.data.contacts.map((c) => (
              <ContactCard key={c.id} c={c} selected={sel.has(c.id)} onSelect={can("manager") ? (on) => toggle(c.id, on) : undefined} onOpen={() => nav(`/contacts/${c.id}`)} />
            ))}
          </div>
        ) : view === "gallery" ? (
          <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 2xl:grid-cols-8">
            {list.data.contacts.map((c) => (
              <GalleryTile key={c.id} c={c} selected={sel.has(c.id)} onSelect={can("manager") ? (on) => toggle(c.id, on) : undefined} onOpen={() => nav(`/contacts/${c.id}`)} />
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-[12px] text-faint">
                  <th className="w-10 px-4 py-2.5">
                    <input
                      type="checkbox"
                      className="accent-fg"
                      checked={list.data.contacts.every((c) => sel.has(c.id))}
                      onChange={(e) => setSel(e.target.checked ? new Set(list.data!.contacts.map((c) => c.id)) : new Set())}
                    />
                  </th>
                  <th className="py-2.5 pr-3 font-medium">Contact</th>
                  <th className="px-3 py-2.5 font-medium">Tags</th>
                  <th className="px-3 py-2.5 font-medium">Source</th>
                  <th className="hidden whitespace-nowrap px-3 py-2.5 font-medium xl:table-cell">Email / phone</th>
                  <th className="hidden px-3 py-2.5 font-medium xl:table-cell">Messages</th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">Last active</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {list.data.contacts.map((c) => (
                  <tr key={c.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-fg/[0.025]" onMouseEnter={() => prefetch(`/contacts/${c.id}`)} onClick={() => nav(`/contacts/${c.id}`)}>
                    <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        className="accent-fg"
                        checked={sel.has(c.id)}
                        onChange={(e) => {
                          const n = new Set(sel);
                          if (e.target.checked) n.add(c.id);
                          else n.delete(c.id);
                          setSel(n);
                        }}
                      />
                    </td>
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-3">
                        <Avatar src={c.picture} name={c.username ?? c.name} size={34} />
                        <div className="min-w-0">
                          <div className="truncate font-medium">{c.username ? `@${c.username}` : (c.name ?? "Instagram user")}</div>
                          <div className="flex items-center gap-1.5 text-[12px] text-faint">
                            {c.name && c.username && <span className="truncate">{c.name}</span>}
                            {c.follows_me ? <span className="text-fg/85">· follows</span> : null}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex max-w-[220px] flex-wrap gap-1">
                        {c.tags.slice(0, 3).map((t) => (
                          <Badge key={t} color="purple">
                            {t}
                          </Badge>
                        ))}
                        {c.tags.length > 3 && <Badge>+{c.tags.length - 3}</Badge>}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-muted">{sourceLabel(c.source)}</td>
                    <td className="hidden px-3 py-3 text-muted xl:table-cell">{c.email ?? c.phone ?? "—"}</td>
                    <td className="hidden px-3 py-3 tabular-nums xl:table-cell">{fmtNum(c.message_count)}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-muted">{ago(c.last_interaction_at)}</td>
                    <td className="px-4 py-3">
                      <Badge color={c.status === "subscribed" ? "green" : c.status === "blocked" ? "red" : "gray"} className="capitalize">{c.status}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && list.data.total > 50 && (
          <div className="flex items-center justify-between border-t border-line px-4 py-3 text-[13px] text-muted">
            <span>
              {page * 50 + 1}-{Math.min((page + 1) * 50, list.data.total)} of {fmtNum(list.data.total)}
            </span>
            <div className="flex gap-2">
              <Button size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button size="sm" disabled={(page + 1) * 50 >= list.data.total} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          </div>
        )}
      </Card>
      {id && <ContactDrawer id={id} onClose={() => nav("/contacts")} onChanged={() => list.reload(true)} />}
    </div>
  );
}

type View = "list" | "grid" | "gallery";

function ViewSwitch({ value, onChange }: { value: View; onChange: (v: View) => void }) {
  const items = [
    { v: "list" as const, icon: <List className="size-4" />, l: "List" },
    { v: "grid" as const, icon: <LayoutGrid className="size-4" />, l: "Grid" },
    { v: "gallery" as const, icon: <Grid2x2 className="size-4" />, l: "Gallery" },
  ];
  return (
    <div className="inline-flex rounded-xl border border-line bg-panel-2 p-0.5">
      {items.map((i) => (
        <button key={i.v} title={`${i.l} view`} aria-pressed={value === i.v} onClick={() => onChange(i.v)} className={cx("flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium transition-colors", value === i.v ? "bg-panel-3 text-fg ring-1 ring-line-2" : "text-muted hover:text-fg")}>
          {i.icon}
          <span className="hidden xl:inline">{i.l}</span>
        </button>
      ))}
    </div>
  );
}

const handle = (c: Row) => (c.username ? `@${c.username}` : (c.name ?? "Instagram user"));

function Check({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <span
      role="checkbox"
      aria-checked={on}
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!on);
      }}
      onKeyDown={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          onChange(!on);
        }
      }}
      className={cx("grid size-5 cursor-pointer place-items-center rounded-md border text-[11px] transition", on ? "brand-gradient border-transparent" : "border-line-2 bg-black/40 text-transparent hover:border-fg/40")}
    >
      ✓
    </span>
  );
}

function ContactCard({ c, selected, onSelect, onOpen }: { c: Row; selected: boolean; onSelect?: (on: boolean) => void; onOpen: () => void }) {
  const inWindow = Boolean(c.last_inbound_at && Date.now() - c.last_inbound_at < 86_400_000);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
      onMouseEnter={() => prefetch(`/contacts/${c.id}`)}
      className={cx("group relative cursor-pointer rounded-2xl border bg-panel-2/60 p-4 transition hover:-translate-y-0.5 hover:border-line-2 hover:bg-panel-2", selected ? "border-fg/50" : "border-line")}
    >
      {onSelect && (
        <div className={cx("absolute right-3 top-3 transition", selected ? "opacity-100" : "opacity-0 group-hover:opacity-100")}>
          <Check on={selected} onChange={onSelect} />
        </div>
      )}
      <div className="flex items-center gap-3">
        <div className="relative">
          <Avatar src={c.picture} name={c.username ?? c.name} size={52} />
          {inWindow && <span className="absolute bottom-0 right-0 size-3 rounded-full bg-fg ring-2 ring-panel" title="Inside the 24h reply window" />}
        </div>
        <div className="min-w-0">
          <div className="truncate font-semibold">{handle(c)}</div>
          <div className="truncate text-[12.5px] text-muted">{c.name && c.username ? c.name : (c.email ?? c.phone ?? "—")}</div>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        {[
          [fmtNum(c.message_count), "Messages"],
          [c.follower_count != null ? new Intl.NumberFormat("en", { notation: "compact" }).format(c.follower_count) : "—", "Followers"],
          [ago(c.last_interaction_at), "Active"],
        ].map(([v, k]) => (
          <div key={k} className="rounded-xl bg-panel-3/60 px-2 py-2">
            <div className="text-[13.5px] font-semibold tabular-nums">{v}</div>
            <div className="text-[10.5px] text-faint">{k}</div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1">
        {c.follows_me ? <Badge color="green">Follows you</Badge> : null}
        <Badge>{sourceLabel(c.source)}</Badge>
        {c.tags.slice(0, 2).map((t) => (
          <Badge key={t} color="purple">
            {t}
          </Badge>
        ))}
        {c.tags.length > 2 && <Badge>+{c.tags.length - 2}</Badge>}
      </div>
    </div>
  );
}

function GalleryTile({ c, selected, onSelect, onOpen }: { c: Row; selected: boolean; onSelect?: (on: boolean) => void; onOpen: () => void }) {
  const [broken, setBroken] = useState(false);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
      onMouseEnter={() => prefetch(`/contacts/${c.id}`)}
      className={cx("group relative aspect-square cursor-pointer overflow-hidden rounded-2xl border bg-panel-3", selected ? "border-fg ring-2 ring-fg/40" : "border-line")}
    >
      {c.picture && !broken ? (
        <img src={c.picture} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
      ) : (
        <div className="grid h-full w-full place-items-center">
          <Avatar name={c.username ?? c.name} size={72} />
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent p-2.5 pt-8">
        <div className="flex items-center gap-1 truncate text-[12.5px] font-semibold text-white">
          {handle(c)}
          {c.follows_me ? <BadgeCheck className="size-3.5 shrink-0 text-white/80" /> : null}
        </div>
        <div className="text-[10.5px] text-white/65">
          {fmtNum(c.message_count)} msgs · {ago(c.last_interaction_at)}
        </div>
      </div>
      {onSelect && (
        <div className={cx("absolute left-2 top-2 transition", selected ? "opacity-100" : "opacity-0 group-hover:opacity-100")}>
          <Check on={selected} onChange={onSelect} />
        </div>
      )}
    </div>
  );
}

interface Detail {
  contact: Row & { notes: string | null; ai_enabled: number; ai_summary: string | null; is_verified: number | null };
  tags: { id: number; name: string; color: string }[];
  fields: { id: number; key: string; name: string; type: string; value: string | null }[];
  runs: { id: number; status: string; created_at: number; error: string | null; automation_id: number; name: string }[];
  comments: { id: string; text: string; created_at: number }[];
  clicks: { url: string; at: number }[];
}

function ContactDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const d = useApi<Detail>(`/contacts/${id}`);
  const { can } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState<{ email: string; phone: string; notes: string; fields: Record<string, string> } | null>(null);
  const [erase, setErase] = useState(false);
  const attempt = useTry();
  const [tag, setTag] = useState("");
  useEffect(() => {
    const x = d.data;
    if (x) setForm((cur) => cur ?? { email: x.contact.email ?? "", phone: x.contact.phone ?? "", notes: x.contact.notes ?? "", fields: Object.fromEntries(x.fields.map((f) => [f.key, f.value ?? ""])) });
  }, [d.data]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && !erase && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [erase, onClose]);

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" onClick={onClose} />
      <div className="relative h-full w-full max-w-lg overflow-y-auto scroll-thin border-l border-line-2 bg-panel shadow-2xl animate-in">
        {!d.data || !form ? (
          d.error ? (
            <div className="space-y-4 p-8 text-center text-sm text-muted">
              <p>{d.error}</p>
              <Button onClick={onClose}>Close</Button>
            </div>
          ) : (
            <PageLoader />
          )
        ) : (
          <>
            <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-panel/95 px-6 py-4 backdrop-blur">
              <Avatar src={d.data.contact.picture} name={d.data.contact.username ?? d.data.contact.name} size={44} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{d.data.contact.name || `@${d.data.contact.username}`}</div>
                {d.data.contact.username && (
                  <a href={`https://instagram.com/${d.data.contact.username}`} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-[13px] text-fg/85 hover:underline">
                    @{d.data.contact.username} <ExternalLink className="size-3" />
                  </a>
                )}
              </div>
              <Link to={`/inbox/${id}`}>
                <Button size="sm" icon={<MessageCircle className="size-3.5" />}>
                  Chat
                </Button>
              </Link>
              <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-fg/5">
                <X className="size-4" />
              </button>
            </div>
            <div className="space-y-6 p-6">
              <div className="grid grid-cols-3 gap-3 text-center">
                {[
                  ["Messages", fmtNum(d.data.contact.message_count)],
                  ["Followers", d.data.contact.follower_count != null ? fmtNum(d.data.contact.follower_count) : "—"],
                  ["Follows you", d.data.contact.follows_me ? "Yes" : "No"],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-xl border border-line bg-panel-2 p-3">
                    <div className="text-lg font-semibold">{v}</div>
                    <div className="text-[12px] text-faint">{k}</div>
                  </div>
                ))}
              </div>

              <section>
                <h4 className="mb-2 text-[13px] font-semibold">Tags</h4>
                <div className="flex flex-wrap gap-1.5">
                  {d.data.tags.map((t) => (
                    <TagPill
                      key={t.id}
                      name={t.name}
                      color={t.color}
                      onRemove={
                        can("agent")
                          ? async () => {
                              await attempt(() => api(`/contacts/${id}/tags`, { body: { remove: [t.name] } }));
                              void d.reload(true);
                              onChanged();
                            }
                          : undefined
                      }
                    />
                  ))}
                </div>
                {can("agent") && (
                  <form
                    className="mt-2 flex gap-2"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!tag.trim() || !(await attempt(() => api(`/contacts/${id}/tags`, { body: { add: [tag.trim()] } })))) return;
                      setTag("");
                      void d.reload(true);
                      onChanged();
                    }}
                  >
                    <Input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="Add a tag" className="h-9" />
                    <Button size="sm" type="submit" className="h-9" disabled={!tag.trim()}>
                      Add
                    </Button>
                  </form>
                )}
              </section>

              <section className="space-y-3">
                <h4 className="text-[13px] font-semibold">Contact info</h4>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Email">
                    <Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} disabled={!can("agent")} />
                  </Field>
                  <Field label="Phone">
                    <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} disabled={!can("agent")} />
                  </Field>
                  {d.data.fields.map((f) => (
                    <Field key={f.id} label={f.name}>
                      <Input value={form.fields[f.key] ?? ""} onChange={(e) => setForm({ ...form, fields: { ...form.fields, [f.key]: e.target.value } })} disabled={!can("agent")} />
                    </Field>
                  ))}
                </div>
                <Field label="Notes">
                  <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} disabled={!can("agent")} />
                </Field>
                {can("agent") && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={async () => {
                      try {
                        await api(`/contacts/${id}`, { method: "PATCH", body: form });
                        toast("Contact saved");
                        void d.reload(true);
                        onChanged();
                      } catch (e) {
                        toast((e as Error).message, "error");
                      }
                    }}
                  >
                    Save changes
                  </Button>
                )}
              </section>

              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-[13px] font-semibold">AI replies for this contact</h4>
                  <Toggle
                    checked={Boolean(d.data.contact.ai_enabled)}
                    disabled={!can("agent")}
                    onChange={async (v) => {
                      await attempt(() => api(`/contacts/${id}`, { method: "PATCH", body: { aiEnabled: v } }));
                      void d.reload(true);
                    }}
                  />
                </div>
                {d.data.contact.ai_summary && <p className="rounded-xl border border-line bg-panel-2 p-3 text-[13px] text-fg/80">{d.data.contact.ai_summary}</p>}
              </section>

              <section>
                <h4 className="mb-2 text-[13px] font-semibold">Automation history</h4>
                {d.data.runs.length ? (
                  <div className="divide-y divide-line rounded-xl border border-line">
                    {d.data.runs.map((r) => (
                      <Link key={r.id} to={`/automations/${r.automation_id}`} className="flex items-center justify-between gap-3 px-3 py-2.5 text-[13px] hover:bg-fg/[0.03]">
                        <span className="truncate">{r.name}</span>
                        <span className="flex shrink-0 items-center gap-2 text-faint">
                          {dateTime(r.created_at)}
                          <Badge color={r.status === "done" ? "green" : r.status === "failed" ? "red" : "yellow"}>{r.status}</Badge>
                        </span>
                      </Link>
                    ))}
                  </div>
                ) : (
                  <p className="text-[13px] text-faint">No automation runs yet.</p>
                )}
              </section>

              {d.data.comments.length > 0 && (
                <section>
                  <h4 className="mb-2 text-[13px] font-semibold">Comments</h4>
                  <div className="space-y-2">
                    {d.data.comments.map((cm) => (
                      <div key={cm.id} className="rounded-xl bg-panel-2 px-3 py-2 text-[13px]">
                        <span className="text-fg/85">{cm.text}</span>
                        <span className="ml-2 text-[11px] text-faint">{ago(cm.created_at)}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {d.data.clicks.length > 0 && (
                <section>
                  <h4 className="mb-2 text-[13px] font-semibold">Link clicks</h4>
                  {d.data.clicks.map((cl, i) => (
                    <div key={i} className="flex justify-between gap-3 py-1 text-[13px]">
                      <span className="truncate text-muted">{cl.url}</span>
                      <span className="shrink-0 text-faint">{ago(cl.at)}</span>
                    </div>
                  ))}
                </section>
              )}

              {can("admin") && (
                <section className={cx("rounded-xl border border-red-500/20 bg-red-500/[0.04] p-4")}>
                  <h4 className="text-[13px] font-semibold text-red-300">Privacy</h4>
                  <p className="mt-1 text-[13px] text-muted">Permanently erase this person and every message, comment and click linked to them.</p>
                  <Button size="sm" variant="danger" className="mt-3" icon={<Trash2 className="size-3.5" />} onClick={() => setErase(true)}>
                    Erase contact
                  </Button>
                </section>
              )}
            </div>
          </>
        )}
      </div>
      <Confirm
        open={erase}
        danger
        title="Erase this contact?"
        text="This permanently deletes the contact, their conversation, comments, tags and analytics. It can't be undone."
        confirmLabel="Erase permanently"
        onClose={() => setErase(false)}
        onConfirm={async () => {
          if (!(await attempt(() => api(`/contacts/${id}`, { method: "DELETE" }), "Contact erased"))) return;
          onChanged();
          onClose();
        }}
      />
    </div>
  );
}
