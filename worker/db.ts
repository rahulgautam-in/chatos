import type { Env } from "./env";
import { decrypt, encrypt } from "./crypto";
import type { ApiMode, Conn } from "./meta";

export const now = () => Date.now();
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const WINDOW_MS = DAY; // Instagram's 24-hour standard messaging window

export async function getSetting(env: Env, key: string): Promise<string | null> {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key = ?1").bind(key).first<{ value: string }>();
  return r?.value ?? null;
}
export async function getSettings(env: Env, keys: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = Object.fromEntries(keys.map((k) => [k, null]));
  if (!keys.length) return out;
  const rows = await env.DB.prepare(`SELECT key, value FROM settings WHERE key IN (${keys.map((_, i) => `?${i + 1}`).join(",")})`)
    .bind(...keys)
    .all<{ key: string; value: string }>();
  for (const r of rows.results) out[r.key] = r.value;
  return out;
}
export async function setSetting(env: Env, key: string, value: string): Promise<void> {
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, value).run();
}
export async function delSetting(env: Env, key: string): Promise<void> {
  await env.DB.prepare("DELETE FROM settings WHERE key = ?1").bind(key).run();
}

// Secrets kept in D1 are always encrypted with ENCRYPTION_KEY.
export async function getSecretSetting(env: Env, key: string): Promise<string | null> {
  const box = await getSetting(env, key);
  if (!box) return null;
  try {
    return await decrypt(env.ENCRYPTION_KEY, box);
  } catch {
    return null;
  }
}
export async function setSecretSetting(env: Env, key: string, value: string): Promise<void> {
  await setSetting(env, key, await encrypt(env.ENCRYPTION_KEY, value));
}

export async function metaConfig(env: Env): Promise<{ appId: string | null; appSecret: string | null; verifyToken: string | null; configId: string | null }> {
  const s = await getSettings(env, ["meta_app_id", "webhook_verify_token", "meta_config_id"]);
  return {
    appId: s.meta_app_id,
    configId: s.meta_config_id,
    appSecret: env.META_APP_SECRET || (await getSecretSetting(env, "meta_app_secret")),
    verifyToken: s.webhook_verify_token,
  };
}

export async function audit(env: Env, userId: number | null, action: string, detail: string | null, ip: string | null): Promise<void> {
  await env.DB.prepare("INSERT INTO audit_log (user_id, action, detail, ip, at) VALUES (?1, ?2, ?3, ?4, ?5)").bind(userId, action, detail, ip, now()).run();
}

