import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { requireRole, ip } from "../auth";
import { audit, now, parseJSON } from "../db";
import { type Flow, type TriggerConfig, emptyFlow, validateFlow } from "../../shared/flow";
import { TEMPLATES } from "../templates";

export const automationRoutes = new Hono<AppEnv>();

const TRIGGERS = ["comment", "live_comment", "dm_keyword", "story_reply", "story_mention", "welcome", "default", "ref_url", "ice_breaker", "none"] as const;

automationRoutes.get("/", async (c) => {
  const from = now() - 30 * 86_400_000;
  const r = await c.env.DB.prepare(
    `SELECT a.id, a.name, a.status, a.trigger_type, a.trigger_config, a.folder_id, a.updated_at, a.published_at, a.priority,
      (SELECT COUNT(*) FROM events e WHERE e.automation_id = a.id AND e.type = 'triggered') AS runs,
      (SELECT COUNT(*) FROM events e WHERE e.automation_id = a.id AND e.type = 'triggered' AND e.at >= ?1) AS runs30,
      (SELECT COUNT(*) FROM events e WHERE e.automation_id = a.id AND e.type = 'sent') AS sent,
      (SELECT COUNT(*) FROM link_clicks l WHERE l.automation_id = a.id) AS clicks
     FROM automations a WHERE a.status != 'trash' AND (a.account_id = ?2 OR a.account_id IS NULL) ORDER BY a.updated_at DESC`,
  )
    .bind(from, c.get("brand") ?? "")
    .all<{ trigger_config: string }>();
  const automations = r.results.map((a) => ({ ...a, trigger_config: parseJSON<TriggerConfig>(a.trigger_config, {}) }));
  // Thumbnails for the posts and reels the automations are bound to (from the media cache).
  const ids = [...new Set(automations.flatMap((a) => a.trigger_config.mediaIds ?? []))].slice(0, 90);
  const [folders, media] = await Promise.all([
    c.env.DB.prepare("SELECT id, name FROM folders ORDER BY name").all(),
    ids.length
      ? c.env.DB.prepare(`SELECT id, caption, media_type, product_type, thumbnail_url, media_url, permalink, posted_at FROM media_cache WHERE id IN (${ids.map((_, i) => `?${i + 1}`).join(",")})`).bind(...ids).all()
      : Promise.resolve({ results: [] }),
  ]);
  return c.json({ automations, folders: folders.results, media: media.results });
});

automationRoutes.get("/templates", (c) => c.json({ templates: TEMPLATES.map(({ id, name, description, trigger_type, category }) => ({ id, name, description, trigger_type, category })) }));

// Everything about one automation stays inside the brand it belongs to.
automationRoutes.use("/:id{[0-9]+}/*", async (c, next) => {
  const a = await c.env.DB.prepare("SELECT account_id FROM automations WHERE id = ?1").bind(Number(c.req.param("id"))).first<{ account_id: string | null }>();
  if (!a || (a.account_id && a.account_id !== c.get("brand"))) return c.json({ error: "Not found" }, 404);
  await next();
});

