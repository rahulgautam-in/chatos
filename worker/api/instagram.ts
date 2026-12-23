import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, Env } from "../env";
import { requireRole, ip } from "../auth";
import { activeAccount, audit, getSetting, metaConfig, now, parseJSON, setSecretSetting, setSetting, DAY } from "../db";
import { encrypt, randomToken, sha256 } from "../crypto";
import { assignedInstagramAccounts, authorizeUrl, exchangeCode, fetchMe, graph, listStories, type Media, setIceBreakers, subscribeWebhooks, unifiedAuthorizeUrl, unifiedExchange, type Conn } from "../meta";

import { saveImage, setPicture } from "../images";
import { rememberOrigin } from "../runtime";
import type { Flow, MessageData } from "../../shared/flow";

export const igRoutes = new Hono<AppEnv>();

const redirectUri = (env: Env) => `${env.ORIGIN}/auth/instagram/callback`;

igRoutes.get("/status", async (c) => {
  const m = await metaConfig(c.env);
  const all = await c.env.DB.prepare(`SELECT ${BRAND_COLS} FROM ig_accounts WHERE status = 'active' OR token_enc != '' ORDER BY status = 'active' DESC, sort, connected_at`).all<{ id: string }>();
  const acct = all.results.find((a) => a.id === c.get("brand")) ?? all.results[0] ?? null;
  const isAdmin = ["owner", "admin"].includes(c.get("user").role);
  return c.json({
    account: acct,
    accounts: all.results,
    meta: {
      appId: m.appId,
      configId: m.configId,
      mode: m.configId ? "unified" : "ig",
      hasSecret: Boolean(m.appSecret),
      secretFromEnv: Boolean(c.env.META_APP_SECRET),
      verifyToken: isAdmin ? m.verifyToken : null,
      webhookUrl: `${c.env.ORIGIN}/webhook/instagram`,
      redirectUri: redirectUri(c.env),
      deauthorizeUrl: `${c.env.ORIGIN}/meta/deauthorize`,
      deletionUrl: `${c.env.ORIGIN}/meta/data-deletion`,
      privacyUrl: `${c.env.ORIGIN}/privacy`,
      termsUrl: `${c.env.ORIGIN}/terms`,
    },
  });
});

const BRAND_COLS = "id, username, name, label, picture, logo, followers, token_expires_at, connected_at, last_webhook_at, status, api_mode, sort";

