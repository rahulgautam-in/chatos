// Official Instagram APIs. Two setups are supported:
// - "unified": Instagram API with Unified Login (Facebook Login for Business). graph.facebook.com, the Instagram
//   account ID in every path, a Business Integration System User Access Token. Required for new Meta apps.
// - "ig": Instagram API with Instagram Login (older apps). graph.instagram.com, /me paths, 60-day Instagram token.
import type { Env } from "./env";
import { b64urlDecode, hex, hmacSha256, safeEqual } from "./crypto";

export type ApiMode = "unified" | "ig";
export interface Conn {
  token: string;
  mode: ApiMode;
  igId: string;
}
type Auth = Conn | string; // a bare string = Instagram Login token (used only during the old OAuth flow)

export const SCOPES = [
  "instagram_business_basic",
  "instagram_business_manage_messages",
  "instagram_business_manage_comments",
].join(",");

const FIELDS: Record<ApiMode, string> = {
  ig: "messages,messaging_postbacks,messaging_seen,messaging_referral,messaging_reactions,comments,live_comments",
  unified: "messages,messaging_postbacks,messaging_seen,messaging_referral,message_reactions,comments,live_comments,mentions",
};
export const webhookFields = (mode: ApiMode) => FIELDS[mode];

export class GraphError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: number,
    public subcode?: number,
  ) {
    super(message);
  }
}

const FB = (env: Env) => `https://graph.facebook.com/${env.GRAPH_VERSION}`;

export async function graph<T>(env: Env, auth: Auth, path: string, init: { method?: string; body?: unknown; query?: Record<string, string> } = {}): Promise<T> {
  const c: Conn = typeof auth === "string" ? { token: auth, mode: "ig", igId: "me" } : auth;
  // Unified Login has no /me for the Instagram account: every path uses the Instagram account ID.
  const p = c.mode === "unified" ? path.replace(/^\/me(?=\/|$)/, `/${c.igId}`) : path;
  const host = c.mode === "unified" ? FB(env) : `https://graph.instagram.com/${env.GRAPH_VERSION}`;
  const q = init.query ? `?${new URLSearchParams(init.query)}` : "";
  const res = await fetch(`${host}${p}${q}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${c.token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number; error_subcode?: number } };
  if (!res.ok || body.error) {
    throw new GraphError(body.error?.message ?? `Instagram request failed (${res.status})`, res.status, body.error?.code, body.error?.error_subcode);
  }
  return body;
}

// X-Hub-Signature-256: "sha256=<hex>" HMAC of the raw body with the app secret.
export async function verifySignature(secret: string, rawBody: string, header: string | null): Promise<boolean> {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = hex(await hmacSha256(secret, rawBody));
  return safeEqual(header.slice(7).toLowerCase(), expected);
}

// signed_request for deauthorize / data deletion callbacks.
export async function parseSignedRequest(secret: string, sr: string | null): Promise<{ user_id: string } | null> {
  const [sig, payload] = (sr ?? "").split(".");
  if (!secret || !sig || !payload) return null;
  try {
    const expected = hex(await hmacSha256(secret, payload));
    if (!(await safeEqual(hex(b64urlDecode(sig)), expected))) return null;
    const data = JSON.parse(new TextDecoder().decode(b64urlDecode(payload))) as { user_id?: string | number; algorithm?: string };
    if (data.algorithm && data.algorithm.toUpperCase() !== "HMAC-SHA256") return null;
    return data.user_id ? { user_id: String(data.user_id) } : null;
  } catch {
    return null;
  }
}

export function authorizeUrl(appId: string, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ client_id: appId, redirect_uri: redirectUri, response_type: "code", scope: SCOPES, state, enable_fb_login: "0", force_reauth: "true" });
  return `https://www.instagram.com/oauth/authorize?${q}`;
}

export async function exchangeCode(appId: string, secret: string, redirectUri: string, code: string): Promise<{ token: string; userId: string; expiresIn: number }> {
  const res = await fetch("https://api.instagram.com/oauth/access_token", {
    method: "POST",
    body: new URLSearchParams({ client_id: appId, client_secret: secret, grant_type: "authorization_code", redirect_uri: redirectUri, code }),
  });
  const short = (await res.json().catch(() => ({}))) as { access_token?: string; user_id?: number | string; error_message?: string };
  if (!short.access_token) throw new Error(`Instagram login failed: ${short.error_message ?? res.status}`);
  const r = await fetch(`https://graph.instagram.com/access_token?${new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: secret, access_token: short.access_token })}`);
  const long = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: { message?: string } };
  if (!long.access_token) throw new Error(`Long-lived token failed: ${long.error?.message ?? r.status}`);
  return { token: long.access_token, userId: String(short.user_id), expiresIn: long.expires_in ?? 60 * 86400 };
}

export async function refreshToken(token: string): Promise<{ token: string; expiresIn: number }> {
  const r = await fetch(`https://graph.instagram.com/refresh_access_token?${new URLSearchParams({ grant_type: "ig_refresh_token", access_token: token })}`);
  const body = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new Error(`token refresh failed: ${r.status}`);
  return { token: body.access_token, expiresIn: body.expires_in ?? 60 * 86400 };
}

