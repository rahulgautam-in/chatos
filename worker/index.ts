// ChatOS Worker entry: dashboard assets, JSON API, Instagram webhook, queue consumer and cron.
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import type { AppEnv, Env, QueueJob } from "./env";
import { COOKIE, accountRoutes, authRoutes, csrf, requireAuth } from "./auth";
import { metaConfig, now } from "./db";
import { safeEqual, sha256 } from "./crypto";
import { verifySignature } from "./meta";
import { processWebhook } from "./process";
import { cron } from "./cron";
import { imageRoutes } from "./images";
import { dashboardRoutes } from "./api/dashboard";
import { inboxRoutes } from "./api/inbox";
import { contactRoutes } from "./api/contacts";
import { automationRoutes } from "./api/automations";
import { broadcastRoutes, sendBroadcastBatch } from "./api/broadcasts";
import { aiRoutes } from "./api/ai";
import { settingsRoutes } from "./api/settings";
import { igRoutes, instagramCallback } from "./api/instagram";
import { dataDeletionCallback, deauthorizeCallback, deletionInfoPage, linkRedirect, privacyPage, termsPage } from "./pages";
import { connectRoutes, oauthPublic } from "./connect";
import { mcpHandler } from "./mcp";
import { ensureDatabase, withOrigin } from "./runtime";

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'", // React Flow / charts set inline style attributes
  "img-src 'self' data: blob: https:",
  "media-src 'self' https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
  "upgrade-insecure-requests",
].join("; ");

function secure(res: Response, opts: { html?: boolean; api?: boolean } = {}): Response {
  const r = new Response(res.body, res);
  const h = r.headers;
  h.set("Strict-Transport-Security", "max-age=31536000");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "DENY");
  h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  h.set("Cross-Origin-Resource-Policy", "same-origin");
  if (opts.html || (h.get("content-type") ?? "").includes("text/html")) {
    h.set("Content-Security-Policy", CSP);
    h.set("Cache-Control", "no-store");
  }
  if (opts.api) h.set("Cache-Control", "no-store");
  h.delete("x-powered-by");
  return r;
}

const app = new Hono<AppEnv>();

// ---- JSON API (dashboard) ----
const api = new Hono<AppEnv>();
api.use("*", csrf);
api.route("/auth", authRoutes);
api.route("/account", accountRoutes);
const authed = new Hono<AppEnv>();
authed.use("*", requireAuth);
// Which brand (connected Instagram account) the dashboard is looking at. The page sends it on every
// call; without it we fall back to the first connected brand.
authed.use("*", async (c, next) => {
  const h = c.req.header("x-brand") ?? c.req.query("brand") ?? ""; // query: plain links such as CSV export
  const limited = c.get("token")?.brand_id; // a connection approved for one brand only sees that brand
  if (limited) c.set("brand", limited);
  else if (/^\d{1,40}$/.test(h)) c.set("brand", h);
  else {
    const r = await c.env.DB.prepare("SELECT id FROM ig_accounts WHERE status = 'active' ORDER BY sort, connected_at LIMIT 1").first<{ id: string }>();
    c.set("brand", r?.id ?? null);
  }
  await next();
});
authed.route("/dashboard", dashboardRoutes);
authed.route("/inbox", inboxRoutes);
authed.route("/contacts", contactRoutes);
authed.route("/automations", automationRoutes);
authed.route("/broadcasts", broadcastRoutes);
authed.route("/ai", aiRoutes);
authed.route("/settings", settingsRoutes);
authed.route("/instagram", igRoutes);
authed.route("/connect", connectRoutes);
authed.route("/images", imageRoutes);
api.route("/", authed);
api.notFound((c) => c.json({ error: "Not found" }, 404));
api.onError((e, c) => {
  console.error("api error", e);
  return c.json({ error: "Something went wrong. Try again." }, 500);
});
app.route("/api", api);

// ---- One-click connect (OAuth 2.1 + PKCE) and the MCP server ----
app.route("/", oauthPublic);
app.all("/mcp", (c) => mcpHandler(c, (req) => Promise.resolve(app.fetch(req, c.env, c.executionCtx))));

// ---- Instagram webhook ----
app.get("/webhook/instagram", async (c) => {
  const { verifyToken } = await metaConfig(c.env);
  const mode = c.req.query("hub.mode");
  const token = c.req.query("hub.verify_token") ?? "";
  const challenge = c.req.query("hub.challenge") ?? "";
  if (mode === "subscribe" && verifyToken && (await safeEqual(token, verifyToken)) && /^[A-Za-z0-9_-]{1,200}$/.test(challenge)) return c.text(challenge);
  return c.text("Forbidden", 403);
});

