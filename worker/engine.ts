// Automation runtime: walks a published flow graph for one contact.
import type { Env } from "./env";
import type { ActionItem, ConditionRule, Flow, FlowNode, MessageData, NodeDataMap, TriggerConfig } from "../shared/flow";
import { delayMs } from "../shared/flow";
import { type Account, DAY, addTag, contactFields, contactTags, logEvent, now, parseJSON, removeTag, setField, getSetting } from "./db";
import { type ContactRow, OutsideWindow, RateLimited, sendBubbles, sendText } from "./send";
import { agentReply, classify, extractValue } from "./ai";
import { fetchProfile } from "./meta";

const INLINE_DELAY_MAX = 15_000;
const MAX_STEPS = 60;

export interface AutomationRow {
  id: number;
  name: string;
  status: string;
  trigger_type: string;
  published_trigger_config: string | null;
  published_flow: string | null;
  flow: string;
  run_once: number;
  priority: number;
  test_code: string | null;
}

export interface RunRow {
  id: number;
  automation_id: number;
  contact_id: string;
  status: string;
  node_id: string | null;
  wait_kind: string | null;
  wait_until: number | null;
  comment_id: string | null;
  is_test: number;
  steps: number;
}

export async function loadContact(env: Env, id: string): Promise<(ContactRow & { automation_paused_until: number | null; message_count: number; source: string | null; is_verified: number | null }) | null> {
  return env.DB.prepare(
    "SELECT id, username, name, email, phone, last_inbound_at, status, follows_me, automation_paused_until, message_count, source, is_verified FROM contacts WHERE id = ?1",
  )
    .bind(id)
    .first();
}

function flowOf(a: AutomationRow, isTest: boolean): Flow {
  return parseJSON<Flow>(isTest ? a.flow : (a.published_flow ?? a.flow), { nodes: [], edges: [] });
}

const nextOf = (flow: Flow, nodeId: string, handle = "next"): string | null =>
  flow.edges.find((e) => e.source === nodeId && (e.sourceHandle ?? "next") === handle)?.target ?? null;

const hasHandles = (flow: Flow, nodeId: string) => flow.edges.some((e) => e.source === nodeId && (e.sourceHandle ?? "next") !== "next");

async function setRun(env: Env, runId: number, fields: Partial<Pick<RunRow, "status" | "node_id" | "wait_kind" | "wait_until" | "comment_id">> & { error?: string | null; steps?: number }) {
  const keys = Object.keys(fields) as (keyof typeof fields)[];
  if (!keys.length) return;
  const sets = keys.map((k, i) => `${k} = ?${i + 2}`).join(", ");
  await env.DB.prepare(`UPDATE automation_runs SET ${sets}, updated_at = ?${keys.length + 2} WHERE id = ?1`)
    .bind(runId, ...keys.map((k) => fields[k] ?? null), now())
    .run();
}

export async function getAutomation(env: Env, id: number): Promise<AutomationRow | null> {
  return env.DB.prepare("SELECT id, name, status, trigger_type, published_trigger_config, published_flow, flow, run_once, priority, test_code FROM automations WHERE id = ?1").bind(id).first();
}

// Minutes since midnight and weekday in a time zone (default India).
function localClock(tz: string, t = now()): { day: number; minutes: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(t));
    const get = (k: string) => parts.find((p) => p.type === k)?.value ?? "0";
    const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
    return { day: day < 0 ? 0 : day, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
  } catch {
    return localClock("Asia/Kolkata", t);
  }
}
const toMin = (s: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s ?? "");
  return m ? Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2])) : 0;
};

