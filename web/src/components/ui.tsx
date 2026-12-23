import { clsx } from "clsx";
import { Loader2, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { createPortal } from "react-dom";

export const cx = clsx;

// Instagram glyph (lucide no longer ships brand icons).
export function Instagram({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={cx(!className?.includes("size-") && "size-6", className)} aria-hidden>
      <rect x="2" y="2" width="20" height="20" rx="5" />
      <circle cx="12" cy="12" r="4.2" />
      <circle cx="17.6" cy="6.4" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

// The full-colour Instagram glyph (gradient rounded square, white camera), for "this is an Instagram account" badges.
export function InstagramLogo({ size = 16, className }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={cx("shrink-0", className)} role="img" aria-label="Instagram">
      <defs>
        <radialGradient id={`${id}a`} cx="0.3" cy="1.07" r="1.2">
          <stop offset="0" stopColor="#fdf497" />
          <stop offset="0.08" stopColor="#fdf497" />
          <stop offset="0.45" stopColor="#fd5949" />
          <stop offset="0.6" stopColor="#d6249f" />
          <stop offset="0.9" stopColor="#285AEB" />
        </radialGradient>
      </defs>
      <rect width="24" height="24" rx="6.5" fill={`url(#${id}a)`} />
      <rect x="5" y="5" width="14" height="14" rx="4.2" fill="none" stroke="#fff" strokeWidth="1.8" />
      <circle cx="12" cy="12" r="3.3" fill="none" stroke="#fff" strokeWidth="1.8" />
      <circle cx="16.3" cy="7.7" r="1.05" fill="#fff" />
    </svg>
  );
}

type BtnVariant = "primary" | "secondary" | "ghost" | "danger" | "outline";
export function Button({
  variant = "secondary",
  size = "md",
  loading,
  icon,
  className,
  children,
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: "sm" | "md" | "lg"; loading?: boolean; icon?: ReactNode }) {
  return (
    <button
      {...p}
      disabled={p.disabled || loading}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-all select-none whitespace-nowrap disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
        size === "sm" && "h-8 px-3 text-[13px]",
        size === "md" && "h-10 px-4 text-sm",
        size === "lg" && "h-12 px-6 text-[15px]",
        variant === "primary" && "brand-gradient font-semibold hover:opacity-90 active:opacity-80",
        variant === "secondary" && "bg-panel-3 text-fg hover:bg-fg/10 border border-line",
        variant === "outline" && "border border-line-2 text-fg hover:bg-fg/5",
        variant === "ghost" && "text-muted hover:text-fg hover:bg-fg/5",
        variant === "danger" && "bg-red-500/10 text-red-400 border border-red-500/20 hover:bg-red-500/20",
        className,
      )}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function Card({ className, children, ...p }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...p} className={cx("rounded-2xl border border-line bg-panel", className)}>
      {children}
    </div>
  );
}

export function CardHeader({ title, subtitle, action, icon }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-3">
      <div className="flex items-start gap-3 min-w-0">
        {icon && <div className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-fg/5 text-brand">{icon}</div>}
        <div className="min-w-0">
          <h3 className="font-semibold text-[15px] text-fg">{title}</h3>
          {subtitle && <p className="text-[13px] text-muted mt-0.5">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

const field = "w-full rounded-xl border border-line bg-panel-2 px-3.5 text-sm text-fg placeholder:text-faint outline-none transition focus:border-brand/60 focus:ring-4 focus:ring-brand/15 disabled:opacity-60";

export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={cx(field, "h-10", className)} />;
}
export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...p} className={cx(field, "py-2.5 min-h-[88px] resize-y leading-relaxed", className)} />;
}
export { Select } from "./Select";

export function Label({ children, hint, className }: { children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <label className={cx("block text-[13px] font-medium text-fg/90 mb-1.5", className)}>
      {children}
      {hint && <span className="ml-1.5 font-normal text-faint">{hint}</span>}
    </label>
  );
}

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <Label hint={hint}>{label}</Label>
      {children}
    </div>
  );
}

export function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: ReactNode }) {
  return (
    <label className={cx("inline-flex items-center gap-2.5 cursor-pointer select-none", disabled && "opacity-50 pointer-events-none")}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cx("relative h-6 w-11 rounded-full transition-colors", checked ? "brand-gradient" : "bg-fg/15")}
      >
        <span className={cx("absolute top-0.5 size-5 rounded-full shadow transition-all", checked ? "left-[22px] bg-bg" : "left-0.5 bg-white")} />
      </button>
      {label && <span className="text-sm text-fg/90">{label}</span>}
    </label>
  );
}

const BADGE: Record<string, string> = {
  green: "bg-zinc-400/12 text-fg/85 ring-zinc-400/25",
  yellow: "bg-zinc-400/12 text-fg/85 ring-zinc-400/25",
  red: "bg-red-500/12 text-red-400 ring-red-500/25",
  purple: "bg-zinc-400/12 text-fg/85 ring-zinc-400/25",
  pink: "bg-zinc-400/12 text-fg/85 ring-zinc-400/25",
  blue: "bg-zinc-400/12 text-fg/85 ring-zinc-400/25",
  gray: "bg-fg/5 text-muted ring-fg/10",
};
export function Badge({ color = "gray", children, className, dot }: { color?: keyof typeof BADGE; children: ReactNode; className?: string; dot?: boolean }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-medium ring-1 ring-inset whitespace-nowrap", BADGE[color], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  if (status === "live") return <Badge color="green" dot>Live</Badge>;
  if (status === "paused") return <Badge color="yellow" dot>Paused</Badge>;
  if (status === "draft") return <Badge color="gray" dot>Draft</Badge>;
  return <Badge>{status}</Badge>;
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx("animate-spin text-muted", className ?? "size-5")} />;
}

