import { CalendarClock, Copy, Megaphone, Pencil, Plus, Send, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { MessageData } from "@shared/flow";
import { api, useApi } from "../lib/api";
import { BrandChip } from "../components/BrandSwitcher";
import { useAuth } from "../lib/auth";
import { dateTime, fmtNum, uid } from "../lib/format";
import { Badge, Button, Card, Confirm, Empty, Field, Input, Modal, PageHeader, PageLoader, Tabs, Textarea, Toggle, cx, useToast } from "../components/ui";

type Audience = { includeTags?: number[]; excludeTags?: number[]; followsOnly?: boolean };
interface B {
  id: number;
  name: string;
  status: string;
  message: MessageData;
  audience: Audience;
  total: number;
  sent: number;
  failed: number;
  clicks: number;
  scheduled_at: number | null;
  sent_at: number | null;
  created_at: number;
}

const COLOR: Record<string, "green" | "blue" | "purple" | "red" | "gray"> = { sent: "green", sending: "blue", scheduled: "purple", cancelled: "red" };
const textOf = (b: B) => {
  const x = b.message.bubbles?.[0];
  return x?.type === "text" ? x.text : x ? `[${x.type}]` : "";
};

export default function BroadcastsPage() {
  const list = useApi<{ broadcasts: B[] }>("/broadcasts", { poll: 8000 });
  const { can } = useAuth();
  const toast = useToast();
  const [edit, setEdit] = useState<{ from: B | null; copy?: boolean } | null>(null);
  const [ask, setAsk] = useState<{ b: B; what: "send" | "delete" | "cancel" } | null>(null);
  const manage = can("manager");

  const act = async (f: () => Promise<string>) => {
    try {
      toast(await f());
    } catch (e) {
      toast((e as Error).message, "error");
    }
    void list.reload(true);
  };
  const confirm = {
    send: { title: `Send "${ask?.b.name}" now?`, text: "It goes to everyone in its audience who messaged you in the last 24 hours. Sent messages can't be taken back.", label: "Send now" },
    delete: { title: `Delete "${ask?.b.name}"?`, text: "This can't be undone.", label: "Delete" },
    cancel: { title: `Stop "${ask?.b.name}"?`, text: ask?.b.status === "sending" ? "Messages that already went out stay sent." : "It won't be sent.", label: "Stop it" },
  }[ask?.what ?? "send"];

  return (
    <div>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2.5">
            Broadcasts <BrandChip />
          </span>
        }
        subtitle="Reaches people who messaged you in the last 24 hours. Instagram doesn't allow more."
        actions={
          manage && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEdit({ from: null })}>
              New broadcast
            </Button>
          )
        }
      />
      {!list.data ? (
        list.error ? <Card className="p-6 text-sm text-muted">{list.error}</Card> : <PageLoader />
      ) : !list.data.broadcasts.length ? (
        <Card>
          <Empty icon={<Megaphone />} title="No broadcasts yet" text="Use one for a live reminder, a launch or a new drop." />
        </Card>
      ) : (
        <Card className="divide-y divide-line">
          {list.data.broadcasts.map((b) => {
            const done = b.sent + b.failed;
            return (
              <div key={b.id} className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4">
                <div className="min-w-0 flex-1 basis-60">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{b.name}</span>
                    <Badge color={COLOR[b.status] ?? "gray"} dot className="capitalize">
                      {b.status}
                    </Badge>
                  </div>
                  <div className="mt-0.5 truncate text-[12.5px] text-muted">{textOf(b)}</div>
                  <div className="mt-0.5 text-[12px] text-faint">{b.status === "scheduled" ? `Goes out ${dateTime(b.scheduled_at!)}` : dateTime(b.sent_at ?? b.created_at)}</div>
                </div>
                {b.sent_at ? (
                  <div className="w-44">
                    <div className="flex justify-between text-[12.5px] tabular-nums">
                      <span>
                        {fmtNum(b.sent)} of {fmtNum(b.total)} sent
                      </span>
                      <span className="text-muted">{fmtNum(b.clicks)} taps</span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-fg/10">
                      <div className="h-full rounded-full bg-fg transition-all" style={{ width: `${b.total ? (done / b.total) * 100 : 100}%` }} />
                    </div>
                    {b.failed > 0 && <div className="mt-1 text-[12px] text-red-400">{fmtNum(b.failed)} couldn't be sent</div>}
                  </div>
                ) : null}
                {manage && (
                  <div className="flex items-center gap-1">
                    {b.status === "draft" && (
                      <Button size="sm" variant="primary" icon={<Send className="size-3.5" />} onClick={() => setAsk({ b, what: "send" })}>
                        Send
                      </Button>
                    )}
                    {(b.status === "draft" || b.status === "scheduled") && <IconButton label="Edit" onClick={() => setEdit({ from: b })} icon={<Pencil />} />}
                    <IconButton label="Duplicate" onClick={() => setEdit({ from: b, copy: true })} icon={<Copy />} />
                    {(b.status === "scheduled" || b.status === "sending") && <IconButton label="Stop" onClick={() => setAsk({ b, what: "cancel" })} icon={<X />} />}
                    {(b.status === "draft" || b.status === "cancelled") && <IconButton label="Delete" onClick={() => setAsk({ b, what: "delete" })} icon={<Trash2 />} danger />}
                  </div>
                )}
              </div>
            );
          })}
        </Card>
      )}
      {edit && <Composer from={edit.from} copy={edit.copy} onClose={() => setEdit(null)} onDone={() => list.reload(true)} />}
      <Confirm
        open={Boolean(ask)}
        title={confirm.title}
        text={confirm.text}
        danger={ask?.what !== "send"}
        confirmLabel={confirm.label}
        onClose={() => setAsk(null)}
        onConfirm={() =>
          act(async () => {
            const { b, what } = ask!;
            if (what === "delete") return await api(`/broadcasts/${b.id}`, { method: "DELETE" }), "Deleted";
            if (what === "cancel") return await api(`/broadcasts/${b.id}/cancel`, { body: {} }), "Stopped";
            const r = await api<{ recipients?: number }>(`/broadcasts/${b.id}/send`, { body: {} });
            return r.recipients ? `Sending to ${fmtNum(r.recipients)} people` : "Nobody is in the 24-hour window right now, so nothing was sent";
          })
        }
      />
    </div>
  );
}