// Advanced per-automation rules (followers only, schedule, cooldown, expiry, excluded tags).
async function passesRules(env: Env, a: AutomationRow, contactId: string): Promise<boolean> {
  const cfg = parseJSON<TriggerConfig>(a.published_trigger_config, {});
  if (cfg.activeUntil && now() > cfg.activeUntil) return false;
  const s = cfg.schedule;
  if (s?.enabled) {
    const { day, minutes } = localClock(s.tz || "Asia/Kolkata");
    if (s.days?.length && !s.days.includes(day)) return false;
    const start = toMin(s.start), end = toMin(s.end);
    const inside = start <= end ? minutes >= start && minutes < end : minutes >= start || minutes < end; // overnight windows
    if (start !== end && !inside) return false;
  }
  if (cfg.followersOnly) {
    // follows_me is refreshed from Instagram by ensureContact before any trigger runs.
    const c = await env.DB.prepare("SELECT follows_me FROM contacts WHERE id = ?1").bind(contactId).first<{ follows_me: number | null }>();
    if (c?.follows_me !== 1) return false;
  }
  if (cfg.excludeTags?.length) {
    const tags = (await contactTags(env, contactId)).map((t) => t.toLowerCase());
    if (cfg.excludeTags.some((t) => tags.includes(t.toLowerCase()))) return false;
  }
  if (!a.run_once && cfg.cooldownHours && cfg.cooldownHours > 0) {
    const recent = await env.DB.prepare("SELECT id FROM automation_runs WHERE automation_id = ?1 AND contact_id = ?2 AND is_test = 0 AND created_at > ?3 LIMIT 1")
      .bind(a.id, contactId, now() - cfg.cooldownHours * 3_600_000)
      .first();
    if (recent) return false;
  }
  return true;
}

// Starts an automation for a contact. Returns the run id, or null if skipped.
export async function startRun(
  env: Env,
  acct: Account,
  a: AutomationRow,
  contactId: string,
  opts: { commentId?: string | null; isTest?: boolean; text?: string } = {},
): Promise<number | null> {
  const isTest = Boolean(opts.isTest);
  if (!isTest && a.status !== "live") return null;
  const flow = flowOf(a, isTest);
  const trigger = flow.nodes.find((n) => n.type === "trigger");
  if (!trigger) return null;
  if (!isTest && a.run_once) {
    const prev = await env.DB.prepare("SELECT id FROM automation_runs WHERE automation_id = ?1 AND contact_id = ?2 AND is_test = 0 AND status != 'failed' LIMIT 1").bind(a.id, contactId).first();
    if (prev) return null;
  }
  if (!isTest && !(await passesRules(env, a, contactId))) return null;
  // A new automation takes over the conversation: cancel anything that was waiting for this person's reply.
  await env.DB.prepare("UPDATE automation_runs SET status = 'cancelled', updated_at = ?2 WHERE contact_id = ?1 AND status = 'waiting' AND wait_kind IN ('input','interaction','reply')")
    .bind(contactId, now())
    .run();
  const t = now();
  const run = await env.DB.prepare(
    "INSERT INTO automation_runs (automation_id, contact_id, status, node_id, comment_id, is_test, created_at, updated_at) VALUES (?1, ?2, 'running', ?3, ?4, ?5, ?6, ?6) RETURNING id",
  )
    .bind(a.id, contactId, trigger.id, opts.commentId ?? null, isTest ? 1 : 0, t)
    .first<{ id: number }>();
  if (!run) return null;
  if (!isTest) await logEvent(env, { type: "triggered", automation_id: a.id, contact_id: contactId, value: opts.text?.slice(0, 200) ?? null });
  const next = nextOf(flow, trigger.id);
  if (!next) {
    await setRun(env, run.id, { status: "done" });
    return run.id;
  }
  await execute(env, acct, a, flow, run.id, contactId, next, Boolean(opts.commentId), isTest);
  return run.id;
}

