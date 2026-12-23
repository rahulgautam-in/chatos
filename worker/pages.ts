// Public pages Meta requires (privacy policy, terms, data deletion) and the tracked-link redirect.
import type { Env } from "./env";
import { getSettings, metaConfig, now } from "./db";
import { parseSignedRequest } from "./meta";
import { eraseContact } from "./api/contacts";
import { randomToken } from "./crypto";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function doc(title: string, body: string): Response {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="robots" content="noindex">
<style>body{font:16px/1.65 system-ui,-apple-system,Segoe UI,sans-serif;background:#0b0b10;color:#e4e4ea;max-width:760px;margin:0 auto;padding:48px 20px}h1{font-size:28px;color:#fff}h2{font-size:18px;margin-top:32px;color:#fff}a{color:#ffffff}p,li{color:#b8b8c6}</style></head><body>${body}</body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8" } },
  );
}

// Who runs this install, from Settings → General. Falls back to neutral wording.
async function operator(env: Env): Promise<{ name: string; contact: string }> {
  const s = await getSettings(env, ["business_name", "contact_email"]);
  const mail = s.contact_email ? esc(s.contact_email) : "";
  return { name: s.business_name ? esc(s.business_name) : "the owner of the Instagram account you messaged", contact: mail ? `Email <a href="mailto:${mail}">${mail}</a> or send us an Instagram DM.` : "Send us an Instagram DM." };
}

export async function privacyPage(env: Env): Promise<Response> {
  const op = await operator(env);
  return doc(
    `Privacy Policy - ${env.APP_NAME}`,
    `<h1>Privacy Policy</h1><p>Last updated: ${new Date().toISOString().slice(0, 10)}</p>
<p>${esc(env.APP_NAME)} (${esc(env.ORIGIN)}) is a private tool operated by ${op.name} to answer Instagram messages and comments sent to our own Instagram professional account. It is not offered to the public.</p>
<h2>What we collect</h2><ul><li>When you message or comment on our Instagram account: your Instagram-scoped ID, username, name, profile picture, the messages and comments you send us, and whether you follow us.</li><li>Information you choose to give us in a conversation, such as an email address.</li><li>When you open a link we sent: the time and your approximate country.</li></ul>
<h2>How we use it</h2><p>Only to reply to you, to send you what you asked for, and to understand which of our messages are useful. We never sell your data and never use it for advertising profiles.</p>
<h2>Where it is stored</h2><p>In our own private database. Access tokens and secrets are encrypted. Photos, videos and voice notes you send are not copied; they stay on Instagram.</p>
<h2>How long</h2><p>Conversation data is kept while we are in contact and deleted on request.</p>
<h2>Your choices</h2><p>Reply STOP to stop automated messages. To delete all data about you, send us a DM saying "delete my data", or remove our app from Instagram (Settings → Apps and websites), which triggers automatic deletion. See <a href="${esc(env.ORIGIN)}/data-deletion">data deletion instructions</a>.</p>
<h2>Contact</h2><p>${op.contact}</p>`,
  );
}

export function termsPage(env: Env): Response {
  return doc(
    `Terms - ${env.APP_NAME}`,
    `<h1>Terms of Service</h1><p>${esc(env.APP_NAME)} sends automated replies on behalf of our Instagram account in line with Instagram's Platform Terms and Community Guidelines. Automated messages are only sent within 24 hours of your last message or in direct response to your comment. Messages may contain links to our website and products. Reply STOP at any time to stop automated messages.</p>`,
  );
}

export function deletionInfoPage(env: Env, code: string | null): Response {
  return doc(
    `Data deletion - ${env.APP_NAME}`,
    `<h1>Data deletion</h1>${code ? `<p>Your deletion request <b>${esc(code)}</b> has been processed. All conversation data linked to your Instagram account has been erased.</p>` : ""}
<p>To delete all information ${esc(env.APP_NAME)} holds about you, either remove the app in Instagram → Settings → Apps and websites (deletion happens automatically), or DM our account "delete my data" and we will erase it within 7 days.</p>`,
  );
}

// Meta "Data deletion request" callback: signed_request → erase → JSON with a status URL.
export async function dataDeletionCallback(env: Env, req: Request): Promise<Response> {
  const form = await req.formData().catch(() => null);
  const { appSecret } = await metaConfig(env);
  const sr = await parseSignedRequest(appSecret ?? "", (form?.get("signed_request") as string | null) ?? null);
  if (!sr) return new Response("bad signed_request", { status: 400 });
  await eraseContact(env.DB, sr.user_id);
  const code = randomToken(9);
  return Response.json({ url: `${env.ORIGIN}/data-deletion?code=${code}`, confirmation_code: code });
}

export async function deauthorizeCallback(env: Env, req: Request): Promise<Response> {
  const form = await req.formData().catch(() => null);
  const { appSecret } = await metaConfig(env);
  const sr = await parseSignedRequest(appSecret ?? "", (form?.get("signed_request") as string | null) ?? null);
  if (!sr) return new Response("bad signed_request", { status: 400 });
  // The account owner removed the app: stop using its token.
  await env.DB.prepare("UPDATE ig_accounts SET status = 'disconnected', token_enc = '' WHERE app_user_id = ?1 OR id = ?1").bind(sr.user_id).run();
  return new Response("ok");
}

const BOT_UA = /facebookexternalhit|facebot|instagram.*bot|meta-externalagent|bot|crawler|spider|preview/i;

// /l/:code → stored URL. Only URLs saved by ChatOS itself can be targets (no open redirect).
export async function linkRedirect(env: Env, req: Request, code: string, ctx: ExecutionContext): Promise<Response> {
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(code)) return new Response("Not found", { status: 404 });
  const l = await env.DB.prepare("SELECT url, automation_id, contact_id FROM links WHERE code = ?1").bind(code).first<{ url: string; automation_id: number | null; contact_id: string | null }>();
  if (!l || !/^https?:\/\//i.test(l.url)) return new Response("Link not found", { status: 404 });
  const ua = req.headers.get("user-agent") ?? "";
  if (!BOT_UA.test(ua)) {
    const country = (req as Request & { cf?: { country?: string } }).cf?.country ?? null;
    ctx.waitUntil(
      env.DB.prepare("INSERT INTO link_clicks (code, contact_id, automation_id, country, at) VALUES (?1, ?2, ?3, ?4, ?5)").bind(code, l.contact_id, l.automation_id, country, now()).run(),
    );
  }
  return new Response(null, { status: 302, headers: { Location: l.url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