export async function fetchMe(env: Env, token: Auth) {
  return graph<{ user_id?: string; id?: string; username?: string; name?: string; profile_picture_url?: string; followers_count?: number; media_count?: number }>(env, token, "/me", {
    query: { fields: typeof token === "string" ? "user_id,username,name,profile_picture_url,followers_count,media_count" : "id,username,name,profile_picture_url,followers_count,media_count" },
  });
}

export async function subscribeWebhooks(env: Env, conn: Auth): Promise<void> {
  const mode = typeof conn === "string" ? "ig" : conn.mode;
  await graph(env, conn, "/me/subscribed_apps", { method: "POST", query: { subscribed_fields: webhookFields(mode) } });
}

// ---- Unified Login (Facebook Login for Business) ----
export function unifiedAuthorizeUrl(appId: string, configId: string, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ client_id: appId, config_id: configId, redirect_uri: redirectUri, response_type: "code", state });
  return `https://www.facebook.com/dialog/oauth?${q}`;
}

export async function unifiedExchange(env: Env, appId: string, secret: string, redirectUri: string, code: string): Promise<{ token: string; expiresIn: number | null }> {
  const r = await fetch(`${FB(env)}/oauth/access_token?${new URLSearchParams({ client_id: appId, client_secret: secret, redirect_uri: redirectUri, code })}`);
  const body = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: { message?: string } };
  if (!body.access_token) throw new Error(`Meta login failed: ${body.error?.message ?? r.status}`);
  return { token: body.access_token, expiresIn: body.expires_in && body.expires_in > 0 ? body.expires_in : null };
}

// With a system-user token, /me is the system user; the Instagram accounts shared with the app are listed here.
export async function assignedInstagramAccounts(env: Env, token: string): Promise<{ id: string; username?: string }[]> {
  const r = await fetch(`${FB(env)}/me/assigned_instagram_accounts?${new URLSearchParams({ fields: "id,username" })}`, { headers: { Authorization: `Bearer ${token}` } });
  const body = (await r.json().catch(() => ({}))) as { data?: { id: string; username?: string }[]; error?: { message?: string } };
  if (!r.ok || body.error) throw new GraphError(body.error?.message ?? `Could not list Instagram accounts (${r.status})`, r.status);
  return body.data ?? [];
}

export interface IgProfile {
  name?: string;
  username?: string;
  profile_pic?: string;
  follower_count?: number;
  is_user_follow_business?: boolean;
  is_business_follow_user?: boolean;
  is_verified_user?: boolean;
}
export async function fetchProfile(env: Env, token: Auth, igsid: string): Promise<IgProfile | null> {
  try {
    return await graph<IgProfile>(env, token, `/${igsid}`, { query: { fields: "name,username,profile_pic,follower_count,is_user_follow_business,is_verified_user" } });
  } catch {
    return null;
  }
}

export type Recipient = { id: string } | { comment_id: string };

export async function sendMessage(env: Env, token: Auth, recipient: Recipient, message: object, tag?: "HUMAN_AGENT"): Promise<{ message_id?: string; recipient_id?: string }> {
  return graph(env, token, "/me/messages", { method: "POST", body: { recipient, message, ...(tag ? { messaging_type: "MESSAGE_TAG", tag } : {}) } });
}

export async function senderAction(env: Env, token: Auth, igsid: string, action: "mark_seen" | "typing_on" | "typing_off"): Promise<void> {
  await graph(env, token, "/me/messages", { method: "POST", body: { recipient: { id: igsid }, sender_action: action } }).catch(() => undefined);
}

export async function replyToComment(env: Env, token: Auth, commentId: string, text: string): Promise<void> {
  await graph(env, token, `/${commentId}/replies`, { method: "POST", query: { message: text } });
}

export async function hideComment(env: Env, token: Auth, commentId: string, hide: boolean): Promise<void> {
  await graph(env, token, `/${commentId}`, { method: "POST", query: { hide: String(hide) } });
}

export interface Media {
  id: string;
  caption?: string;
  permalink?: string;
  timestamp?: string;
  media_type?: string;
  media_product_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  comments_count?: number;
  like_count?: number;
}
export async function listMedia(env: Env, token: Auth, limit = 30): Promise<Media[]> {
  const r = await graph<{ data: Media[] }>(env, token, "/me/media", {
    query: { fields: "id,caption,permalink,timestamp,media_type,media_product_type,media_url,thumbnail_url,comments_count,like_count", limit: String(limit) },
  });
  return r.data ?? [];
}
export async function listStories(env: Env, token: Auth): Promise<Media[]> {
  const r = await graph<{ data: Media[] }>(env, token, "/me/stories", { query: { fields: "id,media_type,media_url,thumbnail_url,timestamp,permalink" } });
  return r.data ?? [];
}

export async function setIceBreakers(env: Env, token: Auth, items: { question: string; payload: string }[]): Promise<void> {
  if (!items.length) {
    await graph(env, token, "/me/messenger_profile", { method: "DELETE", body: { fields: ["ice_breakers"] } });
    return;
  }
  await graph(env, token, "/me/messenger_profile", {
    method: "POST",
    body: { platform: "instagram", ice_breakers: [{ call_to_actions: items.slice(0, 4), locale: "default" }] },
  });
}
