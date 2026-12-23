import { McpConnect } from "../components/McpConnect";
// Integrations: connect your other apps to ChatOS in one click (OAuth, no tokens to copy), plug ChatOS
// into Claude or any MCP client, and make API keys for scripts.
import { Bot, ClipboardCopy, Code2, KeyRound, Plug, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, useApi } from "../lib/api";
import { useAuth } from "../lib/auth";
import { agoText } from "../lib/format";
import { brandName, useBrands } from "../lib/brands";
import { Link } from "../lib/brandRoutes";
import { Badge, Button, Card, CardHeader, Confirm, Field, Input, Instagram, Modal, PageHeader, PageLoader, Select, cx, useToast } from "../components/ui";

interface Conn {
  id: number;
  name: string;
  kind: "app" | "key";
  prefix: string;
  scope: "read" | "write";
  brand_id: string | null;
  brand_username: string | null;
  host: string | null;
  app_url: string | null;
  approved_by: string | null;
  created_at: number;
  last_used_at: number | null;
}
interface Info {
  mcpUrl: string;
  apiBase: string;
}

function Copy({ value, mono = true }: { value: string; mono?: boolean }) {
  const toast = useToast();
  return (
    <div className="flex items-center gap-2">
      <code className={cx("min-w-0 flex-1 truncate rounded-xl border border-line bg-panel-2 px-3 py-2 text-[12.5px] text-fg", !mono && "font-sans")}>{value}</code>
      <Button
        size="sm"
        variant="outline"
        icon={<ClipboardCopy className="size-3.5" />}
        onClick={() => {
          void navigator.clipboard.writeText(value);
          toast("Copied");
        }}
      />
    </div>
  );
}