// The brands (connected Instagram accounts) for the switcher, with unread chats per brand.
igRoutes.get("/accounts", async (c) => {
  // One D1 round trip: brands, unread chats and unread comments per brand.
  const [rows, unread, comments] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT ${BRAND_COLS} FROM ig_accounts WHERE status = 'active' ORDER BY sort, connected_at`),
    c.env.DB.prepare("SELECT account_id AS id, COUNT(*) AS n FROM contacts WHERE unread > 0 GROUP BY account_id"),
    c.env.DB.prepare("SELECT m.account_id AS id, COUNT(*) AS n FROM comments cm JOIN media_cache m ON m.id = cm.media_id WHERE cm.read_at IS NULL GROUP BY m.account_id"),
  ]);
  const u = new Map<string, number>();
  for (const r of [...unread.results, ...comments.results] as { id: string; n: number }[]) u.set(r.id, (u.get(r.id) ?? 0) + r.n);
  return c.json({ accounts: (rows.results as { id: string }[]).map((a) => ({ ...a, unread: u.get(a.id) ?? 0 })) });
});

// A brand's profile picture, served from our own origin. Instagram picture URLs expire after a few days,
// so on a miss we try the stored URL, then ask Instagram for a fresh one, and keep the image in the edge
// cache for 6 hours.
const PIC_TTL = 6 * 3600;
async function fetchImage(url: string | null | undefined): Promise<Response | null> {
  if (!url) return null;
  const r = await fetch(url).catch(() => null);
  return r?.ok && (r.headers.get("content-type") ?? "").startsWith("image/") ? r : null;
}
igRoutes.get("/accounts/:id/picture", async (c) => {
  const id = c.req.param("id");
  if (!/^\d{1,40}$/.test(id)) return c.body(null, 404);
  const cache = caches.default;
  const key = new Request(`${c.env.ORIGIN}/__brand-picture/${id}`);
  let img = await cache.match(key);
  if (!img) {
    const acct = await activeAccount(c.env, id);
    if (!acct || acct.id !== id) return c.body(null, 404);
    let src = await fetchImage(acct.picture);
    if (!src) {
      try {
        const me = await fetchMe(c.env, acct.conn);
        if (me.profile_picture_url) {
          await c.env.DB.prepare("UPDATE ig_accounts SET picture = ?2, followers = COALESCE(?3, followers) WHERE id = ?1").bind(id, me.profile_picture_url, me.followers_count ?? null).run();
          src = await fetchImage(me.profile_picture_url);
        }
      } catch (e) {
        console.error("brand picture refresh failed", id, e);
      }
    }
    if (!src) return c.body(null, 404);
    img = new Response(await src.arrayBuffer(), { headers: { "Content-Type": src.headers.get("content-type") ?? "image/jpeg", "Cache-Control": `public, max-age=${PIC_TTL}` } });
    c.executionCtx.waitUntil(cache.put(key, img.clone()));
  }
  return new Response(img.body, { headers: { "Content-Type": img.headers.get("content-type") ?? "image/jpeg", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
});

igRoutes.patch("/accounts/:id", requireRole("admin"), async (c) => {
  const body = z.object({ label: z.string().trim().max(40).optional(), sort: z.number().int().min(0).max(99).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid input" }, 400);
  const id = c.req.param("id");
  if (body.data.label !== undefined) await c.env.DB.prepare("UPDATE ig_accounts SET label = ?2 WHERE id = ?1").bind(id, body.data.label || null).run();
  if (body.data.sort !== undefined) await c.env.DB.prepare("UPDATE ig_accounts SET sort = ?2 WHERE id = ?1").bind(id, body.data.sort).run();
  return c.json({ ok: true });
});

// Your own logo for a brand, shown instead of the Instagram picture. { image: null } goes back to Instagram's.
igRoutes.put("/accounts/:id/logo", requireRole("admin"), async (c) => {
  const id = c.req.param("id");
  if (!(await c.env.DB.prepare("SELECT 1 FROM ig_accounts WHERE id = ?1").bind(id).first())) return c.json({ error: "Not found" }, 404);
  const image = (await c.req.json().catch(() => null))?.image;
  if (image === null) {
    await setPicture(c.env, "brand", id, null);
    return c.json({ logo: null });
  }
  const img = await saveImage(c.env, image);
  if ("error" in img) return c.json(img, 400);
  await setPicture(c.env, "brand", id, img.id);
  await audit(c.env, c.get("user").id, "brand.logo_changed", id, ip(c));
  return c.json({ logo: img.id });
});

igRoutes.post("/meta-config", requireRole("owner"), async (c) => {
  const body = z.object({ appId: z.string().regex(/^\d{5,25}$/, "App ID is a number"), configId: z.string().regex(/^(\d{5,25})?$/, "Configuration ID is a number").optional(), appSecret: z.string().regex(/^[a-f0-9]{32}$/i, "App secret is 32 hex characters").optional() }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message }, 400);
  await setSetting(c.env, "meta_app_id", body.data.appId);
  if (body.data.configId !== undefined) await setSetting(c.env, "meta_config_id", body.data.configId);
  if (body.data.appSecret) await setSecretSetting(c.env, "meta_app_secret", body.data.appSecret);
  if (!(await getSetting(c.env, "webhook_verify_token"))) await setSetting(c.env, "webhook_verify_token", randomToken(24));
  await audit(c.env, c.get("user").id, "meta.config_saved", body.data.appSecret ? "app id + secret" : "app id", ip(c));
  return c.json({ ok: true });
});

igRoutes.post("/rotate-verify-token", requireRole("owner"), async (c) => {
  await setSetting(c.env, "webhook_verify_token", randomToken(24));
  await audit(c.env, c.get("user").id, "meta.verify_token_rotated", null, ip(c));
  return c.json({ ok: true });
});

// Step 1 of connecting: a one-time state bound to this signed-in admin.
igRoutes.post("/connect", requireRole("admin"), async (c) => {
  const m = await metaConfig(c.env);
  if (!m.appId || !m.appSecret) return c.json({ error: "Add your Meta app ID, app secret and configuration ID first (Settings → Brands)." }, 400);
  await rememberOrigin(c.env); // background jobs build links with this address
  const state = randomToken(24);
  await c.env.DB.prepare("DELETE FROM oauth_states WHERE created_at < ?1").bind(now() - 15 * 60_000).run();
  await c.env.DB.prepare("INSERT INTO oauth_states (state_hash, user_id, created_at) VALUES (?1, ?2, ?3)").bind(await sha256(state), c.get("user").id, now()).run();
  return c.json({ url: m.configId ? unifiedAuthorizeUrl(m.appId, m.configId, redirectUri(c.env), state) : authorizeUrl(m.appId, redirectUri(c.env), state) });
});

igRoutes.post("/disconnect", requireRole("owner"), async (c) => {
  const id = String((await c.req.json().catch(() => ({})))?.id ?? c.get("brand") ?? "");
  if (!/^\d{1,40}$/.test(id)) return c.json({ error: "Choose the account to disconnect" }, 400);
  await c.env.DB.prepare("UPDATE ig_accounts SET status = 'disconnected', token_enc = '' WHERE id = ?1").bind(id).run();
  await audit(c.env, c.get("user").id, "instagram.disconnected", id, ip(c));
  return c.json({ ok: true });
});

igRoutes.post("/resubscribe", requireRole("admin"), async (c) => {
  const acct = await activeAccount(c.env, String((await c.req.json().catch(() => ({})))?.id ?? c.get("brand") ?? ""));
  if (!acct) return c.json({ error: "Instagram isn't connected" }, 400);
  await subscribeWebhooks(c.env, acct.conn);
  return c.json({ ok: true });
});

// Posts and reels, served from a D1 cache that refreshes from Instagram every 15 minutes (or on demand).
// Thumbnail URLs from Instagram expire, so the cache never lives longer than that.
const MEDIA_TTL = 15 * 60_000;
const MEDIA_COLS = "id, caption, media_type, product_type, media_url, thumbnail_url, permalink, posted_at, like_count, comments_count";

async function refreshMedia(env: Env, conn: Conn, accountId: string, pages = 4): Promise<void> {
  let after: string | undefined;
  const t = now();
  const rows: Media[] = [];
  for (let i = 0; i < pages; i++) {
    const r = await graph<{ data?: Media[]; paging?: { cursors?: { after?: string }; next?: string } }>(env, conn, "/me/media", {
      query: { fields: "id,caption,permalink,timestamp,media_type,media_product_type,media_url,thumbnail_url,comments_count,like_count", limit: "50", ...(after ? { after } : {}) },
    });
    rows.push(...(r.data ?? []));
    after = r.paging?.next ? r.paging?.cursors?.after : undefined;
    if (!after) break;
  }
  const st = rows.map((m) =>
    env.DB.prepare(
      "INSERT INTO media_cache (id, caption, media_type, product_type, media_url, thumbnail_url, permalink, posted_at, like_count, comments_count, fetched_at, account_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12) ON CONFLICT(id) DO UPDATE SET account_id = excluded.account_id, caption = excluded.caption, media_url = excluded.media_url, thumbnail_url = excluded.thumbnail_url, permalink = excluded.permalink, like_count = excluded.like_count, comments_count = excluded.comments_count, fetched_at = excluded.fetched_at",
    ).bind(m.id, (m.caption ?? "").slice(0, 600), m.media_type ?? null, m.media_product_type ?? null, m.media_url ?? null, m.thumbnail_url ?? null, m.permalink ?? null, m.timestamp ? Date.parse(m.timestamp) : null, m.like_count ?? null, m.comments_count ?? null, t, accountId),
  );
  for (let i = 0; i < st.length; i += 50) await env.DB.batch(st.slice(i, i + 50));
  await env.DB.prepare("UPDATE ig_accounts SET media_fetched_at = ?2 WHERE id = ?1").bind(accountId, t).run();
}

igRoutes.get("/media", async (c) => {
  const acct = await activeAccount(c.env, c.get("brand"));
  if (!acct) return c.json({ media: [], usage: {}, everyPost: [] });
  const fetchedAt = async () => (await c.env.DB.prepare("SELECT media_fetched_at AS t FROM ig_accounts WHERE id = ?1").bind(acct.id).first<{ t: number | null }>())?.t ?? 0;
  const last = await fetchedAt();
  let error: string | undefined;
  if (c.req.query("refresh") === "1" || now() - last > MEDIA_TTL) {
    try {
      await refreshMedia(c.env, acct.conn, acct.id);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  const [media, autos] = await Promise.all([
    c.env.DB.prepare(`SELECT ${MEDIA_COLS} FROM media_cache WHERE account_id = ?1 ORDER BY posted_at DESC LIMIT 200`).bind(acct.id).all(),
    c.env.DB.prepare("SELECT id, name, status, trigger_type, trigger_config FROM automations WHERE status != 'trash' AND trigger_type IN ('comment', 'live_comment') AND (account_id = ?1 OR account_id IS NULL)").bind(acct.id).all<{ id: number; name: string; status: string; trigger_type: string; trigger_config: string }>(),
  ]);
  // Which automations are attached to each post (and which run on every post).
  const usage: Record<string, { id: number; name: string; status: string }[]> = {};
  const everyPost: { id: number; name: string; status: string }[] = [];
  for (const a of autos.results) {
    const cfg = parseJSON<{ postScope?: string; mediaIds?: string[] }>(a.trigger_config, {});
    const item = { id: a.id, name: a.name, status: a.status };
    if (cfg.postScope === "specific" || (cfg.postScope === "next" && cfg.mediaIds?.length)) for (const m of cfg.mediaIds ?? []) (usage[m] ??= []).push(item);
    else if ((cfg.postScope ?? "any") === "any") everyPost.push(item);
  }
  return c.json({ media: media.results, usage, everyPost, fetchedAt: await fetchedAt(), ...(error ? { error } : {}) });
});

igRoutes.get("/stories", async (c) => {
  const acct = await activeAccount(c.env, c.get("brand"));
  if (!acct) return c.json({ stories: [] });
  try {
    return c.json({ stories: await listStories(c.env, acct.conn) });
  } catch (e) {
    return c.json({ stories: [], error: (e as Error).message });
  }
});

// Conversation starters belong to one brand (each Instagram account has its own).
// Conversation starters: up to 4 questions a new person can tap. Each one either sends a reply written
// right here (kept as a small "Conversation starter" automation) or runs an existing automation.
type Starter = { question: string; automationId: number };
const replyFlow = (text: string): Flow => ({
  nodes: [
    { id: "trigger", type: "trigger", position: { x: 0, y: 0 }, data: {} as never },
    { id: "m1", type: "message", position: { x: 340, y: 0 }, data: { bubbles: [{ id: "b1", type: "text", text }] } as never },
  ],
  edges: [{ id: "trigger-next-m1", source: "trigger", target: "m1", sourceHandle: "next" }],
});
// The reply text, when the automation is nothing more than one plain message.
function plainReply(a: { trigger_type: string; flow: string | null } | undefined): string | null {
  if (a?.trigger_type !== "ice_breaker") return null;
  const f = parseJSON<Flow | null>(a.flow, null);
  const m = f?.nodes.length === 2 ? f.nodes.find((n) => n.type === "message") : null;
  const d = m?.data as MessageData | undefined;
  const b = d?.bubbles?.length === 1 && !d.quickReplies?.length ? d.bubbles[0] : null;
  return b?.type === "text" && !b.buttons?.length ? b.text : null;
}

igRoutes.get("/ice-breakers", async (c) => {
  const brand = c.get("brand") ?? "";
  const r = await c.env.DB.prepare("SELECT ice_breakers FROM ig_accounts WHERE id = ?1").bind(brand).first<{ ice_breakers: string | null }>();
  const items = parseJSON(r?.ice_breakers, [] as Starter[]);
  const ids = [...new Set(items.map((i) => i.automationId))];
  const rows = ids.length
    ? (await c.env.DB.prepare(`SELECT id, name, status, trigger_type, published_flow AS flow FROM automations WHERE id IN (${ids.map((_, i) => `?${i + 1}`).join(",")})`).bind(...ids).all<{ id: number; name: string; status: string; trigger_type: string; flow: string | null }>()).results
    : [];
  return c.json({
    items: items.map((i) => {
      const a = rows.find((x) => x.id === i.automationId);
      return { ...i, reply: plainReply(a), automationName: a?.name ?? null, automationStatus: a?.status ?? "missing" };
    }),
  });
});

igRoutes.post("/ice-breakers", requireRole("manager"), async (c) => {
  const body = z
    .object({
      items: z
        .array(
          z
            .object({ question: z.string().trim().min(1, "Write the question").max(80, "Keep questions under 80 characters"), automationId: z.number().int().positive().nullish(), reply: z.string().trim().max(1000, "Keep replies under 1,000 characters").nullish() })
            .refine((i) => i.automationId || i.reply, "Every question needs a reply or an automation"),
        )
        .max(4, "Instagram allows 4 questions"),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid input" }, 400);
  const acct = await activeAccount(c.env, c.get("brand"));
  if (!acct || acct.id !== c.get("brand")) return c.json({ error: "Connect this brand's Instagram account first" }, 400);
  const DB = c.env.DB;
  const load = (id: number) => DB.prepare("SELECT id, status, trigger_type, published_flow AS flow FROM automations WHERE id = ?1 AND account_id = ?2 AND status != 'trash'").bind(id, acct.id).first<{ id: number; status: string; trigger_type: string; flow: string | null }>();
  // Check everything before changing anything.
  const found = await Promise.all(body.data.items.map((i) => (i.automationId ? load(i.automationId) : null)));
  for (const [n, i] of body.data.items.entries()) if (!i.reply && found[n]?.status !== "live") return c.json({ error: `"${i.question}": pick an automation that is live for this brand` }, 400);

  const items: Starter[] = [], created: number[] = [], after: D1PreparedStatement[] = [];
  for (const [n, i] of body.data.items.entries()) {
    const a = found[n];
    if (!i.reply) items.push({ question: i.question, automationId: a!.id });
    else if (a && plainReply(a) !== null && !items.some((x) => x.automationId === a.id)) {
      const flow = JSON.stringify(replyFlow(i.reply));
      after.push(DB.prepare("UPDATE automations SET name = ?2, flow = ?3, published_flow = ?3, status = 'live', updated_at = ?4 WHERE id = ?1").bind(a.id, `Starter: ${i.question}`.slice(0, 100), flow, now()));
      items.push({ question: i.question, automationId: a.id });
    } else {
      const flow = JSON.stringify(replyFlow(i.reply));
      const r = await DB.prepare(
        `INSERT INTO automations (name, status, trigger_type, trigger_config, flow, published_flow, published_trigger_config, published_trigger_type, published_at, run_once, created_by, created_at, updated_at, test_code, account_id)
         VALUES (?1, 'live', 'ice_breaker', '{}', ?2, ?2, '{}', 'ice_breaker', ?3, 0, ?4, ?3, ?3, ?5, ?6) RETURNING id`,
      )
        .bind(`Starter: ${i.question}`.slice(0, 100), flow, now(), c.get("user").id, String(100 + Math.floor(Math.random() * 900)), acct.id)
        .first<{ id: number }>();
      created.push(r!.id);
      items.push({ question: i.question, automationId: r!.id });
    }
  }
  try {
    await setIceBreakers(c.env, acct.conn, items.map((i) => ({ question: i.question, payload: `ib|${i.automationId}` })));
  } catch (e) {
    // Instagram said no, so nothing changes here either.
    if (created.length) await DB.batch(created.map((id) => DB.prepare("DELETE FROM automations WHERE id = ?1").bind(id)));
    return c.json({ error: `Instagram didn't accept this: ${(e as Error).message}` }, 502);
  }
  await DB.batch([...after, DB.prepare("UPDATE ig_accounts SET ice_breakers = ?2 WHERE id = ?1").bind(acct.id, JSON.stringify(items))]);
  await audit(c.env, c.get("user").id, "starters.updated", String(items.length), ip(c));
  return c.json({ ok: true });
});

