import { useCallback, useEffect, useRef, useState } from "react";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public problems?: string[],
  ) {
    super(message);
  }
}

// D1 read-replica bookmark: sent back on every call so reads always include our own writes.
let bookmark: string | null = null;

// The brand (connected Instagram account) the dashboard is looking at. Sent on every call; cached
// responses are kept per brand so switching never shows the other brand's data.
let brand: string | null = localStorage.getItem("ac_brand");
const brandSubs = new Set<(id: string | null) => void>();
export const getBrand = () => brand;
export function setBrand(id: string | null) {
  if (id === brand) return;
  brand = id;
  if (id) localStorage.setItem("ac_brand", id);
  else localStorage.removeItem("ac_brand");
  brandSubs.forEach((f) => f(id));
}
export function useBrandId(): string | null {
  const [id, setId] = useState(brand);
  useEffect(() => {
    brandSubs.add(setId);
    setId(brand);
    return () => {
      brandSubs.delete(setId);
    };
  }, []);
  return id;
}
const key = (path: string) => `${brand ?? "-"}|${path}`;

// Stale-while-revalidate cache: a page shows the last response instantly, then refreshes in the
// background. Kept in memory and mirrored to sessionStorage so a reload is instant too.
const cache = new Map<string, { data: unknown; at: number }>();
const inflight = new Map<string, Promise<unknown>>();
const SS_KEY = "ac_cache_v2";
try {
  const saved = JSON.parse(sessionStorage.getItem(SS_KEY) ?? "{}") as Record<string, { data: unknown; at: number }>;
  for (const [k, v] of Object.entries(saved)) cache.set(k, v);
} catch {
  /* ignore */
}
let persistTimer: ReturnType<typeof setTimeout> | null = null;
function persist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      // Newest 40 entries only, so storage stays small.
      const entries = [...cache.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, 40);
      sessionStorage.setItem(SS_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      /* quota: ignore */
    }
  }, 400);
}
export function cached<T>(path: string): T | undefined {
  return cache.get(key(path))?.data as T | undefined;
}
export function setCached(path: string, data: unknown, forKey = key(path)) {
  cache.set(forKey, { data, at: Date.now() });
  persist();
}
export function clearCache() {
  cache.clear();
  sessionStorage.removeItem(SS_KEY);
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined ? "POST" : "GET");
  const k = key(path);
  const run = async () => {
    const res = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      signal: opts.signal,
      headers: { "X-ChatOS": "1", ...(brand ? { "X-Brand": brand } : {}), ...(bookmark ? { "X-D1-Bookmark": bookmark } : {}), ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const b = res.headers.get("x-d1-bookmark");
    if (b) bookmark = b;
    const data = (await res.json().catch(() => ({}))) as { error?: string; problems?: string[] };
    if (!res.ok) {
      if (res.status === 401 && !path.startsWith("/auth/")) window.dispatchEvent(new Event("chatos:signed-out"));
      throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status, data.problems);
    }
    if (method === "GET") setCached(path, data, k);
    return data as T;
  };
  if (method !== "GET") return run();
  // Two components asking for the same thing at once share one request.
  const existing = inflight.get(k);
  if (existing) return existing as Promise<T>;
  const p = run().finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}

// Tell every unread badge (sidebar, tab bar, brand switcher) to refresh now, after something was
// marked read or unread.
export const UNREAD_EVENT = "chatos:unread-changed";
export const unreadChanged = () => window.dispatchEvent(new Event(UNREAD_EVENT));
export function useOnUnreadChange(f: () => void) {
  const ref = useRef(f);
  ref.current = f;
  useEffect(() => {
    const h = () => ref.current();
    window.addEventListener(UNREAD_EVENT, h);
    return () => window.removeEventListener(UNREAD_EVENT, h);
  }, []);
}

// Warm the cache for a page the user is likely to open next (hover, idle).
export function prefetch(path: string, maxAgeMs = 15_000) {
  const c = cache.get(key(path));
  if (c && Date.now() - c.at < maxAgeMs) return;
  void api(path).catch(() => undefined);
}

export function useApi<T>(path: string | null, opts: { poll?: number } = {}) {
  const [data, setDataState] = useState<T | null>(() => (path ? (cached<T>(path) ?? null) : null));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path) && !(path && cache.has(key(path))));
  const pathRef = useRef(path);
  pathRef.current = path;

  const load = useCallback(async (silent = false) => {
    const p = pathRef.current;
    if (!p) return;
    if (!silent && !cache.has(key(p))) setLoading(true);
    try {
      const d = await api<T>(p);
      if (pathRef.current === p) {
        setDataState(d);
        setError(null);
      }
    } catch (e) {
      if (pathRef.current === p) setError((e as Error).message);
    } finally {
      if (pathRef.current === p) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!path) return;
    // Show what we already have for this path right away, then revalidate.
    const hit = cached<T>(path);
    if (hit !== undefined) {
      setDataState(hit);
      setLoading(false);
    } else setDataState(null);
    void load(hit !== undefined);
    if (!opts.poll) return;
    const t = setInterval(() => document.visibilityState === "visible" && void load(true), opts.poll);
    const onFocus = () => void load(true);
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [path, opts.poll, load]);

  // Local (optimistic) updates also update the cache so other views agree.
  const setData = useCallback((v: T | null | ((x: T | null) => T | null)) => {
    setDataState((prev) => {
      const next = typeof v === "function" ? (v as (x: T | null) => T | null)(prev) : v;
      if (pathRef.current && next) setCached(pathRef.current, next);
      return next;
    });
  }, []);

  return { data, error, loading, reload: load, setData };
}
