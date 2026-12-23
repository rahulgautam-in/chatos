import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, Env } from "../env";
import { requireRole, ip } from "../auth";
import { activeAccount, audit, now, parseJSON, DAY } from "../db";
import type { MessageData } from "../../shared/flow";
import { validateFlow } from "../../shared/flow";
import { loadContact } from "../engine";
import { RateLimited, sendBubbles } from "../send";

export const broadcastRoutes = new Hono<AppEnv>();

interface Audience {
  includeTags?: number[];
  excludeTags?: number[];
  followsOnly?: boolean;
}

// Instagram only allows promotional messages inside the 24h window, so the audience is always limited to it.
function audienceQuery(a: Audience, brand: string): { sql: string; binds: unknown[] } {
  const where = ["c.status = 'subscribed'", "c.last_inbound_at > ?1", "c.account_id = ?2"];
  const binds: unknown[] = [now() - DAY + 10 * 60_000, brand];
  for (const t of a.includeTags ?? []) {
    binds.push(t);
    where.push(`EXISTS (SELECT 1 FROM contact_tags ct WHERE ct.contact_id = c.id AND ct.tag_id = ?${binds.length})`);
  }
  for (const t of a.excludeTags ?? []) {
    binds.push(t);
    where.push(`NOT EXISTS (SELECT 1 FROM contact_tags ct WHERE ct.contact_id = c.id AND ct.tag_id = ?${binds.length})`);
  }
  if (a.followsOnly) where.push("c.follows_me = 1");
  return { sql: where.join(" AND "), binds };
}

broadcastRoutes.get("/", async (c) => {
  const r = await c.env.DB.prepare("SELECT b.*, u.name AS created_by_name, (SELECT COUNT(*) FROM events e WHERE e.type = 'broadcast_click' AND e.item_id = CAST(b.id AS TEXT)) AS clicks FROM broadcasts b LEFT JOIN users u ON u.id = b.created_by WHERE b.account_id = ?1 OR b.account_id IS NULL ORDER BY b.created_at DESC LIMIT 100").bind(c.get("brand") ?? "").all<{ message: string; audience: string }>();
  return c.json({ broadcasts: r.results.map((b) => ({ ...b, message: parseJSON(b.message, {}), audience: parseJSON(b.audience, {}) })) });
});