export default function IntegrationsPage() {
  const { can } = useAuth();
  const toast = useToast();
  const info = useApi<Info>("/connect/info");
  const apps = useApi<{ apps: Conn[] }>("/connect/apps");
  const { brands } = useBrands();
  const [revoke, setRevoke] = useState<Conn | null>(null);
  const [keyOpen, setKeyOpen] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [kf, setKf] = useState({ name: "", scope: "write" as "read" | "write", brand_id: "" });
  const [busy, setBusy] = useState(false);

  if (!info.data || !apps.data) return <PageLoader />;
  const list = apps.data.apps;
  const mcpUrl = info.data.mcpUrl;

  async function createKey() {
    setBusy(true);
    try {
      const r = await api<{ token: string }>("/connect/keys", { body: { name: kf.name, scope: kf.scope, brand_id: kf.brand_id || null } });
      setNewKey(r.token);
      setKf({ name: "", scope: "write", brand_id: "" });
      void apps.reload(true);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Integrations" subtitle="Connect your other apps in one click. No tokens to copy: you approve once, and you can revoke any time." />

      {/* MCP: Claude & AI apps */}
      <Card>
        <CardHeader
          icon={<Bot className="size-4" />}
          title="Claude, ChatGPT & any MCP app"
          subtitle="Run ChatOS from your AI app: stats, automations, chats, contacts, AI replies and broadcasts."
          action={<Badge color="blue">OAuth · MCP</Badge>}
        />
        <div className="space-y-4 px-5 pb-5">
          <McpConnect />
        </div>
      </Card>

      {/* Connected apps & keys */}
      <Card>
        <CardHeader
          icon={<Plug className="size-4" />}
          title="Connected apps & API keys"
          subtitle="Everything that can reach ChatOS right now. Revoking cuts access instantly."
          action={
            can("admin") && (
              <Button size="sm" variant="outline" icon={<Plus className="size-3.5" />} onClick={() => setKeyOpen(true)}>
                API key
              </Button>
            )
          }
        />
        <div className="px-5 pb-5">
          {!list.length ? (
            <div className="rounded-xl border border-dashed border-line-2 p-6 text-center text-[13px] text-muted">Nothing connected yet. Add ChatOS to Claude above, or create an API key.</div>
          ) : (
            <div className="divide-y divide-line overflow-hidden rounded-xl border border-line">
              {list.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center gap-3 bg-panel-2/40 px-4 py-3">
                  <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-fg/5">{a.kind === "key" ? <KeyRound className="size-4 text-muted" /> : <Bot className="size-4 text-muted" />}</div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[14px] font-medium">
                      {a.name}
                      <Badge color={a.scope === "write" ? "purple" : "gray"}>{a.scope === "write" ? "Full control" : "Read only"}</Badge>
                      <Badge>{a.brand_username ? `@${a.brand_username}` : "All brands"}</Badge>
                    </div>
                    <div className="mt-0.5 text-[12.5px] text-muted">
                      {a.kind === "key" ? <span className="font-mono">{a.prefix}…</span> : a.host}
                      {" · "}added {agoText(a.created_at)}{a.approved_by ? ` by ${a.approved_by}` : ""} · {a.last_used_at ? `last used ${agoText(a.last_used_at)}` : "never used"}
                    </div>
                  </div>
                  {can("admin") && (
                    <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => setRevoke(a)}>
                      Revoke
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      {/* REST API */}
      <Card>
        <CardHeader icon={<Code2 className="size-4" />} title="REST API" subtitle="The same JSON API the dashboard uses. Send a token as a Bearer header; pick the brand with X-Brand (Instagram account id)." />
        <div className="space-y-3 px-5 pb-5">
          <Field label="Base URL">
            <Copy value={info.data.apiBase} />
          </Field>
          <div className="overflow-hidden rounded-xl border border-line">
            {[
              ["GET", "/dashboard/overview?range=30d", "Stats for the period"],
              ["GET", "/automations", "Automations with runs, sends and clicks"],
              ["POST", "/automations/:id/status", '{ "status": "live" | "paused" }'],
              ["GET", "/inbox/conversations?filter=unread", "Live chat conversations"],
              ["GET", "/inbox/conversations/:contactId", "Messages of one conversation"],
              ["POST", "/inbox/conversations/:contactId/send", '{ "text": "…" } (24h window)'],
              ["GET", "/contacts?q=&sort=recent", "Contacts, 50 per page"],
              ["POST", "/contacts/:id/tags", '{ "add": ["vip"], "remove": [] }'],
            ].map(([m, p, d]) => (
              <div key={p + m} className="flex flex-wrap items-center gap-3 border-b border-line px-3 py-2 text-[12.5px] last:border-0">
                <span className={cx("w-11 shrink-0 font-mono font-semibold", m === "GET" ? "text-sky-300" : "text-amber-300")}>{m}</span>
                <code className="min-w-0 flex-1 truncate text-fg">{p}</code>
                <span className="text-muted">{d}</span>
              </div>
            ))}
          </div>
          <Copy value={`curl -H "Authorization: Bearer cos_…" -H "X-Brand: ${brands[0]?.id ?? "<brand id>"}" ${info.data.apiBase}/automations`} />
        </div>
      </Card>

      <Card>
        <CardHeader
          icon={<Instagram className="size-4" />}
          title="Instagram"
          subtitle={brands.length ? `${brands.length} account${brands.length > 1 ? "s" : ""} connected: ${brands.map((b) => brandName(b)).join(", ")}` : "No Instagram account connected yet."}
          action={
            <Link to="/settings/instagram">
              <Button size="sm" variant={brands.length ? "outline" : "primary"}>
                {brands.length ? "Manage" : "Connect Instagram"}
              </Button>
            </Link>
          }
        />
      </Card>

      <Confirm
        open={Boolean(revoke)}
        danger
        title={`Revoke ${revoke?.name ?? "access"}?`}
        text="It stops working immediately. Connect again any time with one click."
        confirmLabel="Revoke"
        onClose={() => setRevoke(null)}
        onConfirm={async () => {
          await api(`/connect/apps/${revoke!.id}/revoke`, { body: {} });
          toast("Access revoked");
          void apps.reload(true);
        }}
      />

      <Modal
        open={keyOpen}
        onClose={() => {
          setKeyOpen(false);
          setNewKey(null);
        }}
        title={newKey ? "Your new API key" : "New API key"}
        subtitle={newKey ? "Copy it now. It is shown only once; ChatOS keeps just a fingerprint." : "For scripts, Zapier/Make/n8n or MCP clients without one-click sign-in."}
        footer={
          newKey ? (
            <Button variant="primary" onClick={() => (setKeyOpen(false), setNewKey(null))}>
              Done
            </Button>
          ) : (
            <Button variant="primary" loading={busy} disabled={!kf.name.trim()} onClick={createKey}>
              Create key
            </Button>
          )
        }
      >
        {newKey ? (
          <div className="space-y-3">
            <Copy value={newKey} />
            <p className="text-[12.5px] text-muted">
              Use it as <code className="text-fg">Authorization: Bearer {newKey.slice(0, 8)}…</code> on {info.data.apiBase} or {mcpUrl}.
            </p>
          </div>
        ) : (
          <div className="grid gap-4">
            <Field label="Name">
              <Input autoFocus value={kf.name} onChange={(e) => setKf({ ...kf, name: e.target.value })} placeholder="e.g. n8n" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Access">
                <Select value={kf.scope} onChange={(e) => setKf({ ...kf, scope: e.target.value as "read" | "write" })}>
                  <option value="write">Full control</option>
                  <option value="read">Read only</option>
                </Select>
              </Field>
              <Field label="Brands">
                <Select value={kf.brand_id} onChange={(e) => setKf({ ...kf, brand_id: e.target.value })}>
                  <option value="">All brands</option>
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {brandName(b)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
