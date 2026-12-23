import QRCode from "qrcode";
import { AlertTriangle, Copy, Laptop } from "lucide-react";
import { useEffect, useState } from "react";
import { api, useApi } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { agoText, dateTime } from "../../lib/format";
import { imageUrl } from "../../lib/images";
import { PictureUpload } from "../../components/PictureUpload";
import { Avatar, Badge, Button, Card, CardHeader, Field, Input, cx, useToast } from "../../components/ui";

// Runs an action with a busy flag and shows any error, so no button ever fails silently.
function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (id: string, f: () => Promise<void>) => {
    setBusy(id);
    try {
      await f();
      return true;
    } catch (e) {
      toast((e as Error).message, "error");
      return false;
    } finally {
      setBusy(null);
    }
  };
  return { busy, run, toast };
}

export function ProfileTab() {
  const { user, refresh } = useAuth();
  const { busy, run, toast } = useAction();
  const [name, setName] = useState(user?.name ?? "");
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  useEffect(() => setName(user?.name ?? ""), [user?.name]);
  const mismatch = Boolean(pw.confirm) && pw.next !== pw.confirm;
  return (
    <>
      {user?.must_change_password ? (
        <Card className="flex items-center gap-3 border-line-2 bg-fg/[0.04] p-4 text-sm">
          <AlertTriangle className="size-4" /> You're using a temporary password. Change it below.
        </Card>
      ) : null}
      <Card>
        <CardHeader title="Profile" />
        <div className="flex flex-wrap items-center gap-5 px-5 pb-5">
          <PictureUpload
            label="Change your photo"
            onPick={async (image) => {
              await api("/account/avatar", { method: "PUT", body: { image } });
              await refresh();
              toast("Photo updated");
            }}
          >
            <Avatar src={imageUrl(user?.avatar)} name={user?.name} size={72} />
          </PictureUpload>
          <form
            className="flex min-w-0 flex-1 basis-64 flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run("name", async () => {
                await api("/account/profile", { method: "PATCH", body: { name } });
                await refresh();
                toast("Name saved");
              });
            }}
          >
            <Field label="Name" className="min-w-0 flex-1">
              <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Button type="submit" loading={busy === "name"} disabled={!name.trim() || name.trim() === user?.name}>
              Save
            </Button>
          </form>
          {user?.avatar && (
            <Button
              variant="ghost"
              size="sm"
              loading={busy === "photo"}
              onClick={() =>
                run("photo", async () => {
                  await api("/account/avatar", { method: "DELETE" });
                  await refresh();
                })
              }
            >
              Remove photo
            </Button>
          )}
        </div>
      </Card>

      <TwoFactor />

      <Card>
        <CardHeader title="Password" subtitle="At least 12 characters. Changing it signs out your other devices." />
        <form
          className="grid gap-3 px-5 pb-5"
          onSubmit={(e) => {
            e.preventDefault();
            void run("pw", async () => {
              await api("/account/password", { body: { current: pw.current, next: pw.next } });
              setPw({ current: "", next: "", confirm: "" });
              await refresh();
              toast("Password changed");
            });
          }}
        >
          <Input type="password" placeholder="Current password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          <Input type="password" placeholder="New password" autoComplete="new-password" minLength={12} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          <Input type="password" placeholder="Repeat new password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
          <div className="flex items-center gap-3 ">
            <Button type="submit" loading={busy === "pw"} disabled={!pw.current || pw.next.length < 12 || pw.next !== pw.confirm}>
              Change password
            </Button>
            {mismatch && <span className="text-[13px] text-red-400">The new passwords don't match</span>}
          </div>
        </form>
      </Card>

      <Sessions />
    </>
  );
}