app.post("/webhook/instagram", async (c) => {
  const raw = await c.req.text();
  if (raw.length > 1_000_000) return c.text("Too large", 413);
  const { appSecret } = await metaConfig(c.env);
  if (!appSecret || !(await verifySignature(appSecret, raw, c.req.header("x-hub-signature-256") ?? null))) {
    console.warn("webhook signature rejected");
    return c.text("Invalid signature", 401);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return c.text("Bad JSON", 400);
  }
  try {
    await c.env.EVENTS.send({ kind: "webhook", payload, at: now() });
  } catch (e) {
    // Queue unavailable: process inline rather than lose the event.
    console.error("queue send failed, processing inline", e);
    c.executionCtx.waitUntil(processWebhook(c.env, payload));
  }
  return c.text("EVENT_RECEIVED");
});

// ---- Instagram OAuth return ----
app.get("/auth/instagram/callback", async (c) => {
  const token = getCookie(c, COOKIE);
  let userId: number | null = null;
  if (token) {
    const s = await c.env.DB.prepare("SELECT user_id FROM sessions WHERE id_hash = ?1 AND expires_at > ?2 AND pending_2fa = 0").bind(await sha256(token), now()).first<{ user_id: number }>();
    userId = s?.user_id ?? null;
  }
  if (userId === null) return c.redirect("/login?next=/settings/instagram", 302);
  return instagramCallback(c.env, c.req.raw, userId);
});

// ---- Meta-required public endpoints ----
app.post("/meta/deauthorize", (c) => deauthorizeCallback(c.env, c.req.raw));
app.post("/meta/data-deletion", (c) => dataDeletionCallback(c.env, c.req.raw));
app.get("/privacy", (c) => privacyPage(c.env));
app.get("/terms", (c) => termsPage(c.env));
app.get("/data-deletion", (c) => deletionInfoPage(c.env, c.req.query("code") ?? null));
app.get("/l/:code", (c) => linkRedirect(c.env, c.req.raw, c.req.param("code"), c.executionCtx as unknown as ExecutionContext));
app.get("/robots.txt", (c) => c.text("User-agent: *\nDisallow: /\n"));
app.get("/healthz", (c) => c.json({ ok: true }));

// ---- Dashboard (static assets, SPA fallback) ----
app.all("*", async (c) => {
  if (!["GET", "HEAD"].includes(c.req.method)) return c.text("Method not allowed", 405);
  return c.env.ASSETS.fetch(c.req.raw);
});

app.onError((e, c) => {
  console.error("unhandled", e);
  return c.text("Something went wrong", 500);
});

export default {
  async fetch(req: Request, rawEnv: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const local = url.hostname === "localhost" || url.hostname.endsWith(".localhost") || url.hostname === "127.0.0.1";
    // With ORIGIN set, answer only on that host (no workers.dev / IP access to the dashboard).
    if (rawEnv.ORIGIN && url.hostname !== new URL(rawEnv.ORIGIN).hostname && !local) return new Response("Not found", { status: 404 });
    if (!rawEnv.ORIGIN && url.protocol === "http:" && !local) return Response.redirect(url.href.replace(/^http:/, "https:"), 301);
    const env = await withOrigin(rawEnv, url);
    // A build file that doesn't exist (mid-deploy, or an old tab) must be an uncached 404. The page
    // fallback would come back as HTML and stay cached for a year, leaving a blank screen.
    if (url.pathname.startsWith("/assets/")) {
      const res = await env.ASSETS.fetch(req);
      return res.headers.get("content-type")?.includes("text/html") ? new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } }) : res;
    }
    await ensureDatabase(env);
    const isApi = url.pathname.startsWith("/api/");
    if (!isApi) return secure(await app.fetch(req, env, ctx as never));
    // Dashboard API: read from the nearest D1 replica. The bookmark the page sends back keeps
    // reads consistent with its own earlier writes (read-your-writes).
    const bookmark = req.headers.get("x-d1-bookmark");
    const session = env.DB.withSession(bookmark && /^[\w.:-]{1,200}$/.test(bookmark) ? bookmark : "first-unconstrained");
    const res = secure(await app.fetch(req, { ...env, DB: session as unknown as D1Database }, ctx as never), { api: true });
    const next = session.getBookmark();
    if (next) res.headers.set("x-d1-bookmark", next);
    return res;
  },

  async queue(batch: MessageBatch<QueueJob>, rawEnv: Env): Promise<void> {
    await ensureDatabase(rawEnv);
    const env = await withOrigin(rawEnv);
    for (const msg of batch.messages) {
      try {
        const job = msg.body;
        if (job.kind === "webhook") await processWebhook(env, job.payload);
        else if (job.kind === "broadcast") {
          const left = await sendBroadcastBatch(env, job.broadcastId, job.contactIds);
          if (left.length) await env.EVENTS.send({ kind: "broadcast", broadcastId: job.broadcastId, contactIds: left }, { delaySeconds: 600 });
        }
        msg.ack();
      } catch (e) {
        console.error("queue job failed", e);
        msg.retry({ delaySeconds: 30 });
      }
    }
  },

  async scheduled(event: ScheduledController, rawEnv: Env, ctx: ExecutionContext): Promise<void> {
    await ensureDatabase(rawEnv);
    const env = await withOrigin(rawEnv);
    ctx.waitUntil(cron(env, event.scheduledTime));
  },
} satisfies ExportedHandler<Env, QueueJob>;
