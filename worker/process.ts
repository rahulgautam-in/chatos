// Turns verified Instagram webhook payloads into inbox records and automation runs.
import type { Env } from "./env";
import type { TriggerConfig } from "../shared/flow";
import { type Account, activeAccount, activeAccounts, addTag, contactTags, getSetting, now, parseJSON, HOUR } from "./db";
import { type AutomationRow, applyAgentSideEffects, getAutomation, handleClick, handleReply, loadContact, notify, startRun } from "./engine";
import { aiSettings, agentReply, matchesIntent } from "./ai";
import { fetchProfile, graph, hideComment, replyToComment } from "./meta";
import { parsePayload, renderText, sendBubbles } from "./send";

interface Messaging {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: {
    mid?: string;
    text?: string;
    is_echo?: boolean;
    is_deleted?: boolean;
    is_unsupported?: boolean;
    quick_reply?: { payload?: string };
    reply_to?: { story?: { id?: string; url?: string }; mid?: string };
    attachments?: { type?: string; payload?: { url?: string; title?: string } }[];
    referral?: { ref?: string };
  };
  postback?: { mid?: string; title?: string; payload?: string; referral?: { ref?: string } };
  read?: { mid?: string };
  reaction?: { mid?: string; action?: string; emoji?: string; reaction?: string };
  referral?: { ref?: string; source?: string; type?: string };
}
interface Change {
  field?: string;
  value?: { id?: string; comment_id?: string; text?: string; from?: { id?: string; username?: string }; media?: { id?: string; media_product_type?: string }; parent_id?: string };
}
interface Entry {
  id?: string;
  time?: number;
  messaging?: Messaging[];
  changes?: Change[];
}

const LABEL: Record<string, string> = {
  audio: "🎤 Voice message",
  image: "📷 Photo",
  video: "🎬 Video",
  file: "📎 File",
  share: "↗️ Shared a post",
  ig_reel: "🎞️ Shared a reel",
  reel: "🎞️ Shared a reel",
  story_mention: "📣 Mentioned you in their story",
  ig_story: "Shared a story",
  like_heart: "❤️",
};

function describe(m: NonNullable<Messaging["message"]>): string {
  const parts: string[] = [];
  if (m.reply_to?.story) parts.push("↩️ Replied to your story:");
  for (const a of m.attachments ?? []) if (a.type !== "template" && a.type !== "fallback") parts.push(LABEL[a.type ?? ""] ?? `[${a.type}]`);
  if (m.text) parts.push(m.text);
  if (!parts.length && m.is_unsupported) parts.push("[unsupported message]");
  return parts.join(" ").trim();
}

export async function processWebhook(env: Env, payload: unknown): Promise<void> {
  const p = payload as { object?: string; entry?: Entry[] };
  if (p?.object !== "instagram" || !Array.isArray(p.entry)) return;
  // Every connected Instagram account is a brand; each webhook entry names the account it is for.
  const accounts = await activeAccounts(env);
  if (!accounts.length) return;
  const byId = new Map(accounts.map((a) => [a.id, a]));
  for (const entry of p.entry) {
    const acct = entry.id ? byId.get(entry.id) : accounts.length === 1 ? accounts[0] : undefined;
    if (!acct) continue; // events for an account we don't manage
    await env.DB.prepare("UPDATE ig_accounts SET last_webhook_at = ?2 WHERE id = ?1").bind(acct.id, now()).run();
    for (const ev of entry.messaging ?? []) {
      try {
        await handleMessaging(env, acct, ev);
      } catch (e) {
        console.error("messaging event failed", e);
      }
    }
    for (const ch of entry.changes ?? []) {
      try {
        if (ch.field === "comments" || ch.field === "live_comments") await handleComment(env, acct, ch);
      } catch (e) {
        console.error("comment event failed", e);
      }
    }
  }
}

// ---- Contacts ----------------------------------------------------------------------------------

