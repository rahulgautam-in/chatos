import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { requireRole, ip } from "../auth";
import { audit, delSetting, now, setSecretSetting, setSetting } from "../db";
import { AI_MODELS, aiSettings, aiStatus, classify, writeCopy } from "../ai";
import Anthropic from "@anthropic-ai/sdk";

export const aiRoutes = new Hono<AppEnv>();

aiRoutes.get("/", async (c) => {
  const brand = c.get("brand") ?? "";
  const [full, status, kb, recent] = await Promise.all([
    aiSettings(c.env, brand),
    aiStatus(c.env),
    c.env.DB.prepare("SELECT id, title, content, enabled, updated_at, account_id FROM knowledge WHERE account_id IS NULL OR account_id = ?1 ORDER BY id").bind(brand).all(),
    c.env.DB.prepare("SELECT m.contact_id, m.text, m.created_at, c.username FROM messages m JOIN contacts c ON c.id = m.contact_id WHERE m.source = 'ai' AND c.account_id = ?1 ORDER BY m.created_at DESC LIMIT 15").bind(brand).all(),
  ]);
  const handoffs = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM contact_tags ct JOIN tags t ON t.id = ct.tag_id JOIN contacts c ON c.id = ct.contact_id WHERE t.name = 'needs-human' AND c.account_id = ?1",
  )
    .bind(brand)
    .first<{ n: number }>();
  const { brandPersona, brandEnabled, ...settings } = full;
  const shared = await aiSettings(c.env);
  // The page edits this brand's switch and voice; everything else is shared by all brands.
  return c.json({ settings: { ...settings, persona: brandPersona ?? shared.persona, enabled: brandEnabled ?? shared.enabled }, status, knowledge: kb.results, recent: recent.results, handoffs: handoffs?.n ?? 0, models: AI_MODELS });
});

aiRoutes.put("/settings", requireRole("admin"), async (c) => {
  const body = z
    .object({
      enabled: z.boolean(),
      model: z.enum(AI_MODELS),
      persona: z.string().max(8000),
      rules: z.string().max(8000),
      handoffText: z.string().max(500),
      allowedTags: z.array(z.string().trim().min(1).max(40)).max(30),
      disclose: z.boolean(),
      maxRepliesPerDay: z.number().int().min(1).max(200),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid input" }, 400);
  const d = body.data;
  const brand = c.get("brand");
  await Promise.all([
    setSetting(c.env, brand ? `ai_enabled@${brand}` : "ai_enabled", String(d.enabled)),
    setSetting(c.env, "ai_model", d.model),
    setSetting(c.env, brand ? `ai_persona@${brand}` : "ai_persona", d.persona),
    setSetting(c.env, "ai_rules", d.rules),
    setSetting(c.env, "ai_handoff", d.handoffText),
    setSetting(c.env, "ai_tags", JSON.stringify(d.allowedTags)),
    setSetting(c.env, "ai_disclose", String(d.disclose)),
    setSetting(c.env, "ai_max_day", String(d.maxRepliesPerDay)),
  ]);
  await audit(c.env, c.get("user").id, "ai.settings_saved", d.enabled ? "enabled" : "disabled", ip(c));
  return c.json({ ok: true });
});

// One brand's switch and voice. Settings shared by every brand stay with admins above.
aiRoutes.patch("/brand", requireRole("manager"), async (c) => {
  const body = z.object({ enabled: z.boolean().optional(), persona: z.string().max(8000).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid input" }, 400);
  const brand = c.get("brand");
  if (!brand) return c.json({ error: "Connect an Instagram account first" }, 400);
  if (body.data.enabled !== undefined) await setSetting(c.env, `ai_enabled@${brand}`, String(body.data.enabled));
  if (body.data.persona !== undefined) await setSetting(c.env, `ai_persona@${brand}`, body.data.persona);
  await audit(c.env, c.get("user").id, "ai.brand_saved", Object.keys(body.data).join(", "), ip(c));
  return c.json({ ok: true });
});

aiRoutes.post("/key", requireRole("owner"), async (c) => {
  const key = String((await c.req.json().catch(() => ({})))?.key ?? "").trim();
  if (!key) {
    await delSetting(c.env, "anthropic_api_key");
    await audit(c.env, c.get("user").id, "ai.key_removed", null, ip(c));
    return c.json({ ok: true });
  }
  if (!/^sk-ant-[A-Za-z0-9_-]{20,200}$/.test(key)) return c.json({ error: "That doesn't look like an Anthropic API key (sk-ant-…)" }, 400);
  try {
    await new Anthropic({ apiKey: key, maxRetries: 0, timeout: 15_000 }).models.list({ limit: 1 });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return c.json({ error: "Anthropic rejected this key" }, 400);
  }
  await setSecretSetting(c.env, "anthropic_api_key", key);
  await audit(c.env, c.get("user").id, "ai.key_saved", null, ip(c));
  return c.json({ ok: true });
});

const kbSchema = z.object({ title: z.string().trim().min(1).max(120), content: z.string().trim().min(1).max(20_000), enabled: z.boolean().optional(), shared: z.boolean().optional() });

aiRoutes.post("/knowledge", requireRole("manager"), async (c) => {
  const body = kbSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message }, 400);
  const r = await c.env.DB.prepare("INSERT INTO knowledge (title, content, enabled, updated_at, account_id) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id").bind(body.data.title, body.data.content, body.data.enabled === false ? 0 : 1, now(), body.data.shared ? null : c.get("brand")).first<{ id: number }>();
  return c.json({ id: r?.id });
});
aiRoutes.put("/knowledge/:id", requireRole("manager"), async (c) => {
  const body = kbSchema.partial().safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message }, 400);
  const d = body.data;
  const r = await c.env.DB.prepare(
    "UPDATE knowledge SET title = COALESCE(?2, title), content = COALESCE(?3, content), enabled = COALESCE(?4, enabled), updated_at = ?5, account_id = CASE WHEN ?6 IS NULL THEN account_id WHEN ?6 = 1 THEN NULL ELSE ?7 END WHERE id = ?1 AND (account_id IS NULL OR account_id = ?7)",
  )
    .bind(Number(c.req.param("id")), d.title ?? null, d.content ?? null, d.enabled === undefined ? null : d.enabled ? 1 : 0, now(), d.shared === undefined ? null : d.shared ? 1 : 0, c.get("brand") ?? "")
    .run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404);
});
aiRoutes.delete("/knowledge/:id", requireRole("manager"), async (c) => {
  const r = await c.env.DB.prepare("DELETE FROM knowledge WHERE id = ?1 AND (account_id IS NULL OR account_id = ?2)").bind(Number(c.req.param("id")), c.get("brand") ?? "").run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404);
});