export function PageLoader() {
  return (
    <div className="grid h-64 place-items-center">
      <Spinner className="size-6" />
    </div>
  );
}

export function Empty({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-14 px-6">
      {icon && <div className="mb-4 grid size-14 place-items-center rounded-2xl bg-fg/5 text-brand [&>svg]:size-6">{icon}</div>}
      <h3 className="font-semibold text-fg">{title}</h3>
      {text && <p className="mt-1.5 max-w-sm text-sm text-muted">{text}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Avatar({ src, name, size = 36, className }: { src?: string | null; name?: string | null; size?: number; className?: string }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  const initials = (name ?? "?").replace(/^@/, "").slice(0, 2).toUpperCase();
  const hue = [...(name ?? "x")].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  if (src && !broken)
    return <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} style={{ width: size, height: size }} className={cx("rounded-full object-cover bg-panel-3 shrink-0", className)} />;
  return (
    <div style={{ width: size, height: size, background: `linear-gradient(135deg, hsl(0 0% ${22 + (hue % 4) * 4}%), hsl(0 0% ${12 + (hue % 3) * 3}%))`, fontSize: size * 0.36 }} className={cx("grid place-items-center rounded-full font-semibold text-white shrink-0", className)}>
      {initials}
    </div>
  );
}

export function Modal({ open, onClose, title, subtitle, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean | "xl" }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className={cx("relative w-full max-h-[90vh] flex flex-col rounded-2xl border border-line-2 bg-panel shadow-2xl animate-in", wide === "xl" ? "max-w-5xl" : wide ? "max-w-3xl" : "max-w-lg")}>
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
          <div>
            <h2 className="text-base font-semibold">{title}</h2>
            {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-fg/5 hover:text-fg" aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
        <div className="overflow-y-auto scroll-thin px-6 py-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-6 py-4">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Tabs<T extends string>({ value, onChange, items, className }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; count?: number }[]; className?: string }) {
  return (
    <div className={cx("inline-flex items-center gap-1 rounded-xl border border-line bg-panel-2 p-1", className)}>
      {items.map((i) => (
        <button
          key={i.value}
          onClick={() => onChange(i.value)}
          className={cx("h-8 rounded-lg px-3 text-[13px] font-medium transition-colors", value === i.value ? "bg-panel-3 text-fg shadow-sm ring-1 ring-line-2" : "text-muted hover:text-fg")}
        >
          {i.label}
          {i.count !== undefined && <span className="ml-1.5 text-faint">{i.count}</span>}
        </button>
      ))}
    </div>
  );
}

// ---- Toasts ----
type Toast = { id: number; text: string; kind: "ok" | "error" | "info" };
const ToastCtx = createContext<(text: string, kind?: Toast["kind"]) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Toast["kind"] = "ok") => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, text, kind }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      {createPortal(
        <div className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2">
          {items.map((t) => (
            <div
              key={t.id}
              className={cx(
                "animate-in max-w-sm rounded-xl border px-4 py-3 text-sm shadow-xl backdrop-blur",
                t.kind === "ok" && "border-line-2 bg-panel/95 text-fg",
                t.kind === "error" && "border-red-500/25 bg-red-950/85 text-red-100",
                t.kind === "info" && "border-line-2 bg-panel-3/95 text-fg",
              )}
            >
              {t.text}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </ToastCtx.Provider>
  );
}

// Runs an action and shows any error as a toast. Resolves to true when it worked.
export function useTry() {
  const toast = useToast();
  return useCallback(
    async (f: () => Promise<unknown>, done?: string) => {
      try {
        await f();
        if (done) toast(done);
        return true;
      } catch (e) {
        toast((e as Error).message, "error");
        return false;
      }
    },
    [toast],
  );
}

// A contact's tag: the tag colour is a dot, so the name stays readable on any theme.
export function TagPill({ name, color, onRemove }: { name: string; color?: string; onRemove?: () => void }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-lg bg-fg/[0.07] px-2 py-1 text-[12px] text-fg">
      {color && <span className="size-2 shrink-0 rounded-full ring-1 ring-line-2" style={{ background: color }} />}
      <span className="truncate">{name}</span>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove tag ${name}`} className="text-muted hover:text-fg">
          <X className="size-3" />
        </button>
      )}
    </span>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function KeywordInput({ value, onChange, placeholder }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [draft, setDraft] = useState("");
  const add = (raw: string) => {
    const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length) onChange([...new Set([...value, ...parts])].slice(0, 50));
    setDraft("");
  };
  return (
    <div className={cx(field, "flex min-h-10 flex-wrap items-center gap-1.5 py-1.5")}>
      {value.map((k) => (
        <span key={k} className="inline-flex items-center gap-1 rounded-lg bg-brand/15 px-2 py-0.5 text-[13px] text-fg ring-1 ring-brand/25">
          {k}
          <button type="button" onClick={() => onChange(value.filter((x) => x !== k))} className="text-muted hover:text-fg" aria-label={`Remove ${k}`}>
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        value={draft}
        onChange={(e) => (e.target.value.endsWith(",") ? add(e.target.value) : setDraft(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add(draft);
          } else if (e.key === "Backspace" && !draft && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => draft && add(draft)}
        placeholder={value.length ? "" : (placeholder ?? "Type and press Enter")}
        className="min-w-[120px] flex-1 bg-transparent py-1 outline-none placeholder:text-faint"
      />
    </div>
  );
}

export function Confirm({ open, title, text, onConfirm, onClose, danger, confirmLabel = "Confirm" }: { open: boolean; title: string; text: ReactNode; onConfirm: () => void | Promise<void>; onClose: () => void; danger?: boolean; confirmLabel?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-sm text-muted">{text}</div>
    </Modal>
  );
}
