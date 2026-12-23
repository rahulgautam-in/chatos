import { CircleUser, CheckCircle2, Download, Palette, ClipboardCopy, KeyRound, ListChecks, MessageCirclePlus, Plus, RefreshCw, ScrollText, SlidersHorizontal, Unplug, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { BrandNavigate as Navigate, NavLink, useSwitchBrand } from "../lib/brandRoutes";
import { api, useApi } from "../lib/api";
import { useAuth } from "../lib/auth";
import { agoText, dateTime, fmtNum } from "../lib/format";
import { Lockup, Logo, Symbol } from "../components/Logo";
import { BrandAvatar } from "../components/BrandSwitcher";
import { unreadChanged, useBrandId } from "../lib/api";
import { ConnectGuide, type MetaInfo } from "../components/ConnectGuide";
import { Credit } from "../components/Credit";
import { PictureUpload } from "../components/PictureUpload";
import { AuditTab, ProfileTab } from "./settings/Profile";
import { StartersTab } from "./settings/Starters";
import { TeamTab } from "./settings/Team";
import { brandName, useBrands } from "../lib/brands";
import { Badge, Button, Card, CardHeader, Confirm, Instagram, Field, Input, PageHeader, PageLoader, Toggle, cx, useToast } from "../components/ui";

const TABS = [
  { id: "profile", label: "Profile", icon: CircleUser },
  { id: "instagram", label: "Brands", icon: Instagram },
  { id: "starters", label: "Conversation starters", icon: MessageCirclePlus },
  { id: "team", label: "Team", icon: Users },
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "brand", label: "Brand kit", icon: Palette },
  { id: "audit", label: "Activity log", icon: ScrollText, admin: true },
];

export default function SettingsPage() {
  const { tab = "instagram" } = useParams();
  const { can } = useAuth();
  // Old links keep working.
  if (tab === "security") return <Navigate to="/settings/profile" replace />;
  if (tab === "tags" || tab === "fields") return <Navigate to="/contacts?manage=1" replace />;
  return (
    <div>
      <PageHeader title="Settings" />
      <div className="grid gap-6 lg:grid-cols-[210px_minmax(0,1fr)]">
        <nav className="scroll-thin -mx-1 flex gap-1 overflow-x-auto px-1 pb-1 lg:flex-col">
          {TABS.filter((t) => !t.admin || can("admin")).map((t) => (
            <NavLink key={t.id} to={`/settings/${t.id}`} className={() => cx("flex h-10 shrink-0 items-center gap-2.5 rounded-xl px-3 text-sm font-medium", tab === t.id ? "bg-fg/[0.07] text-fg" : "text-muted hover:bg-fg/[0.04] hover:text-fg")}>
              <t.icon className="size-4" />
              {t.label}
            </NavLink>
          ))}
        </nav>
        <div className="min-w-0 space-y-5">
          {tab === "profile" && <ProfileTab />}
          {tab === "instagram" && <InstagramTab />}
          {tab === "starters" && <StartersTab />}
          {tab === "team" && <TeamTab />}
          {tab === "general" && <GeneralTab />}
          {tab === "brand" && <BrandKitTab />}
          {tab === "audit" && <AuditTab />}
          <Credit className="px-1 pt-2" />
        </div>
      </div>
    </div>
  );
}

interface IgAccount {
  logo?: string | null;
  id: string;
  username: string;
  name: string;
  label: string | null;
  picture: string;
  followers: number;
  token_expires_at: number;
  connected_at: number;
  last_webhook_at: number | null;
  status: string;
}
interface IgStatus {
  account: IgAccount | null;
  accounts?: IgAccount[];
  meta: MetaInfo;
}

