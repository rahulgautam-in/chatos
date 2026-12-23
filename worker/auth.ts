// Team login: password (PBKDF2) + optional TOTP 2FA, server-side sessions, lockouts, CSRF guard, roles.
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { z } from "zod";
import type { AppEnv, Env, Role, SessionUser, TokenInfo } from "./env";
import { DUMMY_HASH, decrypt, encrypt, hashPassword, newTotpSecret, randomToken, safeEqual, sha256, verifyPassword, verifyTotp } from "./crypto";
import { saveImage, setPicture } from "./images";
import { configProblem, rememberOrigin } from "./runtime";
import { audit, delSetting, getSecretSetting, getSetting, now, setSetting, DAY } from "./db";

export const COOKIE = "__Host-ac_session";
const SESSION_TTL = 14 * DAY;
const RANK: Record<Role, number> = { viewer: 0, agent: 1, manager: 2, admin: 3, owner: 4 };

export const ip = (c: Context) => c.req.header("cf-connecting-ip") ?? null;

// Every state-changing API call must come from our own page: same Origin + a custom header that a
// cross-site form can't set. Cookies are SameSite=Lax on top of this.
export const csrf: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    // Connected apps and API keys send a bearer token instead of the cookie. A browser can't attach that
    // header to a cross-site request (no CORS on /api), so the Origin check isn't needed for them.
    if (bearerToken(c)) return next();
    const origin = c.req.header("origin");
    if (origin !== c.env.ORIGIN || c.req.header("x-chatos") !== "1") return c.json({ error: "Bad request origin" }, 403);
  }
  await next();
};

async function loadSession(env: Env, token: string): Promise<{ user: SessionUser; hash: string; pending: boolean } | null> {
  const hash = await sha256(token);
  const r = await env.DB.prepare(
    `SELECT s.id_hash, s.expires_at, s.last_seen_at, s.pending_2fa, u.id, u.email, u.name, u.role, u.totp_enabled, u.must_change_password, u.disabled, u.avatar
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?1`,
  )
    .bind(hash)
    .first<{ id_hash: string; expires_at: number; last_seen_at: number; pending_2fa: number; id: number; email: string; name: string; role: Role; totp_enabled: number; must_change_password: number; disabled: number; avatar: string | null }>();
  if (!r || r.disabled || r.expires_at < now()) return null;
  if (now() - r.last_seen_at > 5 * 60_000) await env.DB.prepare("UPDATE sessions SET last_seen_at = ?2 WHERE id_hash = ?1").bind(hash, now()).run();
  return { user: { id: r.id, email: r.email, name: r.name, role: r.role, totp_enabled: r.totp_enabled, must_change_password: r.must_change_password, avatar: r.avatar }, hash, pending: Boolean(r.pending_2fa) };
}

// ---- Bearer tokens (connected apps over OAuth, API keys) ----
export const TOKEN_RE = /^cos_[A-Za-z0-9_-]{20,100}$/;
export function bearerToken(c: Context): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "");
  return m && TOKEN_RE.test(m[1]) ? m[1] : null;
}

// A token acts as the team member who approved it, with its role capped: read tokens are viewers,
// write tokens at most managers (they can never change secrets, the Meta app, the team or other tokens).
export async function tokenAuth(env: Env, raw: string): Promise<{ user: SessionUser; token: TokenInfo } | null> {
  const r = await env.DB.prepare(
    `SELECT t.id, t.name, t.scope, t.brand_id, t.last_used_at, u.id AS uid, u.email, u.name AS uname, u.role, u.totp_enabled, u.must_change_password, u.disabled
     FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?1 AND t.revoked_at IS NULL`,
  )
    .bind(await sha256(raw))
    .first<{ id: number; name: string; scope: "read" | "write"; brand_id: string | null; last_used_at: number | null; uid: number; email: string; uname: string; role: Role; totp_enabled: number; must_change_password: number; disabled: number }>();
  if (!r || r.disabled) return null;
  if (!r.last_used_at || now() - r.last_used_at > 60_000) await env.DB.prepare("UPDATE api_tokens SET last_used_at = ?2 WHERE id = ?1").bind(r.id, now()).run();
  const role: Role = r.scope === "read" ? "viewer" : RANK[r.role] > RANK.manager ? "manager" : r.role;
  return {
    user: { id: r.uid, email: r.email, name: r.uname, role, totp_enabled: r.totp_enabled, must_change_password: 0 },
    token: { id: r.id, scope: r.scope, brand_id: r.brand_id, name: r.name },
  };
}

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.header("authorization")) {
    const raw = bearerToken(c);
    const t = raw ? await tokenAuth(c.env, raw) : null;
    if (!t) {
      c.header("WWW-Authenticate", `Bearer realm="chatos", error="invalid_token"`);
      return c.json({ error: "Invalid or revoked token" }, 401);
    }
    c.set("user", t.user);
    c.set("sessionHash", "");
    c.set("token", t.token);
    return next();
  }
  const token = getCookie(c, COOKIE);
  const s = token ? await loadSession(c.env, token) : null;
  if (!s || s.pending) return c.json({ error: "Not signed in" }, 401);
  c.set("user", s.user);
  c.set("sessionHash", s.hash);
  await next();
};