broadcastRoutes.post("/audience", async (c) => {
  const a = ((await c.req.json().catch(() => ({}))) ?? {}) as Audience;
  const q = audienceQuery({ includeTags: (a.includeTags ?? []).map(Number).slice(0, 10), excludeTags: (a.excludeTags ?? []).map(Number).slice(0, 10), followsOnly: Boolean(a.followsOnly) }, c.get("brand") ?? "");
  const r = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM contacts c WHERE ${q.sql}`).bind(...q.binds).first<{ n: number }>();
  return c.json({ eligible: r?.n ?? 0 });
});

// Everything about one broadcast stays inside the brand it belongs to.
broadcastRoutes.use("/:id{[0-9]+}/*", async (c, next) => {
  const b = await c.env.DB.prepare("SELECT account_id FROM broadcasts WHERE id = ?1").bind(Number(c.req.param("id"))).first<{ account_id: string | null }>();
  if (!b || (b.account_id && b.account_id !== c.get("brand"))) return c.json({ error: "Not found" }, 404);
  await next();
});

const bodySchema = z.object({
  name: z.string().trim().min(1).max(100),
  message: z.object({ bubbles: z.array(z.record(z.string(), z.unknown())).min(1).max(5), quickReplies: z.array(z.object({ id: z.string(), title: z.string().max(20) })).max(13).optional() }),
  audience: z.object({ includeTags: z.array(z.number().int()).max(10).optional(), excludeTags: z.array(z.number().int()).max(10).optional(), followsOnly: z.boolean().optional() }),
  scheduledAt: z.number().int().nullable().optional(),
});

const messageErrors = (msg: MessageData) => validateFlow({ nodes: [{ id: "trigger", type: "trigger", position: { x: 0, y: 0 }, data: {} }, { id: "m", type: "message", position: { x: 0, y: 0 }, data: msg }], edges: [] });

broadcastRoutes.post("/", requireRole("manager"), async (c) => {
  const body = bodySchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid input" }, 400);
  const msg = body.data.message as unknown as MessageData;
  const errs = messageErrors(msg);
  if (errs.length) return c.json({ error: errs[0], problems: errs }, 422);
  const r = await c.env.DB.prepare("INSERT INTO broadcasts (name, message, audience, status, scheduled_at, created_by, created_at, account_id) VALUES (?1, ?2, ?3, 'draft', ?4, ?5, ?6, ?7) RETURNING id")
    .bind(body.data.name, JSON.stringify(msg), JSON.stringify(body.data.audience), body.data.scheduledAt ?? null, c.get("user").id, now(), c.get("brand"))
    .first<{ id: number }>();
  return c.json({ id: r?.id });
});

// Edit a draft or a scheduled broadcast. A scheduled one goes back to draft until it is scheduled again.
broadcastRoutes.put("/:id{[0-9]+}", requireRole("manager"), async (c) => {
  const body = bodySchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid input" }, 400);
  const msg = body.data.message as unknown as MessageData;
  const errs = messageErrors(msg);
  if (errs.length) return c.json({ error: errs[0], problems: errs }, 422);
  const r = await c.env.DB.prepare("UPDATE broadcasts SET name = ?2, message = ?3, audience = ?4, status = 'draft', scheduled_at = NULL WHERE id = ?1 AND status IN ('draft','scheduled')")
    .bind(Number(c.req.param("id")), body.data.name, JSON.stringify(msg), JSON.stringify(body.data.audience))
    .run();
  if (!r.meta.changes) return c.json({ error: "This broadcast already went out" }, 409);
  return c.json({ ok: true });
});

broadcastRoutes.post("/:id/send", requireRole("manager"), async (c) => {
  const id = Number(c.req.param("id"));
  const b = await c.env.DB.prepare("SELECT * FROM broadcasts WHERE id = ?1").bind(id).first<{ status: string; scheduled_at: number | null }>();
  if (!b) return c.json({ error: "Not found" }, 404);
  if (b.status !== "draft") return c.json({ error: "Already sent or scheduled" }, 409);
  const when = Number((await c.req.json().catch(() => ({})))?.scheduledAt ?? 0) || null;
  if (when && when < now() - 60_000) return c.json({ error: "That time has already passed" }, 400);
  if (when && when > now() + 60_000) {
    await c.env.DB.prepare("UPDATE broadcasts SET status = 'scheduled', scheduled_at = ?2 WHERE id = ?1").bind(id, when).run();
    await audit(c.env, c.get("user").id, "broadcast.scheduled", String(id), ip(c));
    return c.json({ ok: true, scheduled: true });
  }
  const n = await startBroadcast(c.env, id);
  await audit(c.env, c.get("user").id, "broadcast.sent", `${id}: ${n} recipients`, ip(c));
  return c.json({ ok: true, recipients: n });
});

broadcastRoutes.post("/:id/cancel", requireRole("manager"), async (c) => {
  await c.env.DB.prepare("UPDATE broadcasts SET status = 'cancelled' WHERE id = ?1 AND status IN ('draft','scheduled','sending')").bind(Number(c.req.param("id"))).run();
  return c.json({ ok: true });
});

broadcastRoutes.delete("/:id", requireRole("manager"), async (c) => {
  const r = await c.env.DB.prepare("DELETE FROM broadcasts WHERE id = ?1 AND status IN ('draft','cancelled')").bind(Number(c.req.param("id"))).run();
  if (!r.meta.changes) return c.json({ error: "Only drafts and stopped broadcasts can be deleted" }, 409);
  return c.json({ ok: true });
});

export async function startBroadcast(env: Env, id: number): Promise<number> {
  const b = await env.DB.prepare("UPDATE broadcasts SET status = 'sending', sent_at = ?2 WHERE id = ?1 AND status IN ('draft','scheduled') RETURNING audience, account_id").bind(id, now()).first<{ audience: string; account_id: string | null }>();
  if (!b) return 0;
  const brand = b.account_id ?? (await activeAccount(env))?.id ?? "";
  const q = audienceQuery(parseJSON<Audience>(b.audience, {}), brand);
  const ids = (await env.DB.prepare(`SELECT c.id FROM contacts c WHERE ${q.sql} LIMIT 20000`).bind(...q.binds).all<{ id: string }>()).results.map((r) => r.id);
  await env.DB.prepare("UPDATE broadcasts SET total = ?2 WHERE id = ?1").bind(id, ids.length).run();
  if (!ids.length) {
    await env.DB.prepare("UPDATE broadcasts SET status = 'sent' WHERE id = ?1").bind(id).run();
    return 0;
  }
  for (let i = 0; i < ids.length; i += 25) await env.EVENTS.send({ kind: "broadcast", broadcastId: id, contactIds: ids.slice(i, i + 25) });
  return ids.length;
}

// Queue consumer side.
export async function sendBroadcastBatch(env: Env, broadcastId: number, contactIds: string[]): Promise<string[]> {
  const b = await env.DB.prepare("SELECT status, message, account_id FROM broadcasts WHERE id = ?1").bind(broadcastId).first<{ status: string; message: string; account_id: string | null }>();
  if (!b || b.status !== "sending") return [];
  const acct = await activeAccount(env, b.account_id);
  const fail = (n: number) => env.DB.prepare("UPDATE broadcasts SET failed = failed + ?2 WHERE id = ?1").bind(broadcastId, n).run();
  const finish = () => env.DB.prepare("UPDATE broadcasts SET status = 'sent' WHERE id = ?1 AND status = 'sending' AND sent + failed >= total").bind(broadcastId).run();
  if (!acct) {
    // The account was disconnected meanwhile: count these as failed so the broadcast can finish.
    await fail(contactIds.length);
    await finish();
    return [];
  }
  const msg = parseJSON<MessageData>(b.message, { bubbles: [] });
  const leftover: string[] = [];
  for (let i = 0; i < contactIds.length; i++) {
    const contact = await loadContact(env, contactIds[i]);
    if (!contact) {
      await fail(1);
      continue;
    }
    try {
      await sendBubbles(env, acct, contact, { ...msg, typing: false }, { source: "broadcast", broadcastId, nodeId: "b" });
      await env.DB.prepare("UPDATE broadcasts SET sent = sent + 1 WHERE id = ?1").bind(broadcastId).run();
    } catch (e) {
      if (e instanceof RateLimited) {
        leftover.push(...contactIds.slice(i));
        break;
      }
      await fail(1);
    }
  }
  await finish();
  return leftover;
}