// The main loop. `viaComment` = the next message must go as a private reply.
async function execute(env: Env, acct: Account, a: AutomationRow, flow: Flow, runId: number, contactId: string, startNode: string | null, viaComment: boolean, isTest: boolean) {
  let nodeId = startNode;
  let steps = 0;
  let commentId: string | null = null;
  if (viaComment) commentId = (await env.DB.prepare("SELECT comment_id FROM automation_runs WHERE id = ?1").bind(runId).first<{ comment_id: string | null }>())?.comment_id ?? null;
  const track = (type: string, node: string, item?: string) => (isTest ? Promise.resolve() : logEvent(env, { type, automation_id: a.id, node_id: node, item_id: item ?? null, contact_id: contactId }));

  try {
    while (nodeId && steps++ < MAX_STEPS) {
      const node = flow.nodes.find((n) => n.id === nodeId);
      if (!node) break;
      const contact = await loadContact(env, contactId);
      if (!contact || contact.status === "blocked") break;
      const ctx = { automationId: a.id, runId, nodeId: node.id, source: "automation" as const, commentId };

      switch (node.type) {
        case "trigger":
          nodeId = nextOf(flow, node.id);
          break;

        case "message": {
          const d = node.data as MessageData;
          await sendBubbles(env, acct, contact, d, ctx);
          await track("sent", node.id);
          if (commentId) {
            // After a private reply Instagram allows nothing more until the person answers or taps.
            commentId = null;
            const next = nextOf(flow, node.id);
            await setRun(env, runId, { comment_id: null, status: "waiting", wait_kind: hasHandles(flow, node.id) ? "click" : "interaction", node_id: hasHandles(flow, node.id) ? node.id : next, wait_until: now() + 7 * DAY });
            return;
          }
          if (d.waitForReply) {
            await setRun(env, runId, { status: "waiting", wait_kind: "reply", node_id: node.id, wait_until: now() + DAY });
            return;
          }
          const next = nextOf(flow, node.id);
          if (!next && hasHandles(flow, node.id)) {
            await setRun(env, runId, { status: "waiting", wait_kind: "click", node_id: node.id, wait_until: now() + 7 * DAY });
            return;
          }
          nodeId = next;
          break;
        }

        case "delay": {
          const ms = delayMs(node.data as NodeDataMap["delay"]);
          const next = nextOf(flow, node.id);
          if (ms <= INLINE_DELAY_MAX) {
            await new Promise((r) => setTimeout(r, ms));
            nodeId = next;
          } else {
            await setRun(env, runId, { status: "waiting", wait_kind: "delay", node_id: next, wait_until: now() + ms });
            return;
          }
          break;
        }

        case "condition": {
          const ok = await evaluate(env, contact, node.data as NodeDataMap["condition"]);
          nodeId = nextOf(flow, node.id, ok ? "yes" : "no");
          break;
        }

        case "action":
          await runActions(env, acct, contactId, (node.data as NodeDataMap["action"]).actions ?? [], a.id);
          nodeId = nextOf(flow, node.id);
          break;

        case "randomizer": {
          const br = (node.data as NodeDataMap["randomizer"]).branches ?? [];
          const total = br.reduce((s, b) => s + Math.max(0, b.weight), 0);
          let roll = Math.random() * (total || 1);
          let pick = br[0]?.id ?? "next";
          for (const b of br) {
            roll -= Math.max(0, b.weight);
            if (roll <= 0) {
              pick = b.id;
              break;
            }
          }
          await track("branch", node.id, pick);
          nodeId = nextOf(flow, node.id, pick);
          break;
        }

        case "input": {
          const d = node.data as NodeDataMap["input"];
          await sendBubbles(env, acct, contact, { bubbles: [{ id: "q", type: "text", text: d.question }], quickReplies: d.quickReplies ?? [] }, ctx);
          await track("sent", node.id);
          await setRun(env, runId, { status: "waiting", wait_kind: "input", node_id: node.id, wait_until: now() + (d.timeoutHours ?? 24) * 3_600_000, steps: 0 });
          return;
        }

        case "ai": {
          const d = node.data as NodeDataMap["ai"];
          const lastIn = await env.DB.prepare("SELECT text FROM messages WHERE contact_id = ?1 AND direction = 'in' ORDER BY created_at DESC LIMIT 1").bind(contactId).first<{ text: string }>();
          if (d.mode === "classify") {
            const cat = await classify(env, lastIn?.text ?? "", d.categories ?? [], contactId);
            await track("branch", node.id, cat ?? "other");
            nodeId = nextOf(flow, node.id, cat ?? "other");
          } else if (d.mode === "extract") {
            const v = await extractValue(env, lastIn?.text ?? "", d.instructions, contactId);
            if (v && d.fieldKey) await setField(env, contactId, d.fieldKey, v);
            nodeId = nextOf(flow, node.id, v ? "next" : "not_found");
          } else {
            const r = await agentReply(env, contactId, d.instructions);
            if (r?.action === "reply" && r.messages.length) {
              await sendBubbles(env, acct, contact, { bubbles: r.messages.map((t, i) => ({ id: `ai${i}`, type: "text" as const, text: t })) }, { ...ctx, source: "ai" });
              await track("ai_reply", node.id);
              nodeId = nextOf(flow, node.id);
            } else {
              await notify(env, "handoff", `AI step in "${a.name}" handed a conversation to the team`, contactId);
              nodeId = nextOf(flow, node.id, "handoff");
            }
            if (r) await applyAgentSideEffects(env, contactId, r);
          }
          break;
        }

        case "follow_gate": {
          const d = node.data as NodeDataMap["follow_gate"];
          const p = await fetchProfile(env, acct.conn, contactId);
          if (p?.is_user_follow_business !== undefined) await env.DB.prepare("UPDATE contacts SET follows_me = ?2 WHERE id = ?1").bind(contactId, p.is_user_follow_business ? 1 : 0).run();
          if (p?.is_user_follow_business) {
            await track("follow_ok", node.id);
            nodeId = nextOf(flow, node.id);
          } else {
            await sendBubbles(env, acct, contact, { bubbles: [{ id: "fg", type: "text", text: d.askText, buttons: [{ id: "__recheck", type: "postback", title: d.buttonTitle || "I followed ✅" }] }] }, ctx);
            await setRun(env, runId, { status: "waiting", wait_kind: "follow", node_id: node.id, wait_until: now() + 7 * DAY });
            return;
          }
          break;
        }

        case "goto": {
          const target = await getAutomation(env, (node.data as NodeDataMap["goto"]).automationId);
          await setRun(env, runId, { status: "done", node_id: node.id });
          await track("completed", node.id);
          if (target && target.id !== a.id) await startRun(env, acct, { ...target, run_once: 0 }, contactId, { isTest });
          return;
        }

        default:
          nodeId = null;
      }
    }
    await setRun(env, runId, { status: "done", node_id: nodeId });
    await track("completed", "end");
  } catch (e) {
    if (e instanceof RateLimited) {
      // Park and retry the same step in 5 minutes.
      await setRun(env, runId, { status: "waiting", wait_kind: "delay", node_id: nodeId, wait_until: now() + 5 * 60_000 });
      return;
    }
    const msg = e instanceof OutsideWindow ? "Outside the 24-hour window" : e instanceof Error ? e.message : String(e);
    await setRun(env, runId, { status: "failed", error: msg.slice(0, 500), node_id: nodeId });
    if (!isTest) await logEvent(env, { type: "failed", automation_id: a.id, node_id: nodeId, contact_id: contactId, value: msg.slice(0, 200) });
  }
}