automationRoutes.post("/", requireRole("manager"), async (c) => {
  const body = z
    .object({ name: z.string().trim().min(1).max(100).optional(), trigger_type: z.enum(TRIGGERS).optional(), template: z.string().max(60).optional(), mediaIds: z.array(z.string().regex(/^\d{1,40}$/)).max(50).optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Invalid input" }, 400);
  const tpl = TEMPLATES.find((t) => t.id === body.data.template);
  const trigger = tpl?.trigger_type ?? body.data.trigger_type ?? "dm_keyword";
  const flow = tpl?.flow ?? emptyFlow();
  let cfg: TriggerConfig = tpl?.trigger_config ?? defaultConfig(trigger);
  // Started from a specific post or reel: bind the comment trigger to it right away.
  if (body.data.mediaIds?.length && (trigger === "comment" || trigger === "live_comment")) cfg = { ...cfg, postScope: "specific", mediaIds: body.data.mediaIds };
  const t = now();
  const r = await c.env.DB.prepare(
    "INSERT INTO automations (name, status, trigger_type, trigger_config, flow, run_once, created_by, created_at, updated_at, test_code, account_id) VALUES (?1, 'draft', ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?8, ?9) RETURNING id",
  )
    .bind(body.data.name ?? tpl?.name ?? "Untitled automation", trigger, JSON.stringify(cfg), JSON.stringify(flow), trigger === "comment" || trigger === "live_comment" ? 1 : 0, c.get("user").id, t, testCode(), c.get("brand"))
    .first<{ id: number }>();
  return c.json({ id: r?.id });
});

function defaultConfig(t: string): TriggerConfig {
  if (t === "comment" || t === "live_comment") return { postScope: "any", matchMode: "contains", keywords: [], publicReplies: ["Sent you a DM 📩", "Check your DMs! 🙌", "Just sent it over ✨"], replyToComment: true };
  if (t === "dm_keyword") return { matchMode: "contains", keywords: [] };
  if (t === "story_reply") return { storyScope: "any", matchMode: "any", keywords: [] };
  if (t === "ref_url") return { ref: "" };
  return {};
}

const testCode = () => String(100 + Math.floor(Math.random() * 900));

automationRoutes.get("/:id", async (c) => {
  const a = await c.env.DB.prepare("SELECT * FROM automations WHERE id = ?1 AND status != 'trash'").bind(Number(c.req.param("id"))).first<Record<string, unknown> & { flow: string; trigger_config: string; published_flow: string | null; published_trigger_config: string | null; published_trigger_type: string | null; trigger_type: string }>();
  if (!a) return c.json({ error: "Not found" }, 404);
  return c.json({
    automation: {
      ...a,
      flow: parseJSON(a.flow, emptyFlow()),
      trigger_config: parseJSON(a.trigger_config, {}),
      published_flow: parseJSON(a.published_flow, null),
      published_trigger_config: parseJSON(a.published_trigger_config, null),
      has_unpublished: a.published_flow !== null && (a.published_flow !== a.flow || a.published_trigger_config !== a.trigger_config || (a.published_trigger_type ?? a.trigger_type) !== a.trigger_type),
    },
  });
});

const flowSchema = z.object({
  nodes: z.array(z.object({ id: z.string().max(60), type: z.string().max(30), position: z.object({ x: z.number(), y: z.number() }), data: z.record(z.string(), z.unknown()) })).max(200),
  edges: z.array(z.object({ id: z.string().max(140), source: z.string().max(60), target: z.string().max(60), sourceHandle: z.string().max(60).nullable().optional() })).max(400),
});

// Autosave of the draft.
automationRoutes.put("/:id", requireRole("manager"), async (c) => {
  const id = Number(c.req.param("id"));
  const body = z
    .object({ name: z.string().trim().min(1).max(100).optional(), trigger_type: z.enum(TRIGGERS).optional(), trigger_config: z.record(z.string(), z.unknown()).optional(), flow: flowSchema.optional(), priority: z.number().int().min(-100).max(100).optional(), folder_id: z.number().int().nullable().optional(), run_once: z.boolean().optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid input" }, 400);
  const d = body.data;
  const json = JSON.stringify(d.flow ?? {});
  if (json.length > 400_000) return c.json({ error: "This automation is too large" }, 413);
  const sets: string[] = ["updated_at = ?2"];
  const binds: unknown[] = [id, now()];
  const push = (col: string, v: unknown) => {
    binds.push(v);
    sets.push(`${col} = ?${binds.length}`);
  };
  if (d.name) push("name", d.name);
  if (d.trigger_type) push("trigger_type", d.trigger_type);
  if (d.trigger_config) push("trigger_config", JSON.stringify(d.trigger_config));
  if (d.flow) push("flow", json);
  if (d.priority !== undefined) push("priority", d.priority);
  if (d.folder_id !== undefined) push("folder_id", d.folder_id);
  if (d.run_once !== undefined) push("run_once", d.run_once ? 1 : 0);
  await c.env.DB.prepare(`UPDATE automations SET ${sets.join(", ")} WHERE id = ?1 AND status != 'trash'`).bind(...binds).run();
  return c.json({ ok: true, savedAt: now() });
});

automationRoutes.post("/:id/publish", requireRole("manager"), async (c) => {
  const id = Number(c.req.param("id"));
  const a = await c.env.DB.prepare("SELECT trigger_type, trigger_config, flow, status FROM automations WHERE id = ?1").bind(id).first<{ trigger_type: string; trigger_config: string; flow: string; status: string }>();
  if (!a || a.status === "trash") return c.json({ error: "Not found" }, 404);
  const flow = parseJSON<Flow>(a.flow, emptyFlow());
  const cfg = parseJSON<TriggerConfig>(a.trigger_config, {});
  const errs = validateFlow(flow);
  if (["comment", "live_comment", "dm_keyword"].includes(a.trigger_type) && cfg.matchMode !== "any" && cfg.matchMode !== "ai_intent" && !(cfg.keywords ?? []).some((k) => k.trim())) errs.push("Add at least one keyword (or choose \"any comment / message\").");
  if (cfg.matchMode === "ai_intent" && !cfg.intent?.trim()) errs.push("Describe the intent the AI should look for.");
  if (a.trigger_type === "comment" && cfg.postScope === "specific" && !(cfg.mediaIds ?? []).length) errs.push("Pick at least one post or reel.");
  if (a.trigger_type === "ref_url" && !/^[A-Za-z0-9_-]{2,60}$/.test(cfg.ref ?? "")) errs.push("Set a ref code (letters, numbers, - and _).");
  if (errs.length) return c.json({ error: "Fix these before publishing", problems: errs }, 422);
  if (cfg.postScope === "next" && !cfg.mediaIds?.length) cfg.nextPostAfter = now();
  const cfgJson = JSON.stringify(cfg);
  await c.env.DB.prepare("UPDATE automations SET published_flow = flow, published_trigger_config = ?2, trigger_config = ?2, published_trigger_type = trigger_type, status = 'live', published_at = ?3, updated_at = ?3 WHERE id = ?1").bind(id, cfgJson, now()).run();
  await audit(c.env, c.get("user").id, "automation.published", String(id), ip(c));
  return c.json({ ok: true });
});

automationRoutes.post("/:id/status", requireRole("manager"), async (c) => {
  const id = Number(c.req.param("id"));
  const status = String((await c.req.json().catch(() => ({})))?.status ?? "");
  if (!["live", "paused", "trash"].includes(status)) return c.json({ error: "Invalid status" }, 400);
  const a = await c.env.DB.prepare("SELECT published_flow FROM automations WHERE id = ?1").bind(id).first<{ published_flow: string | null }>();
  if (!a) return c.json({ error: "Not found" }, 404);
  if (status === "live" && !a.published_flow) return c.json({ error: "Publish it first" }, 400);
  await c.env.DB.prepare("UPDATE automations SET status = ?2, updated_at = ?3 WHERE id = ?1").bind(id, status, now()).run();
  if (status !== "live") await c.env.DB.prepare("UPDATE automation_runs SET status = 'cancelled' WHERE automation_id = ?1 AND status = 'waiting'").bind(id).run();
  await audit(c.env, c.get("user").id, `automation.${status}`, String(id), ip(c));
  return c.json({ ok: true });
});

automationRoutes.post("/:id/discard", requireRole("manager"), async (c) => {
  await c.env.DB.prepare("UPDATE automations SET flow = published_flow, trigger_config = published_trigger_config, trigger_type = COALESCE(published_trigger_type, trigger_type), updated_at = ?2 WHERE id = ?1 AND published_flow IS NOT NULL").bind(Number(c.req.param("id")), now()).run();
  return c.json({ ok: true });
});

automationRoutes.post("/:id/duplicate", requireRole("manager"), async (c) => {
  const r = await c.env.DB.prepare(
    "INSERT INTO automations (name, status, trigger_type, trigger_config, flow, run_once, folder_id, created_by, created_at, updated_at, test_code, account_id) SELECT name || ' (copy)', 'draft', trigger_type, trigger_config, flow, run_once, folder_id, ?2, ?3, ?3, ?4, account_id FROM automations WHERE id = ?1 RETURNING id",
  )
    .bind(Number(c.req.param("id")), c.get("user").id, now(), testCode())
    .first<{ id: number }>();
  return c.json({ id: r?.id });
});

automationRoutes.post("/:id/test-code", requireRole("manager"), async (c) => {
  const code = testCode();
  await c.env.DB.prepare("UPDATE automations SET test_code = ?2 WHERE id = ?1").bind(Number(c.req.param("id")), code).run();
  return c.json({ code });
});

automationRoutes.get("/:id/stats", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const [totals, nodes, buttons, clicks, people, daily] = await Promise.all([
    db
      .prepare(
        "SELECT SUM(type='triggered') AS triggered, COUNT(DISTINCT CASE WHEN type='triggered' THEN contact_id END) AS uniq, SUM(type='sent') AS sent, SUM(type='clicked') AS clicked, SUM(type='completed') AS completed, SUM(type='failed') AS failed, SUM(type='input') AS inputs FROM events WHERE automation_id = ?1",
      )
      .bind(id)
      .first(),
    db.prepare("SELECT node_id, SUM(type='sent') AS sent, SUM(type='clicked') AS clicked FROM events WHERE automation_id = ?1 GROUP BY node_id").bind(id).all(),
    db.prepare("SELECT node_id, item_id, COUNT(*) AS n FROM events WHERE automation_id = ?1 AND type IN ('clicked','branch') GROUP BY node_id, item_id").bind(id).all(),
    db.prepare("SELECT l.node_id, l.item_id, COUNT(k.id) AS n FROM links l JOIN link_clicks k ON k.code = l.code WHERE l.automation_id = ?1 GROUP BY l.node_id, l.item_id").bind(id).all(),
    db
      .prepare("SELECT e.contact_id, MAX(e.at) AS at, c.username, c.name, c.picture FROM events e LEFT JOIN contacts c ON c.id = e.contact_id WHERE e.automation_id = ?1 AND e.type = 'triggered' GROUP BY e.contact_id ORDER BY at DESC LIMIT 50")
      .bind(id)
      .all(),
    db.prepare("SELECT CAST(at / 86400000 AS INTEGER) AS d, COUNT(*) AS n FROM events WHERE automation_id = ?1 AND type = 'triggered' AND at > ?2 GROUP BY d ORDER BY d").bind(id, now() - 30 * 86_400_000).all(),
  ]);
  const read = await db.prepare("SELECT COUNT(*) AS s, SUM(read_at IS NOT NULL) AS r FROM messages WHERE automation_id = ?1 AND direction = 'out' AND status = 'sent'").bind(id).first<{ s: number; r: number }>();
  const linkClicks = await db.prepare("SELECT COUNT(*) AS n FROM link_clicks WHERE automation_id = ?1").bind(id).first<{ n: number }>();
  return c.json({ totals: { ...totals, opened: read?.r ?? 0, messages: read?.s ?? 0, linkClicks: linkClicks?.n ?? 0 }, nodes: nodes.results, buttons: buttons.results, links: clicks.results, people: people.results, daily: daily.results });
});

automationRoutes.post("/folders", requireRole("manager"), async (c) => {
  const name = String((await c.req.json().catch(() => ({})))?.name ?? "").trim().slice(0, 60);
  if (!name) return c.json({ error: "Name the folder" }, 400);
  const r = await c.env.DB.prepare("INSERT INTO folders (name, created_at) VALUES (?1, ?2) RETURNING id").bind(name, now()).first<{ id: number }>();
  return c.json({ id: r?.id });
});

automationRoutes.delete("/folders/:fid", requireRole("manager"), async (c) => {
  const fid = Number(c.req.param("fid"));
  await c.env.DB.batch([c.env.DB.prepare("UPDATE automations SET folder_id = NULL WHERE folder_id = ?1").bind(fid), c.env.DB.prepare("DELETE FROM folders WHERE id = ?1").bind(fid)]);
  return c.json({ ok: true });
});
