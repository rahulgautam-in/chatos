import { ArrowDown, ArrowUp, MessageCircle, Plus, Trash2, Workflow } from "lucide-react";
import { useEffect, useState } from "react";
import { api, useApi } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { Link, useSwitchBrand } from "../../lib/brandRoutes";
import { brandName, handle, useBrands } from "../../lib/brands";
import { BrandAvatar } from "../../components/BrandSwitcher";
import { Button, Card, CardHeader, Empty, Input, PageLoader, Select, Tabs, Textarea, cx, useToast } from "../../components/ui";

type Row = { key: string; question: string; mode: "reply" | "automation"; reply: string; automationId: number | null };
type Server = { items: { question: string; automationId: number; reply: string | null; automationName: string | null; automationStatus: string }[] };

const uid = () => Math.random().toString(36).slice(2);
const toRow = (i: Server["items"][number]): Row => ({ key: uid(), question: i.question, mode: i.reply !== null ? "reply" : "automation", reply: i.reply ?? "", automationId: i.automationId });
const plain = (rows: Row[]) => JSON.stringify(rows.map(({ key: _k, ...r }) => r));
const IDEAS = ["What do you do?", "How much does it cost?", "How can I work with you?", "Where do I start?"];

export function StartersTab() {
  const { brands, current, ready } = useBrands();
  const switchBrand = useSwitchBrand();
  if (!ready) return <PageLoader />;
  if (!current)
    return (
      <Card>
        <Empty icon={<MessageCircle />} title="Connect an Instagram account first" action={<Link to="/settings/instagram" className="text-sm font-medium underline underline-offset-4">Go to Brands</Link>} />
      </Card>
    );
  return (
    <>
      {brands.length > 1 && (
        <div className="max-w-sm">
          <Select value={current.id} onChange={(e) => switchBrand(e.target.value)} aria-label="Instagram account">
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {brandName(b) === handle(b) ? handle(b) : `${brandName(b)} (${handle(b)})`}
              </option>
            ))}
          </Select>
        </div>
      )}
      {/* The key gives every account its own editor, so nothing carries over when you switch. */}
      <Editor key={current.id} brand={current} />
    </>
  );
}