export async function evaluate(env: Env, c: NonNullable<Awaited<ReturnType<typeof loadContact>>>, d: NodeDataMap["condition"]): Promise<boolean> {
  const rules = d.rules ?? [];
  if (!rules.length) return true;
  const tags = (await contactTags(env, c.id)).map((t) => t.toLowerCase());
  const fields = await contactFields(env, c.id);
  const last = await env.DB.prepare("SELECT text FROM messages WHERE contact_id = ?1 AND direction = 'in' ORDER BY created_at DESC LIMIT 1").bind(c.id).first<{ text: string }>();
  const test = (r: ConditionRule): boolean => {
    const v = (r.value ?? "").toLowerCase();
    switch (r.field) {
      case "tag":
        return r.op === "not_has" ? !tags.includes(v) : tags.includes(v);
      case "follows":
        return r.op === "false" ? !c.follows_me : Boolean(c.follows_me);
      case "verified":
        return r.op === "false" ? !c.is_verified : Boolean(c.is_verified);
      case "email":
      case "phone": {
        const x = c[r.field];
        return r.op === "unset" ? !x : Boolean(x);
      }
      case "source":
        return r.op === "neq" ? c.source !== r.value : c.source === r.value;
      case "message_count":
        return r.op === "lt" ? c.message_count < Number(r.value) : c.message_count > Number(r.value);
      case "last_text":
      case "custom_field": {
        const x = (r.field === "last_text" ? (last?.text ?? "") : (fields[r.key ?? ""] ?? "")).toLowerCase();
        if (r.op === "set") return x !== "";
        if (r.op === "unset") return x === "";
        if (r.op === "eq") return x === v;
        if (r.op === "neq") return x !== v;
        if (r.op === "contains") return x.includes(v);
        if (r.op === "gt") return Number(x) > Number(v);
        if (r.op === "lt") return Number(x) < Number(v);
        return false;
      }
    }
    return false;
  };
  return d.match === "any" ? rules.some(test) : rules.every(test);
}

