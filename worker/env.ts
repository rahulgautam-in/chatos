export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  EVENTS: Queue<QueueJob>;
  AI?: Ai; // Workers AI; absent on the Node server
  APP_NAME: string;
  ORIGIN: string; // optional in the config; filled in by runtime.ts for every request and job
  GRAPH_VERSION: string;
  // secrets
  ENCRYPTION_KEY: string; // 32 bytes, base64. Encrypts tokens, 2FA secrets and the Meta app secret at rest.
  SETUP_TOKEN: string; // one-time: required to create the owner account
  META_APP_SECRET?: string; // optional: overrides the one saved in Settings
  ANTHROPIC_API_KEY?: string; // optional: overrides the one saved in Settings
}

export type QueueJob =
  | { kind: "webhook"; payload: unknown; at: number }
  | { kind: "broadcast"; broadcastId: number; contactIds: string[] }
  | { kind: "resume"; runId: number };

export type Role = "owner" | "admin" | "manager" | "agent" | "viewer";

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  role: Role;
  totp_enabled: number;
  must_change_password: number;
  avatar?: string | null;
}

// Set when the request authenticated with a bearer token (connected app / API key) instead of the cookie.
export interface TokenInfo {
  id: number;
  scope: "read" | "write";
  brand_id: string | null;
  name: string;
}

export type AppEnv = { Bindings: Env; Variables: { user: SessionUser; sessionHash: string; brand: string | null; token?: TokenInfo } };
