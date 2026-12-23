export const nf = new Intl.NumberFormat("en-IN");
export const fmtNum = (n: number | null | undefined) => nf.format(Math.round(n ?? 0));
export const fmtPct = (n: number | null | undefined, digits = 1) => `${((n ?? 0) * 100).toFixed(digits)}%`;
export const compact = (n: number | null | undefined) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n ?? 0);

export function ago(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return "—";
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return "now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

// "5m ago", "just now", or the date itself once it is over a week old.
export function agoText(ts: number | null | undefined, now = Date.now()): string {
  const t = ago(ts, now);
  return t === "now" ? "just now" : /^\d+[mhd]$/.test(t) ? `${t} ago` : t;
}

export const dateTime = (ts: number | null | undefined) => (ts ? new Date(ts).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—");
export const dateOnly = (ts: number | null | undefined) => (ts ? new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—");

export function windowLeft(lastInbound: number | null | undefined, now = Date.now()): { open: boolean; label: string; pct: number } {
  if (!lastInbound) return { open: false, label: "No messages yet", pct: 0 };
  const left = lastInbound + 86_400_000 - now;
  if (left <= 0) return { open: false, label: "24h window closed", pct: 0 };
  const h = Math.floor(left / 3_600_000);
  const m = Math.floor((left % 3_600_000) / 60_000);
  return { open: true, label: `${h}h ${m}m left in window`, pct: left / 86_400_000 };
}

export const uid = (p = "n") => `${p}_${Math.random().toString(36).slice(2, 9)}`;

export function delta(cur: number, prev: number): number | null {
  if (!prev) return cur ? null : 0;
  return (cur - prev) / prev;
}
