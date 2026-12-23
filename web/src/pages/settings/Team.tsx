import { Copy, KeyRound, MoreHorizontal, RefreshCw, Trash2, UserCheck, UserMinus, UserPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, useApi } from "../../lib/api";
import { useAuth, type Role } from "../../lib/auth";
import { agoText } from "../../lib/format";
import { imageUrl } from "../../lib/images";
import { PictureUpload } from "../../components/PictureUpload";
import { Avatar, Badge, Button, Card, CardHeader, Confirm, Field, Input, Modal, PageLoader, Select, cx, useToast } from "../../components/ui";

type Member = { id: number; email: string; name: string; role: Role; totp_enabled: number; disabled: number; must_change_password: number; avatar: string | null; created_at: number; last_login_at: number | null };
const ROLES: { id: Exclude<Role, "owner">; label: string; text: string }[] = [
  { id: "admin", label: "Admin", text: "Everything except owner-only settings" },
  { id: "manager", label: "Manager", text: "Automations, broadcasts and AI" },
  { id: "agent", label: "Agent", text: "Live chat and contacts" },
  { id: "viewer", label: "Viewer", text: "Can look, can't change" },
];

function newPassword() {
  const set = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const pick = () => {
    for (;;) {
      const n = crypto.getRandomValues(new Uint8Array(1))[0];
      if (n < set.length * 4) return set[n % set.length]; // no bias
    }
  };
  return [5, 5, 5].map((n) => Array.from({ length: n }, pick).join("")).join("-");
}

export function TeamTab() {
  const t = useApi<{ users: Member[]; me: number }>("/settings/team");
  const { can, user, refresh } = useAuth();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [login, setLogin] = useState<{ email: string; password: string; name: string } | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [resetting, setResetting] = useState<Member | null>(null);
  if (!t.data) return t.error ? <Card className="p-6 text-sm text-muted">{t.error}</Card> : <PageLoader />;

  const change = async (m: Member, body: Record<string, unknown>, done: string) => {
    try {
      await api(`/settings/team/${m.id}`, { method: "PATCH", body });
      toast(done);
    } catch (e) {
      toast((e as Error).message, "error");
    }
    void t.reload(true);
  };
  const photo = async (m: Member, image: string) => {
    await api(m.id === user?.id ? "/account/avatar" : `/settings/team/${m.id}/avatar`, { method: "PUT", body: { image } });
    void t.reload(true);
    if (m.id === user?.id) void refresh();
  };

  return (
    <>
      <Card>
        <CardHeader
          title="Team"
          action={
            can("admin") && (
              <Button variant="primary" size="sm" icon={<UserPlus className="size-3.5" />} onClick={() => setAdding(true)}>
                Add member
              </Button>
            )
          }
        />
        <div className="divide-y divide-line border-t border-line">
          {t.data.users.map((m) => {
            const me = m.id === t.data!.me;
            const editable = can("admin") && m.role !== "owner" && !me && (m.role !== "admin" || can("owner"));
            const face = <Avatar src={imageUrl(m.avatar)} name={m.name} size={40} />;
            return (
              <div key={m.id} className={cx("flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-3.5", m.disabled && "opacity-60")}>
                {me || editable ? (
                  <PictureUpload label={`Change ${m.name}'s photo`} onPick={(img) => photo(m, img)}>
                    {face}
                  </PictureUpload>
                ) : (
                  face
                )}
                <div className="min-w-0 flex-1 basis-44">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    <span className="truncate">{m.name}</span>
                    {me && <Badge>You</Badge>}
                    {m.disabled ? <Badge color="red">Disabled</Badge> : null}
                  </div>
                  <div className="truncate text-[12.5px] text-muted">{m.email}</div>
                </div>
                <div className="w-32 text-[12px] text-faint">
                  <div>{m.last_login_at ? `Active ${agoText(m.last_login_at)}` : "Not signed in yet"}</div>
                  <div>{m.totp_enabled ? "2FA on" : "2FA off"}</div>
                </div>
                {editable ? (
                  <Select value={m.role} onChange={(e) => change(m, { role: e.target.value }, `${m.name} is now ${ROLES.find((r) => r.id === e.target.value)?.label.toLowerCase()}`)} className="w-36" aria-label={`Role of ${m.name}`}>
                    {ROLES.filter((r) => r.id !== "admin" || can("owner")).map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <span className="w-36 px-3.5 text-sm capitalize text-muted">{m.role}</span>
                )}
                {editable ? <RowMenu m={m} onReset={() => setResetting(m)} onToggle={() => change(m, { disabled: !m.disabled }, m.disabled ? `${m.name} can sign in again` : `${m.name} is signed out and disabled`)} onRemove={() => setRemoving(m)} /> : can("admin") && <span className="w-9" />}
              </div>
            );
          })}
        </div>
      </Card>

      {adding && (
        <AddMember
          onClose={() => setAdding(false)}
          onAdded={(l) => {
            setAdding(false);
            setLogin(l);
            void t.reload(true);
          }}
        />
      )}
      <LoginDetails login={login} onClose={() => setLogin(null)} />
      <Confirm
        open={Boolean(resetting)}
        title={`Reset ${resetting?.name}'s password?`}
        text="They're signed out everywhere and get a new temporary password from you."
        confirmLabel="Reset password"
        onClose={() => setResetting(null)}
        onConfirm={async () => {
          const m = resetting!, password = newPassword();
          try {
            await api(`/settings/team/${m.id}`, { method: "PATCH", body: { password } });
            setLogin({ email: m.email, name: m.name, password });
          } catch (e) {
            toast((e as Error).message, "error");
          }
        }}
      />
      <Confirm
        open={Boolean(removing)}
        danger
        title={`Remove ${removing?.name}?`}
        text="They lose access right away. Chats and automations they worked on stay."
        confirmLabel="Remove"
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          try {
            await api(`/settings/team/${removing!.id}`, { method: "DELETE" });
            toast(`${removing!.name} removed`);
          } catch (e) {
            toast((e as Error).message, "error");
          }
          void t.reload(true);
        }}
      />
    </>
  );
}

