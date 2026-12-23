// Uploaded pictures (brand logos, team photos). The dashboard crops them to a small square before sending.
import { Hono } from "hono";
import type { AppEnv, Env } from "./env";
import { randomToken } from "./crypto";
import { now } from "./db";

const MAX_BYTES = 300_000;

// The type comes from the file's first bytes, never from what the browser claims. SVG is not accepted
// because it can carry scripts.
function sniff(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

// Stores a data URL and returns the new image id, or a message for the user.
export async function saveImage(env: Env, dataUrl: unknown): Promise<{ id: string } | { error: string }> {
  const m = typeof dataUrl === "string" && dataUrl.length < MAX_BYTES * 1.4 ? /^data:image\/[a-z+]+;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl) : null;
  if (!m) return { error: "Choose a PNG, JPG or WebP image" };
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(m[1]), (ch) => ch.charCodeAt(0));
  } catch {
    return { error: "That image couldn't be read" };
  }
  const mime = sniff(bytes);
  if (!mime) return { error: "Choose a PNG, JPG or WebP image" };
  if (bytes.length > MAX_BYTES) return { error: "That image is too large" };
  const id = randomToken(12);
  await env.DB.prepare("INSERT INTO images (id, mime, data, created_at) VALUES (?1, ?2, ?3, ?4)").bind(id, mime, bytes.buffer as ArrayBuffer, now()).run();
  return { id };
}

// Points a user or brand at a new picture (or none) and drops the old one.
export async function setPicture(env: Env, target: "user" | "brand", rowId: string | number, imageId: string | null): Promise<void> {
  const [table, col] = target === "user" ? ["users", "avatar"] : ["ig_accounts", "logo"];
  const old = await env.DB.prepare(`SELECT ${col} AS id FROM ${table} WHERE id = ?1`).bind(rowId).first<{ id: string | null }>();
  const st = [env.DB.prepare(`UPDATE ${table} SET ${col} = ?2 WHERE id = ?1`).bind(rowId, imageId)];
  if (old?.id) st.push(env.DB.prepare("DELETE FROM images WHERE id = ?1").bind(old.id));
  await env.DB.batch(st);
}

export const imageRoutes = new Hono<AppEnv>();
imageRoutes.get("/:id", async (c) => {
  const r = await c.env.DB.prepare("SELECT mime, data FROM images WHERE id = ?1").bind(c.req.param("id")).first<{ mime: string; data: ArrayBuffer | number[] }>();
  if (!r) return c.body(null, 404);
  return new Response(new Uint8Array(r.data as ArrayBuffer), { headers: { "Content-Type": r.mime, "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
});
