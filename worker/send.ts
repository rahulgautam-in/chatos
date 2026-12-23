// Outgoing messages: builds Instagram payloads from flow bubbles, enforces the 24h window and the hourly
// cap, tracks link clicks, and records every message in the inbox.
import type { Env } from "./env";
import type { Bubble, Button, MessageData, QuickReply } from "../shared/flow";
import { type Account, HOUR, contactFields, getSetting, now, WINDOW_MS } from "./db";
import { GraphError, type Recipient, sendMessage, senderAction } from "./meta";
import { randomToken } from "./crypto";

export class RateLimited extends Error {}
export class OutsideWindow extends Error {}

export interface ContactRow {
  id: string;
  username: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  last_inbound_at: number | null;
  status: string;
  follows_me: number | null;
}

export interface SendContext {
  automationId?: number | null;
  runId?: number | null;
  nodeId?: string | null;
  source: "automation" | "ai" | "manual" | "broadcast";
  commentId?: string | null; // send the first bubble as a private reply to this comment
  userId?: number | null;
  humanAgent?: boolean; // manual replies 24h-7d after the last message (needs Meta's Human Agent feature)
  broadcastId?: number;
}

export function payloadFor(ctx: SendContext, handle: string): string {
  if (ctx.runId) return `ac|r${ctx.runId}|${ctx.nodeId ?? ""}|${handle}`;
  if (ctx.broadcastId) return `ac|b${ctx.broadcastId}|${ctx.nodeId ?? ""}|${handle}`;
  return `ac|x||${handle}`;
}

export function parsePayload(p: string): { runId: number | null; broadcastId: number | null; nodeId: string; handle: string } | null {
  const m = /^ac\|(r(\d+)|b(\d+)|x)\|([^|]*)\|(.+)$/.exec(p);
  if (!m) return null;
  return { runId: m[2] ? Number(m[2]) : null, broadcastId: m[3] ? Number(m[3]) : null, nodeId: m[4], handle: m[5] };
}

export async function sentLastHour(env: Env): Promise<number> {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM send_log WHERE at > ?1 AND ok = 1").bind(now() - HOUR).first<{ n: number }>();
  return r?.n ?? 0;
}
async function hourlyCap(env: Env): Promise<number> {
  return Number((await getSetting(env, "hourly_cap")) ?? 200) || 200;
}

// {{first_name}}, {{name}}, {{username}}, {{email}}, {{phone}}, {{field.key}}
export async function renderText(env: Env, text: string, c: ContactRow): Promise<string> {
  if (!text.includes("{{")) return text;
  const fields = text.includes("{{field.") ? await contactFields(env, c.id) : {};
  const first = (c.name ?? "").trim().split(/\s+/)[0] || c.username || "there";
  return text.replace(/\{\{\s*([a-z_.0-9]+)\s*(?:\|\s*([^}]*))?\}\}/gi, (_, key: string, fallback?: string) => {
    const k = key.toLowerCase();
    const v =
      k === "first_name" ? first : k === "name" ? c.name : k === "username" ? c.username : k === "email" ? c.email : k === "phone" ? c.phone : k.startsWith("field.") ? fields[k.slice(6)] : undefined;
    return (v ?? fallback ?? "").toString();
  });
}

