import { ArrowDownRight, ArrowUpRight, Bot, CheckCircle2, Circle, CircleAlert, MessageCircle, MousePointerClick, Reply, Sparkles, UserPlus, Users, Zap } from "lucide-react";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { Link } from "../lib/brandRoutes";
import { useApi } from "../lib/api";
import { useBrands } from "../lib/brands";
import { PAGES, homeRange, overviewPath, type HomeRange } from "../lib/pages";
import { useAuth } from "../lib/auth";
import { compact, delta, fmtNum, fmtPct } from "../lib/format";
import { Badge, Button, Card, CardHeader, Instagram, PageLoader, StatusBadge, Tabs, cx } from "../components/ui";
import { TRIGGER_LABELS, type TriggerType } from "@shared/flow";

interface Period {
  messagesIn: number;
  messagesOut: number;
  newContacts: number;
  automationRuns: number;
  reached: number;
  clicks: number;
  people: number;
  replyRate: number;
  openRate: number;
  ctr: number;
}
interface Overview {
  current: Period;
  previous: Period;
  series: { day: number; in: number; out: number; automation: number; ai: number }[];
  topAutomations: { id: number; name: string; trigger_type: TriggerType; status: string; runs: number; sent: number; clicks: number }[];
  triggers: { t: TriggerType; n: number }[];
  sources: { s: string; n: number }[];
  totals: { contacts: number; subscribed: number; live: number; openWindow: number; failedSends24h: number; aiReplies: number };
}
interface IgStatus {
  account: { username: string; picture: string; followers: number; last_webhook_at: number | null; status: string } | null;
  meta: { appId: string | null; hasSecret: boolean };
}

const COLORS = [1, 2, 3, 4, 5, 6].map((n) => `var(--chart-${n})`);
const VolumeChart = lazy(() => PAGES.homeCharts().then((m) => ({ default: m.VolumeChart })));
const OutVsInChart = lazy(() => PAGES.homeCharts().then((m) => ({ default: m.OutVsInChart })));
const TriggerPie = lazy(() => PAGES.homeCharts().then((m) => ({ default: m.TriggerPie })));
const ChartSlot = ({ children }: { children: ReactNode }) => <Suspense fallback={<div className="h-full w-full animate-pulse rounded-xl bg-fg/[0.02]" />}>{children}</Suspense>;