export async function notify(env: Env, kind: string, text: string, contactId: string | null) {
  await env.DB.prepare("INSERT INTO notifications (kind, text, contact_id, at) VALUES (?1, ?2, ?3, ?4)").bind(kind, text.slice(0, 500), contactId, now()).run();
  const topic = await getSetting(env, "ntfy_topic");
  if (topic && /^[A-Za-z0-9_-]{12,64}$/.test(topic)) {
    await fetch(`https://ntfy.sh/${topic}`, { method: "POST", body: `${env.APP_NAME}: ${text}`.slice(0, 500) }).catch(() => undefined);
  }
}

export async function runActions(env: Env, acct: Account, contactId: string, actions: ActionItem[], automationId: number | null) {
  for (const x of actions) {
    switch (x.type) {
      case "add_tag":
        await addTag(env, contactId, x.value);
        break;
      case "remove_tag":
        await removeTag(env, contactId, x.value);
        break;
      case "set_field":
        await setField(env, contactId, x.key, x.value);
        break;
      case "clear_field":
        await setField(env, contactId, x.key, "");
        break;
      case "subscribe":
        await env.DB.prepare("UPDATE contacts SET status = 'subscribed' WHERE id = ?1 AND status != 'blocked'").bind(contactId).run();
        break;
      case "unsubscribe":
        await env.DB.prepare("UPDATE contacts SET status = 'unsubscribed' WHERE id = ?1").bind(contactId).run();
        break;
      case "pause_automations":
        await env.DB.prepare("UPDATE contacts SET automation_paused_until = ?2 WHERE id = ?1").bind(contactId, now() + Math.max(1, Math.min(x.hours, 24 * 30)) * 3_600_000).run();
        break;
      case "enable_ai":
      case "disable_ai":
        await env.DB.prepare("UPDATE contacts SET ai_enabled = ?2 WHERE id = ?1").bind(contactId, x.type === "enable_ai" ? 1 : 0).run();
        break;
      case "notify_team":
        await notify(env, "automation", x.text || "Automation notification", contactId);
        break;
      case "assign":
        await env.DB.prepare("UPDATE contacts SET assigned_to = ?2 WHERE id = ?1").bind(contactId, x.userId).run();
        break;
      case "mark_done":
        await env.DB.prepare("UPDATE contacts SET conversation_status = 'done' WHERE id = ?1").bind(contactId).run();
        break;
      case "start_automation": {
        const t = await getAutomation(env, x.automationId);
        if (t && t.id !== automationId) await startRun(env, acct, { ...t, run_once: 0 }, contactId);
        break;
      }
      case "webhook": {
        if (!/^https:\/\//i.test(x.url)) break;
        const c = await loadContact(env, contactId);
        const body = JSON.stringify({ event: "automation_action", automation_id: automationId, contact: c ? { id: c.id, username: c.username, name: c.name, email: c.email, phone: c.phone } : null, fields: await contactFields(env, contactId), tags: await contactTags(env, contactId), at: now() });
        await fetch(x.url, { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "ChatOS-Webhook/1.0" }, body, signal: AbortSignal.timeout(5000) }).catch(() => undefined);
        break;
      }
    }
  }
}