function InstagramTab() {
  const s = useApi<IgStatus>("/instagram/status");
  const { can } = useAuth();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [disc, setDisc] = useState<IgAccount | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const adding = params.get("add") === "1";
  const [joined, setJoined] = useState<string | null>(null);
  const { brands } = useBrands();
  const switchBrand = useSwitchBrand();
  useEffect(() => {
    if (params.get("connected")) {
      toast("Instagram connected 🎉");
      setJoined(params.get("brand"));
    }
    if (params.get("ig_error")) toast(params.get("ig_error")!, "error");
    if (params.get("connected") || params.get("ig_error")) setParams({}, { replace: true });
  }, [params, setParams, toast]);
  // Open the brand that was just connected, once the brand list knows about it.
  useEffect(() => {
    if (!joined || !brands.some((b) => b.id === joined)) return;
    setJoined(null);
    switchBrand(joined);
  }, [joined, brands, switchBrand]);
  if (!s.data) return <PageLoader />;
  const { meta } = s.data;
  const accounts = (s.data.accounts ?? (s.data.account ? [s.data.account] : [])).filter((a) => a.status === "active");
  const ready = Boolean(meta.appId && meta.hasSecret);
  const live = accounts.some((a) => a.last_webhook_at && Date.now() - a.last_webhook_at < 7 * 86_400_000);
  // Once the Meta app is set up and an account is connected, the setup details fold away.
  const setupOpen = showSetup || !ready || !accounts.length;
  const steps = [
    { done: ready, label: "Meta app", hint: ready ? "App ID and secret saved" : "Follow the steps below" },
    { done: accounts.length > 0, label: "Instagram account", hint: accounts.length ? `${accounts.length} connected` : "Log in with Instagram" },
    { done: live, label: "Live events", hint: live ? "Comments and DMs arriving" : "Subscribe webhooks in the Meta app" },
  ];

  async function connect() {
    setBusy(true);
    try {
      const r = await api<{ url: string }>("/instagram/connect", { body: {} });
      window.location.href = r.url;
    } catch (e) {
      toast((e as Error).message, "error");
      setBusy(false);
    }
  }

  return (
    <>
      <div className="grid gap-2 sm:grid-cols-3">
        {steps.map((st, i) => (
          <div key={st.label} className={cx("rounded-2xl border p-3.5", st.done ? "border-emerald-500/25 bg-emerald-500/[0.06]" : "border-line bg-panel")}>
            <div className="flex items-center gap-2 text-[13.5px] font-medium">
              {st.done ? <CheckCircle2 className="size-4 text-emerald-400" /> : <span className="grid size-4 place-items-center rounded-full border border-line-2 font-mono text-[10px] text-muted">{i + 1}</span>}
              {st.label}
            </div>
            <div className="mt-0.5 text-[12px] text-muted">{st.hint}</div>
          </div>
        ))}
      </div>
      <Card className={cx(adding && "ring-2 ring-fg/20")}>
        <CardHeader
          icon={<Instagram className="size-4" />}
          title="Brands"
          subtitle="Each Instagram account has its own contacts, automations and AI voice."
          action={
            can("admin") &&
            accounts.length > 0 && (
              <Button size="sm" variant="primary" disabled={!ready} loading={busy} icon={<Plus className="size-3.5" />} onClick={connect}>
                Connect account
              </Button>
            )
          }
        />
        <div className="space-y-3 px-5 pb-5">
          {adding && (
            <div className="rounded-xl border border-line-2 bg-panel-2 p-3.5 text-[13px] text-muted">
              <b className="text-fg">Adding a brand:</b> click <b className="text-fg">Connect account</b>, then in the Meta window select the Instagram account of the new brand (you can tick several). Accounts that are already connected stay connected.
            </div>
          )}
          {accounts.map((a) => (
            <BrandRow key={a.id} a={a} onDisconnect={() => setDisc(a)} onSaved={() => s.reload(true)} />
          ))}
          {!accounts.length && (
            <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-panel-2 p-4">
              <div className="grid size-12 place-items-center rounded-2xl brand-gradient">
                <Instagram className="size-6" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-semibold">No brand connected yet</div>
                <div className="text-[13px] text-muted">{ready ? "Your Meta app is ready. Log in with the Instagram account you want to automate." : "Follow the steps below. They take about 15 minutes, once."}</div>
              </div>
              {can("admin") && (
                <Button variant="primary" disabled={!ready} loading={busy} icon={<Instagram className="size-4" />} onClick={connect}>
                  Log in with Instagram
                </Button>
              )}
            </div>
          )}
        </div>
      </Card>

      {!setupOpen && can("admin") && (
        <Card>
          <div className="flex flex-wrap items-center gap-3 px-5 py-4">
            <CheckCircle2 className="size-4 text-emerald-400" />
            <div className="min-w-0 flex-1 text-[13.5px]">
              <b className="font-medium">Meta app set up</b>
              <span className="text-muted"> · App ID {meta.appId} · webhooks{live ? " receiving events" : " waiting for events"}</span>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setShowSetup(true)}>
              Show setup details
            </Button>
          </div>
        </Card>
      )}

      {setupOpen && can("admin") && (
        <ConnectGuide meta={meta} connected={accounts.length > 0} live={live} connecting={busy} onConnect={connect} onSaved={() => void s.reload(true)} onHide={showSetup && ready && accounts.length ? () => setShowSetup(false) : undefined} />
      )}
      <Confirm
        open={Boolean(disc)}
        danger
        title={`Disconnect @${disc?.username ?? "account"}?`}
        text="This brand's automations stop immediately and its access token is wiped. Contacts and history stay, and the other brands keep running."
        confirmLabel="Disconnect"
        onClose={() => setDisc(null)}
        onConfirm={async () => {
          await api("/instagram/disconnect", { body: { id: disc!.id } });
          void s.reload(true);
        }}
      />
    </>
  );
}

