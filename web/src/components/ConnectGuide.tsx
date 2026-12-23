// The guided Instagram setup: every click in the Meta dashboard, with the value to paste right where it
// is needed. The written version is docs/CONNECT-INSTAGRAM.md; keep the two in step.
import { Check, ChevronDown, ExternalLink, ListChecks, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api, useApi } from "../lib/api";
import { useAuth } from "../lib/auth";
import { CopyLine } from "./McpConnect";
import { Badge, Button, Card, CardHeader, Field, Input, Instagram, cx, useToast } from "./ui";

export interface MetaInfo {
  appId: string | null;
  configId: string | null;
  mode: string;
  hasSecret: boolean;
  secretFromEnv: boolean;
  verifyToken: string | null;
  webhookUrl: string;
  redirectUri: string;
  deauthorizeUrl: string;
  deletionUrl: string;
  privacyUrl: string;
  termsUrl: string;
}
interface General {
  businessName: string;
  contactEmail: string;
  [k: string]: unknown;
}

const FIELDS = ["messages", "messaging_postbacks", "messaging_seen", "messaging_referral", "message_reactions", "comments", "live_comments", "mentions"];
const FIELDS_OLD = ["messages", "messaging_postbacks", "messaging_seen", "messaging_referral", "messaging_reactions", "comments", "live_comments"];

const Labeled = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <div className="mb-1 text-[12.5px] font-medium text-muted">{label}</div>
    {children}
  </div>
);
const List = ({ items }: { items: ReactNode[] }) => (
  <ol className="list-decimal space-y-1.5 pl-5 text-[13.5px] text-fg/85 marker:text-faint">
    {items.map((x, i) => (
      <li key={i}>{x}</li>
    ))}
  </ol>
);
const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-xl border border-line-2 px-4 text-sm font-medium hover:bg-fg/5">
    {children} <ExternalLink className="size-3.5" />
  </a>
);