export async function applyAgentSideEffects(env: Env, contactId: string, r: { add_tags: string[]; email: string; phone: string; summary: string; action: string }) {
  for (const t of r.add_tags) await addTag(env, contactId, t);
  if (r.email) await env.DB.prepare("UPDATE contacts SET email = ?2 WHERE id = ?1 AND (email IS NULL OR email = '')").bind(contactId, r.email).run();
  if (r.phone) await env.DB.prepare("UPDATE contacts SET phone = ?2 WHERE id = ?1 AND (phone IS NULL OR phone = '')").bind(contactId, r.phone).run();
  if (r.summary) await env.DB.prepare("UPDATE contacts SET ai_summary = ?2, ai_summary_at = ?3 WHERE id = ?1").bind(contactId, r.summary, now()).run();
  if (r.action === "handoff") {
    await addTag(env, contactId, "needs-human");
    await env.DB.prepare("UPDATE contacts SET conversation_status = 'open', unread = 1 WHERE id = ?1").bind(contactId).run();
  }
}

// ---- Resuming runs -----------------------------------------------------------------------------

async function loadRun(env: Env, runId: number): Promise<RunRow | null> {
  return env.DB.prepare("SELECT * FROM automation_runs WHERE id = ?1").bind(runId).first();
}

// A button / quick reply tap. Buttons keep working on older messages, like Manychat.
export async function handleClick(env: Env, acct: Account, contactId: string, runId: number, nodeId: string, handle: string): Promise<boolean> {
  const run = await loadRun(env, runId);
  if (!run || run.contact_id !== contactId || run.status === "cancelled") return false;
  const a = await getAutomation(env, run.automation_id);
  if (!a) return false;
  const flow = flowOf(a, Boolean(run.is_test));
  const node = flow.nodes.find((n) => n.id === nodeId);
  if (!node) return false;
  if (!run.is_test) await logEvent(env, { type: "clicked", automation_id: a.id, node_id: nodeId, item_id: handle, contact_id: contactId });

  if (node.type === "follow_gate" && handle === "__recheck") {
    const p = await fetchProfile(env, acct.conn, contactId);
    if (p?.is_user_follow_business) {
      await env.DB.prepare("UPDATE contacts SET follows_me = 1 WHERE id = ?1").bind(contactId).run();
      await setRun(env, runId, { status: "running" });
      await execute(env, acct, a, flow, runId, contactId, nextOf(flow, nodeId), false, Boolean(run.is_test));
    } else {
      const d = node.data as NodeDataMap["follow_gate"];
      const c = await loadContact(env, contactId);
      if (c)
        await sendBubbles(env, acct, c, { bubbles: [{ id: "fg", type: "text", text: d.notYetText || "Hmm, I can't see the follow yet. Follow the account, then tap again 👇", buttons: [{ id: "__recheck", type: "postback", title: d.buttonTitle || "I followed ✅" }] }] }, {
          automationId: a.id,
          runId,
          nodeId,
          source: "automation",
        });
    }
    return true;
  }
  if (node.type === "input") {
    // Quick reply on a question: save its title as the answer.
    const d = node.data as NodeDataMap["input"];
    const q = d.quickReplies?.find((x) => x.id === handle);
    if (q) await setField(env, contactId, d.fieldKey, q.title);
    await setRun(env, runId, { status: "running" });
    await execute(env, acct, a, flow, runId, contactId, nextOf(flow, nodeId), false, Boolean(run.is_test));
    return true;
  }
  const target = nextOf(flow, nodeId, handle);
  if (!target) return true; // nothing connected to that button
  await setRun(env, runId, { status: "running" });
  await execute(env, acct, a, flow, runId, contactId, target, false, Boolean(run.is_test));
  return true;
}