function IconButton({ label, icon, onClick, danger }: { label: string; icon: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className={cx("rounded-lg p-2 text-muted [&>svg]:size-4", danger ? "hover:bg-red-500/10 hover:text-red-400" : "hover:bg-fg/5 hover:text-fg")}>
      {icon}
    </button>
  );
}

// datetime-local wants local time without a zone.
const toLocal = (t: number) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

function Composer({ from, copy, onClose, onDone }: { from: B | null; copy?: boolean; onClose: () => void; onDone: () => void }) {
  const tags = useApi<{ tags: { id: number; name: string; count: number }[] }>("/settings/tags");
  const toast = useToast();
  const first = from?.message.bubbles?.[0];
  const src = first?.type === "text" ? first : null;
  const url = src?.buttons?.find((b) => b.type === "url");
  const [name, setName] = useState(from ? (copy ? `${from.name} (copy)`.slice(0, 100) : from.name) : "");
  const [text, setText] = useState(src?.text ?? "");
  const [btnTitle, setBtnTitle] = useState(url?.title ?? "");
  const [btnUrl, setBtnUrl] = useState(url?.url ?? "");
  const [include, setInclude] = useState<number[]>(from?.audience.includeTags ?? []);
  const [exclude, setExclude] = useState<number[]>(from?.audience.excludeTags ?? []);
  const [followsOnly, setFollowsOnly] = useState(Boolean(from?.audience.followsOnly));
  const planned = !copy && from?.scheduled_at && from.scheduled_at > Date.now() ? from.scheduled_at : null;
  const [when, setWhen] = useState<"now" | "later">(planned ? "later" : "now");
  const [at, setAt] = useState(toLocal(planned ?? Math.ceil((Date.now() + 3_600_000) / 900_000) * 900_000));
  const [eligible, setEligible] = useState<number | null>(null);
  const [busy, setBusy] = useState<"draft" | "send" | null>(null);

  useEffect(() => {
    let stale = false;
    const t = setTimeout(() => {
      api<{ eligible: number }>("/broadcasts/audience", { body: { includeTags: include, excludeTags: exclude, followsOnly } })
        .then((r) => !stale && setEligible(r.eligible))
        .catch((e: Error) => !stale && toast(e.message, "error"));
    }, 250);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [include, exclude, followsOnly, toast]);

  const time = new Date(at).getTime();
  const problem = !text.trim()
    ? "Write the message"
    : Boolean(btnTitle.trim()) !== Boolean(btnUrl.trim())
      ? "The button needs both a label and a link"
      : btnUrl.trim() && !/^https:\/\/\S+\.\S+$/.test(btnUrl.trim())
        ? "The link must start with https://"
        : null;
  const badTime = when === "later" && !(time > Date.now() + 60_000) ? "Pick a time in the future" : null;

  async function save(go: boolean) {
    setBusy(go ? "send" : "draft");
    try {
      const message: MessageData = {
        ...(from?.message ?? {}),
        bubbles: [{ id: uid("b"), type: "text", text: text.trim(), ...(btnUrl.trim() ? { buttons: [{ id: uid("btn"), type: "url", title: btnTitle.trim(), url: btnUrl.trim() }] } : {}) }, ...(from?.message.bubbles.slice(1) ?? [])],
      };
      const body = { name: name.trim() || text.trim().slice(0, 40), message, audience: { includeTags: include, excludeTags: exclude, followsOnly } };
      const id = from && !copy ? (await api(`/broadcasts/${from.id}`, { method: "PUT", body }), from.id) : (await api<{ id: number }>("/broadcasts", { body })).id;
      if (go) {
        const s = await api<{ recipients?: number; scheduled?: boolean }>(`/broadcasts/${id}/send`, { body: { scheduledAt: when === "later" ? time : null } });
        toast(s.scheduled ? `Scheduled for ${dateTime(time)}` : `Sending to ${fmtNum(s.recipients ?? 0)} people`);
      } else toast("Saved as draft");
      onClose();
    } catch (e) {
      toast((e as Error).message, "error");
      setBusy(null);
    } finally {
      onDone();
    }
  }

  const chips = (sel: number[], setSel: (v: number[]) => void, other: number[]) => (
    <div className="flex flex-wrap gap-1.5">
      {tags.data?.tags
        .filter((t) => !other.includes(t.id))
        .map((t) => {
          const on = sel.includes(t.id);
          return (
            <button key={t.id} type="button" aria-pressed={on} onClick={() => setSel(on ? sel.filter((x) => x !== t.id) : [...sel, t.id].slice(0, 10))} className={cx("rounded-lg px-2.5 py-1 text-[12.5px] ring-1", on ? "bg-fg text-bg ring-fg" : "text-muted ring-line hover:text-fg")}>
              {t.name} <span className="opacity-60">{t.count}</span>
            </button>
          );
        })}
      {tags.data && !tags.data.tags.length && <span className="text-[12.5px] text-faint">No tags yet</span>}
    </div>
  );

  return (
    <Modal
      open
      onClose={onClose}
      wide
      title={from && !copy ? "Edit broadcast" : "New broadcast"}
      footer={
        <>
          <span className="mr-auto self-center text-[12.5px] text-muted">{text.trim() ? (problem ?? badTime) : null}</span>
          <Button variant="ghost" onClick={() => save(false)} loading={busy === "draft"} disabled={Boolean(problem || busy)}>
            Save draft
          </Button>
          <Button variant="primary" loading={busy === "send"} disabled={Boolean(problem || badTime || busy) || (when === "now" && !eligible)} icon={when === "later" ? <CalendarClock className="size-4" /> : <Send className="size-4" />} onClick={() => save(true)}>
            {when === "later" ? "Schedule" : `Send to ${fmtNum(eligible ?? 0)}`}
          </Button>
        </>
      }
    >
      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-4">
          <Field label="Name" hint="only you see it">
            <Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="Live tonight" />
          </Field>
          <Field label="Message" hint="{{first_name}} adds their name">
            <Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={640} className="min-h-[130px]" placeholder="Hey {{first_name}}, I'm live in 30 minutes" />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Button" hint="optional">
              <Input value={btnTitle} maxLength={20} onChange={(e) => setBtnTitle(e.target.value)} placeholder="Join now" />
            </Field>
            <Field label="Link">
              <Input value={btnUrl} onChange={(e) => setBtnUrl(e.target.value)} placeholder="https://" />
            </Field>
          </div>
        </div>
        <div className="space-y-4">
          <Field label="Only people tagged">{chips(include, setInclude, exclude)}</Field>
          <Field label="Skip people tagged">{chips(exclude, setExclude, include)}</Field>
          <Toggle checked={followsOnly} onChange={setFollowsOnly} label="Only people who follow me" />
          <Field label="When">
            <div className="flex flex-wrap gap-2">
              <Tabs value={when} onChange={setWhen} items={[{ value: "now", label: "Now" }, { value: "later", label: "Later" }]} />
              {when === "later" && <Input type="datetime-local" value={at} min={toLocal(Date.now())} onChange={(e) => setAt(e.target.value)} className="!w-auto flex-1" />}
            </div>
          </Field>
          <div className="rounded-2xl border border-line bg-panel-2 p-4 text-center">
            <div className="text-3xl font-semibold tabular-nums">{eligible === null ? "…" : fmtNum(eligible)}</div>
            <div className="text-[13px] text-muted">{when === "later" ? "would get it if it went out now" : "people will get this"}</div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