// Playground: talk to the assistant without Instagram. Uses a throwaway contact that never leaves the DB.
aiRoutes.post("/playground", requireRole("manager"), async (c) => {
  const body = z.object({ history: z.array(z.object({ role: z.enum(["them", "us"]), text: z.string().max(2000) })).min(1).max(30) }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Invalid input" }, 400);
  const id = `playground-${c.get("user").id}`;
  const db = c.env.DB;
  await db.batch([
    db.prepare("DELETE FROM messages WHERE contact_id = ?1").bind(id),
    db.prepare("INSERT INTO contacts (id, account_id, username, name, source, first_seen_at, status) VALUES (?1, 'playground', 'playground_tester', 'Test User', 'dm', ?2, 'blocked') ON CONFLICT(id) DO NOTHING").bind(id, now()),
    ...body.data.history.map((m, i) =>
      db.prepare("INSERT INTO messages (contact_id, direction, text, source, created_at) VALUES (?1, ?2, ?3, 'user', ?4)").bind(id, m.role === "them" ? "in" : "out", m.text, now() - (body.data.history.length - i) * 1000),
    ),
  ]);
  const { agentReply } = await import("../ai");
  const r = await agentReply(c.env, id, undefined, c.get("brand"));
  await db.prepare("DELETE FROM messages WHERE contact_id = ?1").bind(id).run();
  if (!r) return c.json({ error: "The AI didn't answer. Check the API key on this page." }, 502);
  return c.json({ reply: r });
});

aiRoutes.post("/write", requireRole("manager"), async (c) => {
  const body = z.object({ brief: z.string().trim().min(3).max(2000), tone: z.string().max(100).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Describe what the message should say" }, 400);
  return c.json({ options: await writeCopy(c.env, body.data.brief, body.data.tone ?? "friendly", c.get("brand")) });
});

aiRoutes.post("/classify-test", requireRole("manager"), async (c) => {
  const body = z.object({ text: z.string().max(2000), intent: z.string().max(500) }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Invalid input" }, 400);
  const r = await classify(c.env, body.data.text, [{ id: "match", label: body.data.intent }], null);
  return c.json({ match: r === "match" });
});
