import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, useApi } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { fmtNum } from "../../lib/format";
import { Badge, Button, Confirm, Input, Modal, Select, Tabs, useToast } from "../../components/ui";

type Tag = { id: number; name: string; color: string; count: number };
type CustomField = { id: number; key: string; name: string; type: string; filled: number };
const TYPES: Record<string, string> = { text: "Text", number: "Number", email: "Email", phone: "Phone", date: "Date", boolean: "Yes / no" };
const toKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 40);

// Tags and custom fields, opened from Contacts.
export function TagsFieldsModal({ open, onClose, onChanged }: { open: boolean; onClose: () => void; onChanged: () => void }) {
  const [tab, setTab] = useState<"tags" | "fields">("tags");
  if (!open) return null;
  return (
    <Modal open onClose={onClose} title="Tags and fields">
      <Tabs value={tab} onChange={setTab} items={[{ value: "tags", label: "Tags" }, { value: "fields", label: "Fields" }]} className="mb-4" />
      {tab === "tags" ? <Tags onChanged={onChanged} /> : <Fields onChanged={onChanged} />}
    </Modal>
  );
}

function useSave(reload: () => void) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const save = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
      return true;
    } catch (e) {
      toast((e as Error).message, "error");
      return false;
    } finally {
      setBusy(false);
      reload();
    }
  };
  return { busy, save };
}

function Tags({ onChanged }: { onChanged: () => void }) {
  const t = useApi<{ tags: Tag[] }>("/settings/tags");
  const { can } = useAuth();
  const [name, setName] = useState("");
  const [color, setColor] = useState("#a1a1aa");
  const [del, setDel] = useState<Tag | null>(null);
  const { busy, save } = useSave(() => (void t.reload(true), onChanged()));
  return (
    <>
      {can("manager") && (
        <form
          className="mb-3 flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (name.trim() && (await save(() => api("/settings/tags", { body: { name: name.trim(), color } })))) setName("");
          }}
        >
          <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="New tag" />
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Tag colour" className="h-10 w-12 shrink-0 cursor-pointer rounded-xl border border-line bg-panel-2 p-1" />
          <Button type="submit" loading={busy} disabled={!name.trim()} icon={<Plus className="size-4" />}>
            Add
          </Button>
        </form>
      )}
      <div className="divide-y divide-line">
        {t.data?.tags.map((x) => (
          <div key={x.id} className="flex items-center gap-3 py-2.5 text-sm">
            <span className="size-3 shrink-0 rounded-full ring-1 ring-line-2" style={{ background: x.color }} />
            <span className="min-w-0 flex-1 truncate">{x.name}</span>
            <span className="text-[12.5px] text-faint">{fmtNum(x.count)}</span>
            {can("manager") && (
              <button type="button" aria-label={`Delete ${x.name}`} onClick={() => setDel(x)} className="rounded-lg p-1.5 text-faint hover:bg-red-500/10 hover:text-red-400">
                <Trash2 className="size-4" />
              </button>
            )}
          </div>
        ))}
        {t.data && !t.data.tags.length && <p className="py-4 text-sm text-faint">No tags yet.</p>}
      </div>
      <Confirm open={Boolean(del)} danger title={`Delete "${del?.name}"?`} text={`It comes off ${fmtNum(del?.count ?? 0)} contacts. Automations that use it stop matching.`} confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={async () => void (await save(() => api(`/settings/tags/${del!.id}`, { method: "DELETE" })))} />
    </>
  );
}

function Fields({ onChanged }: { onChanged: () => void }) {
  const f = useApi<{ fields: CustomField[] }>("/settings/fields");
  const { can } = useAuth();
  const [name, setName] = useState("");
  const [type, setType] = useState("text");
  const [del, setDel] = useState<CustomField | null>(null);
  const { busy, save } = useSave(() => (void f.reload(true), onChanged()));
  return (
    <>
      {can("manager") && (
        <form
          className="mb-3 flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (toKey(name) && (await save(() => api("/settings/fields", { body: { name: name.trim(), key: toKey(name), type } })))) setName("");
          }}
        >
          <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="New field, e.g. City" />
          <Select value={type} onChange={(e) => setType(e.target.value)} className="w-32 shrink-0" aria-label="Field type">
            {Object.entries(TYPES).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
          <Button type="submit" loading={busy} disabled={!toKey(name)} icon={<Plus className="size-4" />}>
            Add
          </Button>
        </form>
      )}
      <div className="divide-y divide-line">
        {f.data?.fields.map((x) => (
          <div key={x.id} className="flex items-center gap-3 py-2.5 text-sm">
            <div className="min-w-0 flex-1">
              <div className="truncate">{x.name}</div>
              <code className="text-[12px] text-faint">{`{{field.${x.key}}}`}</code>
            </div>
            <Badge>{TYPES[x.type] ?? x.type}</Badge>
            <span className="text-[12.5px] text-faint">{fmtNum(x.filled)}</span>
            {can("admin") && (
              <button type="button" aria-label={`Delete ${x.name}`} onClick={() => setDel(x)} className="rounded-lg p-1.5 text-faint hover:bg-red-500/10 hover:text-red-400">
                <Trash2 className="size-4" />
              </button>
            )}
          </div>
        ))}
        {f.data && !f.data.fields.length && <p className="py-4 text-sm text-faint">No fields yet.</p>}
      </div>
      <Confirm open={Boolean(del)} danger title={`Delete "${del?.name}"?`} text={`The answers saved on ${fmtNum(del?.filled ?? 0)} contacts are deleted too. This can't be undone.`} confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={async () => void (await save(() => api(`/settings/fields/${del!.id}`, { method: "DELETE" })))} />
    </>
  );
}
