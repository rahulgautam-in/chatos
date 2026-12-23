// One-click connect. Other apps link to ChatOS with standard OAuth 2.1 (authorization code + PKCE,
// dynamic client registration), the same flow Claude and other MCP clients use:
//   1. The app registers itself (POST /oauth/register) or is already known.
//   2. It sends you to /oauth/authorize (the consent screen in the dashboard). You approve.
//   3. It swaps the one-time code for a token at /oauth/token, then calls /mcp or /api with it.
// No token is ever copied by hand. Every connection shows up in Integrations and can be revoked.
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, Env } from "./env";
import { ip, requireRole, requireSession, TOKEN_RE } from "./auth";
import { audit, now, parseJSON } from "./db";
import { b64url, randomToken, sha256 } from "./crypto";

const CODE_TTL = 10 * 60_000;
const KNOWN_APPS: Record<string, string> = { "claude.ai": "Claude", "claude.com": "Claude", "chatgpt.com": "ChatGPT", "localhost": "An app on this computer", "127.0.0.1": "An app on this computer" };

export const newToken = () => `cos_${randomToken(32)}`;

function redirectOk(u: string): boolean {
  try {
    const x = new URL(u);
    if (x.hash || x.username || x.password) return false;
    if (x.protocol === "https:") return true;
    return x.protocol === "http:" && (x.hostname === "localhost" || x.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

async function s256(verifier: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}

export const authServerMeta = (env: Env) => ({
  issuer: env.ORIGIN,
  authorization_endpoint: `${env.ORIGIN}/oauth/authorize`,
  token_endpoint: `${env.ORIGIN}/oauth/token`,
  registration_endpoint: `${env.ORIGIN}/oauth/register`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
  scopes_supported: ["read", "write"],
  service_documentation: `${env.ORIGIN}/integrations`,
});

export const resourceMeta = (env: Env) => ({
  resource: `${env.ORIGIN}/mcp`,
  authorization_servers: [env.ORIGIN],
  scopes_supported: ["read", "write"],
  bearer_methods_supported: ["header"],
  resource_name: env.APP_NAME,
});

// Public endpoints are called by other servers (and browser-based MCP tools), so they allow CORS. They
// never read cookies, so that is safe.
export function corsOpen(c: { header: (k: string, v: string) => void }) {
  c.header("Access-Control-Allow-Origin", "*");
  c.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  c.header("Access-Control-Allow-Headers", "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID");
  c.header("Access-Control-Expose-Headers", "Mcp-Session-Id, WWW-Authenticate");
  c.header("Cross-Origin-Resource-Policy", "cross-origin");
}

export const oauthPublic = new Hono<AppEnv>();
oauthPublic.use("*", async (c, next) => {
  await next();
  corsOpen(c);
});
oauthPublic.options("*", (c) => c.body(null, 204));
oauthPublic.get("/.well-known/oauth-authorization-server", (c) => c.json(authServerMeta(c.env)));
oauthPublic.get("/.well-known/oauth-authorization-server/*", (c) => c.json(authServerMeta(c.env)));
oauthPublic.get("/.well-known/openid-configuration", (c) => c.json(authServerMeta(c.env)));
oauthPublic.get("/.well-known/oauth-protected-resource", (c) => c.json(resourceMeta(c.env)));
oauthPublic.get("/.well-known/oauth-protected-resource/*", (c) => c.json(resourceMeta(c.env)));

// Dynamic client registration (RFC 7591). Public clients only (PKCE, no client secret). Registering
// grants nothing: the app still needs you to approve it on the consent screen.
oauthPublic.post("/oauth/register", async (c) => {
  const body = z
    .object({
      client_name: z.string().trim().max(100).optional(),
      redirect_uris: z.array(z.string().max(500)).min(1).max(5),
      client_uri: z.string().max(300).optional(),
    })
    .passthrough()
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid_client_metadata", error_description: "Send client_name and redirect_uris." }, 400);
  const uris = body.data.redirect_uris;
  if (!uris.every(redirectOk)) return c.json({ error: "invalid_redirect_uri", error_description: "Redirect URIs must be https (or http://localhost)." }, 400);
  const recent = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM oauth_clients WHERE created_at > ?1").bind(now() - 3_600_000).first<{ n: number }>();
  if ((recent?.n ?? 0) > 60) return c.json({ error: "temporarily_unavailable", error_description: "Too many registrations. Try again later." }, 429);
  const id = `cl_${randomToken(16)}`;
  const host = new URL(uris[0]).hostname;
  const name = (body.data.client_name || KNOWN_APPS[host] || host).slice(0, 100);
  const website = body.data.client_uri && /^https:\/\//.test(body.data.client_uri) ? body.data.client_uri.slice(0, 300) : null;
  await c.env.DB.prepare("INSERT INTO oauth_clients (id, name, redirect_uris, website, created_at) VALUES (?1, ?2, ?3, ?4, ?5)").bind(id, name, JSON.stringify(uris), website, now()).run();
  return c.json(
    { client_id: id, client_name: name, redirect_uris: uris, client_id_issued_at: Math.floor(now() / 1000), token_endpoint_auth_method: "none", grant_types: ["authorization_code"], response_types: ["code"] },
    201,
  );
});

// Code → token. The code is single-use, bound to the client, the redirect URL and the PKCE verifier.
oauthPublic.post("/oauth/token", async (c) => {
  const ct = c.req.header("content-type") ?? "";
  const raw = ct.includes("json") ? ((await c.req.json().catch(() => ({}))) as Record<string, unknown>) : Object.fromEntries(new URLSearchParams(await c.req.text().catch(() => "")));
  const b = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, typeof v === "string" ? v : ""])) as Record<string, string>;
  const fail = (error: string, error_description: string, status = 400) => c.json({ error, error_description }, status as 400);
  c.header("Cache-Control", "no-store");
  if (b.grant_type !== "authorization_code") return fail("unsupported_grant_type", "Only authorization_code is supported.");
  if (!b.code || !b.code_verifier || !b.redirect_uri) return fail("invalid_request", "code, code_verifier and redirect_uri are required.");
  const hash = await sha256(b.code);
  const row = await c.env.DB.prepare("DELETE FROM oauth_codes WHERE code_hash = ?1 RETURNING *").bind(hash).first<{ client_id: string; user_id: number; redirect_uri: string; code_challenge: string; scope: string; brand_id: string | null; expires_at: number }>();
  if (!row || row.expires_at < now()) return fail("invalid_grant", "The code is invalid or expired. Start the connection again.");
  if ((b.client_id && b.client_id !== row.client_id) || b.redirect_uri !== row.redirect_uri) return fail("invalid_grant", "The code was issued to another app.");
  if ((await s256(b.code_verifier)) !== row.code_challenge) return fail("invalid_grant", "PKCE check failed.");
  const client = await c.env.DB.prepare("SELECT name, website FROM oauth_clients WHERE id = ?1").bind(row.client_id).first<{ name: string; website: string | null }>();
  const token = newToken();
  const appUrl = client?.website ?? new URL(row.redirect_uri).origin;
  await c.env.DB.prepare("INSERT INTO api_tokens (name, client_id, token_hash, prefix, scope, user_id, brand_id, app_url, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
    .bind(client?.name ?? "Connected app", row.client_id, await sha256(token), token.slice(0, 10), row.scope === "read" ? "read" : "write", row.user_id, row.brand_id, appUrl, now())
    .run();
  await audit(c.env, row.user_id, "connect.token_issued", `${client?.name ?? row.client_id} (${row.scope})`, ip(c));
  return c.json({ access_token: token, token_type: "Bearer", scope: row.scope });
});

// ---- Dashboard API (signed-in person only; tokens can't approve apps or mint keys) ----
export const connectRoutes = new Hono<AppEnv>();
connectRoutes.use("*", requireSession);

connectRoutes.get("/info", (c) =>
  c.json({ mcpUrl: `${c.env.ORIGIN}/mcp`, apiBase: `${c.env.ORIGIN}/api`, authorize: `${c.env.ORIGIN}/oauth/authorize` }),
);

// What the consent screen shows. Fails loudly for unknown apps or redirect URLs they didn't register.
connectRoutes.get("/authorize-info", async (c) => {
  const clientId = c.req.query("client_id") ?? "";
  const redirect = c.req.query("redirect_uri") ?? "";
  const client = await c.env.DB.prepare("SELECT id, name, redirect_uris, website FROM oauth_clients WHERE id = ?1").bind(clientId).first<{ id: string; name: string; redirect_uris: string; website: string | null }>();
  if (!client) return c.json({ error: "This app isn't registered with ChatOS. Start the connection again from the app." }, 400);
  if (!parseJSON<string[]>(client.redirect_uris, []).includes(redirect)) return c.json({ error: "The app asked to return to a URL it didn't register. Nothing was shared." }, 400);
  const host = new URL(redirect).hostname;
  const brands = await c.env.DB.prepare("SELECT id, username, name, label, picture FROM ig_accounts WHERE status = 'active' ORDER BY sort, connected_at").all();
  const existing = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM api_tokens WHERE client_id IN (SELECT id FROM oauth_clients WHERE name = ?1) AND revoked_at IS NULL").bind(client.name).first<{ n: number }>();
  return c.json({ client: { id: client.id, name: client.name, website: client.website, host, known: KNOWN_APPS[host] ?? null }, brands: brands.results, alreadyConnected: (existing?.n ?? 0) > 0 });
});

connectRoutes.post("/authorize", requireRole("admin"), async (c) => {
  const body = z
    .object({
      client_id: z.string().max(80),
      redirect_uri: z.string().max(500),
      state: z.string().max(500).optional(),
      code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/, "The app didn't send a valid PKCE challenge."),
      code_challenge_method: z.literal("S256").optional(),
      scope: z.enum(["read", "write"]).default("write"),
      brand_id: z.string().regex(/^\d{1,40}$/).nullable().optional(),
      approve: z.boolean(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid request" }, 400);
  const d = body.data;
  const client = await c.env.DB.prepare("SELECT name, redirect_uris FROM oauth_clients WHERE id = ?1").bind(d.client_id).first<{ name: string; redirect_uris: string }>();
  if (!client || !parseJSON<string[]>(client.redirect_uris, []).includes(d.redirect_uri)) return c.json({ error: "Unknown app or redirect URL" }, 400);
  const back = new URL(d.redirect_uri);
  if (d.state) back.searchParams.set("state", d.state);
  back.searchParams.set("iss", c.env.ORIGIN);
  if (!d.approve) {
    back.searchParams.set("error", "access_denied");
    await audit(c.env, c.get("user").id, "connect.denied", client.name, ip(c));
    return c.json({ redirect: back.toString() });
  }
  const code = randomToken(32);
  await c.env.DB.prepare("INSERT INTO oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, scope, brand_id, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")
    .bind(await sha256(code), d.client_id, c.get("user").id, d.redirect_uri, d.code_challenge, d.scope, d.brand_id ?? null, now() + CODE_TTL)
    .run();
  back.searchParams.set("code", code);
  await audit(c.env, c.get("user").id, "connect.approved", `${client.name} → ${back.host} (${d.scope})`, ip(c));
  return c.json({ redirect: back.toString() });
});

// Connected apps and API keys.
connectRoutes.get("/apps", async (c) => {
  const r = await c.env.DB.prepare(
    `SELECT t.id, t.name, t.client_id, t.prefix, t.scope, t.brand_id, t.app_url, t.created_at, t.last_used_at, u.name AS approved_by, a.username AS brand_username
     FROM api_tokens t LEFT JOIN users u ON u.id = t.user_id LEFT JOIN ig_accounts a ON a.id = t.brand_id
     WHERE t.revoked_at IS NULL ORDER BY t.created_at DESC`,
  ).all<{ app_url: string | null; client_id: string | null }>();
  return c.json({
    apps: r.results.map((t) => {
      const host = t.app_url ? new URL(t.app_url).hostname : null;
      return { ...t, kind: t.client_id ? "app" : "key", host };
    }),
  });
});

connectRoutes.post("/apps/:id/revoke", requireRole("admin"), async (c) => {
  const id = Number(c.req.param("id"));
  const r = await c.env.DB.prepare("UPDATE api_tokens SET revoked_at = ?2 WHERE id = ?1 AND revoked_at IS NULL RETURNING name").bind(id, now()).first<{ name: string }>();
  if (!r) return c.json({ error: "Not found" }, 404);
  await audit(c.env, c.get("user").id, "connect.revoked", r.name, ip(c));
  return c.json({ ok: true });
});

connectRoutes.post("/keys", requireRole("admin"), async (c) => {
  const body = z
    .object({ name: z.string().trim().min(1).max(60), scope: z.enum(["read", "write"]), brand_id: z.string().regex(/^\d{1,40}$/).nullable().optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Give the key a name" }, 400);
  const token = newToken();
  await c.env.DB.prepare("INSERT INTO api_tokens (name, client_id, token_hash, prefix, scope, user_id, brand_id, created_at) VALUES (?1, NULL, ?2, ?3, ?4, ?5, ?6, ?7)")
    .bind(body.data.name, await sha256(token), token.slice(0, 10), body.data.scope, c.get("user").id, body.data.brand_id ?? null, now())
    .run();
  await audit(c.env, c.get("user").id, "connect.key_created", `${body.data.name} (${body.data.scope})`, ip(c));
  return c.json({ token });
});

// Housekeeping (cron): expired codes, and registered apps that never finished connecting.
export async function cleanupConnect(env: Env): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM oauth_codes WHERE expires_at < ?1").bind(now()),
    env.DB.prepare("DELETE FROM oauth_clients WHERE created_at < ?1 AND id NOT IN (SELECT client_id FROM api_tokens WHERE client_id IS NOT NULL)").bind(now() - 2 * 86_400_000),
  ]);
}

export const isToken = (s: string) => TOKEN_RE.test(s);
