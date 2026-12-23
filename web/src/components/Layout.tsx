import { Bell, Bot, ChevronsLeft, ChevronsRight, Home, Inbox, LogOut, Megaphone, Menu, Moon, Plug, Settings, Sun, Users, Workflow } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Outlet } from "react-router-dom";
import { NavLink, useAppPath } from "../lib/brandRoutes";
import { api, clearCache, prefetch, useApi, useBrandId, useOnUnreadChange } from "../lib/api";
import { useAuth } from "../lib/auth";
import { imageUrl } from "../lib/images";
import { Notifications } from "./Notifications";
import { Avatar, cx } from "./ui";
import { Logo, Lockup, Symbol } from "./Logo";
import { Credit } from "./Credit";
import { BrandSwitcher } from "./BrandSwitcher";
import { PAGES } from "../lib/pages";

export { Logo };

// Each nav item knows which page chunk and which first API call it needs, so hovering preloads both.
const NAV = [
  { to: "/", icon: Home, label: "Home", end: true, data: null, page: "home" },
  { to: "/inbox", icon: Inbox, label: "Live Chat", data: "/inbox/conversations?filter=all&q=", page: "inbox" },
  { to: "/contacts", icon: Users, label: "Contacts", data: "/contacts?sort=recent&page=0", page: "contacts" },
  { to: "/automations", icon: Workflow, label: "Automations", data: "/automations", page: "automations" },
  { to: "/broadcasts", icon: Megaphone, label: "Broadcasts", data: null, page: "broadcasts" },
  { to: "/ai", icon: Bot, label: "AI Studio", data: null, page: "ai" },
  { to: "/integrations", icon: Plug, label: "Integrations", data: "/connect/apps", page: "integrations" },
  { to: "/settings", icon: Settings, label: "Settings", data: null, page: "settings" },
] as const;

export function useTheme() {
  const [theme, setTheme] = useState<"dark" | "light">(() => (localStorage.getItem("ac_theme") as "dark" | "light") ?? "dark");
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.classList.toggle("light", theme === "light");
    localStorage.setItem("ac_theme", theme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#09090b" : "#f4f4f5");
  }, [theme]);
  return [theme, setTheme] as const;
}

