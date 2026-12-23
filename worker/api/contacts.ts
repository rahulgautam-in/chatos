import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { requireRole, ip } from "../auth";
import { addTag, audit, now, removeTag, setField, DAY } from "../db";

export const contactRoutes = new Hono<AppEnv>();

// Contacts are listed per brand (the brand the dashboard is looking at).
function filters(q: Record<string, string | undefined>, brand: string | null) {
  const where: string[] = ["c.account_id = ?1"];
  const binds: unknown[] = [brand ?? ""];
  const add = (sql: string, v: unknown) => {
    binds.push(v);
    where.push(sql.replaceAll("?", `?${binds.length}`));
  };
  const search = (q.q ?? "").trim().slice(0, 60).replace(/[%_]/g, "");
  if (search) add("(c.username LIKE ? OR c.name LIKE ? OR c.email LIKE ? OR c.phone LIKE ?)", `%${search}%`);
  if (q.tag) add("EXISTS (SELECT 1 FROM contact_tags ct WHERE ct.contact_id = c.id AND ct.tag_id = ?)", Number(q.tag));
  if (q.status) add("c.status = ?", q.status);
  if (q.source) add("c.source = ?", q.source);
  if (q.follows === "1") where.push("c.follows_me = 1");
  if (q.follows === "0") where.push("(c.follows_me = 0 OR c.follows_me IS NULL)");
  if (q.window === "1") add("c.last_inbound_at > ?", now() - DAY);
  if (q.hasEmail === "1") where.push("c.email IS NOT NULL AND c.email != ''");
  return { where: where.join(" AND "), binds };
}

const SORTS: Record<string, string> = { recent: "c.last_interaction_at DESC", new: "c.first_seen_at DESC", name: "c.username COLLATE NOCASE ASC", messages: "c.message_count DESC" };

contactRoutes.get("/", async (c) => {
  const q = c.req.query();
  const page = Math.max(0, Number(q.page ?? 0) || 0);
  const { where, binds } = filters(q, c.get("brand"));
  const order = SORTS[q.sort ?? "recent"] ?? SORTS.recent;
  const [rows, total] = await Promise.all([
    c.env.DB.prepare(
      `SELECT c.id, c.username, c.name, c.picture, c.status, c.source, c.follows_me, c.follower_count, c.email, c.phone, c.first_seen_at, c.last_interaction_at, c.last_inbound_at, c.message_count,
        (SELECT GROUP_CONCAT(t.name, '||') FROM contact_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.contact_id = c.id) AS tags
       FROM contacts c WHERE ${where} ORDER BY ${order} LIMIT 50 OFFSET ${page * 50}`,
    )
      .bind(...binds)
      .all<{ tags: string | null }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM contacts c WHERE ${where}`).bind(...binds).first<{ n: number }>(),
  ]);
  return c.json({ contacts: rows.results.map((r) => ({ ...r, tags: r.tags ? r.tags.split("||") : [] })), total: total?.n ?? 0, page });
});

contactRoutes.get("/export", requireRole("manager"), async (c) => {
  const { where, binds } = filters(c.req.query(), c.get("brand"));
  const rows = await c.env.DB.prepare(
    `SELECT c.id, c.username, c.name, c.email, c.phone, c.status, c.source, c.follows_me, c.first_seen_at, c.last_interaction_at, c.message_count,
      (SELECT GROUP_CONCAT(t.name, ';') FROM contact_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.contact_id = c.id) AS tags
     FROM contacts c WHERE ${where} ORDER BY c.first_seen_at DESC LIMIT 50000`,
  )
    .bind(...binds)
    .all<Record<string, unknown>>();
  // Neutralise spreadsheet formulas (CSV injection) and quote every cell.
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const cols = ["id", "username", "name", "email", "phone", "status", "source", "follows_me", "first_seen_at", "last_interaction_at", "message_count", "tags"];
  const csv = [cols.join(","), ...rows.results.map((r) => cols.map((k) => cell(k.endsWith("_at") && r[k] ? new Date(Number(r[k])).toISOString() : r[k])).join(","))].join("\n");
  await audit(c.env, c.get("user").id, "contacts.exported", `${rows.results.length} rows`, ip(c));
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="chatos-contacts-${new Date().toISOString().slice(0, 10)}.csv"` } });
});

contactRoutes.get("/:id", async (c) => {
  const id = c.req.param("id");
  const contact = await c.env.DB.prepare("SELECT * FROM contacts WHERE id = ?1").bind(id).first();
  if (!contact) return c.json({ error: "Not found" }, 404);
  const [tags, fields, runs, comments, clicks] = await Promise.all([
    c.env.DB.prepare("SELECT t.id, t.name, t.color FROM contact_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.contact_id = ?1").bind(id).all(),
    c.env.DB.prepare("SELECT f.id, f.key, f.name, f.type, cf.value FROM custom_fields f LEFT JOIN contact_fields cf ON cf.field_id = f.id AND cf.contact_id = ?1 ORDER BY f.name").bind(id).all(),
    c.env.DB.prepare("SELECT r.id, r.status, r.created_at, r.error, a.id AS automation_id, a.name FROM automation_runs r JOIN automations a ON a.id = r.automation_id WHERE r.contact_id = ?1 ORDER BY r.created_at DESC LIMIT 20").bind(id).all(),
    c.env.DB.prepare("SELECT id, media_id, text, created_at FROM comments WHERE contact_id = ?1 ORDER BY created_at DESC LIMIT 10").bind(id).all(),
    c.env.DB.prepare("SELECT l.url, k.at FROM link_clicks k JOIN links l ON l.code = k.code WHERE k.contact_id = ?1 ORDER BY k.at DESC LIMIT 10").bind(id).all(),
  ]);
  return c.json({ contact, tags: tags.results, fields: fields.results, runs: runs.results, comments: comments.results, clicks: clicks.results });
});