export async function ensureContact(env: Env, acct: Account, igsid: string, source: string, username?: string | null): Promise<boolean> {
  const t = now();
  const ins = await env.DB.prepare("INSERT INTO contacts (id, account_id, username, source, first_seen_at, last_interaction_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5) ON CONFLICT(id) DO NOTHING RETURNING id")
    .bind(igsid, acct.id, username ?? null, source, t)
    .first();
  const row = await env.DB.prepare("SELECT profile_fetched_at FROM contacts WHERE id = ?1").bind(igsid).first<{ profile_fetched_at: number | null }>();
  if (!row?.profile_fetched_at || t - row.profile_fetched_at > 24 * HOUR) {
    const prof = await fetchProfile(env, acct.conn, igsid);
    if (prof)
      await env.DB.prepare(
        "UPDATE contacts SET username = COALESCE(?2, username), name = COALESCE(?3, name), picture = COALESCE(?4, picture), follower_count = COALESCE(?5, follower_count), follows_me = COALESCE(?6, follows_me), is_verified = COALESCE(?7, is_verified), profile_fetched_at = ?8 WHERE id = ?1",
      )
        .bind(
          igsid,
          prof.username ?? null,
          prof.name ?? null,
          prof.profile_pic ?? null,
          prof.follower_count ?? null,
          prof.is_user_follow_business === undefined ? null : prof.is_user_follow_business ? 1 : 0,
          prof.is_verified_user === undefined ? null : prof.is_verified_user ? 1 : 0,
          t,
        )
        .run();
    else await env.DB.prepare("UPDATE contacts SET profile_fetched_at = ?2 WHERE id = ?1").bind(igsid, t).run();
  }
  return Boolean(ins);
}

async function recordInbound(env: Env, contactId: string, mid: string, text: string, attachments: unknown, at: number): Promise<boolean> {
  const r = await env.DB.prepare("INSERT OR IGNORE INTO messages (contact_id, mid, direction, text, attachments, source, created_at) VALUES (?1, ?2, 'in', ?3, ?4, 'user', ?5)")
    .bind(contactId, mid, text.slice(0, 4000), attachments ? JSON.stringify(attachments) : null, at)
    .run();
  if (!r.meta.changes) return false;
  await env.DB.prepare(
    "UPDATE contacts SET last_inbound_at = ?2, last_interaction_at = ?2, last_message_preview = ?3, unread = unread + 1, message_count = message_count + 1, conversation_status = 'open' WHERE id = ?1",
  )
    .bind(contactId, now(), text.slice(0, 140))
    .run();
  return true;
}

// ---- Matching ----------------------------------------------------------------------------------

const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/\s+/g, " ").trim();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function keywordMatch(env: Env, cfg: TriggerConfig, text: string, contactId: string): Promise<boolean> {
  const t = norm(text);
  const ex = (cfg.excludeKeywords ?? []).map(norm).filter(Boolean);
  if (ex.some((k) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(k)}($|[^\\p{L}\\p{N}])`, "u").test(t))) return false;
  const mode = cfg.matchMode ?? "contains";
  if (mode === "any") return true;
  if (mode === "ai_intent") return cfg.intent ? matchesIntent(env, text, cfg.intent, contactId) : false;
  const kws = (cfg.keywords ?? []).map(norm).filter(Boolean);
  if (!kws.length) return false;
  if (mode === "exact") return kws.some((k) => t.replace(/[^\p{L}\p{N} ]/gu, "").trim() === k.replace(/[^\p{L}\p{N} ]/gu, "").trim());
  return kws.some((k) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(k)}($|[^\\p{L}\\p{N}])`, "u").test(t));
}

// Live automations of one brand (automations without a brand run for every brand).
async function liveAutomations(env: Env, acct: Account, types: string[]): Promise<(AutomationRow & { cfg: TriggerConfig })[]> {
  const r = await env.DB.prepare(
    `SELECT id, name, status, trigger_type, published_trigger_config, published_flow, flow, run_once, priority, test_code FROM automations WHERE status = 'live' AND (account_id = ?1 OR account_id IS NULL) AND COALESCE(published_trigger_type, trigger_type) IN (${types.map((_, i) => `?${i + 2}`).join(",")}) ORDER BY priority DESC, id DESC`,
  )
    .bind(acct.id, ...types)
    .all<AutomationRow>();
  return r.results.map((a) => ({ ...a, cfg: parseJSON<TriggerConfig>(a.published_trigger_config, {}) }));
}