export const requireRole =
  (min: Role): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    if (RANK[c.get("user").role] < RANK[min]) return c.json({ error: "You don't have permission for this" }, 403);
    await next();
  };

export const atLeast = (u: SessionUser, min: Role) => RANK[u.role] >= RANK[min];

// Only a signed-in person (cookie session) may do this, never a token: approving apps, minting keys.
export const requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.get("token")) return c.json({ error: "Sign in to ChatOS in the browser to do this" }, 403);
  await next();
};

async function createSession(c: Context<AppEnv>, userId: number, pending: boolean): Promise<void> {
  const token = randomToken(32);
  const t = now();
  await c.env.DB.prepare("INSERT INTO sessions (id_hash, user_id, created_at, expires_at, last_seen_at, ip, user_agent, pending_2fa) VALUES (?1, ?2, ?3, ?4, ?3, ?5, ?6, ?7)")
    .bind(await sha256(token), userId, t, t + (pending ? 10 * 60_000 : SESSION_TTL), ip(c), (c.req.header("user-agent") ?? "").slice(0, 200), pending ? 1 : 0)
    .run();
  setCookie(c, COOKIE, token, { httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: pending ? 600 : SESSION_TTL / 1000 });
}

async function tooManyAttempts(env: Env, email: string, addr: string | null): Promise<boolean> {
  const since = now() - 15 * 60_000;
  const r = await env.DB.prepare("SELECT SUM(key = ?1) AS e, SUM(key = ?2) AS i FROM login_attempts WHERE at > ?3").bind(`email:${email}`, `ip:${addr}`, since).first<{ e: number | null; i: number | null }>();
  return (r?.e ?? 0) >= 5 || (r?.i ?? 0) >= 20;
}
async function recordFailure(env: Env, email: string, addr: string | null) {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO login_attempts (key, at) VALUES (?1, ?2)").bind(`email:${email}`, now()),
    env.DB.prepare("INSERT INTO login_attempts (key, at) VALUES (?1, ?2)").bind(`ip:${addr}`, now()),
  ]);
}

export const passwordSchema = z.string().min(12, "Use at least 12 characters").max(200);
const emailSchema = z.string().trim().toLowerCase().email().max(200);

export const authRoutes = new Hono<AppEnv>();

authRoutes.get("/state", async (c) => {
  const users = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
  const token = getCookie(c, COOKIE);
  const s = token ? await loadSession(c.env, token) : null;
  return c.json({
    setupNeeded: (users?.n ?? 0) === 0,
    pending2fa: Boolean(s?.pending),
    user: s && !s.pending ? s.user : null,
    appName: c.env.APP_NAME,
    problem: (users?.n ?? 0) === 0 ? configProblem(c.env) : null,
  });
});

