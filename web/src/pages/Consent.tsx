// The one-click connect consent screen (/oauth/authorize). Another app (Claude, any MCP
// client) sends you here; you pick what it may do and approve. It never sees your password.
import { ArrowLeftRight, Check, Eye, Globe, MessagesSquare, ShieldCheck, Users, Workflow, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Logo } from "../components/Logo";
import { Button, Select, Spinner, cx } from "../components/ui";

interface Info {
  client: { id: string; name: string; website: string | null; host: string; known: string | null };
  brands: { id: string; username: string | null; name: string | null; label: string | null }[];
  alreadyConnected: boolean;
}

const CAN = {
  read: [
    { icon: Eye, t: "See stats", d: "messages, runs, clicks, reach" },
    { icon: Workflow, t: "See automations", d: "triggers, keywords, results" },
    { icon: MessagesSquare, t: "Read live chat", d: "conversations and messages" },
    { icon: Users, t: "See contacts", d: "profiles, tags and fields" },
  ],
  write: [
    { icon: Workflow, t: "Control automations", d: "turn on/off, create keyword → DM" },
    { icon: MessagesSquare, t: "Reply in live chat", d: "send DMs, mark done, pause the bot" },
    { icon: Users, t: "Tag contacts", d: "add and remove tags" },
  ],
};

export function ConsentPage() {
  const [p] = useSearchParams();
  const { user, can } = useAuth();
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState<"write" | "read">(p.get("scope")?.split(/[\s+]/).includes("write") || !p.get("scope") ? "write" : "read");
  const [brand, setBrandSel] = useState("");
  const [busy, setBusy] = useState<"approve" | "deny" | null>(null);
  const req = useMemo(
    () => ({ client_id: p.get("client_id") ?? "", redirect_uri: p.get("redirect_uri") ?? "", state: p.get("state") ?? undefined, code_challenge: p.get("code_challenge") ?? "", method: p.get("code_challenge_method") ?? "", type: p.get("response_type") ?? "" }),
    [p],
  );

  useEffect(() => {
    if (req.type !== "code" || !req.client_id || !req.redirect_uri) return setError("This link is incomplete. Start the connection again from the app.");
    if (!req.code_challenge || req.method !== "S256") return setError("The app didn't use a secure (PKCE S256) request, so ChatOS won't connect it.");
    api<Info>(`/connect/authorize-info?client_id=${encodeURIComponent(req.client_id)}&redirect_uri=${encodeURIComponent(req.redirect_uri)}`)
      .then(setInfo)
      .catch((e: Error) => setError(e.message));
  }, [req]);

  async function decide(approve: boolean) {
    setBusy(approve ? "approve" : "deny");
    try {
      const r = await api<{ redirect: string }>("/connect/authorize", {
        body: { client_id: req.client_id, redirect_uri: req.redirect_uri, state: req.state, code_challenge: req.code_challenge, code_challenge_method: "S256", scope, brand_id: brand || null, approve },
      });
      window.location.assign(r.redirect);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  const c = info?.client;
  const appName = c?.name ?? "This app";
  return (
    <div className="grid min-h-full place-items-center px-4 py-10">
      <div className="w-full max-w-[440px]">
        <div className="mb-6 flex items-center justify-center gap-3">
          <div className="grid size-14 place-items-center rounded-2xl border border-line bg-panel">
            <Logo size={30} />
          </div>
          <ArrowLeftRight className="size-5 text-faint" />
          <div className="grid size-14 place-items-center rounded-2xl border border-line bg-panel text-lg font-semibold">
            {c ? <Globe className="size-6 text-muted" /> : <Spinner />}
          </div>
        </div>

        <div className="rounded-3xl border border-line bg-panel p-6 shadow-2xl shadow-black/40">
          {error ? (
            <div className="text-center">
              <div className="mx-auto mb-3 grid size-11 place-items-center rounded-full bg-red-500/10 text-red-400">
                <X className="size-5" />
              </div>
              <h1 className="text-lg font-semibold">Can't connect</h1>
              <p className="mt-1.5 text-sm text-muted">{error}</p>
            </div>
          ) : !info ? (
            <div className="grid h-48 place-items-center">
              <Spinner />
            </div>
          ) : (
            <>
              <h1 className="text-center text-[19px] font-semibold leading-snug">
                Connect <span className="text-brand">{appName}</span> to ChatOS?
              </h1>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-[12.5px] text-muted">
                {c!.known ? (
                  <span className="rounded-full bg-fg/5 px-2 py-0.5 ring-1 ring-fg/10">{c!.known}</span>
                ) : (
                  <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-amber-300 ring-1 ring-amber-500/25">Not verified · only approve apps you trust</span>
                )}
                <span className="font-mono">{c!.host}</span>
              </div>
              {info.alreadyConnected && <p className="mt-2 text-center text-[12.5px] text-faint">Already connected once. Approving adds a fresh connection; you can revoke the old one in Integrations.</p>}

              <div className="mt-5 grid grid-cols-2 gap-2">
                {(["write", "read"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setScope(s)}
                    className={cx("rounded-xl border p-3 text-left transition", scope === s ? "border-brand/60 bg-brand/10" : "border-line bg-panel-2 hover:border-line-2")}
                  >
                    <div className="flex items-center gap-1.5 text-[13.5px] font-semibold">
                      {scope === s && <Check className="size-3.5 text-brand" />}
                      {s === "write" ? "Full control" : "Read only"}
                    </div>
                    <div className="mt-0.5 text-[12px] text-muted">{s === "write" ? "See everything and act" : "See, never change"}</div>
                  </button>
                ))}
              </div>

              <ul className="mt-4 space-y-2">
                {[...CAN.read, ...(scope === "write" ? CAN.write : [])].map((x) => (
                  <li key={x.t} className="flex items-start gap-2.5 text-[13px]">
                    <x.icon className="mt-0.5 size-4 shrink-0 text-brand" />
                    <span>
                      <b className="font-medium text-fg">{x.t}</b> <span className="text-muted">· {x.d}</span>
                    </span>
                  </li>
                ))}
                <li className="flex items-start gap-2.5 text-[13px] text-muted">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0 text-faint" />
                  Never: your password, Meta app secret, team, billing or other connections.
                </li>
              </ul>

              {info.brands.length > 1 && (
                <div className="mt-4">
                  <div className="mb-1.5 text-[12.5px] font-medium text-muted">Brands it can use</div>
                  <Select value={brand} onChange={(e) => setBrandSel(e.target.value)}>
                    <option value="">All brands</option>
                    {info.brands.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label || b.name || `@${b.username}`} (@{b.username})
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              {can("admin") ? (
                <div className="mt-6 grid grid-cols-2 gap-2">
                  <Button variant="outline" loading={busy === "deny"} disabled={Boolean(busy)} onClick={() => decide(false)}>
                    Cancel
                  </Button>
                  <Button variant="primary" loading={busy === "approve"} disabled={Boolean(busy)} icon={<Check className="size-4" />} onClick={() => decide(true)}>
                    Approve
                  </Button>
                </div>
              ) : (
                <p className="mt-6 rounded-xl bg-panel-2 p-3 text-center text-[13px] text-muted">Only an owner or admin can connect apps. Ask one of them to approve this.</p>
              )}
            </>
          )}
        </div>
        <p className="mt-4 text-center text-[12px] text-faint">
          Signed in as {user?.email} · You'll go back to {c?.host ?? "the app"} after you choose. Revoke any time in ChatOS → Integrations.
        </p>
      </div>
    </div>
  );
}