// ---- Messaging events --------------------------------------------------------------------------

async function handleMessaging(env: Env, acct: Account, ev: Messaging) {
  const m = ev.message;
  const at = ev.timestamp ?? now();

  if (ev.read?.mid && ev.sender?.id) {
    const ref = await env.DB.prepare("SELECT created_at FROM messages WHERE mid = ?1").bind(ev.read.mid).first<{ created_at: number }>();
    await env.DB.prepare("UPDATE messages SET read_at = ?3 WHERE contact_id = ?1 AND direction = 'out' AND read_at IS NULL AND created_at <= ?2")
      .bind(ev.sender.id, ref?.created_at ?? at, now())
      .run();
    return;
  }
  if (ev.reaction?.mid) {
    const emoji = ev.reaction.action === "unreact" ? null : (ev.reaction.emoji ?? "❤️");
    await env.DB.prepare("UPDATE messages SET reaction = ?2 WHERE mid = ?1").bind(ev.reaction.mid, emoji).run();
    return;
  }

  // Echo: something the account sent. Ours are already recorded (same mid); anything else was typed in the app.
  if (m?.is_echo) {
    const leadId = ev.recipient?.id;
    if (!leadId || !m.mid) return;
    const exists = await env.DB.prepare("SELECT id FROM messages WHERE mid = ?1").bind(m.mid).first();
    if (exists) return;
    await new Promise((r) => setTimeout(r, 1500)); // our own send may still be writing its row
    if (await env.DB.prepare("SELECT id FROM messages WHERE mid = ?1").bind(m.mid).first()) return;
    await ensureContact(env, acct, leadId, "dm");
    const text = describe(m) || "[message]";
    await env.DB.prepare("INSERT OR IGNORE INTO messages (contact_id, mid, direction, text, source, created_at) VALUES (?1, ?2, 'out', ?3, 'echo', ?4)").bind(leadId, m.mid, text, at).run();
    const pauseH = Number((await getSetting(env, "pause_on_manual_hours")) ?? 6);
    await env.DB.prepare("UPDATE contacts SET last_outbound_at = ?2, last_interaction_at = ?2, last_message_preview = ?3, automation_paused_until = CASE WHEN ?4 > 0 THEN ?5 ELSE automation_paused_until END WHERE id = ?1")
      .bind(leadId, now(), `You: ${text.slice(0, 120)}`, pauseH, now() + pauseH * HOUR)
      .run();
    return;
  }

  const contactId = ev.sender?.id;
  if (!contactId || contactId === acct.id) return;

  // Button taps (postbacks), ice breakers, ref links.
  if (ev.postback?.payload || ev.referral?.ref || ev.postback?.referral?.ref) {
    const isNew = await ensureContact(env, acct, contactId, ev.referral ? "ref" : "dm");
    const pb = ev.postback;
    if (pb?.payload) {
      const key = `pb:${pb.mid ?? `${contactId}:${pb.payload}:${at}`}`;
      const fresh = await env.DB.prepare("INSERT OR IGNORE INTO webhook_seen (key, at) VALUES (?1, ?2)").bind(key, now()).run();
      if (!fresh.meta.changes) return;
      await recordInbound(env, contactId, key, `👆 ${pb.title ?? "Tapped a button"}`, null, at);
    }
    const ref = ev.referral?.ref ?? pb?.referral?.ref;
    if (ref) {
      await routeRef(env, acct, contactId, ref);
      if (!pb?.payload) return;
    }
    if (pb?.payload) await routePayload(env, acct, contactId, pb.payload, isNew);
    return;
  }

  if (!m?.mid || m.is_deleted) {
    if (m?.mid && m.is_deleted) await env.DB.prepare("UPDATE messages SET text = '[unsent]' WHERE mid = ?1").bind(m.mid).run();
    return;
  }
  const isNew = await ensureContact(env, acct, contactId, m.reply_to?.story ? "story_reply" : "dm");
  const text = describe(m);
  const atts = (m.attachments ?? []).map((a) => ({ type: a.type, url: a.payload?.url ?? null }));
  if (m.reply_to?.story?.url) atts.push({ type: "story", url: m.reply_to.story.url });
  const fresh = await recordInbound(env, contactId, m.mid, text || "[message]", atts.length ? atts : null, at);
  if (!fresh) return; // duplicate delivery

  const contact = await loadContact(env, contactId);
  if (!contact || contact.status === "blocked") return;
  if (contact.automation_paused_until && contact.automation_paused_until > now()) return; // a human is handling it

  // 1) Quick reply taps
  if (m.quick_reply?.payload) {
    if (await routePayload(env, acct, contactId, m.quick_reply.payload, isNew)) return;
  }
  const body = m.text ?? "";

  // Opt-out / privacy keywords always win.
  if (/^\s*(stop|unsubscribe)\s*[.!]*\s*$/i.test(body)) {
    await env.DB.prepare("UPDATE contacts SET status = 'unsubscribed' WHERE id = ?1").bind(contactId).run();
    await sendBubbles(env, acct, contact, { bubbles: [{ id: "stop", type: "text", text: "You're unsubscribed from automated messages. Reply START anytime to get them again." }], typing: false }, { source: "automation" }).catch(() => undefined);
    return;
  }
  if (/^\s*start\s*$/i.test(body) && contact.status === "unsubscribed") {
    await env.DB.prepare("UPDATE contacts SET status = 'subscribed' WHERE id = ?1").bind(contactId).run();
    await sendBubbles(env, acct, contact, { bubbles: [{ id: "start", type: "text", text: "Welcome back! You're subscribed again ✅" }], typing: false }, { source: "automation" }).catch(() => undefined);
    return;
  }
  if (/delete (all )?my data/i.test(body)) {
    await notify(env, "privacy", `@${contact.username ?? contactId} asked to delete their data. Open the contact and choose "Erase contact".`, contactId);
    await addTag(env, contactId, "needs-human");
    return;
  }

  // 2) Test codes from the builder ("AC-123")
  const tc = /^\s*ac-?(\d{3})\s*$/i.exec(body);
  if (tc) {
    const a = await env.DB.prepare("SELECT id FROM automations WHERE test_code = ?1 AND status != 'trash' AND (account_id = ?2 OR account_id IS NULL)").bind(tc[1], acct.id).first<{ id: number }>();
    if (a) {
      const full = await getAutomation(env, a.id);
      if (full) {
        await startRun(env, acct, full, contactId, { isTest: true, text: body });
        return;
      }
    }
  }

  // 3) Story mentions and story replies
  const mention = (m.attachments ?? []).some((x) => x.type === "story_mention");
  if (mention) {
    for (const a of await liveAutomations(env, acct, ["story_mention"])) if (await startRun(env, acct, a, contactId, { text: "story mention" })) return;
  }
  if (m.reply_to?.story) {
    const storyId = m.reply_to.story.id ?? "";
    const list = await liveAutomations(env, acct, ["story_reply"]);
    const specific = list.filter((a) => a.cfg.storyScope === "specific" && (a.cfg.storyIds ?? []).includes(storyId));
    const any = list.filter((a) => a.cfg.storyScope !== "specific");
    for (const a of [...specific, ...any]) {
      const cfg = { ...a.cfg, matchMode: a.cfg.keywords?.length || a.cfg.matchMode === "ai_intent" ? a.cfg.matchMode : ("any" as const) };
      if ((await keywordMatch(env, cfg, body, contactId)) && (await startRun(env, acct, a, contactId, { text: body }))) return;
    }
  }

  // 4) DM keywords (they interrupt any question that is waiting for an answer)
  if (body) {
    for (const a of await liveAutomations(env, acct, ["dm_keyword"])) {
      if (a.cfg.matchMode === "ai_intent") continue; // checked after waiting runs, it costs an AI call
      if ((await keywordMatch(env, a.cfg, body, contactId)) && (await startRun(env, acct, a, contactId, { text: body }))) return;
    }
  }

  // 5) A run waiting for this person's answer
  if (await handleReply(env, acct, contactId, body || text)) return;

  // 6) AI-intent keyword automations
  if (body) {
    for (const a of await liveAutomations(env, acct, ["dm_keyword"])) {
      if (a.cfg.matchMode !== "ai_intent") continue;
      if ((await keywordMatch(env, a.cfg, body, contactId)) && (await startRun(env, acct, a, contactId, { text: body }))) return;
    }
  }

  // 7) Welcome (first message ever)
  if (isNew) for (const a of await liveAutomations(env, acct, ["welcome"])) if (await startRun(env, acct, a, contactId, { text: body })) return;

  // 8) Default reply automation, rate-limited to once per 12h per person
  const defaults = await liveAutomations(env, acct, ["default"]);
  if (defaults.length) {
    const recent = await env.DB.prepare("SELECT id FROM automation_runs WHERE contact_id = ?1 AND automation_id = ?2 AND created_at > ?3 LIMIT 1").bind(contactId, defaults[0].id, now() - 12 * HOUR).first();
    if (!recent) {
      await startRun(env, acct, { ...defaults[0], run_once: 0 }, contactId, { text: body });
      return;
    }
  }

  // 9) AI agent
  await maybeAgent(env, acct, contactId);
}