// A free-text reply. Returns true if a waiting run consumed it.
export async function handleReply(env: Env, acct: Account, contactId: string, text: string): Promise<boolean> {
  const run = await env.DB.prepare("SELECT * FROM automation_runs WHERE contact_id = ?1 AND status = 'waiting' AND wait_kind IN ('input','interaction','reply') ORDER BY updated_at DESC LIMIT 1")
    .bind(contactId)
    .first<RunRow>();
  if (!run) return false;
  const a = await getAutomation(env, run.automation_id);
  if (!a) return false;
  const flow = flowOf(a, Boolean(run.is_test));
  const isTest = Boolean(run.is_test);

  if (run.wait_kind === "interaction") {
    await setRun(env, run.id, { status: "running" });
    await execute(env, acct, a, flow, run.id, contactId, run.node_id, false, isTest);
    return true;
  }
  if (run.wait_kind === "reply") {
    await setRun(env, run.id, { status: "running" });
    await execute(env, acct, a, flow, run.id, contactId, nextOf(flow, run.node_id ?? ""), false, isTest);
    return true;
  }
  // input
  const node = flow.nodes.find((n) => n.id === run.node_id) as FlowNode<"input"> | undefined;
  if (!node) return false;
  const d = node.data;
  const value = text.trim();
  const valid =
    d.validation === "email"
      ? /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)
      : d.validation === "phone"
        ? /^\+?[0-9 ()-]{7,20}$/.test(value)
        : d.validation === "number"
          ? /^-?\d+(\.\d+)?$/.test(value)
          : d.validation === "url"
            ? /^https?:\/\/\S+\.\S+$/i.test(value)
            : value.length > 0;
  if (!valid) {
    if (run.steps >= 2) {
      await setRun(env, run.id, { status: "running" });
      await execute(env, acct, a, flow, run.id, contactId, nextOf(flow, node.id, "invalid") ?? nextOf(flow, node.id), false, isTest);
      return true;
    }
    const c = await loadContact(env, contactId);
    if (c) await sendText(env, acct, c, d.retryText || "Hmm, that doesn't look right. Mind trying again?", { automationId: a.id, runId: run.id, nodeId: node.id, source: "automation" });
    await env.DB.prepare("UPDATE automation_runs SET steps = steps + 1, updated_at = ?2 WHERE id = ?1").bind(run.id, now()).run();
    return true;
  }
  await setField(env, contactId, d.fieldKey, value);
  if (!isTest) await logEvent(env, { type: "input", automation_id: a.id, node_id: node.id, contact_id: contactId, value: d.fieldKey });
  await setRun(env, run.id, { status: "running" });
  await execute(env, acct, a, flow, run.id, contactId, nextOf(flow, node.id), false, isTest);
  return true;
}

// Cron: continue runs whose delay is over; expire stale waits.
export async function resumeDue(env: Env, acct: Account): Promise<number> {
  const t = now();
  await env.DB.prepare("UPDATE automation_runs SET status = 'done', updated_at = ?1 WHERE status = 'waiting' AND wait_kind != 'delay' AND wait_until < ?1").bind(t).run();
  const due = await env.DB.prepare("SELECT * FROM automation_runs WHERE status = 'waiting' AND wait_kind = 'delay' AND wait_until <= ?1 AND contact_id IN (SELECT id FROM contacts WHERE account_id = ?2) ORDER BY wait_until LIMIT 25").bind(t, acct.id).all<RunRow>();
  for (const run of due.results) {
    const claimed = await env.DB.prepare("UPDATE automation_runs SET status = 'running', updated_at = ?2 WHERE id = ?1 AND status = 'waiting' RETURNING id").bind(run.id, t).first();
    if (!claimed) continue;
    const a = await getAutomation(env, run.automation_id);
    if (!a) continue;
    await execute(env, acct, a, flowOf(a, Boolean(run.is_test)), run.id, run.contact_id, run.node_id, false, Boolean(run.is_test));
  }
  return due.results.length;
}