function Editor({ brand }: { brand: NonNullable<ReturnType<typeof useBrands>["current"]> }) {
  const s = useApi<Server>("/instagram/ice-breakers");
  const autos = useApi<{ automations: { id: number; name: string; status: string }[] }>("/automations");
  const { can } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const edit = can("manager");

  useEffect(() => {
    if (!s.data) return;
    const next = s.data.items.map(toRow);
    // Take fresh server data unless there are unsaved edits.
    setRows((cur) => (cur && plain(cur) !== saved ? cur : next));
    setSaved((old) => (rows && plain(rows) !== old ? old : plain(next)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.data]);

  if (s.error && !rows) return <Card className="p-6 text-sm text-muted">{s.error}</Card>;
  if (!rows) return <PageLoader />;
  const live = (autos.data?.automations ?? []).filter((a) => a.status === "live");
  const dirty = plain(rows) !== saved;
  const set = (key: string, p: Partial<Row>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const move = (i: number, by: number) => {
    const n = [...rows];
    [n[i], n[i + by]] = [n[i + by], n[i]];
    setRows(n);
  };
  const problem = (r: Row) => (!r.question.trim() ? "Write the question" : r.mode === "reply" ? (r.reply.trim() ? null : "Write the reply") : live.some((a) => a.id === r.automationId) ? null : "Pick a live automation");

  async function save() {
    setTried(true);
    if (!rows || rows.some(problem)) return;
    setBusy(true);
    try {
      await api("/instagram/ice-breakers", { body: { items: rows.map((r) => ({ question: r.question.trim(), automationId: r.automationId, reply: r.mode === "reply" ? r.reply.trim() : null })) } });
      toast(rows.length ? "Conversation starters are live on Instagram" : "Conversation starters removed from Instagram");
      const fresh = (await api<Server>("/instagram/ice-breakers")).items.map(toRow);
      setRows(fresh);
      setSaved(plain(fresh));
      setTried(false);
      void autos.reload(true);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[1fr_300px]">
      <Card>
        <CardHeader title="Conversation starters" subtitle="Up to 4 questions people can tap when they open a new chat with you." />
        <div className="space-y-3 px-5 pb-5">
          {rows.map((r, i) => {
            const err = tried ? problem(r) : null;
            return (
              <div key={r.key} className={cx("space-y-3 rounded-2xl border bg-panel-2/40 p-4", err ? "border-red-500/40" : "border-line")}>
                <div className="flex items-center gap-2">
                  <Input value={r.question} maxLength={80} disabled={!edit} onChange={(e) => set(r.key, { question: e.target.value })} placeholder={IDEAS[i]} aria-label={`Question ${i + 1}`} />
                  {edit && (
                    <div className="flex shrink-0">
                      <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="rounded-lg p-2 text-faint hover:bg-fg/5 hover:text-fg disabled:opacity-30">
                        <ArrowUp className="size-4" />
                      </button>
                      <button type="button" aria-label="Move down" disabled={i === rows.length - 1} onClick={() => move(i, 1)} className="rounded-lg p-2 text-faint hover:bg-fg/5 hover:text-fg disabled:opacity-30">
                        <ArrowDown className="size-4" />
                      </button>
                      <button type="button" aria-label="Remove question" onClick={() => setRows(rows.filter((x) => x.key !== r.key))} className="rounded-lg p-2 text-faint hover:bg-red-500/10 hover:text-red-400">
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  )}
                </div>
                <Tabs
                  value={r.mode}
                  onChange={(mode) => edit && set(r.key, { mode })}
                  items={[
                    { value: "reply", label: "Send a reply" },
                    { value: "automation", label: "Run an automation" },
                  ]}
                />
                {r.mode === "reply" ? (
                  <Textarea value={r.reply} maxLength={1000} disabled={!edit} onChange={(e) => set(r.key, { reply: e.target.value })} placeholder="What should they get back?" aria-label="Reply" />
                ) : live.length ? (
                  <Select value={r.automationId && live.some((a) => a.id === r.automationId) ? r.automationId : ""} disabled={!edit} onChange={(e) => set(r.key, { automationId: Number(e.target.value) })} placeholder="Pick a live automation" aria-label="Automation">
                    {live.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <p className="flex items-center gap-2 text-[13px] text-muted">
                    <Workflow className="size-4" /> No live automations yet. Publish one, or send a reply instead.
                  </p>
                )}
                {err && <p className="text-[12.5px] text-red-400">{err}</p>}
              </div>
            );
          })}
          {!rows.length && <p className="py-2 text-sm text-muted">No questions yet.</p>}
          {edit && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {rows.length < 4 && (
                <Button icon={<Plus className="size-4" />} onClick={() => setRows([...rows, { key: uid(), question: "", mode: "reply", reply: "", automationId: null }])}>
                  Add question
                </Button>
              )}
              <Button variant="primary" className="ml-auto" disabled={!dirty} loading={busy} onClick={save}>
                Save to Instagram
              </Button>
            </div>
          )}
        </div>
      </Card>

      <div className="mx-auto w-full max-w-[300px] rounded-[2rem] border border-line-2 bg-panel p-4 xl:sticky xl:top-20" aria-hidden>
        <div className="flex flex-col items-center gap-2 pb-8 pt-6 text-center">
          <BrandAvatar brand={brand} size={56} badge={false} />
          <div className="text-[14px] font-semibold">{brandName(brand)}</div>
          <div className="text-[12px] text-faint">{handle(brand)}</div>
        </div>
        <div className="space-y-2">
          {(rows.length ? rows : [{ key: "x", question: "Your questions show here" }]).map((r) => (
            <div key={r.key} className="ml-auto w-fit max-w-[88%] break-words rounded-2xl border border-line-2 px-3 py-2 text-[13px]">
              {r.question || <span className="text-faint">New question</span>}
            </div>
          ))}
        </div>
        <div className="mt-5 rounded-full border border-line px-4 py-2 text-[12.5px] text-faint">Message…</div>
      </div>
    </div>
  );
}