async function routePayload(env: Env, acct: Account, contactId: string, payload: string, isNew: boolean): Promise<boolean> {
  const ib = /^ib\|(\d+)$/.exec(payload);
  if (ib) {
    const a = await getAutomation(env, Number(ib[1]));
    if (a) await startRun(env, acct, { ...a, run_once: 0 }, contactId, { text: "conversation starter" });
    return true;
  }
  const p = parsePayload(payload);
  if (!p) return false;
  if (p.runId) return handleClick(env, acct, contactId, p.runId, p.nodeId, p.handle);
  if (p.broadcastId) {
    const { logEvent } = await import("./db");
    await logEvent(env, { type: "broadcast_click", item_id: String(p.broadcastId), node_id: p.handle, contact_id: contactId });
    return true;
  }
  void isNew;
  return false;
}

async function routeRef(env: Env, acct: Account, contactId: string, ref: string) {
  for (const a of await liveAutomations(env, acct, ["ref_url"])) {
    if ((a.cfg.ref ?? "").toLowerCase() === ref.toLowerCase()) {
      await startRun(env, acct, { ...a, run_once: 0 }, contactId, { text: `ref:${ref}` });
      return;
    }
  }
}

async function maybeAgent(env: Env, acct: Account, contactId: string) {
  const s = await aiSettings(env, acct.id);
  if (!s.enabled) return;
  const c = await env.DB.prepare("SELECT ai_enabled FROM contacts WHERE id = ?1").bind(contactId).first<{ ai_enabled: number }>();
  if (!c?.ai_enabled) return;
  const tags = (await contactTags(env, contactId)).map((t) => t.toLowerCase());
  if (tags.includes("friend") || tags.includes("no-ai")) return;
  const today = await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE contact_id = ?1 AND source = 'ai' AND created_at > ?2").bind(contactId, now() - 24 * HOUR).first<{ n: number }>();
  if ((today?.n ?? 0) >= s.maxRepliesPerDay) return;
  // Let a burst of messages settle, then answer once.
  await new Promise((r) => setTimeout(r, 4000));
  const newest = await env.DB.prepare("SELECT direction, created_at FROM messages WHERE contact_id = ?1 ORDER BY created_at DESC LIMIT 1").bind(contactId).first<{ direction: string; created_at: number }>();
  if (newest?.direction !== "in" || now() - newest.created_at < 3500) return; // a newer message will trigger its own answer, or we already replied
  const r = await agentReply(env, contactId, undefined, acct.id);
  if (!r) return;
  await applyAgentSideEffects(env, contactId, r);
  const contact = await loadContact(env, contactId);
  if (!contact) return;
  let msgs = r.messages;
  if (r.action === "handoff") {
    msgs = [s.handoffText];
    await notify(env, "handoff", `AI handed @${contact.username ?? contactId} to the team`, contactId);
  }
  if (r.action === "no_reply" || !msgs.length) return;
  if (s.disclose) {
    const before = await env.DB.prepare("SELECT id FROM messages WHERE contact_id = ?1 AND source = 'ai' LIMIT 1").bind(contactId).first();
    if (!before) msgs = [...msgs.slice(0, 2), "(heads up: I'm an AI assistant, a human can jump in anytime)"];
  }
  await sendBubbles(env, acct, contact, { bubbles: msgs.map((t, i) => ({ id: `ai${i}`, type: "text" as const, text: t })) }, { source: "ai" });
  await addTag(env, contactId, "ai-chatted");
}

