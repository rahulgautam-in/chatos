import { useEffect } from "react";
import { setBrand, useApi, useBrandId, useOnUnreadChange } from "./api";

// A brand = one connected Instagram account. Contacts, automations, broadcasts, conversation starters
// and the AI's voice all belong to a brand.
export interface Brand {
  id: string;
  username: string | null;
  name: string | null;
  label: string | null;
  picture: string | null;
  logo?: string | null; // uploaded logo (images.id), shown instead of the Instagram picture
  followers: number | null;
  unread: number;
  status: string;
  last_webhook_at: number | null;
  token_expires_at: number;
  connected_at: number;
  sort: number;
}

export const brandName = (b: Pick<Brand, "label" | "name" | "username"> | null | undefined) => (b ? b.label?.trim() || b.name?.trim() || (b.username ? `@${b.username}` : "Instagram account") : "No brand");
export const handle = (b: Pick<Brand, "username"> | null | undefined) => (b?.username ? `@${b.username}` : "");

// ---- URL slugs ---------------------------------------------------------------------------------
// Every brand has its own URL: chat.example.com/<slug>/inbox. The slug comes from the Instagram
// username (sunny.studio -> sunny-studio), so the address bar shows which account you're in.

// First path segments the app or the Worker already use; a brand can never take one of these.
const RESERVED = new Set(["login", "setup", "inbox", "contacts", "automations", "broadcasts", "ai", "settings", "api", "assets", "brand", "auth", "webhook", "meta", "l", "privacy", "terms", "data-deletion", "healthz", "robots-txt", "favicon-svg"]);
// Used when no Instagram account is connected yet.
export const NO_BRAND_SLUG = "setup";

const baseSlug = (b: Pick<Brand, "id" | "username" | "label" | "name">) => {
  const s = (b.username || b.label || b.name || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  if (!s) return `ig-${b.id.slice(-6)}`;
  return RESERVED.has(s) ? `${s}-ig` : s;
};

// Slug for one brand, unique within the list (a clash gets the end of the account id added).
export function slugOf(b: Pick<Brand, "id" | "username" | "label" | "name">, all: Pick<Brand, "id" | "username" | "label" | "name">[] = []): string {
  const base = baseSlug(b);
  const clash = all.some((o) => o.id !== b.id && baseSlug(o) === base);
  return clash ? `${base}-${b.id.slice(-4)}` : base;
}

// slug -> brand id, remembered so a fresh page load can pick the brand from the URL before the brand
// list has arrived.
const SLUGS_KEY = "ac_slugs";
const LAST_KEY = "ac_brand_slug";
export function slugMap(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(SLUGS_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}
export function rememberSlugs(list: Brand[]) {
  const map = Object.fromEntries(list.map((b) => [slugOf(b, list), b.id]));
  localStorage.setItem(SLUGS_KEY, JSON.stringify(map));
}
export const lastSlug = () => localStorage.getItem(LAST_KEY);
export const setLastSlug = (s: string) => localStorage.setItem(LAST_KEY, s);

export function useBrands(poll = 30_000) {
  const r = useApi<{ accounts: Brand[] }>("/instagram/accounts", { poll });
  useOnUnreadChange(() => void r.reload(true)); // per-brand unread dots in the switcher
  const id = useBrandId();
  const list = r.data?.accounts ?? [];
  const current = list.find((b) => b.id === id) ?? list[0] ?? null;
  // Keep the selected brand valid (first load, or the selected one was disconnected).
  useEffect(() => {
    if (!r.data) return;
    rememberSlugs(r.data.accounts);
    if (current && current.id !== id) setBrand(current.id);
    if (!current && id) setBrand(null);
  }, [r.data, current, id]);
  return { brands: list, current, ready: Boolean(r.data), reload: r.reload, slug: (b: Brand | null | undefined) => (b ? slugOf(b, list) : NO_BRAND_SLUG) };
}
