import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { passwordSchema, requireRole, ip } from "../auth";
import { audit, getSettings, now, setSetting } from "../db";
import { hashPassword } from "../crypto";
import { saveImage, setPicture } from "../images";

export const settingsRoutes = new Hono<AppEnv>();

const GENERAL = ["track_links", "hourly_cap", "pause_on_manual_hours", "ntfy_topic", "timezone", "business_name", "contact_email"] as const;

settingsRoutes.get("/general", async (c) => {
  const s = await getSettings(c.env, [...GENERAL]);
  return c.json({
    trackLinks: s.track_links !== "false",
    hourlyCap: Number(s.hourly_cap ?? 200),
    pauseOnManualHours: Number(s.pause_on_manual_hours ?? 6),
    ntfyTopic: ["owner", "admin"].includes(c.get("user").role) ? (s.ntfy_topic ?? "") : "",
    businessName: s.business_name ?? "",
    contactEmail: s.contact_email ?? "",
  });
});

settingsRoutes.put("/general", requireRole("admin"), async (c) => {
  const body = z
    .object({ trackLinks: z.boolean(), hourlyCap: z.number().int().min(10).max(1000), pauseOnManualHours: z.number().min(0).max(168), ntfyTopic: z.string().regex(/^([A-Za-z0-9_-]{12,64})?$/, "Topic: 12-64 letters, numbers, - or _") })
    .extend({ businessName: z.string().trim().max(100).optional(), contactEmail: z.union([z.literal(""), z.string().trim().email("Enter a valid contact email").max(200)]).optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message }, 400);
  const d = body.data;
  await Promise.all([
    setSetting(c.env, "track_links", String(d.trackLinks)),
    setSetting(c.env, "hourly_cap", String(d.hourlyCap)),
    setSetting(c.env, "pause_on_manual_hours", String(d.pauseOnManualHours)),
    setSetting(c.env, "ntfy_topic", d.ntfyTopic),
    ...(d.businessName !== undefined ? [setSetting(c.env, "business_name", d.businessName)] : []),
    ...(d.contactEmail !== undefined ? [setSetting(c.env, "contact_email", d.contactEmail)] : []),
  ]);
  await audit(c.env, c.get("user").id, "settings.general_saved", null, ip(c));
  return c.json({ ok: true });
});

