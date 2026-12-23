import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { requireRole } from "../auth";
import { accountForContact, now, DAY } from "../db";
import { loadContact } from "../engine";
import { OutsideWindow, sendBubbles } from "../send";
import { suggestReply } from "../ai";
import { GraphError, senderAction } from "../meta";

export const inboxRoutes = new Hono<AppEnv>();

inboxRoutes.get("/conversations", async (c) => {
  const q = (c.req.query("q") ?? "").trim().slice(0, 60);
  const filter = c.req.query("filter") ?? "all"; // all | unread | open | done | mine | needs_human | paused
  const before = Number(c.req.query("before") ?? 0) || Number.MAX_SAFE_INTEGER;
  const where: string[] = ["c.last_interaction_at IS NOT NULL", "c.last_interaction_at < ?1", "c.message_count > 0", "c.account_id = ?2"];
  const binds: unknown[] = [before, c.get("brand") ?? ""];
  if (q) {
    binds.push(`%${q.replace(/[%_]/g, "")}%`);
    where.push(`(c.username LIKE ?${binds.length} OR c.name LIKE ?${binds.length} OR c.last_message_preview LIKE ?${binds.length})`);
  }
  if (filter === "unread") where.push("c.unread > 0");
  if (filter === "open") where.push("c.conversation_status = 'open'");
  if (filter === "done") where.push("c.conversation_status = 'done'");
  if (filter === "paused") where.push(`c.automation_paused_until > ${now()}`);
  if (filter === "mine") {
    binds.push(c.get("user").id);
    where.push(`c.assigned_to = ?${binds.length}`);
  }
  if (filter === "needs_human") where.push("EXISTS (SELECT 1 FROM contact_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.contact_id = c.id AND t.name = 'needs-human')");
  const r = await c.env.DB.prepare(
    `SELECT c.id, c.username, c.name, c.picture, c.last_message_preview, c.last_interaction_at, c.last_inbound_at, c.unread, c.conversation_status, c.automation_paused_until, c.assigned_to, c.follows_me
     FROM contacts c WHERE ${where.join(" AND ")} ORDER BY c.last_interaction_at DESC LIMIT 40`,
  )
    .bind(...binds)
    .all();
  return c.json({ conversations: r.results, now: now() });
});

inboxRoutes.get("/conversations/:id", async (c) => {
  const id = c.req.param("id");
  const contact = await c.env.DB.prepare("SELECT * FROM contacts WHERE id = ?1").bind(id).first();
  if (!contact) return c.json({ error: "Not found" }, 404);
  const msgs = await c.env.DB.prepare(
    "SELECT m.id, m.mid, m.direction, m.text, m.attachments, m.source, m.status, m.error, m.read_at, m.reaction, m.created_at, m.automation_id, a.name AS automation_name, u.name AS sent_by_name FROM messages m LEFT JOIN automations a ON a.id = m.automation_id LEFT JOIN users u ON u.id = m.sent_by WHERE m.contact_id = ?1 ORDER BY m.created_at DESC LIMIT 200",
  )
    .bind(id)
    .all();
  const [tags, fields, runs] = await Promise.all([
    c.env.DB.prepare("SELECT t.id, t.name, t.color FROM contact_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.contact_id = ?1").bind(id).all(),
    c.env.DB.prepare("SELECT f.key, f.name, cf.value FROM contact_fields cf JOIN custom_fields f ON f.id = cf.field_id WHERE cf.contact_id = ?1").bind(id).all(),
    c.env.DB.prepare("SELECT r.id, r.status, r.wait_kind, r.created_at, a.name FROM automation_runs r JOIN automations a ON a.id = r.automation_id WHERE r.contact_id = ?1 ORDER BY r.created_at DESC LIMIT 10").bind(id).all(),
  ]);
  // Reading doesn't mark the chat read: the list prefetches threads on hover. The open thread marks
  // itself read with PATCH { unread: false }.
  return c.json({ contact, messages: msgs.results.reverse(), tags: tags.results, fields: fields.results, runs: runs.results, now: now() });
});

