import { Lock, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Lockup, Logo } from "../components/Logo";
import { Credit } from "../components/Credit";
import { Button, Field, Input } from "../components/ui";

export function LoginPage() {
  const { setupNeeded, pending2fa, problem, refresh } = useAuth();
  const [step, setStep] = useState<"login" | "2fa">(pending2fa ? "2fa" : "login");
  const [f, setF] = useState({ email: "", password: "", name: "", token: "", code: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      if (setupNeeded) {
        await api("/auth/setup", { body: { token: f.token, email: f.email, name: f.name, password: f.password } });
      } else if (step === "2fa") {
        await api("/auth/2fa", { body: { code: f.code } });
      } else {
        const r = await api<{ needs2fa?: boolean }>("/auth/login", { body: { email: f.email, password: f.password } });
        if (r.needs2fa) {
          setStep("2fa");
          setBusy(false);
          return;
        }
      }
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-full lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden border-r border-line lg:block">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_20%_10%,rgba(255,255,255,0.10),transparent_55%),radial-gradient(ellipse_at_80%_90%,rgba(255,255,255,0.05),transparent_50%)]" />
        <div className="relative flex h-full flex-col justify-between p-12">
          <Lockup height={30} />
          <div className="max-w-md">
            <h1 className="text-4xl font-semibold leading-tight tracking-tight">
              Automate every <span className="brand-text">conversation.</span>
            </h1>
            <p className="mt-4 text-muted">Less manual messaging. More meaningful conversations. Comment-to-DM, story replies, AI replies and live chat for every brand you run.</p>
            <div className="mt-8 space-y-3">
              {[
                { icon: Zap, t: "Replies in about a second, 24/7" },
                { icon: Sparkles, t: "AI assistant that knows your business" },
                { icon: ShieldCheck, t: "Encrypted tokens, 2FA, signed webhooks" },
              ].map((x) => (
                <div key={x.t} className="flex items-center gap-3 text-sm text-fg/85">
                  <span className="grid size-8 place-items-center rounded-lg bg-fg/5 ring-1 ring-line">
                    <x.icon className="size-4 text-fg/85" />
                  </span>
                  {x.t}
                </div>
              ))}
            </div>
          </div>
          <Credit />
        </div>
      </div>

      <div className="flex items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-5 animate-in">
          <div className="lg:hidden mb-2">
            <Logo size={44} />
          </div>
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">{setupNeeded ? "Create the owner account" : step === "2fa" ? "Two-factor code" : "Welcome back"}</h2>
            <p className="mt-1.5 text-sm text-muted">
              {setupNeeded ? "One-time setup. Enter the setup code from your install to prove this ChatOS is yours." : step === "2fa" ? "Enter the 6-digit code from your authenticator app." : "Sign in to your ChatOS workspace."}
            </p>
          </div>

          {setupNeeded && (
            <>
              <Field label="Setup code" hint="SETUP_TOKEN">
                <Input value={f.token} onChange={set("token")} autoComplete="off" required placeholder="The code you chose, or the one the installer showed" />
              </Field>
              <Field label="Your name">
                <Input value={f.name} onChange={set("name")} required autoComplete="name" />
              </Field>
            </>
          )}
          {step === "login" || setupNeeded ? (
            <>
              <Field label="Email">
                <Input type="email" value={f.email} onChange={set("email")} required autoComplete="username" autoFocus={!setupNeeded} />
              </Field>
              <Field label="Password" hint={setupNeeded ? "at least 12 characters" : undefined}>
                <Input type="password" value={f.password} onChange={set("password")} required minLength={setupNeeded ? 12 : 1} autoComplete={setupNeeded ? "new-password" : "current-password"} />
              </Field>
            </>
          ) : (
            <Field label="Authentication code">
              <Input value={f.code} onChange={set("code")} inputMode="numeric" pattern="[0-9 ]{6,7}" maxLength={7} autoFocus required autoComplete="one-time-code" className="text-center text-lg tracking-[0.4em]" />
            </Field>
          )}

          {setupNeeded && problem && <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-sm text-amber-300">{problem}</div>}
          {err && <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-300">{err}</div>}
          <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} icon={<Lock className="size-4" />}>
            {setupNeeded ? "Create account" : step === "2fa" ? "Verify" : "Sign in"}
          </Button>
          <p className="text-center text-xs text-faint">Protected by rate limiting, encrypted sessions and optional 2FA.</p>
          <Credit className="text-center lg:hidden" />
        </form>
      </div>
    </div>
  );
}