// Tags ---------------------------------------------------------------------------------------------
settingsRoutes.get("/tags", async (c) => {
  const r = await c.env.DB.prepare("SELECT t.id, t.name, t.color, (SELECT COUNT(*) FROM contact_tags ct WHERE ct.tag_id = t.id) AS count FROM tags t ORDER BY t.name COLLATE NOCASE").all();
  return c.json({ tags: r.results });
});
settingsRoutes.post("/tags", requireRole("manager"), async (c) => {
  const body = z.object({ name: z.string().trim().min(1).max(60), color: z.string().regex(/^#[0-9a-f]{6}$/i).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Invalid tag" }, 400);
  await c.env.DB.prepare("INSERT INTO tags (name, color, created_at) VALUES (?1, ?2, ?3) ON CONFLICT(name) DO UPDATE SET color = excluded.color").bind(body.data.name, body.data.color ?? "#a1a1aa", now()).run();
  return c.json({ ok: true });
});
settingsRoutes.patch("/tags/:id", requireRole("manager"), async (c) => {
  const body = z.object({ name: z.string().trim().min(1).max(60).optional(), color: z.string().regex(/^#[0-9a-f]{6}$/i).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Invalid tag" }, 400);
  const id = Number(c.req.param("id"));
  if (body.data.name) await c.env.DB.prepare("UPDATE tags SET name = ?2 WHERE id = ?1").bind(id, body.data.name).run();
  if (body.data.color) await c.env.DB.prepare("UPDATE tags SET color = ?2 WHERE id = ?1").bind(id, body.data.color).run();
  return c.json({ ok: true });
});
settingsRoutes.delete("/tags/:id", requireRole("manager"), async (c) => {
  await c.env.DB.prepare("DELETE FROM tags WHERE id = ?1").bind(Number(c.req.param("id"))).run();
  return c.json({ ok: true });
});

// Custom fields ------------------------------------------------------------------------------------
settingsRoutes.get("/fields", async (c) => {
  const r = await c.env.DB.prepare("SELECT f.id, f.key, f.name, f.type, (SELECT COUNT(*) FROM contact_fields cf WHERE cf.field_id = f.id AND cf.value != '') AS filled FROM custom_fields f ORDER BY f.name").all();
  return c.json({ fields: r.results });
});
settingsRoutes.post("/fields", requireRole("manager"), async (c) => {
  const body = z
    .object({ name: z.string().trim().min(1).max(60), key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Key: lowercase letters, numbers and _"), type: z.enum(["text", "number", "email", "phone", "date", "boolean"]) })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message }, 400);
  if (["email", "phone", "name", "username", "first_name"].includes(body.data.key)) return c.json({ error: "That key is built in" }, 400);
  await c.env.DB.prepare("INSERT INTO custom_fields (key, name, type, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(key) DO UPDATE SET name = excluded.name, type = excluded.type").bind(body.data.key, body.data.name, body.data.type, now()).run();
  return c.json({ ok: true });
});
settingsRoutes.delete("/fields/:id", requireRole("admin"), async (c) => {
  await c.env.DB.prepare("DELETE FROM custom_fields WHERE id = ?1").bind(Number(c.req.param("id"))).run();
  return c.json({ ok: true });
});

// Team ---------------------------------------------------------------------------------------------
settingsRoutes.get("/team", async (c) => {
  const r = await c.env.DB.prepare("SELECT id, email, name, role, totp_enabled, disabled, must_change_password, avatar, created_at, last_login_at FROM users ORDER BY id").all();
  return c.json({ users: r.results, me: c.get("user").id });
});

settingsRoutes.post("/team", requireRole("admin"), async (c) => {
  const body = z
    .object({ email: z.string().trim().toLowerCase().email().max(200), name: z.string().trim().min(1).max(80), role: z.enum(["admin", "manager", "agent", "viewer"]), password: passwordSchema })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message }, 400);
  const me = c.get("user");
  if (body.data.role === "admin" && me.role !== "owner") return c.json({ error: "Only the owner can add admins" }, 403);
  try {
    await c.env.DB.prepare("INSERT INTO users (email, name, password_hash, role, must_change_password, created_at) VALUES (?1, ?2, ?3, ?4, 1, ?5)")
      .bind(body.data.email, body.data.name, await hashPassword(body.data.password), body.data.role, now())
      .run();
  } catch {
    return c.json({ error: "Someone with that email is already on the team" }, 409);
  }
  await audit(c.env, me.id, "team.member_added", `${body.data.email} (${body.data.role})`, ip(c));
  return c.json({ ok: true });
});

settingsRoutes.patch("/team/:id", requireRole("admin"), async (c) => {
  const id = Number(c.req.param("id"));
  const me = c.get("user");
  const body = z.object({ name: z.string().trim().min(1).max(80).optional(), role: z.enum(["admin", "manager", "agent", "viewer"]).optional(), disabled: z.boolean().optional(), password: passwordSchema.optional() }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message }, 400);
  const target = await c.env.DB.prepare("SELECT role FROM users WHERE id = ?1").bind(id).first<{ role: string }>();
  if (!target) return c.json({ error: "Not found" }, 404);
  if (target.role === "owner" || id === me.id) return c.json({ error: "You can't change the owner or yourself here" }, 403);
  if ((target.role === "admin" || body.data.role === "admin") && me.role !== "owner") return c.json({ error: "Only the owner can change admins" }, 403);
  const st: D1PreparedStatement[] = [];
  if (body.data.name) st.push(c.env.DB.prepare("UPDATE users SET name = ?2 WHERE id = ?1").bind(id, body.data.name));
  if (body.data.role) st.push(c.env.DB.prepare("UPDATE users SET role = ?2 WHERE id = ?1").bind(id, body.data.role));
  if (body.data.disabled !== undefined) st.push(c.env.DB.prepare("UPDATE users SET disabled = ?2 WHERE id = ?1").bind(id, body.data.disabled ? 1 : 0));
  if (body.data.password) st.push(c.env.DB.prepare("UPDATE users SET password_hash = ?2, must_change_password = 1 WHERE id = ?1").bind(id, await hashPassword(body.data.password)));
  if (body.data.disabled || body.data.password || body.data.role) st.push(c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?1").bind(id));
  if (st.length) await c.env.DB.batch(st);
  await audit(c.env, me.id, "team.member_updated", `${id}: ${JSON.stringify({ ...body.data, password: body.data.password ? "reset" : undefined })}`, ip(c));
  return c.json({ ok: true });
});

// Photo for a member. The owner's photo is the owner's to change (Settings, Profile).
settingsRoutes.put("/team/:id/avatar", requireRole("admin"), async (c) => {
  const id = Number(c.req.param("id"));
  const target = await c.env.DB.prepare("SELECT role FROM users WHERE id = ?1").bind(id).first<{ role: string }>();
  if (!target) return c.json({ error: "Not found" }, 404);
  if (target.role === "owner" && c.get("user").id !== id) return c.json({ error: "Only the owner can change their photo" }, 403);
  const image = (await c.req.json().catch(() => null))?.image;
  if (image === null) {
    await setPicture(c.env, "user", id, null);
    return c.json({ avatar: null });
  }
  const img = await saveImage(c.env, image);
  if ("error" in img) return c.json(img, 400);
  await setPicture(c.env, "user", id, img.id);
  return c.json({ avatar: img.id });
});

settingsRoutes.delete("/team/:id", requireRole("admin"), async (c) => {
  const id = Number(c.req.param("id"));
  const me = c.get("user");
  const target = await c.env.DB.prepare("SELECT role, email FROM users WHERE id = ?1").bind(id).first<{ role: string; email: string }>();
  if (!target || target.role === "owner" || id === me.id) return c.json({ error: "Can't remove this member" }, 403);
  if (target.role === "admin" && me.role !== "owner") return c.json({ error: "Only the owner can remove admins" }, 403);
  await setPicture(c.env, "user", id, null);
  await c.env.DB.prepare("DELETE FROM users WHERE id = ?1").bind(id).run();
  await audit(c.env, me.id, "team.member_removed", target.email, ip(c));
  return c.json({ ok: true });
});

// Security log ------------------------------------------------------------------------------------
settingsRoutes.get("/audit", requireRole("admin"), async (c) => {
  const r = await c.env.DB.prepare("SELECT a.id, a.action, a.detail, a.ip, a.at, u.name, u.email FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.at DESC LIMIT 200").all();
  return c.json({ entries: r.results });
});