export function Layout() {
  const { user, refresh } = useAuth();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("ac_nav") === "1");
  const [theme, setTheme] = useTheme();
  const brandId = useBrandId();
  // The brand is part of the path so the badge refetches right away when the brand changes.
  const unread = useApi<{ unread: number; comments: number }>(`/inbox/unread?b=${brandId ?? ""}`, { poll: 20000 });
  useOnUnreadChange(() => void unread.reload(true));
  const unreadAll = (unread.data?.unread ?? 0) + (unread.data?.comments ?? 0);
  const path = useAppPath(); // the page path without the brand slug
  const builder = /^\/automations\/\d+/.test(path);
  const fullBleed = builder || path.startsWith("/inbox");
  // An open chat or comment (the list is hidden on phones while one is open).
  const inThread = /^\/inbox\/(comments\/.+|(?!comments$)[^/]+)$/.test(path);
  const narrow = collapsed || builder;
  useEffect(() => localStorage.setItem("ac_nav", collapsed ? "1" : "0"), [collapsed]);
  const warm = (n: (typeof NAV)[number]) => {
    if (n.page) void PAGES[n.page]().catch(() => undefined);
    if (n.data) prefetch(n.data);
  };

  return (
    <div className="flex h-full">
      <aside className={cx("hidden md:flex flex-col border-r border-line bg-panel/60 transition-[width] duration-200", narrow ? "w-[68px]" : "w-[248px]")}>
        <div className={cx("flex h-16 items-center", narrow ? "justify-center" : "px-5")}>{narrow ? <Symbol size={30} /> : <Lockup height={24} />}</div>
        <div className={cx("pb-2", narrow ? "flex justify-center px-2" : "px-3")}>
          <BrandSwitcher variant={narrow ? "icon" : "sidebar"} />
        </div>
        <nav className="flex-1 space-y-1 px-3 py-2">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={"end" in n ? n.end : false}
              title={n.label}
              onMouseEnter={() => warm(n)}
              onFocus={() => warm(n)}
              className={({ isActive }) =>
                cx("group relative flex h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors", isActive ? "bg-fg/[0.08] text-fg" : "text-muted hover:bg-fg/[0.04] hover:text-fg")
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && <span className="absolute -left-3 top-2 bottom-2 w-[3px] rounded-r-full bg-fg" />}
                  <n.icon className={cx("size-[18px] shrink-0", isActive && "text-fg")} />
                  {!narrow && <span className="flex-1">{n.label}</span>}
                  {n.to === "/inbox" && unreadAll > 0 && (
                    <span className={cx("rounded-full brand-gradient text-[11px] font-semibold", narrow ? "absolute right-2 top-2 size-2" : "px-1.5 py-px")}>{narrow ? "" : unreadAll}</span>
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="space-y-1 border-t border-line p-3">
          <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")} className="flex h-9 w-full items-center gap-3 rounded-xl px-3 text-sm text-muted hover:bg-fg/[0.04] hover:text-fg" title="Theme">
            {theme === "dark" ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
            {!narrow && (theme === "dark" ? "Light mode" : "Dark mode")}
          </button>
          {!builder && (
            <button onClick={() => setCollapsed(!collapsed)} className="flex h-9 w-full items-center gap-3 rounded-xl px-3 text-sm text-muted hover:bg-fg/[0.04] hover:text-fg" title="Collapse">
              {collapsed ? <ChevronsRight className="size-[18px]" /> : <ChevronsLeft className="size-[18px]" />}
              {!collapsed && "Collapse"}
            </button>
          )}
          <button
            onClick={async () => {
              await api("/auth/logout", { body: {} }).catch(() => undefined);
              localStorage.removeItem("ac_user");
              clearCache();
              await refresh();
            }}
            className="flex h-9 w-full items-center gap-3 rounded-xl px-3 text-sm text-muted hover:bg-fg/[0.04] hover:text-fg"
            title="Sign out"
          >
            <LogOut className="size-[18px]" />
            {!narrow && "Sign out"}
          </button>
          {!narrow && <Credit version={false} className="px-3 pt-2" />}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {!builder && (
          <header className={cx("flex h-14 shrink-0 items-center justify-between gap-4 border-b border-line px-5 md:h-16 md:px-8", inThread && "hidden md:flex")}>
            <div className="flex min-w-0 items-center gap-2.5 md:hidden">
              <Logo size={30} className="shrink-0" />
              <BrandSwitcher variant="bar" />
            </div>
            <div className="hidden md:block">
              <BrandSwitcher variant="bar" />
            </div>
            <div className="flex items-center gap-2">
              <Notifications />
              <NavLink to="/settings/profile" className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 hover:bg-fg/5">
                <Avatar src={imageUrl(user?.avatar)} name={user?.name} size={30} />
                <div className="hidden text-left leading-tight sm:block">
                  <div className="text-[13px] font-medium">{user?.name}</div>
                  <div className="text-[11px] capitalize text-faint">{user?.role}</div>
                </div>
              </NavLink>
            </div>
          </header>
        )}
        <main className={cx("min-h-0 flex-1", fullBleed ? "overflow-hidden" : "overflow-y-auto scroll-thin pb-20 md:pb-0", fullBleed && !builder && !inThread && "pb-[60px] md:pb-0")}>
          {/* Keyed by brand: switching brands remounts the page, so nothing from the other brand lingers. */}
          {fullBleed ? <Outlet key={brandId ?? "-"} /> : <div key={brandId ?? "-"} className="mx-auto max-w-[1400px] px-5 py-7 md:px-8"><Outlet /></div>}
        </main>
      </div>

      {/* Mobile tab bar (hidden inside a chat thread so it never covers the reply box) */}
      {!builder && !inThread && <MobileNav unread={unreadAll} />}
    </div>
  );
}

// Phones: four main pages plus "More" for the rest.
function MobileNav({ unread }: { unread: number }) {
  const [more, setMore] = useState(false);
  const path = useAppPath();
  const main = NAV.slice(0, 4), rest = NAV.slice(4);
  const inRest = rest.some((n) => path.startsWith(n.to));
  useEffect(() => setMore(false), [path]);
  const tab = (on: boolean) => cx("relative flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-lg py-1 text-[10.5px]", on ? "text-fg" : "text-muted");
  return (
    <>
      {more && <div className="fixed inset-0 z-30 bg-black/50 md:hidden" onClick={() => setMore(false)} />}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] md:hidden">
        {more && (
          <div className="grid grid-cols-4 gap-1 border-b border-line p-3">
            {rest.map((n) => (
              <NavLink key={n.to} to={n.to} className={({ isActive }) => cx("flex flex-col items-center gap-1.5 rounded-xl py-3 text-[11.5px]", isActive ? "bg-fg/[0.07] text-fg" : "text-muted")}>
                <n.icon className="size-5" />
                {n.label}
              </NavLink>
            ))}
          </div>
        )}
        <div className="flex px-1 pt-1.5">
          {main.map((n) => (
            <NavLink key={n.to} to={n.to} end={"end" in n ? n.end : false} className={({ isActive }) => tab(isActive && !more)}>
              <n.icon className="size-5" />
              {n.label}
              {n.to === "/inbox" && unread > 0 && <span className="absolute right-[calc(50%-14px)] top-0.5 size-2 rounded-full bg-fg ring-2 ring-panel" />}
            </NavLink>
          ))}
          <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className={tab(more || inRest)}>
            <Menu className="size-5" />
            More
          </button>
        </div>
      </nav>
    </>
  );
}

export function Section({ children }: { children: ReactNode }) {
  return <div className="space-y-5">{children}</div>;
}