inboxRoutes.post("/conversations/:id/send", requireRole("agent"), async (c) => {
  const id = c.req.param("id");
  const body = z
    .object({ text: z.string().trim().min(1).max(1000).optional(), imageUrl: z.string().url().startsWith("https://").max(1000).optional(), humanAgent: z.boolean().optional() })
    .refine((b) => b.text || b.imageUrl, "Write a message")
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message }, 400);
  const acct = await accountForContact(c.env, id);
  if (!acct) return c.json({ error: "This brand's Instagram account isn't connected" }, 400);
  const contact = await loadContact(c.env, id);
  if (!contact) return c.json({ error: "Not found" }, 404);
  const bubbles = [
    ...(body.data.imageUrl ? [{ id: "img", type: "image" as const, url: body.data.imageUrl }] : []),
    ...(body.data.text ? [{ id: "txt", type: "text" as const, text: body.data.text }] : []),
  ];
  try {
    await sendBubbles(c.env, acct, contact, { bubbles, typing: false }, { source: "manual", userId: c.get("user").id, humanAgent: body.data.humanAgent });
  } catch (e) {
    if (e instanceof OutsideWindow) return c.json({ error: "It's been more than 24 hours since their last message. Instagram only allows replies inside the window (up to 7 days with Human Agent)." }, 409);
    if (e instanceof GraphError) return c.json({ error: `Instagram: ${e.message}` }, 502);
    throw e;
  }
  // Replying by hand pauses automations and AI for this person (live chat takeover).
  const hours = Number((await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'pause_on_manual_hours'").first<{ value: string }>())?.value ?? 6);
  if (hours > 0) await c.env.DB.prepare("UPDATE contacts SET automation_paused_until = MAX(COALESCE(automation_paused_until, 0), ?2) WHERE id = ?1").bind(id, now() + hours * 3_600_000).run();
  return c.json({ ok: true });
});

inboxRoutes.post("/conversations/:id/seen", requireRole("agent"), async (c) => {
  const acct = await accountForContact(c.env, c.req.param("id"));
  if (acct) await senderAction(c.env, acct.conn, c.req.param("id"), "mark_seen");
  return c.json({ ok: true });
});

inboxRoutes.patch("/conversations/:id", requireRole("agent"), async (c) => {
  const id = c.req.param("id");
  const body = z
    .object({
      status: z.enum(["open", "done"]).optional(),
      pauseHours: z.number().min(0).max(24 * 30).optional(), // 0 = resume automations
      assignedTo: z.number().int().nullable().optional(),
      aiEnabled: z.boolean().optional(),
      unread: z.boolean().optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Invalid input" }, 400);
  const d = body.data;
  const st: D1PreparedStatement[] = [];
  if (d.status) st.push(c.env.DB.prepare("UPDATE contacts SET conversation_status = ?2 WHERE id = ?1").bind(id, d.status));
  if (d.pauseHours !== undefined) st.push(c.env.DB.prepare("UPDATE contacts SET automation_paused_until = ?2 WHERE id = ?1").bind(id, d.pauseHours ? now() + d.pauseHours * 3_600_000 : null));
  if (d.assignedTo !== undefined) st.push(c.env.DB.prepare("UPDATE contacts SET assigned_to = ?2 WHERE id = ?1").bind(id, d.assignedTo));
  if (d.aiEnabled !== undefined) st.push(c.env.DB.prepare("UPDATE contacts SET ai_enabled = ?2 WHERE id = ?1").bind(id, d.aiEnabled ? 1 : 0));
  if (d.unread !== undefined) st.push(c.env.DB.prepare("UPDATE contacts SET unread = ?2 WHERE id = ?1").bind(id, d.unread ? 1 : 0));
  if (st.length) await c.env.DB.batch(st);
  return c.json({ ok: true });
});

inboxRoutes.post("/conversations/:id/suggest", requireRole("agent"), async (c) => {
  const s = await suggestReply(c.env, c.req.param("id"));
  return c.json({ suggestions: s });
});

inboxRoutes.get("/unread", async (c) => {
  const brand = c.get("brand") ?? "";
  // Unread chats per brand, so the brand switcher can show which account needs attention.
  const [per, w, cm] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT account_id AS id, COUNT(*) AS n FROM contacts WHERE unread > 0 GROUP BY account_id"),
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM contacts WHERE last_inbound_at > ?1 AND account_id = ?2").bind(now() - DAY, brand),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM comments cm WHERE cm.read_at IS NULL AND ${COMMENT_IN_BRAND}`).bind(brand),
  ]);
  const byBrand = Object.fromEntries((per.results as { id: string; n: number }[]).map((r) => [r.id, r.n]));
  return c.json({ unread: byBrand[brand] ?? 0, comments: (cm.results[0] as { n: number } | undefined)?.n ?? 0, byBrand, openWindow: (w.results[0] as { n: number } | undefined)?.n ?? 0 });
});

