import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireRole, requireSession } from "../auth";
import { DAY, now } from "../db";

export const dashboardRoutes = new Hono<AppEnv>();

const RANGES: Record<string, number> = { "7d": 7, "30d": 30, "90d": 90 };

dashboardRoutes.get("/overview", async (c) => {
  const days = RANGES[c.req.query("range") ?? "30d"] ?? 30;
  const tz = Math.max(-840, Math.min(840, Number(c.req.query("tz") ?? 0) || 0)); // minutes offset from UTC (JS getTimezoneOffset * -1)
  const t = now();
  const from = t - days * DAY;
  const prev = from - days * DAY;
  const db = c.env.DB;
  // Everything on Home is for the brand the dashboard is looking at. The id is digits only (checked here
  // again), so it can sit inside the SQL as a literal.
  const brand = /^\d{1,40}$/.test(c.get("brand") ?? "") ? (c.get("brand") as string) : "0";
  const IN_BRAND = `contact_id IN (SELECT id FROM contacts WHERE account_id = '${brand}')`;
  const C_BRAND = `account_id = '${brand}'`;
  const A_BRAND = `(account_id = '${brand}' OR account_id IS NULL)`;

  // All of Home's queries go to D1 in ONE batch: one round trip instead of ~23 separate calls (a Worker
  // only runs 6 at a time, so separate calls queued up in waves and Home waited for each wave).
  const periodSql = (a: number, b: number) => [
    db.prepare(`SELECT SUM(direction='in') AS i, SUM(direction='out' AND status='sent') AS o FROM messages WHERE created_at >= ?1 AND created_at < ?2 AND ${IN_BRAND}`).bind(a, b),
    db.prepare(`SELECT COUNT(*) AS n FROM contacts WHERE first_seen_at >= ?1 AND first_seen_at < ?2 AND ${C_BRAND}`).bind(a, b),
    db.prepare(`SELECT COUNT(*) AS n, COUNT(DISTINCT contact_id) AS u FROM events WHERE type = 'triggered' AND at >= ?1 AND at < ?2 AND ${IN_BRAND}`).bind(a, b),
    db.prepare(`SELECT COUNT(*) AS n FROM link_clicks WHERE at >= ?1 AND at < ?2 AND ${IN_BRAND}`).bind(a, b),
    db.prepare(`SELECT COUNT(DISTINCT contact_id) AS n FROM messages WHERE direction = 'in' AND created_at >= ?1 AND created_at < ?2 AND ${IN_BRAND}`).bind(a, b),
    db
      .prepare(
        `SELECT COUNT(DISTINCT e.contact_id) AS n FROM events e WHERE e.type = 'triggered' AND e.at >= ?1 AND e.at < ?2 AND e.${IN_BRAND} AND EXISTS (SELECT 1 FROM messages m WHERE m.contact_id = e.contact_id AND m.direction = 'in' AND m.created_at > e.at + 2000)`,
      )
      .bind(a, b),
    db.prepare(`SELECT COUNT(*) AS s, SUM(read_at IS NOT NULL) AS r FROM messages WHERE direction = 'out' AND status = 'sent' AND source = 'automation' AND created_at >= ?1 AND created_at < ?2 AND ${IN_BRAND}`).bind(a, b),
  ];
  const off = tz * 60_000;
  const dayKey = `CAST((created_at + ${off}) / 86400000 AS INTEGER)`;
  const rest = [
    db.prepare(`SELECT ${dayKey} AS d, SUM(direction='in') AS i, SUM(direction='out' AND status='sent') AS o, SUM(source='automation') AS a, SUM(source='ai') AS ai FROM messages WHERE created_at >= ?1 AND ${IN_BRAND} GROUP BY d ORDER BY d`).bind(from),
    db
      .prepare(
        `SELECT a.id, a.name, a.trigger_type, a.status,
          (SELECT COUNT(*) FROM events e WHERE e.automation_id = a.id AND e.type = 'triggered' AND e.at >= ?1) AS runs,
          (SELECT COUNT(*) FROM events e WHERE e.automation_id = a.id AND e.type = 'sent' AND e.at >= ?1) AS sent,
          (SELECT COUNT(*) FROM link_clicks l WHERE l.automation_id = a.id AND l.at >= ?1) AS clicks
        FROM automations a WHERE a.status IN ('live','paused') AND (a.account_id = '${brand}' OR a.account_id IS NULL) ORDER BY runs DESC LIMIT 8`,
      )
      .bind(from),
    db.prepare(`SELECT a.trigger_type AS t, COUNT(*) AS n FROM events e JOIN automations a ON a.id = e.automation_id WHERE e.type = 'triggered' AND e.at >= ?1 AND e.${IN_BRAND} GROUP BY a.trigger_type`).bind(from),
    db.prepare(`SELECT (SELECT COUNT(*) FROM contacts WHERE ${C_BRAND}) AS contacts, (SELECT COUNT(*) FROM contacts WHERE status = 'subscribed' AND ${C_BRAND}) AS subscribed, (SELECT COUNT(*) FROM automations WHERE status = 'live' AND ${A_BRAND}) AS live`),
    db.prepare(`SELECT COUNT(*) AS n FROM contacts WHERE last_inbound_at > ?1 AND status = 'subscribed' AND ${C_BRAND}`).bind(t - DAY),
    db.prepare(`SELECT COALESCE(source,'dm') AS s, COUNT(*) AS n FROM contacts WHERE first_seen_at >= ?1 AND ${C_BRAND} GROUP BY s`).bind(from),
    db.prepare("SELECT COUNT(*) AS n FROM send_log WHERE ok = 0 AND at >= ?1").bind(t - DAY),
    db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE source = 'ai' AND created_at >= ?1 AND ${IN_BRAND}`).bind(from),
  ];
  const cur = periodSql(from, t);
  const before = periodSql(prev, from);
  const out = await db.batch([...cur, ...before, ...rest]);
  const rows = out.map((r) => r.results as Record<string, number>[]);
  const row = (i: number) => (rows[i]?.[0] ?? {}) as Record<string, number | undefined>;

  const period = (o: number) => {
    const msgs = row(o), contacts = row(o + 1), runs = row(o + 2), clicks = row(o + 3), people = row(o + 4), replied = row(o + 5), opened = row(o + 6);
    const sentAuto = opened.s ?? 0;
    return {
      messagesIn: msgs.i ?? 0,
      messagesOut: msgs.o ?? 0,
      newContacts: contacts.n ?? 0,
      automationRuns: runs.n ?? 0,
      reached: runs.u ?? 0,
      clicks: clicks.n ?? 0,
      people: people.n ?? 0,
      replyRate: runs.u ? (replied.n ?? 0) / runs.u : 0,
      openRate: sentAuto ? (opened.r ?? 0) / sentAuto : 0,
      ctr: sentAuto ? (clicks.n ?? 0) / sentAuto : 0,
    };
  };
  const R = cur.length * 2;
  const series = rows[R] as unknown as { d: number; i: number; o: number; a: number; ai: number }[];
  const totals = row(R + 3);

  // Fill missing days so the chart has no gaps.
  const map = new Map(series.map((r) => [r.d, r]));
  const firstDay = Math.floor((from + off) / DAY);
  const points = [];
  for (let d = firstDay + 1; d <= Math.floor((t + off) / DAY); d++) {
    const r = map.get(d);
    points.push({ day: d * DAY - off, in: r?.i ?? 0, out: r?.o ?? 0, automation: r?.a ?? 0, ai: r?.ai ?? 0 });
  }
  return c.json({
    range: days,
    current: period(0),
    previous: period(cur.length),
    series: points,
    topAutomations: rows[R + 1],
    triggers: rows[R + 2],
    sources: rows[R + 5],
    totals: { contacts: totals.contacts ?? 0, subscribed: totals.subscribed ?? 0, live: totals.live ?? 0, openWindow: row(R + 4).n ?? 0, failedSends24h: row(R + 6).n ?? 0, aiReplies: row(R + 7).n ?? 0 },
  });
});

// Notifications cover every brand, except for a connection that was approved for one brand only.
const NOTES_OF_BRAND = "contact_id IN (SELECT id FROM contacts WHERE account_id = ?1)";
dashboardRoutes.get("/notifications", async (c) => {
  const only = c.get("token")?.brand_id;
  const w = only ? `WHERE n.${NOTES_OF_BRAND}` : "";
  const list = c.env.DB.prepare(`SELECT n.id, n.kind, n.text, n.contact_id, n.read, n.at, ct.username, ct.account_id FROM notifications n LEFT JOIN contacts ct ON ct.id = n.contact_id ${w} ORDER BY n.at DESC LIMIT 50`);
  const count = c.env.DB.prepare(`SELECT COUNT(*) AS n FROM notifications n ${w ? `${w} AND` : "WHERE"} n.read = 0`);
  const [r, unread] = await c.env.DB.batch<Record<string, number>>(only ? [list.bind(only), count.bind(only)] : [list, count]);
  return c.json({ items: r.results, unread: unread.results[0]?.n ?? 0 });
});

// { ids } marks those as read; without ids, all of them.
dashboardRoutes.post("/notifications/read", async (c) => {
  const raw = (await c.req.json().catch(() => null))?.ids;
  const only = c.get("token")?.brand_id;
  const ids = Array.isArray(raw) ? raw.map(Number).filter(Number.isInteger).slice(0, 90) : null;
  if (ids && !ids.length) return c.json({ ok: true });
  const cond = ["read = 0"], args: (string | number)[] = [only ?? ""];
  if (only) cond.push(NOTES_OF_BRAND);
  else cond.push("?1 = ?1");
  if (ids) cond.push(`id IN (${ids.map((_, i) => `?${i + 2}`).join(",")})`), args.push(...ids);
  await c.env.DB.prepare(`UPDATE notifications SET read = 1 WHERE ${cond.join(" AND ")}`).bind(...args).run();
  return c.json({ ok: true });
});

dashboardRoutes.delete("/notifications", requireRole("agent"), requireSession, async (c) => {
  await c.env.DB.prepare("DELETE FROM notifications").run();
  return c.json({ ok: true });
});

dashboardRoutes.get("/health", async (c) => {
  const t = now();
  const [acct, fails, sent, queueWait, lastErr] = await Promise.all([
    c.env.DB.prepare("SELECT username, token_expires_at, last_webhook_at FROM ig_accounts WHERE status = 'active' AND id = ?1").bind(c.get("brand") ?? "").first<{ username: string; token_expires_at: number; last_webhook_at: number | null }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM send_log WHERE ok = 0 AND at > ?1").bind(t - DAY).first<{ n: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM send_log WHERE ok = 1 AND at > ?1").bind(t - 3_600_000).first<{ n: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM automation_runs WHERE status = 'waiting' AND wait_kind = 'delay'").first<{ n: number }>(),
    c.env.DB.prepare("SELECT error, at FROM send_log WHERE ok = 0 ORDER BY at DESC LIMIT 5").all(),
  ]);
  return c.json({ account: acct, failedSends24h: fails?.n ?? 0, sentLastHour: sent?.n ?? 0, scheduledSteps: queueWait?.n ?? 0, recentErrors: lastErr.results });
});