function RowMenu({ m, onReset, onToggle, onRemove }: { m: Member; onReset: () => void; onToggle: () => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const item = "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-fg/[0.06]";
  const run = (f: () => void) => () => {
    setOpen(false);
    f();
  };
  return (
    <div className="relative" ref={ref}>
      <button type="button" aria-label={`More for ${m.name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} className="rounded-lg p-2 text-muted hover:bg-fg/5 hover:text-fg">
        <MoreHorizontal className="size-5" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-48 rounded-xl border border-line-2 bg-panel p-1 shadow-2xl animate-in">
          <button role="menuitem" className={item} onClick={run(onReset)}>
            <KeyRound className="size-4 text-muted" /> Reset password
          </button>
          <button role="menuitem" className={item} onClick={run(onToggle)}>
            {m.disabled ? <UserCheck className="size-4 text-muted" /> : <UserMinus className="size-4 text-muted" />} {m.disabled ? "Enable" : "Disable"}
          </button>
          <button role="menuitem" className={cx(item, "text-red-400")} onClick={run(onRemove)}>
            <Trash2 className="size-4" /> Remove
          </button>
        </div>
      )}
    </div>
  );
}

function AddMember({ onClose, onAdded }: { onClose: () => void; onAdded: (l: { email: string; password: string; name: string }) => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ name: "", email: "", role: "agent" as Exclude<Role, "owner">, password: newPassword() });
  const [busy, setBusy] = useState(false);
  const ok = f.name.trim() && /^\S+@\S+\.\S+$/.test(f.email.trim()) && f.password.length >= 12;
  return (
    <Modal
      open
      onClose={onClose}
      title="Add member"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="add-member" disabled={!ok} loading={busy}>
            Add member
          </Button>
        </>
      }
    >
      <form
        id="add-member"
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!ok) return;
          setBusy(true);
          try {
            await api("/settings/team", { body: { ...f, name: f.name.trim(), email: f.email.trim() } });
            onAdded({ email: f.email.trim(), password: f.password, name: f.name.trim() });
          } catch (err) {
            toast((err as Error).message, "error");
            setBusy(false);
          }
        }}
      >
        <Field label="Name">
          <Input autoFocus value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="Email">
          <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </Field>
        <Field label="Role">
          <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as typeof f.role })} aria-label="Role">
            {ROLES.filter((r) => r.id !== "admin" || can("owner")).map((r) => (
              <option key={r.id} value={r.id}>
                {`${r.label}: ${r.text}`}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Temporary password" hint="they choose their own after signing in">
          <div className="flex gap-2">
            <Input value={f.password} minLength={12} onChange={(e) => setF({ ...f, password: e.target.value })} className="font-mono" />
            <Button type="button" aria-label="New password" icon={<RefreshCw className="size-4" />} onClick={() => setF({ ...f, password: newPassword() })} />
          </div>
        </Field>
      </form>
    </Modal>
  );
}

function LoginDetails({ login, onClose }: { login: { email: string; password: string; name: string } | null; onClose: () => void }) {
  const toast = useToast();
  if (!login) return null;
  const text = `ChatOS sign-in\n${location.origin}\nEmail: ${login.email}\nTemporary password: ${login.password}`;
  return (
    <Modal
      open
      onClose={onClose}
      title={`Send ${login.name} these details`}
      subtitle="The password is shown only once."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Done
          </Button>
          <Button
            variant="primary"
            icon={<Copy className="size-4" />}
            onClick={() =>
              navigator.clipboard.writeText(text).then(
                () => toast("Copied"),
                () => toast("Copy didn't work. Select the text instead.", "error"),
              )
            }
          >
            Copy
          </Button>
        </>
      }
    >
      <pre className="select-all whitespace-pre-wrap break-words rounded-xl border border-line bg-panel-2 p-4 font-mono text-[13px] leading-relaxed">{text}</pre>
    </Modal>
  );
}