// Mark every chat of this brand read (the "Mark all read" button in Live Chat).
inboxRoutes.post("/read-all", requireRole("agent"), async (c) => {
  const r = await c.env.DB.prepare("UPDATE contacts SET unread = 0 WHERE account_id = ?1 AND unread > 0").bind(c.get("brand") ?? "").run();
  return c.json({ ok: true, changed: r.meta.changes });
});

// ---- Comments: Instagram comments on this brand's posts, read / unread like email ------------------
// A comment belongs to the brand whose post it is on, or (for posts not cached yet) whose contact wrote it.
const COMMENT_IN_BRAND = "(cm.media_id IN (SELECT id FROM media_cache WHERE account_id = ?1) OR cm.contact_id IN (SELECT id FROM contacts WHERE account_id = ?1))";

inboxRoutes.get("/comments", async (c) => {
  const filter = c.req.query("filter") === "unread" ? "unread" : "all";
  const q = (c.req.query("q") ?? "").trim().slice(0, 60);
  const before = Number(c.req.query("before") ?? 0) || Number.MAX_SAFE_INTEGER;
  const binds: unknown[] = [c.get("brand") ?? "", before];
  const where = [COMMENT_IN_BRAND, "cm.created_at < ?2"];
  if (filter === "unread") where.push("cm.read_at IS NULL");
  if (q) {
    binds.push(`%${q.replace(/[%_]/g, "")}%`);
    where.push(`(cm.text LIKE ?3 OR cm.username LIKE ?3 OR ct.username LIKE ?3)`);
  }
  const r = await c.env.DB.prepare(
    `SELECT cm.id, cm.text, cm.created_at, cm.read_at, cm.parent_id, cm.replied, cm.dm_sent, cm.media_id, cm.contact_id,
       COALESCE(ct.username, cm.username) AS username, ct.name, ct.picture, ct.message_count,
       m.thumbnail_url, m.media_url, m.media_type, m.permalink, m.caption, a.name AS automation_name
     FROM comments cm
     LEFT JOIN contacts ct ON ct.id = cm.contact_id
     LEFT JOIN media_cache m ON m.id = cm.media_id
     LEFT JOIN automations a ON a.id = cm.automation_id
     WHERE ${where.join(" AND ")} ORDER BY cm.created_at DESC LIMIT 60`,
  )
    .bind(...binds)
    .all();
  return c.json({ comments: r.results, now: now() });
});

// Mark comments read or unread. No ids = every comment of this brand.
inboxRoutes.post("/comments/read", requireRole("agent"), async (c) => {
  const body = z
    .object({ ids: z.array(z.string().regex(/^[\w-]{1,80}$/)).max(100).optional(), read: z.boolean().default(true) })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Invalid input" }, 400);
  const { ids, read } = body.data;
  const brand = c.get("brand") ?? "";
  const value = read ? now() : null;
  let r: D1Result;
  if (ids?.length) {
    const marks = ids.map((_, i) => `?${i + 3}`).join(",");
    r = await c.env.DB.prepare(`UPDATE comments AS cm SET read_at = ?2 WHERE cm.id IN (${marks}) AND ${COMMENT_IN_BRAND}`)
      .bind(brand, value, ...ids)
      .run();
  } else {
    r = await c.env.DB.prepare(`UPDATE comments AS cm SET read_at = ?2 WHERE cm.read_at IS ${read ? "NULL" : "NOT NULL"} AND ${COMMENT_IN_BRAND}`)
      .bind(brand, value)
      .run();
  }
  return c.json({ ok: true, changed: r.meta.changes });
});