function BrandRow({ a, onDisconnect, onSaved }: { a: IgAccount; onDisconnect: () => void; onSaved: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const current = useBrandId();
  const [label, setLabel] = useState(a.label ?? "");
  const on = current === a.id;
  const switchBrand = useSwitchBrand();
  const setLogo = async (image: string | null) => {
    await api(`/instagram/accounts/${a.id}/logo`, { method: "PUT", body: { image } });
    toast(image ? "Logo updated" : "Using the Instagram picture again");
    unreadChanged(); // the switcher and every brand picture reload with this
    onSaved();
  };
  const saveLabel = async () => {
    if ((a.label ?? "") === label.trim()) return;
    try {
      await api(`/instagram/accounts/${a.id}`, { method: "PATCH", body: { label: label.trim() } });
      toast("Brand name saved");
      onSaved();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  return (
    <div className={cx("rounded-2xl border p-4 transition", on ? "border-line-2 bg-fg/[0.03]" : "border-line bg-panel-2/50")}>
      <div className="flex flex-wrap items-center gap-4">
        {can("admin") ? (
          <PictureUpload label={`Change the logo of ${brandName(a)}`} fit="contain" onPick={setLogo}>
            <BrandAvatar brand={a} size={48} badge={false} />
          </PictureUpload>
        ) : (
          <BrandAvatar brand={a} size={48} />
        )}
        <div className="min-w-0 flex-1 basis-56">
          <div className="flex flex-wrap items-center gap-2">
            {can("admin") ? (
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value.slice(0, 40))}
                onBlur={saveLabel}
                onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                placeholder={a.name || `@${a.username}`}
                title="Brand name (only you see it)"
                className="-ml-1.5 h-8 min-w-0 rounded-lg border border-transparent bg-transparent px-1.5 text-[15px] font-semibold outline-none hover:border-line focus:border-line-2 focus:bg-panel"
              />
            ) : (
              <span className="text-[15px] font-semibold">{brandName(a)}</span>
            )}
            {on && <Badge color="green">Viewing</Badge>}
          </div>
          <div className="text-[13px] text-muted">
            @{a.username}
            {a.followers != null && ` · ${fmtNum(a.followers)} followers`} · connected {dateTime(a.connected_at)}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-2 text-[12px]">
            <Badge color={a.last_webhook_at && Date.now() - a.last_webhook_at < 86_400_000 ? "green" : "yellow"} dot>
              {a.last_webhook_at ? `Last event ${agoText(a.last_webhook_at)}` : "No events received yet"}
            </Badge>
            <Badge color={a.token_expires_at - Date.now() > 10 * 86_400_000 ? "gray" : "yellow"}>Token valid until {dateTime(a.token_expires_at)}</Badge>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {!on && (
            <Button size="sm" variant="outline" onClick={() => switchBrand(a.id)}>
              Switch to
            </Button>
          )}
          {can("admin") && a.logo && (
            <Button size="sm" variant="ghost" onClick={() => setLogo(null).catch((e: Error) => toast(e.message, "error"))}>
              Remove logo
            </Button>
          )}
          {can("admin") && (
            <Button
              size="sm"
              variant="ghost"
              icon={<RefreshCw className="size-3.5" />}
              title="Re-subscribe this account to webhooks"
              onClick={async () => {
                try {
                  await api("/instagram/resubscribe", { body: { id: a.id } });
                  toast("Webhook subscription refreshed");
                } catch (e) {
                  toast((e as Error).message, "error");
                }
              }}
            >
              Re-subscribe
            </Button>
          )}
          {can("owner") && (
            <Button size="sm" variant="danger" icon={<Unplug className="size-3.5" />} onClick={onDisconnect}>
              Disconnect
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function GeneralTab() {
  const g = useApi<{ trackLinks: boolean; hourlyCap: number; pauseOnManualHours: number; ntfyTopic: string; businessName: string; contactEmail: string }>("/settings/general");
  const { can } = useAuth();
  const toast = useToast();
  const [f, setF] = useState<typeof g.data>(null);
  useEffect(() => {
    if (g.data) setF(g.data);
  }, [g.data]);
  if (!f) return <PageLoader />;
  return (
    <Card>
      <CardHeader title="General"  />
      <div className="space-y-5 px-5 pb-5">
        <Toggle checked={f.trackLinks} onChange={(v) => setF({ ...f, trackLinks: v })} disabled={!can("admin")} label={`Track link clicks (buttons go through ${window.location.host}/l/…)`} />
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Your name or business" hint="shown on your privacy page">
            <Input value={f.businessName} maxLength={100} onChange={(e) => setF({ ...f, businessName: e.target.value })} disabled={!can("admin")} />
          </Field>
          <Field label="Contact email" hint="shown on your privacy page">
            <Input type="email" value={f.contactEmail} onChange={(e) => setF({ ...f, contactEmail: e.target.value.trim() })} disabled={!can("admin")} />
          </Field>
          <Field label="Hourly send limit" hint="Instagram's safe zone is ~200/hour">
            <Input type="number" min={10} max={1000} value={f.hourlyCap} onChange={(e) => setF({ ...f, hourlyCap: Number(e.target.value) || 200 })} disabled={!can("admin")} />
          </Field>
          <Field label="Pause bot after a manual reply" hint="hours, 0 = never">
            <Input type="number" min={0} max={168} value={f.pauseOnManualHours} onChange={(e) => setF({ ...f, pauseOnManualHours: Number(e.target.value) })} disabled={!can("admin")} />
          </Field>
          <Field label="Phone alerts (ntfy.sh topic)" hint="optional, 12+ random characters" className="md:col-span-2">
            <Input value={f.ntfyTopic} onChange={(e) => setF({ ...f, ntfyTopic: e.target.value.trim() })} placeholder="chatos-x8f2k39dl2m" disabled={!can("admin")} />
          </Field>
        </div>
        {can("admin") && (
          <Button
            variant="primary"
            onClick={async () => {
              try {
                await api("/settings/general", { method: "PUT", body: f });
                toast("Saved");
              } catch (e) {
                toast((e as Error).message, "error");
              }
            }}
          >
            Save
          </Button>
        )}
      </div>
    </Card>
  );
}

// One button, one ZIP: every logo as SVG and PNG, icons, the brand board and the guidelines.
function BrandKitTab() {
  return (
    <Card>
      <CardHeader
        title="ChatOS brand kit"
        subtitle="Logos and icons in SVG and PNG, colours, and usage rules."
        action={
          <a href="/brand/chatos-brand-kit.zip" download="ChatOS-brand-kit.zip" className="brand-gradient inline-flex h-10 shrink-0 items-center gap-2 rounded-xl px-4 text-sm font-semibold hover:opacity-90">
            <Download className="size-4" /> Download
          </a>
        }
      />
      <div className="grid grid-cols-2 gap-3 px-5 pb-5 md:grid-cols-4">
        <div className="col-span-2 grid h-40 place-items-center rounded-2xl border border-line bg-panel-2">
          <Lockup height={44} />
        </div>
        <div className="grid h-40 place-items-center rounded-2xl border border-line bg-panel-2">
          <Symbol size={72} />
        </div>
        <div className="grid h-40 place-items-center rounded-2xl border border-line bg-panel-2">
          <Logo size={56} />
        </div>
      </div>
    </Card>
  );
}