function TwoFactor() {
  const { user, refresh } = useAuth();
  const { busy, run, toast } = useAction();
  const [totp, setTotp] = useState<{ secret: string; qr: string | null } | null>(null);
  const [code, setCode] = useState("");
  const [off, setOff] = useState(false);
  const [password, setPassword] = useState("");

  const start = () =>
    run("setup", async () => {
      const r = await api<{ secret: string; uri: string }>("/account/totp/setup", { body: {} });
      setCode("");
      // The key can always be typed in by hand, so a QR problem never blocks setup.
      setTotp({ secret: r.secret, qr: await QRCode.toDataURL(r.uri, { margin: 1, width: 400 }).catch(() => null) });
    });
  const verify = async (value: string) => {
    if (value.length !== 6 || busy) return;
    const ok = await run("verify", async () => {
      await api("/account/totp/enable", { body: { code: value } });
      setTotp(null);
      await refresh();
      toast("Two-factor authentication is on");
    });
    if (!ok) setCode("");
  };

  return (
    <Card>
      <CardHeader title="Two-factor authentication" subtitle="Asks for a code from your phone when you sign in." action={<Badge color={user?.totp_enabled ? "green" : "gray"} dot>{user?.totp_enabled ? "On" : "Off"}</Badge>} />
      <div className="px-5 pb-5">
        {user?.totp_enabled ? (
          off ? (
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run("off", async () => {
                  await api("/account/totp/disable", { body: { password } });
                  setPassword("");
                  setOff(false);
                  await refresh();
                  toast("Two-factor authentication is off", "info");
                });
              }}
            >
              <Input autoFocus type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your password" className="max-w-xs" />
              <Button type="submit" variant="danger" loading={busy === "off"} disabled={!password}>
                Turn off
              </Button>
              <Button variant="ghost" type="button" onClick={() => setOff(false)}>
                Cancel
              </Button>
            </form>
          ) : (
            <Button variant="outline" onClick={() => setOff(true)}>
              Turn off
            </Button>
          )
        ) : totp ? (
          <div className="flex flex-wrap items-start gap-6">
            {totp.qr && <img src={totp.qr} alt="QR code for your authenticator app" className="size-48 rounded-xl border border-line bg-white p-2" />}
            <form
              className="min-w-[240px] flex-1 space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                void verify(code);
              }}
            >
              <div>
                <p className="mb-2 text-sm">1. Scan this with Google Authenticator, 1Password or Authy, or type the key in:</p>
                <div className="flex items-center gap-2">
                  <code className="min-w-0 break-all rounded-xl border border-line bg-panel-2 px-3 py-2 text-[13px]">{totp.secret.match(/.{1,4}/g)?.join(" ")}</code>
                  <Button type="button" size="sm" variant="ghost" aria-label="Copy key" icon={<Copy className="size-4" />} onClick={() => navigator.clipboard.writeText(totp.secret).then(() => toast("Key copied"), () => undefined)} />
                </div>
              </div>
              <div>
                <p className="mb-2 text-sm">2. Enter the 6-digit code it shows:</p>
                <div className="flex flex-wrap gap-2">
                  <Input
                    autoFocus
                    value={code}
                    onChange={(e) => {
                      const v = e.target.value.replace(/\D/g, "").slice(0, 6);
                      setCode(v);
                      void verify(v);
                    }}
                    placeholder="000000"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    aria-label="6-digit code"
                    className="max-w-[160px] text-center font-mono text-base tracking-[0.3em]"
                  />
                  <Button type="submit" variant="primary" loading={busy === "verify"} disabled={code.length !== 6}>
                    Turn on
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setTotp(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            </form>
          </div>
        ) : (
          <Button variant="primary" loading={busy === "setup"} onClick={start}>
            Set up
          </Button>
        )}
      </div>
    </Card>
  );
}

const device = (ua: string) => {
  const os = /iPhone|iPad/.test(ua) ? "iPhone" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : null;
  const b = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  return [b, os].filter(Boolean).join(" on ") || "Unknown device";
};

function Sessions() {
  const s = useApi<{ sessions: { id: string; current: boolean; last_seen_at: number; ip: string; user_agent: string }[] }>("/account/sessions");
  const { busy, run, toast } = useAction();
  const list = s.data?.sessions ?? [];
  return (
    <Card>
      <CardHeader
        title="Signed-in devices"
        action={
          list.length > 1 && (
            <Button
              size="sm"
              variant="outline"
              loading={busy === "out"}
              onClick={() =>
                run("out", async () => {
                  await api("/account/sessions/revoke-others", { body: {} });
                  toast("Signed out everywhere else");
                  void s.reload(true);
                })
              }
            >
              Sign out others
            </Button>
          )
        }
      />
      <div className="divide-y divide-line border-t border-line">
        {list.map((x) => (
          <div key={x.id} className="flex items-center gap-3 px-5 py-3 text-sm">
            <Laptop className="size-4 shrink-0 text-muted" />
            <div className="min-w-0 flex-1">
              <div className="truncate" title={x.user_agent}>
                {device(x.user_agent ?? "")}
              </div>
              <div className="text-[12px] text-faint">{[x.ip, `active ${agoText(x.last_seen_at)}`].filter(Boolean).join(" · ")}</div>
            </div>
            {x.current && <Badge color="green">This device</Badge>}
          </div>
        ))}
      </div>
    </Card>
  );
}

export function AuditTab() {
  const a = useApi<{ entries: { id: number; action: string; detail: string | null; ip: string | null; at: number; name: string | null }[] }>("/settings/audit");
  if (a.error) return <Card className="p-6 text-sm text-muted">{a.error}</Card>;
  return (
    <Card>
      <CardHeader title="Activity log" subtitle="Sign-ins, settings changes, exports and publishes. Kept for 1 year." />
      <div className="divide-y divide-line border-t border-line">
        {a.data?.entries.map((e) => (
          <div key={e.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-5 py-2.5 text-[13px]">
            <span className={cx("font-medium first-letter:uppercase", e.action.includes("failed") && "text-red-400")}>{e.action.replace(/[._]/g, " ")}</span>
            <span className="min-w-0 flex-1 truncate text-muted">{e.detail}</span>
            <span className="text-[12px] text-faint">{[e.name, e.ip, dateTime(e.at)].filter(Boolean).join(" · ")}</span>
          </div>
        ))}
        {a.data && !a.data.entries.length && <p className="px-5 py-6 text-sm text-faint">Nothing logged yet.</p>}
      </div>
    </Card>
  );
}