async function trackedUrl(env: Env, url: string, ctx: SendContext, contactId: string, itemId: string): Promise<string> {
  if ((await getSetting(env, "track_links")) === "false") return url;
  const code = randomToken(9);
  await env.DB.prepare("INSERT INTO links (code, url, automation_id, node_id, item_id, contact_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
    .bind(code, url, ctx.automationId ?? null, ctx.nodeId ?? null, itemId, contactId, now())
    .run();
  return `${env.ORIGIN}/l/${code}`;
}

async function igButtons(env: Env, buttons: Button[], ctx: SendContext, c: ContactRow): Promise<object[]> {
  const out: object[] = [];
  for (const b of buttons.slice(0, 3)) {
    if (b.type === "url" && b.url) out.push({ type: "web_url", title: b.title.slice(0, 20), url: await trackedUrl(env, await renderText(env, b.url, c), ctx, c.id, b.id) });
    else out.push({ type: "postback", title: b.title.slice(0, 20), payload: payloadFor(ctx, b.id) });
  }
  return out;
}

// One bubble -> one Send API message. Quick replies ride on the last bubble.
export async function buildMessage(env: Env, b: Bubble, qrs: QuickReply[], ctx: SendContext, c: ContactRow): Promise<{ message: object; preview: string }> {
  const quick = qrs.slice(0, 13).map((q) => ({ content_type: "text", title: q.title.slice(0, 20), payload: payloadFor(ctx, q.id) }));
  const qrLabel = qrs.length ? `\n[${qrs.map((q) => q.title).join(" | ")}]` : "";
  if (b.type === "text") {
    const text = await renderText(env, b.text, c);
    if (b.buttons?.length) {
      const buttons = await igButtons(env, b.buttons, ctx, c);
      // A button template can't carry quick replies: they become postback buttons while there is room.
      for (const q of qrs.slice(0, Math.max(0, 3 - buttons.length))) buttons.push({ type: "postback", title: q.title.slice(0, 20), payload: payloadFor(ctx, q.id) });
      return {
        message: { attachment: { type: "template", payload: { template_type: "button", text: text.slice(0, 640), buttons } } },
        preview: `${text}\n[${b.buttons.map((x) => x.title).join(" | ")}]${qrLabel}`,
      };
    }
    return { message: { text: text.slice(0, 1000), ...(quick.length ? { quick_replies: quick } : {}) }, preview: text + qrLabel };
  }
  if (b.type === "image" || b.type === "video") {
    return { message: { attachment: { type: b.type, payload: { url: b.url } }, ...(quick.length ? { quick_replies: quick } : {}) }, preview: `[${b.type}]${qrLabel}` };
  }
  const title = await renderText(env, b.title, c);
  const element: Record<string, unknown> = { title: title.slice(0, 80) };
  if (b.subtitle) element.subtitle = (await renderText(env, b.subtitle, c)).slice(0, 80);
  if (b.image) element.image_url = b.image;
  if (b.url) element.default_action = { type: "web_url", url: await trackedUrl(env, b.url, ctx, c.id, `${b.id}:card`) };
  if (b.buttons?.length) element.buttons = await igButtons(env, b.buttons, ctx, c);
  return {
    message: { attachment: { type: "template", payload: { template_type: "generic", elements: [element] } }, ...(quick.length ? { quick_replies: quick } : {}) },
    preview: `[card] ${title}${qrLabel}`,
  };
}

export function inWindow(c: { last_inbound_at: number | null }, ms = WINDOW_MS): boolean {
  return Boolean(c.last_inbound_at && now() - c.last_inbound_at < ms);
}

async function logSend(env: Env, kind: string, ok: boolean, error?: string) {
  await env.DB.prepare("INSERT INTO send_log (kind, ok, error, at) VALUES (?1, ?2, ?3, ?4)").bind(kind, ok ? 1 : 0, error?.slice(0, 500) ?? null, now()).run();
}

export async function recordOutgoing(env: Env, contactId: string, mid: string | null, text: string, ctx: SendContext, status = "sent", error?: string) {
  const t = now();
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO messages (contact_id, mid, direction, text, source, automation_id, sent_by, status, error, created_at) VALUES (?1, ?2, 'out', ?3, ?4, ?5, ?6, ?7, ?8, ?9)").bind(
      contactId,
      mid,
      text.slice(0, 4000),
      ctx.source,
      ctx.automationId ?? null,
      ctx.userId ?? null,
      status,
      error ?? null,
      t,
    ),
    ...(status === "sent"
      ? [
          env.DB.prepare("UPDATE contacts SET last_outbound_at = ?2, last_interaction_at = ?2, last_message_preview = ?3, message_count = message_count + 1 WHERE id = ?1").bind(
            contactId,
            t,
            `You: ${text.slice(0, 120)}`,
          ),
        ]
      : []),
  ]);
}

// Sends a whole message step. Returns the number of bubbles that went out.
export async function sendBubbles(env: Env, acct: Account, c: ContactRow, msg: MessageData, ctx: SendContext): Promise<number> {
  if (c.status === "blocked") return 0;
  const viaComment = Boolean(ctx.commentId);
  if (!viaComment && !inWindow(c)) {
    if (!(ctx.humanAgent && inWindow(c, 7 * WINDOW_MS))) throw new OutsideWindow("Outside Instagram's 24-hour window");
  }
  if (ctx.source !== "manual" && (await sentLastHour(env)) >= (await hourlyCap(env))) throw new RateLimited("Hourly send limit reached");

  const bubbles = viaComment ? msg.bubbles.slice(0, 1) : msg.bubbles; // one private reply per comment
  let sent = 0;
  for (let i = 0; i < bubbles.length; i++) {
    const last = i === bubbles.length - 1;
    const { message, preview } = await buildMessage(env, bubbles[i], last ? (msg.quickReplies ?? []) : [], ctx, c);
    const recipient: Recipient = viaComment ? { comment_id: ctx.commentId! } : { id: c.id };
    if (!viaComment && msg.typing !== false && ctx.source !== "manual") {
      await senderAction(env, acct.conn, c.id, "typing_on");
      await new Promise((r) => setTimeout(r, Math.min(2500, 400 + preview.length * 15)));
    }
    try {
      const outsideStd = !viaComment && !inWindow(c);
      const r = await sendMessage(env, acct.conn, recipient, message, ctx.humanAgent && outsideStd ? "HUMAN_AGENT" : undefined);
      await logSend(env, viaComment ? "private_reply" : "dm", true);
      await recordOutgoing(env, c.id, r.message_id ?? null, preview, ctx);
      sent++;
    } catch (e) {
      const err = e instanceof GraphError ? `${e.message}${e.code ? ` (code ${e.code})` : ""}` : String(e);
      await logSend(env, viaComment ? "private_reply" : "dm", false, err);
      await recordOutgoing(env, c.id, null, preview, ctx, "failed", err);
      throw e;
    }
  }
  return sent;
}

export async function sendText(env: Env, acct: Account, c: ContactRow, text: string, ctx: SendContext): Promise<number> {
  return sendBubbles(env, acct, c, { bubbles: [{ id: "t", type: "text", text }], typing: ctx.source !== "manual" }, ctx);
}
