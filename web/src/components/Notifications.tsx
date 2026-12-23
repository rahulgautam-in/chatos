import { Bell, CheckCheck, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate as useRawNavigate } from "react-router-dom";
import { api, useApi } from "../lib/api";
import { useAuth } from "../lib/auth";
import { brandName, slugOf, useBrands } from "../lib/brands";
import { agoText } from "../lib/format";
import { Tabs, cx, useToast } from "./ui";

type Item = { id: number; kind: string; text: string; contact_id: string | null; account_id: string | null; read: number; at: number };
type Data = { items: Item[]; unread: number };

export function Notifications() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"all" | "unread">("all");
  const n = useApi<Data>("/dashboard/notifications", { poll: 45_000 });
  const ref = useRef<HTMLDivElement>(null);
  const nav = useRawNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const { brands, current } = useBrands();
  useEffect(() => {
    if (!open) return;
    void n.reload(true);
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Update the list at once, then tell the server; put the real state back if that fails.
  const change = async (next: (d: Data) => Data, call: () => Promise<unknown>) => {
    n.setData((d) => (d ? next(d) : d));
    try {
      await call();
    } catch (e) {
      toast((e as Error).message, "error");
      void n.reload(true);
    }
  };
  const markRead = (ids?: number[]) =>
    change(
      (d) => ({ items: d.items.map((i) => (!ids || ids.includes(i.id) ? { ...i, read: 1 } : i)), unread: ids ? Math.max(0, d.unread - d.items.filter((i) => ids.includes(i.id) && !i.read).length) : 0 }),
      () => api("/dashboard/notifications/read", { body: ids ? { ids } : {} }),
    );
  const clear = () => change(() => ({ items: [], unread: 0 }), () => api("/dashboard/notifications", { method: "DELETE" }));

  const unread = n.data?.unread ?? 0;
  const items = (n.data?.items ?? []).filter((i) => tab === "all" || !i.read);
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen(!open)} aria-expanded={open} aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} className="relative grid size-9 place-items-center rounded-xl text-muted hover:bg-fg/5 hover:text-fg">
        <Bell className="size-[18px]" />
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-fg px-1 text-[10.5px] font-semibold tabular-nums text-bg ring-2 ring-bg">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-50 w-[360px] overflow-hidden rounded-2xl border border-line-2 bg-panel shadow-2xl animate-in max-sm:fixed max-sm:inset-x-3 max-sm:top-14 max-sm:w-auto">
          <div className="flex items-center gap-1 border-b border-line py-2.5 pl-4 pr-2.5">
            <span className="flex-1 text-sm font-semibold">Notifications</span>
            {unread > 0 && (
              <button onClick={() => markRead()} className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[12.5px] text-muted hover:bg-fg/5 hover:text-fg">
                <CheckCheck className="size-3.5" /> Mark all read
              </button>
            )}
            {can("agent") && Boolean(n.data?.items.length) && (
              <button onClick={clear} aria-label="Clear all notifications" title="Clear all" className="rounded-lg p-1.5 text-muted hover:bg-fg/5 hover:text-fg">
                <Trash2 className="size-4" />
              </button>
            )}
          </div>
          <div className="px-3 pt-3">
            <Tabs value={tab} onChange={setTab} items={[{ value: "all", label: "All" }, { value: "unread", label: "Unread", count: unread }]} />
          </div>
          <div className="max-h-[min(60vh,440px)] overflow-y-auto scroll-thin p-1.5">
            {!items.length && <div className="px-4 py-10 text-center text-sm text-muted">{n.error && !n.data ? n.error : tab === "unread" ? "Nothing unread" : "No notifications"}</div>}
            {items.map((i) => {
              const b = brands.find((x) => x.id === i.account_id);
              return (
                <button
                  key={i.id}
                  onClick={() => {
                    if (!i.read) void markRead([i.id]);
                    // Open the chat inside the brand it belongs to (notifications cover every brand).
                    const to = b ?? current;
                    if (i.contact_id && to) {
                      setOpen(false);
                      void nav(`/${slugOf(to, brands)}/inbox/${i.contact_id}`);
                    }
                  }}
                  className="flex w-full gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-fg/[0.04]"
                >
                  <span className={cx("mt-1.5 size-2 shrink-0 rounded-full", i.read ? "bg-transparent ring-1 ring-line-2" : i.kind === "error" ? "bg-red-500" : "bg-fg")} />
                  <span className="min-w-0 flex-1">
                    <span className={cx("block break-words text-[13px]", i.read ? "text-muted" : "text-fg")}>{i.text}</span>
                    <span className="text-[11.5px] text-faint">{[brands.length > 1 && b ? brandName(b) : null, `${agoText(i.at)}`].filter(Boolean).join(" · ")}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