export function ConnectGuide({ meta, connected, live, connecting, onConnect, onSaved, onHide }: { meta: MetaInfo; connected: boolean; live: boolean; connecting: boolean; onConnect: () => void; onSaved: () => void; onHide?: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const owner = can("owner");
  const general = useApi<General>("/settings/general");
  const [who, setWho] = useState({ businessName: "", contactEmail: "" });
  const [ids, setIds] = useState({ appId: meta.appId ?? "", configId: meta.configId ?? "", secret: "" });
  // Steps done only inside Meta's dashboard can't be detected, so you tick them off yourself.
  const [ticked, setTicked] = useState<string[]>(() => JSON.parse(localStorage.getItem("chatos_setup_steps") ?? "[]") as string[]);
  useEffect(() => localStorage.setItem("chatos_setup_steps", JSON.stringify(ticked)), [ticked]);
  useEffect(() => {
    if (general.data) setWho({ businessName: general.data.businessName, contactEmail: general.data.contactEmail });
  }, [general.data]);

  const ready = Boolean(meta.appId && meta.hasSecret);
  const done: Record<string, boolean> = {
    you: Boolean(general.data?.businessName && general.data?.contactEmail),
    app: ready || ticked.includes("app"),
    config: Boolean(meta.configId) || ticked.includes("config"),
    keys: ready,
    webhook: live || ticked.includes("webhook"),
    publish: ticked.includes("publish"),
    login: connected,
  };
  const order = ["you", "app", "config", "keys", "webhook", "publish", "login"];
  const [open, setOpen] = useState<string | null>(null);
  const current = open ?? order.find((k) => !done[k]) ?? "";
  const next = (k: string) => setOpen(order[order.indexOf(k) + 1] ?? "");
  const tick = (k: string) => {
    if (!ticked.includes(k)) setTicked([...ticked, k]);
    next(k);
  };
  const save = async (f: () => Promise<unknown>, k: string) => {
    try {
      await f();
      toast("Saved");
      onSaved();
      next(k);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const insecure = !meta.redirectUri.startsWith("https:");

  const steps: { id: string; title: string; body: ReactNode }[] = [
    {
      id: "you",
      title: "Tell people who you are",
      body: (
        <>
          <p className="text-[13.5px] text-muted">Meta asks for a privacy policy. ChatOS writes one for you with these two details.</p>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Your name or business">
              <Input value={who.businessName} maxLength={100} onChange={(e) => setWho({ ...who, businessName: e.target.value })} placeholder="e.g. Sunny Studio" />
            </Field>
            <Field label="Contact email" hint="shown on the privacy page">
              <Input type="email" value={who.contactEmail} onChange={(e) => setWho({ ...who, contactEmail: e.target.value.trim() })} placeholder="hello@example.com" />
            </Field>
          </div>
          <Button variant="primary" disabled={!who.businessName.trim() || !who.contactEmail || !general.data} onClick={() => save(async () => { await api("/settings/general", { method: "PUT", body: { ...general.data, ...who } }); await general.reload(true); }, "you")}>
            Save and continue
          </Button>
        </>
      ),
    },
    {
      id: "app",
      title: "Create your Meta app",
      body: (
        <>
          <List
            items={[
              <>In the Instagram app, make sure your account is <b>Professional</b> (Creator or Business), and turn on <b>Settings → Messages and story replies → Message controls → Connected tools → Allow access to messages</b>.</>,
              <>Open Meta for Developers and create an app. Choose the use case <b>Manage messaging &amp; content on Instagram</b>.</>,
              <>Attach a <b>business portfolio</b> when asked. Creating one is free.</>,
            ]}
          />
          <div className="flex flex-wrap gap-2">
            <Out href="https://developers.facebook.com/apps/">Open Meta for Developers</Out>
            <Button variant="primary" onClick={() => tick("app")}>I created the app</Button>
          </div>
        </>
      ),
    },
    {
      id: "config",
      title: "Create the login configuration",
      body: (
        <>
          <List
            items={[
              <>In your Meta app: <b>Use cases → Manage messaging &amp; content on Instagram → Customize → API setup with Unified login</b>.</>,
              <>Under <b>Configure your app</b>, choose <b>Create new configuration</b>. Keep the token type <b>System-user access token</b> with expiration <b>Never</b>, and keep the permissions for messages and comments.</>,
              <>Paste this <b>Redirect URL</b> and save:</>,
            ]}
          />
          <CopyLine value={meta.redirectUri} />
          <p className="text-[13px] text-muted">Keep that page open. The <b className="text-fg">Configuration ID</b> is the number after <code>config_id=</code> in the Login URL it shows. You need it in the next step.</p>
          <Button variant="primary" onClick={() => tick("config")}>Done, next</Button>
        </>
      ),
    },
    {
      id: "keys",
      title: "Paste your app details here",
      body: (
        <>
          <p className="text-[13.5px] text-muted">App ID and App secret are in your Meta app under <b className="text-fg">App settings → Basic</b>. The secret is stored encrypted.</p>
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="App ID">
              <Input value={ids.appId} onChange={(e) => setIds({ ...ids, appId: e.target.value.trim() })} placeholder="1234567890123456" inputMode="numeric" disabled={!owner} />
            </Field>
            <Field label="App secret">
              <Input type="password" autoComplete="off" value={ids.secret} onChange={(e) => setIds({ ...ids, secret: e.target.value.trim() })} placeholder={meta.secretFromEnv ? "Set on the server" : meta.hasSecret ? "Saved. Type to replace" : "32 characters"} disabled={!owner || meta.secretFromEnv} />
            </Field>
            <Field label="Configuration ID">
              <Input value={ids.configId} onChange={(e) => setIds({ ...ids, configId: e.target.value.trim() })} placeholder="1234567890123456" inputMode="numeric" disabled={!owner} />
            </Field>
          </div>
          {owner ? (
            <Button variant="primary" disabled={!ids.appId || (!ids.secret && !meta.hasSecret)} onClick={() => save(async () => { await api("/instagram/meta-config", { body: { appId: ids.appId, configId: ids.configId, ...(ids.secret ? { appSecret: ids.secret } : {}) } }); setIds((x) => ({ ...x, secret: "" })); }, "keys")}>
              Save and continue
            </Button>
          ) : (
            <p className="text-[13px] text-muted">Only the owner can change these.</p>
          )}
        </>
      ),
    },
    {
      id: "webhook",
      title: "Turn on live events",
      body: (
        <>
          <List items={[<>On the same Meta page, open <b>Configure webhooks</b>.</>, <>Paste both values, then choose <b>Verify and save</b>:</>]} />
          <div className="grid gap-3 md:grid-cols-2 *:min-w-0">
            <Labeled label="Callback URL"><CopyLine value={meta.webhookUrl} /></Labeled>
            <Labeled label="Verify token"><CopyLine value={meta.verifyToken ?? ""} /></Labeled>
          </div>
          <Labeled label="Then subscribe to these fields">
            <div className="flex flex-wrap gap-1.5">
              {(meta.appId && !meta.configId ? FIELDS_OLD : FIELDS).map((f) => <Badge key={f} color="blue">{f}</Badge>)}
            </div>
          </Labeled>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => tick("webhook")}>Done, next</Button>
            {owner && (
              <Button
                variant="ghost"
                icon={<RefreshCw className="size-3.5" />}
                onClick={async () => {
                  try {
                    await api("/instagram/rotate-verify-token", { body: {} });
                    onSaved();
                    toast("New verify token. Update it in the Meta dashboard.", "info");
                  } catch (e) {
                    toast((e as Error).message, "error");
                  }
                }}
              >
                New verify token
              </Button>
            )}
          </div>
        </>
      ),
    },
    {
      id: "publish",
      title: "Add the policy links and go live",
      body: (
        <>
          <p className="text-[13.5px] text-muted">In <b className="text-fg">App settings → Basic</b>, paste these, add an icon and a category, and save. Then switch the app to <b className="text-fg">Live</b> so comments and DMs from everyone arrive.</p>
          <div className="grid gap-3 md:grid-cols-2 *:min-w-0">
            <Labeled label="Privacy policy URL"><CopyLine value={meta.privacyUrl} /></Labeled>
            <Labeled label="Terms of service URL"><CopyLine value={meta.termsUrl} /></Labeled>
            <Labeled label="Data deletion callback URL"><CopyLine value={meta.deletionUrl} /></Labeled>
            <Labeled label="Deauthorize callback URL (if asked)"><CopyLine value={meta.deauthorizeUrl} /></Labeled>
          </div>
          <Button variant="primary" onClick={() => tick("publish")}>Done, next</Button>
        </>
      ),
    },
    {
      id: "login",
      title: "Log in with Instagram",
      body: (
        <>
          <p className="text-[13.5px] text-muted">A Meta window opens. Pick your business portfolio, tick your Instagram account and allow everything. You come straight back here.</p>
          <Button variant="primary" size="lg" disabled={!ready || insecure} loading={connecting} icon={<Instagram className="size-4" />} onClick={onConnect}>
            {connected ? "Connect again" : "Log in with Instagram"}
          </Button>
          {!ready && <p className="text-[13px] text-muted">Save your app details in step 4 first.</p>}
        </>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader icon={<ListChecks className="size-4" />} title="Connect Instagram, step by step" subtitle="About 15 minutes, once. One Meta app works for every Instagram account you add." action={onHide && <Button size="sm" variant="ghost" onClick={onHide}>Hide</Button>} />
      {insecure && (
        <div className="mx-5 mb-4 flex gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/10 p-3.5 text-[13px] text-amber-300">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <span>This copy runs at {new URL(meta.redirectUri).origin}. Instagram only talks to public https addresses, so put ChatOS online before you connect.</span>
        </div>
      )}
      <div className="divide-y divide-line border-t border-line">
        {steps.map((s, i) => {
          const isOpen = current === s.id;
          return (
            <section key={s.id}>
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? "" : s.id)} className="flex w-full items-center gap-3 px-5 py-3.5 text-left hover:bg-fg/[0.03]">
                <span className={cx("grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-semibold", done[s.id] ? "bg-emerald-500/15 text-emerald-400" : isOpen ? "brand-gradient" : "border border-line-2 text-muted")}>{done[s.id] ? <Check className="size-3.5" /> : i + 1}</span>
                <span className={cx("flex-1 text-[14px] font-medium", !isOpen && done[s.id] && "text-muted")}>{s.title}</span>
                <ChevronDown className={cx("size-4 text-faint transition-transform", isOpen && "rotate-180")} />
              </button>
              {isOpen && <div className="space-y-4 px-5 pb-5 md:pl-14">{s.body}</div>}
            </section>
          );
        })}
      </div>
    </Card>
  );
}
