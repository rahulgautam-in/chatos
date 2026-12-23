import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, clearCache } from "./api";

export type Role = "owner" | "admin" | "manager" | "agent" | "viewer";
export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
  totp_enabled: number;
  must_change_password: number;
  avatar?: string | null;
}
interface AuthState {
  loading: boolean;
  user: User | null;
  setupNeeded: boolean;
  problem?: string | null; // a server setting that must be fixed before setup
  pending2fa: boolean;
  refresh: () => Promise<void>;
  can: (min: Role) => boolean;
}

const RANK: Record<Role, number> = { viewer: 0, agent: 1, manager: 2, admin: 3, owner: 4 };
const Ctx = createContext<AuthState>(null as never);
export const useAuth = () => useContext(Ctx);

// The session is checked on the server for every API call, so showing the app shell from the
// last known user (while /auth/state confirms it) is safe and saves a full round trip on load.
const KEY = "ac_user";
function remembered(): User | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null") as User | null;
  } catch {
    return null;
  }
}

// Started at module load, in parallel with the page chunks.
const boot = fetch("/api/auth/state", { credentials: "same-origin", headers: { "X-ChatOS": "1" } })
  .then((r) => r.json() as Promise<{ user: User | null; setupNeeded: boolean; pending2fa: boolean; problem?: string | null }>)
  .catch(() => null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [s, setS] = useState(() => {
    const u = remembered();
    return { loading: !u, user: u, setupNeeded: false, pending2fa: false, problem: null as string | null };
  });
  const apply = useCallback((r: { user: User | null; setupNeeded: boolean; pending2fa: boolean; problem?: string | null } | null) => {
    if (!r) {
      setS((x) => ({ ...x, loading: false }));
      return;
    }
    if (r.user) localStorage.setItem(KEY, JSON.stringify(r.user));
    else {
      localStorage.removeItem(KEY);
      clearCache();
    }
    setS({ loading: false, user: r.user, setupNeeded: r.setupNeeded, pending2fa: r.pending2fa, problem: r.problem ?? null });
  }, []);
  const refresh = useCallback(async () => {
    try {
      apply(await api<{ user: User | null; setupNeeded: boolean; pending2fa: boolean; problem?: string | null }>("/auth/state"));
    } catch {
      setS((x) => ({ ...x, loading: false }));
    }
  }, [apply]);
  useEffect(() => {
    void boot.then(apply);
    const out = () => {
      localStorage.removeItem(KEY);
      clearCache();
      setS((x) => ({ ...x, user: null }));
    };
    window.addEventListener("chatos:signed-out", out);
    return () => window.removeEventListener("chatos:signed-out", out);
  }, [apply]);
  const can = useCallback((min: Role) => Boolean(s.user && RANK[s.user.role] >= RANK[min]), [s.user]);
  return <Ctx.Provider value={{ ...s, refresh, can }}>{children}</Ctx.Provider>;
}