// ---- Comments ----------------------------------------------------------------------------------

async function handleComment(env: Env, acct: Account, ch: Change) {
  const v = ch.value;
  if (v && !v.id && v.comment_id) v.id = v.comment_id; // Unified Login payloads name it comment_id
  if (!v?.id || !v.from?.id || v.from.id === acct.id) return;
  const ins = await env.DB.prepare("INSERT OR IGNORE INTO comments (id, media_id, contact_id, username, text, parent_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
    .bind(v.id, v.media?.id ?? null, v.from.id, v.from.username ?? null, (v.text ?? "").slice(0, 2200), v.parent_id ?? null, now())
    .run();
  if (!ins.meta.changes) return; // duplicate
  if (v.parent_id) return; // replies inside a thread don't trigger
  await ensureContact(env, acct, v.from.id, "comment", v.from.username ?? null);
  const contact = await loadContact(env, v.from.id);
  if (!contact || contact.status === "blocked") return;

  const type = ch.field === "live_comments" ? "live_comment" : "comment";
  const list = await liveAutomations(env, acct, [type]);
  const mediaId = v.media?.id ?? "";
  const ordered = [
    ...list.filter((a) => a.cfg.postScope === "specific" && (a.cfg.mediaIds ?? []).includes(mediaId)),
    ...list.filter((a) => a.cfg.postScope === "next"),
    ...list.filter((a) => (a.cfg.postScope ?? "any") === "any"),
  ];
  for (const a of ordered) {
    if (a.cfg.postScope === "next" && !(await bindNextPost(env, acct, a, mediaId))) continue;
    if (!(await keywordMatch(env, a.cfg, v.text ?? "", v.from.id))) continue;
    const runId = await startRun(env, acct, a, v.from.id, { commentId: v.id, text: v.text });
    if (!runId) continue; // already ran for this person
    await env.DB.prepare("UPDATE comments SET automation_id = ?2, dm_sent = 1 WHERE id = ?1").bind(v.id, a.id).run();
    const replies = (a.cfg.publicReplies ?? []).filter((x) => x.trim());
    if (a.cfg.replyToComment !== false && replies.length) {
      const text = await renderText(env, replies[Math.floor(Math.random() * replies.length)], contact);
      try {
        await replyToComment(env, acct.conn, v.id, text);
        await env.DB.prepare("UPDATE comments SET replied = 1 WHERE id = ?1").bind(v.id).run();
      } catch (e) {
        console.error("public reply failed", e);
      }
    }
    if (a.cfg.hideComment) await hideComment(env, acct.conn, v.id, true).catch(() => undefined);
    return;
  }
}

// "Next post" automations attach themselves to the first post published after they went live.
async function bindNextPost(env: Env, acct: Account, a: AutomationRow & { cfg: TriggerConfig }, mediaId: string): Promise<boolean> {
  if (a.cfg.mediaIds?.length) return a.cfg.mediaIds.includes(mediaId);
  try {
    const media = await graph<{ timestamp?: string }>(env, acct.conn, `/${mediaId}`, { query: { fields: "timestamp" } });
    const ts = media.timestamp ? Date.parse(media.timestamp) : 0;
    if (!ts || ts < (a.cfg.nextPostAfter ?? 0)) return false;
    const cfg = { ...a.cfg, postScope: "specific" as const, mediaIds: [mediaId] };
    await env.DB.prepare("UPDATE automations SET published_trigger_config = ?2, trigger_config = ?2 WHERE id = ?1").bind(a.id, JSON.stringify(cfg)).run();
    return true;
  } catch {
    return false;
  }
}

export { activeAccount };