export function HomePage() {
  const { user } = useAuth();
  const [range, setRangeState] = useState<HomeRange>(homeRange);
  const setRange = (r: HomeRange) => {
    localStorage.setItem("ac_home_range", r);
    setRangeState(r);
  };
  const o = useApi<Overview>(overviewPath(range), { poll: 60000 });
  // The brand list is already loaded for the switcher; only ask for the Meta setup details when no
  // Instagram account is connected (that call is slower and Home doesn't need it otherwise).
  const { brands, current, ready } = useBrands();
  const ig = useApi<IgStatus>(ready && !brands.length ? "/instagram/status" : null);
  const d = o.data;
  const [chart, setChart] = useState<"by" | "io">("by");
  const hour = new Date().getHours();
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight">
            {hello}, {user?.name.split(" ")[0]}
          </h1>
        </div>
        <Tabs value={range} onChange={setRange} items={[{ value: "7d", label: "7 days" }, { value: "30d", label: "30 days" }, { value: "90d", label: "90 days" }]} />
      </div>

      {ready && !brands.length && ig.data && <ConnectBanner hasApp={Boolean(ig.data.meta.appId && ig.data.meta.hasSecret)} />}
      {current && current.status !== "active" && <ConnectBanner hasApp reconnect />}

      {!d ? (
        o.error ? <Card className="p-6 text-sm text-muted">{o.error}</Card> : <PageLoader />
      ) : (
        <>
          <Attention d={d} unread={current?.unread ?? 0} expires={current?.token_expires_at} />
          <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
            <Kpi icon={<MessageCircle />} label="Messages received" value={d.current.messagesIn} prev={d.previous.messagesIn} />
            <Kpi icon={<Zap />} label="Automation runs" value={d.current.automationRuns} prev={d.previous.automationRuns} accent />
            <Kpi icon={<UserPlus />} label="New contacts" value={d.current.newContacts} prev={d.previous.newContacts} />
            <Kpi icon={<MousePointerClick />} label="Link clicks" value={d.current.clicks} prev={d.previous.clicks} />
            <Kpi icon={<Users />} label="People reached" value={d.current.reached} prev={d.previous.reached} />
            <Kpi icon={<Reply />} label="Reply rate" value={d.current.replyRate} prev={d.previous.replyRate} pct />
            <Kpi icon={<CheckCircle2 />} label="Open rate" value={d.current.openRate} prev={d.previous.openRate} pct />
            <Kpi icon={<MousePointerClick />} label="Click-through rate" value={d.current.ctr} prev={d.previous.ctr} pct />
          </div>

          <div className="grid gap-4 *:min-w-0 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Messages per day" action={<Tabs value={chart} onChange={setChart} items={[{ value: "by", label: "By type" }, { value: "io", label: "In and out" }]} />} />
              <div className="px-5 pb-2">
                <Legend items={chart === "by" ? [["Received", 1], ["Automation", 2], ["AI", 3]] : [["Received", 1], ["Sent", 3]]} />
              </div>
              <div className="h-[290px] px-2 pb-4">
                <ChartSlot>{chart === "by" ? <VolumeChart series={d.series} /> : <OutVsInChart series={d.series} />}</ChartSlot>
              </div>
            </Card>

            <Card>
              <CardHeader title="Audience" />
              <div className="grid grid-cols-2 gap-3 px-5">
                <MiniStat label="Total contacts" value={fmtNum(d.totals.contacts)} />
                <MiniStat label="Subscribed" value={fmtNum(d.totals.subscribed)} />
                <MiniStat label="In 24h window" value={fmtNum(d.totals.openWindow)} hint="can receive broadcasts" />
                <MiniStat label="Live automations" value={fmtNum(d.totals.live)} />
              </div>
              <div className="mt-4 px-5 pb-5">
                <div className="mb-2 text-[12px] font-medium text-muted">New contacts by source</div>
                {d.sources.length ? (
                  <div className="space-y-2">
                    {d.sources.map((s, i) => {
                      const max = Math.max(...d.sources.map((x) => x.n));
                      return (
                        <div key={s.s} className="flex items-center gap-3 text-[13px]">
                          <span className="w-24 capitalize text-muted">{s.s.replace("_", " ")}</span>
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-fg/5">
                            <div className="h-full rounded-full" style={{ width: `${(s.n / max) * 100}%`, background: COLORS[i % COLORS.length] }} />
                          </div>
                          <span className="w-10 text-right tabular-nums">{fmtNum(s.n)}</span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-sm text-faint">No new contacts in this period yet.</p>
                )}
              </div>
            </Card>
          </div>

          <div className="grid gap-4 *:min-w-0 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Top automations" action={<Link to="/automations"><Button size="sm" variant="ghost">View all</Button></Link>} />
              {d.topAutomations.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-y border-line text-left text-[12px] text-faint">
                        <th className="px-5 py-2.5 font-medium">Automation</th>
                        <th className="px-3 py-2.5 font-medium">Runs</th>
                        <th className="px-3 py-2.5 font-medium">Messages</th>
                        <th className="px-3 py-2.5 font-medium">Clicks</th>
                        <th className="px-5 py-2.5 font-medium">CTR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.topAutomations.map((a) => (
                        <tr key={a.id} className="border-b border-line last:border-0 hover:bg-fg/[0.02]">
                          <td className="px-5 py-3">
                            <Link to={`/automations/${a.id}`} className="font-medium hover:text-fg/85">
                              {a.name}
                            </Link>
                            <div className="mt-0.5 flex items-center gap-2 text-[12px] text-faint">
                              <StatusBadge status={a.status} /> {TRIGGER_LABELS[a.trigger_type]}
                            </div>
                          </td>
                          <td className="px-3 py-3 tabular-nums">{fmtNum(a.runs)}</td>
                          <td className="px-3 py-3 tabular-nums">{fmtNum(a.sent)}</td>
                          <td className="px-3 py-3 tabular-nums">{fmtNum(a.clicks)}</td>
                          <td className="px-5 py-3 tabular-nums">{a.sent ? fmtPct(a.clicks / a.sent) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="px-5 pb-6 text-sm text-muted">
                  No automations have run yet. <Link to="/automations" className="text-fg/85 hover:underline">Create your first one →</Link>
                </div>
              )}
            </Card>

            <Card>
              <CardHeader title="Runs by trigger" />
              {d.triggers.length ? (
                <div className="flex items-center gap-4 px-5 pb-5">
                  <div className="size-36 shrink-0">
                    <ChartSlot>
                      <TriggerPie data={d.triggers} />
                    </ChartSlot>
                  </div>
                  <div className="min-w-0 flex-1 space-y-2">
                    {d.triggers.map((t, i) => (
                      <div key={t.t} className="flex items-center gap-2 text-[13px]">
                        <span className="size-2.5 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
                        <span className="flex-1 truncate text-muted">{TRIGGER_LABELS[t.t] ?? t.t}</span>
                        <span className="tabular-nums">{compact(t.n)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="px-5 pb-6 text-sm text-faint">Nothing yet.</p>
              )}
              <div className="mx-5 mb-5 grid grid-cols-2 gap-3">
                <MiniStat label="AI replies" value={fmtNum(d.totals.aiReplies)} icon={<Bot className="size-3.5" />} />
                <MiniStat label="Failed sends (24h)" value={fmtNum(d.totals.failedSends24h)} warn={d.totals.failedSends24h > 0} />
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function ConnectBanner({ hasApp, reconnect }: { hasApp: boolean; reconnect?: boolean }) {
  return (
    <Card className="relative overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_0%_0%,var(--color-line),transparent_60%)]" />
      <div className="relative flex flex-wrap items-center gap-5 p-5">
        <div className="grid size-12 place-items-center rounded-2xl brand-gradient">
          <Instagram className="size-6" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{reconnect ? "Reconnect your Instagram account" : "Connect your Instagram account"}</div>
          <p className="mt-0.5 text-sm text-muted">
            {hasApp ? "Your Meta app is set up. One click to log in with Instagram and start automating." : "Add your Meta app details, then log in with Instagram. The guide walks you through every click."}
          </p>
        </div>
        <Link to="/settings/instagram">
          <Button variant="primary" icon={<Sparkles className="size-4" />}>
            {hasApp ? "Connect Instagram" : "Start setup"}
          </Button>
        </Link>
      </div>
      {!hasApp && (
        <div className="relative flex flex-wrap gap-5 border-t border-line px-5 py-3 text-[13px] text-muted">
          {["Create Meta app", "Add app ID + secret", "Set webhook", "Log in with Instagram"].map((s, i) => (
            <span key={s} className="flex items-center gap-2">
              <Circle className="size-3.5 text-faint" />
              {i + 1}. {s}
            </span>
          ))}
        </div>
      )}
    </Card>
  );
}

function Kpi({ icon, label, value, prev, pct, accent, hint }: { icon: ReactNode; label: string; value: number; prev: number; pct?: boolean; accent?: boolean; hint?: string }) {
  const ch = delta(value, prev);
  const up = (ch ?? 0) >= 0;
  return (
    <Card className={cx("p-4", accent && "glow")}>
      <div className="flex items-center justify-between">
        <span className="grid size-8 place-items-center rounded-lg bg-fg/5 text-fg/85 [&>svg]:size-4">{icon}</span>
        {ch !== null && ch !== 0 && (
          <span className={cx("inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11.5px] font-medium", up ? "bg-zinc-400/10 text-fg/85" : "bg-red-500/10 text-red-400")}>
            {up ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
            {Math.abs(ch * 100).toFixed(0)}%
          </span>
        )}
        {ch === null && value > 0 && <Badge color="purple">new</Badge>}
      </div>
      <div className="mt-3 text-[26px] font-semibold tracking-tight tabular-nums">{pct ? fmtPct(value) : fmtNum(value)}</div>
      <div className="mt-0.5 text-[13px] text-muted">
        {label}
        {hint && <span className="text-faint"> · {hint}</span>}
      </div>
    </Card>
  );
}

function MiniStat({ label, value, hint, icon, warn }: { label: string; value: string; hint?: string; icon?: ReactNode; warn?: boolean }) {
  return (
    <div className="rounded-xl border border-line bg-panel-2 p-3">
      <div className="flex items-center gap-1.5 text-[12px] text-muted">
        {icon}
        {label}
      </div>
      <div className={cx("mt-1 text-lg font-semibold tabular-nums", warn && "text-red-400")}>{value}</div>
      {hint && <div className="text-[11px] text-faint">{hint}</div>}
    </div>
  );
}

function Legend({ items }: { items: [string, number][] }) {
  return (
    <div className="flex flex-wrap items-center gap-4 text-[12px] text-muted">
      {items.map(([l, n]) => (
        <span key={l} className="flex items-center gap-1.5">
          <span className="size-2 rounded-full" style={{ background: `var(--chart-${n})` }} />
          {l}
        </span>
      ))}
    </div>
  );
}

// What needs a person right now. Nothing shows when all is well.
function Attention({ d, unread, expires }: { d: Overview; unread: number; expires?: number }) {
  const days = expires ? Math.ceil((expires - Date.now()) / 86_400_000) : null;
  const items = [
    unread > 0 && { to: "/inbox?filter=unread", icon: <MessageCircle />, text: `${fmtNum(unread)} unread ${unread === 1 ? "chat" : "chats"}` },
    d.totals.failedSends24h > 0 && { to: "/inbox", icon: <CircleAlert />, text: `${fmtNum(d.totals.failedSends24h)} ${d.totals.failedSends24h === 1 ? "message" : "messages"} failed in the last 24 hours`, bad: true },
    days !== null && days <= 10 && { to: "/settings/instagram", icon: <CircleAlert />, text: days <= 0 ? "Instagram connection expired. Reconnect it." : `Instagram connection expires in ${days} ${days === 1 ? "day" : "days"}`, bad: true },
    d.totals.live === 0 && { to: "/automations", icon: <Zap />, text: "No automation is live yet" },
  ].filter(Boolean) as { to: string; icon: ReactNode; text: string; bad?: boolean }[];
  if (!items.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((i) => (
        <Link key={i.text} to={i.to} className={cx("inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-[13px] font-medium transition [&>svg]:size-4", i.bad ? "border-red-500/25 bg-red-500/10 text-red-400 hover:bg-red-500/15" : "border-line bg-panel hover:border-line-2")}>
          {i.icon}
          {i.text}
        </Link>
      ))}
    </div>
  );
}