// Step 2: Instagram sends the browser back here. Not under /api: it is a top-level navigation.
export async function instagramCallback(env: Env, req: Request, userId: number | null): Promise<Response> {
  const url = new URL(req.url);
  const back = (q: string) => Response.redirect(`${env.ORIGIN}/settings/instagram?${q}`, 302);
  if (url.searchParams.get("error")) return back(`ig_error=${encodeURIComponent(url.searchParams.get("error_description") ?? "Login cancelled")}`);
  const state = url.searchParams.get("state") ?? "";
  const code = (url.searchParams.get("code") ?? "").replace(/#_$/, "");
  if (!state || !code) return back("ig_error=Missing+code");
  const row = await env.DB.prepare("DELETE FROM oauth_states WHERE state_hash = ?1 RETURNING user_id, created_at").bind(await sha256(state)).first<{ user_id: number; created_at: number }>();
  if (!row || now() - row.created_at > 15 * 60_000 || (userId !== null && row.user_id !== userId)) return back("ig_error=Login+expired.+Try+again.");
  const m = await metaConfig(env);
  if (!m.appId || !m.appSecret) return back("ig_error=App+not+configured");
  try {
    let tok: { token: string; userId: string | null; expiresIn: number };
    let me: Awaited<ReturnType<typeof fetchMe>>;
    let id: string;
    let mode: "unified" | "ig";
    if (m.configId) {
      // Unified Login: system-user token for the client's business portfolio; find the shared Instagram account.
      mode = "unified";
      const t = await unifiedExchange(env, m.appId, m.appSecret, redirectUri(env), code);
      const accounts = await assignedInstagramAccounts(env, t.token);
      if (!accounts.length) return back("ig_error=No+Instagram+account+was+shared.+Try+again+and+select+your+Instagram+account.");
      // Every Instagram account shared in this login becomes a brand (same token, one row each).
      tok = { token: t.token, userId: null, expiresIn: t.expiresIn ?? 10 * 365 * 86400 }; // "never" = no expiry
      for (const extra of accounts.slice(1)) {
        try {
          const conn: Conn = { token: t.token, mode, igId: extra.id };
          await saveAccount(env, extra.id, null, await fetchMe(env, conn), tok, row.user_id, mode);
          await subscribeWebhooks(env, conn);
        } catch (e) {
          console.error("connecting extra account failed", extra.id, e);
        }
      }
      id = accounts[0].id;
      me = await fetchMe(env, { token: t.token, mode, igId: id });
    } else {
      mode = "ig";
      const t = await exchangeCode(m.appId, m.appSecret, redirectUri(env), code);
      tok = t;
      me = await fetchMe(env, t.token);
      id = String(me.user_id ?? me.id ?? t.userId);
    }
    await saveAccount(env, id, tok.userId, me, tok, row.user_id, mode);
    await subscribeWebhooks(env, { token: tok.token, mode, igId: id });
    await audit(env, row.user_id, "instagram.connected", `@${me.username}`, req.headers.get("cf-connecting-ip"));
    return back(`connected=1&brand=${id}`);
  } catch (e) {
    console.error("instagram connect failed", e);
    return back(`ig_error=${encodeURIComponent((e as Error).message.slice(0, 200))}`);
  }
}

async function saveAccount(
  env: Env,
  id: string,
  appUserId: string | null,
  me: Awaited<ReturnType<typeof fetchMe>>,
  tok: { token: string; expiresIn: number },
  userId: number,
  mode: "unified" | "ig",
): Promise<void> {
  const sort = (await env.DB.prepare("SELECT COUNT(*) AS n FROM ig_accounts WHERE status = 'active' AND id != ?1").bind(id).first<{ n: number }>())?.n ?? 0;
  {
    await env.DB.prepare(
      `INSERT INTO ig_accounts (id, app_user_id, username, name, picture, followers, token_enc, token_expires_at, status, connected_by, connected_at, api_mode, sort)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'active', ?9, ?10, ?11, ?12)
       ON CONFLICT(id) DO UPDATE SET app_user_id = excluded.app_user_id, username = excluded.username, name = excluded.name, picture = excluded.picture,
         followers = excluded.followers, token_enc = excluded.token_enc, token_expires_at = excluded.token_expires_at, status = 'active', connected_by = excluded.connected_by, connected_at = excluded.connected_at, api_mode = excluded.api_mode`,
    )
      .bind(id, appUserId, me.username ?? null, me.name ?? null, me.profile_picture_url ?? null, me.followers_count ?? null, await encrypt(env.ENCRYPTION_KEY, tok.token), now() + tok.expiresIn * 1000, userId, now(), mode, sort)
      .run();
  }
}

export const TOKEN_REFRESH_BEFORE = 10 * DAY;