authRoutes.post("/setup", async (c) => {
  const body = z.object({ token: z.string().min(10).max(200), email: emailSchema, name: z.string().trim().min(1).max(80), password: passwordSchema }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid input" }, 400);
  const users = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
  if ((users?.n ?? 0) > 0) return c.json({ error: "Setup is already complete" }, 409);
  const problem = configProblem(c.env);
  if (problem) return c.json({ error: problem }, 503);
  if (await tooManyAttempts(c.env, "setup", ip(c))) return c.json({ error: "Too many attempts. Wait 15 minutes and try again." }, 429);
  if (!c.env.SETUP_TOKEN || !(await safeEqual(body.data.token, c.env.SETUP_TOKEN))) {
    await recordFailure(c.env, "setup", ip(c));
    return c.json({ error: "That setup code is wrong" }, 403);
  }
  const r = await c.env.DB.prepare("INSERT INTO users (email, name, password_hash, role, created_at) SELECT ?1, ?2, ?3, 'owner', ?4 WHERE NOT EXISTS (SELECT 1 FROM users) RETURNING id")
    .bind(body.data.email, body.data.name, await hashPassword(body.data.password), now())
    .first<{ id: number }>();
  if (!r) return c.json({ error: "Could not create the account" }, 500);
  // Per-install webhook verify token, shown in Settings for the Meta dashboard.
  if (!(await getSetting(c.env, "webhook_verify_token"))) await setSetting(c.env, "webhook_verify_token", randomToken(24));
  await rememberOrigin(c.env);
  await audit(c.env, r.id, "setup.owner_created", body.data.email, ip(c));
  await createSession(c, r.id, false);
  return c.json({ ok: true });
});

authRoutes.post("/login", async (c) => {
  const body = z.object({ email: emailSchema, password: z.string().min(1).max(200) }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Enter your email and password" }, 400);
  const { email, password } = body.data;
  if (await tooManyAttempts(c.env, email, ip(c))) return c.json({ error: "Too many attempts. Wait 15 minutes and try again." }, 429);
  const u = await c.env.DB.prepare("SELECT id, password_hash, totp_enabled, disabled FROM users WHERE email = ?1").bind(email).first<{ id: number; password_hash: string; totp_enabled: number; disabled: number }>();
  const ok = await verifyPassword(password, u?.password_hash ?? DUMMY_HASH);
  if (!u || !ok || u.disabled) {
    await recordFailure(c.env, email, ip(c));
    await audit(c.env, u?.id ?? null, "login.failed", email, ip(c));
    return c.json({ error: "Email or password is wrong" }, 401);
  }
  if (u.totp_enabled) {
    await createSession(c, u.id, true);
    return c.json({ needs2fa: true });
  }
  await c.env.DB.prepare("UPDATE users SET last_login_at = ?2 WHERE id = ?1").bind(u.id, now()).run();
  await audit(c.env, u.id, "login.ok", null, ip(c));
  await createSession(c, u.id, false);
  return c.json({ ok: true });
});

authRoutes.post("/2fa", async (c) => {
  const token = getCookie(c, COOKIE);
  const s = token ? await loadSession(c.env, token) : null;
  if (!s?.pending) return c.json({ error: "Sign in again" }, 401);
  const code = String((await c.req.json().catch(() => ({})))?.code ?? "").replace(/\D/g, "");
  if (await tooManyAttempts(c.env, `2fa:${s.user.id}`, ip(c))) return c.json({ error: "Too many attempts. Wait 15 minutes." }, 429);
  const u = await c.env.DB.prepare("SELECT totp_secret_enc FROM users WHERE id = ?1").bind(s.user.id).first<{ totp_secret_enc: string | null }>();
  const secret = u?.totp_secret_enc ? await decrypt(c.env.ENCRYPTION_KEY, u.totp_secret_enc) : null;
  if (!secret || !(await verifyTotp(secret, code))) {
    await recordFailure(c.env, `2fa:${s.user.id}`, ip(c));
    return c.json({ error: "That code didn't work" }, 401);
  }
  await c.env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?1").bind(s.hash).run();
  await c.env.DB.prepare("UPDATE users SET last_login_at = ?2 WHERE id = ?1").bind(s.user.id, now()).run();
  await audit(c.env, s.user.id, "login.ok_2fa", null, ip(c));
  await createSession(c, s.user.id, false);
  return c.json({ ok: true });
});

authRoutes.post("/logout", async (c) => {
  const token = getCookie(c, COOKIE);
  if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?1").bind(await sha256(token)).run();
  deleteCookie(c, COOKIE, { path: "/", secure: true });
  return c.json({ ok: true });
});

// ---- Signed-in account management ----
export const accountRoutes = new Hono<AppEnv>();
accountRoutes.use("*", requireAuth, requireSession);

// Your own name and photo.
accountRoutes.patch("/profile", async (c) => {
  const body = z.object({ name: z.string().trim().min(1, "Write your name").max(80) }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid input" }, 400);
  await c.env.DB.prepare("UPDATE users SET name = ?2 WHERE id = ?1").bind(c.get("user").id, body.data.name).run();
  return c.json({ ok: true });
});
accountRoutes.put("/avatar", async (c) => {
  const img = await saveImage(c.env, (await c.req.json().catch(() => null))?.image);
  if ("error" in img) return c.json(img, 400);
  await setPicture(c.env, "user", c.get("user").id, img.id);
  return c.json({ avatar: img.id });
});
accountRoutes.delete("/avatar", async (c) => {
  await setPicture(c.env, "user", c.get("user").id, null);
  return c.json({ ok: true });
});

accountRoutes.post("/password", async (c) => {
  const u = c.get("user");
  const body = z.object({ current: z.string().max(200), next: passwordSchema }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid input" }, 400);
  const row = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ?1").bind(u.id).first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(body.data.current, row.password_hash))) return c.json({ error: "Current password is wrong" }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET password_hash = ?2, must_change_password = 0 WHERE id = ?1").bind(u.id, await hashPassword(body.data.next)),
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?1 AND id_hash != ?2").bind(u.id, c.get("sessionHash")),
  ]);
  await audit(c.env, u.id, "password.changed", null, ip(c));
  return c.json({ ok: true });
});

accountRoutes.post("/totp/setup", async (c) => {
  const u = c.get("user");
  const secret = newTotpSecret();
  await setSetting(c.env, `totp_pending_${u.id}`, await encrypt(c.env.ENCRYPTION_KEY, secret));
  const label = `${encodeURIComponent(c.env.APP_NAME)}:${encodeURIComponent(u.email)}`;
  return c.json({ secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(c.env.APP_NAME)}&algorithm=SHA1&digits=6&period=30` });
});

accountRoutes.post("/totp/enable", async (c) => {
  const u = c.get("user");
  const code = String((await c.req.json().catch(() => ({})))?.code ?? "").replace(/\D/g, "");
  if (code.length !== 6) return c.json({ error: "Enter the 6-digit code from your authenticator app" }, 400);
  const secret = await getSecretSetting(c.env, `totp_pending_${u.id}`);
  if (!secret) return c.json({ error: "This setup expired. Start again and scan the new code." }, 409);
  if (!(await verifyTotp(secret, code))) return c.json({ error: "That code didn't match. Wait for the next one and check that your phone's time is set automatically." }, 400);
  await c.env.DB.prepare("UPDATE users SET totp_secret_enc = ?2, totp_enabled = 1 WHERE id = ?1").bind(u.id, await encrypt(c.env.ENCRYPTION_KEY, secret)).run();
  await delSetting(c.env, `totp_pending_${u.id}`);
  await audit(c.env, u.id, "2fa.enabled", null, ip(c));
  return c.json({ ok: true });
});

accountRoutes.post("/totp/disable", async (c) => {
  const u = c.get("user");
  const body = (await c.req.json().catch(() => ({}))) as { password?: string };
  const row = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ?1").bind(u.id).first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(String(body.password ?? ""), row.password_hash))) return c.json({ error: "Password is wrong" }, 400);
  await c.env.DB.prepare("UPDATE users SET totp_secret_enc = NULL, totp_enabled = 0 WHERE id = ?1").bind(u.id).run();
  await audit(c.env, u.id, "2fa.disabled", null, ip(c));
  return c.json({ ok: true });
});

accountRoutes.get("/sessions", async (c) => {
  const u = c.get("user");
  const r = await c.env.DB.prepare("SELECT id_hash, created_at, last_seen_at, ip, user_agent FROM sessions WHERE user_id = ?1 AND pending_2fa = 0 AND expires_at > ?2 ORDER BY last_seen_at DESC")
    .bind(u.id, now())
    .all<{ id_hash: string; created_at: number; last_seen_at: number; ip: string; user_agent: string }>();
  return c.json({ sessions: r.results.map((s) => ({ id: s.id_hash.slice(0, 16), current: s.id_hash === c.get("sessionHash"), created_at: s.created_at, last_seen_at: s.last_seen_at, ip: s.ip, user_agent: s.user_agent })) });
});

accountRoutes.post("/sessions/revoke-others", async (c) => {
  const u = c.get("user");
  await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?1 AND id_hash != ?2").bind(u.id, c.get("sessionHash")).run();
  await audit(c.env, u.id, "sessions.revoked_others", null, ip(c));
  return c.json({ ok: true });
});