contactRoutes.patch("/:id", requireRole("agent"), async (c) => {
  const id = c.req.param("id");
  const body = z
    .object({
      email: z.string().trim().max(200).optional(),
      phone: z.string().trim().max(40).optional(),
      notes: z.string().max(5000).optional(),
      status: z.enum(["subscribed", "unsubscribed", "blocked"]).optional(),
      aiEnabled: z.boolean().optional(),
      aiSummary: z.string().max(2000).optional(),
      fields: z.record(z.string(), z.string().max(2000)).optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Invalid input" }, 400);
  const d = body.data;
  const st: D1PreparedStatement[] = [];
  if (d.email !== undefined) st.push(c.env.DB.prepare("UPDATE contacts SET email = ?2 WHERE id = ?1").bind(id, d.email || null));
  if (d.phone !== undefined) st.push(c.env.DB.prepare("UPDATE contacts SET phone = ?2 WHERE id = ?1").bind(id, d.phone || null));
  if (d.notes !== undefined) st.push(c.env.DB.prepare("UPDATE contacts SET notes = ?2 WHERE id = ?1").bind(id, d.notes));
  if (d.status) st.push(c.env.DB.prepare("UPDATE contacts SET status = ?2 WHERE id = ?1").bind(id, d.status));
  if (d.aiEnabled !== undefined) st.push(c.env.DB.prepare("UPDATE contacts SET ai_enabled = ?2 WHERE id = ?1").bind(id, d.aiEnabled ? 1 : 0));
  if (d.aiSummary !== undefined) st.push(c.env.DB.prepare("UPDATE contacts SET ai_summary = ?2 WHERE id = ?1").bind(id, d.aiSummary));
  if (st.length) await c.env.DB.batch(st);
  for (const [k, v] of Object.entries(d.fields ?? {})) await setField(c.env, id, k, v);
  return c.json({ ok: true });
});

contactRoutes.post("/:id/tags", requireRole("agent"), async (c) => {
  const body = z.object({ add: z.array(z.string().max(60)).max(20).optional(), remove: z.array(z.string().max(60)).max(20).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Invalid input" }, 400);
  for (const t of body.data.add ?? []) await addTag(c.env, c.req.param("id"), t);
  for (const t of body.data.remove ?? []) await removeTag(c.env, c.req.param("id"), t);
  return c.json({ ok: true });
});

contactRoutes.post("/bulk", requireRole("manager"), async (c) => {
  const body = z
    .object({ ids: z.array(z.string().max(40)).min(1).max(500), addTag: z.string().max(60).optional(), removeTag: z.string().max(60).optional(), status: z.enum(["subscribed", "unsubscribed"]).optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Invalid input" }, 400);
  for (const id of body.data.ids) {
    if (body.data.addTag) await addTag(c.env, id, body.data.addTag);
    if (body.data.removeTag) await removeTag(c.env, id, body.data.removeTag);
    if (body.data.status) await c.env.DB.prepare("UPDATE contacts SET status = ?2 WHERE id = ?1").bind(id, body.data.status).run();
  }
  return c.json({ ok: true, count: body.data.ids.length });
});

// Permanently erase a person and everything about them (privacy requests).
contactRoutes.delete("/:id", requireRole("admin"), async (c) => {
  const id = c.req.param("id");
  await eraseContact(c.env.DB, id);
  await audit(c.env, c.get("user").id, "contact.erased", id, ip(c));
  return c.json({ ok: true });
});

export async function eraseContact(db: D1Database, id: string) {
  await db.batch([
    db.prepare("DELETE FROM messages WHERE contact_id = ?1").bind(id),
    db.prepare("DELETE FROM comments WHERE contact_id = ?1").bind(id),
    db.prepare("DELETE FROM automation_runs WHERE contact_id = ?1").bind(id),
    db.prepare("DELETE FROM events WHERE contact_id = ?1").bind(id),
    db.prepare("DELETE FROM link_clicks WHERE contact_id = ?1").bind(id),
    db.prepare("DELETE FROM links WHERE contact_id = ?1").bind(id),
    db.prepare("DELETE FROM contact_tags WHERE contact_id = ?1").bind(id),
    db.prepare("DELETE FROM contact_fields WHERE contact_id = ?1").bind(id),
    db.prepare("DELETE FROM notifications WHERE contact_id = ?1").bind(id),
    db.prepare("DELETE FROM contacts WHERE id = ?1").bind(id),
  ]);
}