export async function logEvent(
  env: Env,
  e: { type: string; automation_id?: number | null; node_id?: string | null; item_id?: string | null; contact_id?: string | null; value?: string | null },
): Promise<void> {
  await env.DB.prepare("INSERT INTO events (type, automation_id, node_id, item_id, contact_id, value, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
    .bind(e.type, e.automation_id ?? null, e.node_id ?? null, e.item_id ?? null, e.contact_id ?? null, e.value ?? null, now())
    .run();
}

export function parseJSON<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

export interface Account {
  id: string;
  username: string | null;
  name: string | null;
  picture: string | null;
  token: string;
  token_expires_at: number;
  mode: ApiMode;
  conn: Conn;
}

type AccountRow = { id: string; username: string | null; name: string | null; picture: string | null; token_enc: string; token_expires_at: number; api_mode: string | null };
const ACCOUNT_COLS = "id, username, name, picture, token_enc, token_expires_at, api_mode";

async function toAccount(env: Env, r: AccountRow | null): Promise<Account | null> {
  if (!r || !r.token_enc) return null;
  try {
    const token = await decrypt(env.ENCRYPTION_KEY, r.token_enc);
    const mode: ApiMode = r.api_mode === "ig" ? "ig" : "unified";
    return { id: r.id, username: r.username, name: r.name, picture: r.picture, token, token_expires_at: r.token_expires_at, mode, conn: { token, mode, igId: r.id } };
  } catch {
    return null;
  }
}

// A connected Instagram account (a "brand"). With an id: that brand; without: the first one.
export async function activeAccount(env: Env, id?: string | null): Promise<Account | null> {
  const r = id
    ? await env.DB.prepare(`SELECT ${ACCOUNT_COLS} FROM ig_accounts WHERE id = ?1 AND status = 'active'`).bind(id).first<AccountRow>()
    : await env.DB.prepare(`SELECT ${ACCOUNT_COLS} FROM ig_accounts WHERE status = 'active' ORDER BY sort, connected_at LIMIT 1`).first<AccountRow>();
  return toAccount(env, r);
}

// Every connected brand.
export async function activeAccounts(env: Env): Promise<Account[]> {
  const r = await env.DB.prepare(`SELECT ${ACCOUNT_COLS} FROM ig_accounts WHERE status = 'active' ORDER BY sort, connected_at`).all<AccountRow>();
  return (await Promise.all(r.results.map((x) => toAccount(env, x)))).filter((a): a is Account => Boolean(a));
}

// The brand a contact belongs to (used for replies, broadcasts and resumed steps).
export async function accountForContact(env: Env, contactId: string): Promise<Account | null> {
  const r = await env.DB.prepare("SELECT account_id FROM contacts WHERE id = ?1").bind(contactId).first<{ account_id: string }>();
  return (r && (await activeAccount(env, r.account_id))) || null;
}

// Tags --------------------------------------------------------------------------------------------
export async function tagId(env: Env, name: string, create = true): Promise<number | null> {
  const clean = name.trim().slice(0, 60);
  if (!clean) return null;
  const r = await env.DB.prepare("SELECT id FROM tags WHERE name = ?1").bind(clean).first<{ id: number }>();
  if (r) return r.id;
  if (!create) return null;
  const ins = await env.DB.prepare("INSERT INTO tags (name, color, created_at) VALUES (?1, '#a3a3a3', ?2) ON CONFLICT(name) DO NOTHING RETURNING id").bind(clean, now()).first<{ id: number }>();
  if (ins) return ins.id;
  return (await env.DB.prepare("SELECT id FROM tags WHERE name = ?1").bind(clean).first<{ id: number }>())?.id ?? null;
}
export async function addTag(env: Env, contactId: string, name: string): Promise<void> {
  const id = await tagId(env, name);
  if (id) await env.DB.prepare("INSERT OR IGNORE INTO contact_tags (contact_id, tag_id, at) VALUES (?1, ?2, ?3)").bind(contactId, id, now()).run();
}
export async function removeTag(env: Env, contactId: string, name: string): Promise<void> {
  const id = await tagId(env, name, false);
  if (id) await env.DB.prepare("DELETE FROM contact_tags WHERE contact_id = ?1 AND tag_id = ?2").bind(contactId, id).run();
}
export async function contactTags(env: Env, contactId: string): Promise<string[]> {
  const r = await env.DB.prepare("SELECT t.name FROM contact_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.contact_id = ?1").bind(contactId).all<{ name: string }>();
  return r.results.map((x) => x.name);
}

// Custom fields -----------------------------------------------------------------------------------
export async function setField(env: Env, contactId: string, key: string, value: string): Promise<void> {
  const k = key.trim().toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 40);
  if (!k) return;
  if (k === "email" || k === "phone") {
    await env.DB.prepare(`UPDATE contacts SET ${k} = ?2 WHERE id = ?1`).bind(contactId, value.slice(0, 200)).run();
    return;
  }
  let f = await env.DB.prepare("SELECT id FROM custom_fields WHERE key = ?1").bind(k).first<{ id: number }>();
  if (!f) f = await env.DB.prepare("INSERT INTO custom_fields (key, name, created_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET key = key RETURNING id").bind(k, k, now()).first<{ id: number }>();
  if (!f) return;
  await env.DB.prepare(
    "INSERT INTO contact_fields (contact_id, field_id, value, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(contact_id, field_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  )
    .bind(contactId, f.id, value.slice(0, 2000), now())
    .run();
}
export async function contactFields(env: Env, contactId: string): Promise<Record<string, string>> {
  const r = await env.DB.prepare("SELECT f.key, cf.value FROM contact_fields cf JOIN custom_fields f ON f.id = cf.field_id WHERE cf.contact_id = ?1").bind(contactId).all<{ key: string; value: string }>();
  return Object.fromEntries(r.results.map((x) => [x.key, x.value]));
}
