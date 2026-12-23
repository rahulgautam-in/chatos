// Start-up checks shared by every way of running ChatOS (Cloudflare Workers and the Node server):
// creates or updates the database, works out the public address, and reports missing secrets.
import type { Env } from "./env";
import { getSetting, setSetting } from "./db";
import m1 from "../migrations/0001_init.sql";
import m2 from "../migrations/0002_unified_login.sql";
import m3 from "../migrations/0003_speed_triggers_media.sql";
import m4 from "../migrations/0004_brands.sql";
import m5 from "../migrations/0005_comment_read.sql";
import m6 from "../migrations/0006_connect.sql";
import m7 from "../migrations/0007_images.sql";

// Add new files at the end. A migration that has shipped must never change.
export const MIGRATIONS: [name: string, sql: string][] = [
  ["0001_init.sql", m1],
  ["0002_unified_login.sql", m2],
  ["0003_speed_triggers_media.sql", m3],
  ["0004_brands.sql", m4],
  ["0005_comment_read.sql", m5],
  ["0006_connect.sql", m6],
  ["0007_images.sql", m7],
];

// Comments may contain semicolons, so they go first. Migrations don't use "--" or ";" inside strings.
export const statements = (sql: string): string[] =>
  sql
    .replace(/--.*$/gm, "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);

let migrated: Promise<void> | null = null;

// Same bookkeeping table as `wrangler d1 migrations apply`, so both can be used on one database.
async function applyMigrations(db: D1Database): Promise<void> {
  await db.prepare("CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)").run();
  const applied = async () => new Set((await db.prepare("SELECT name FROM d1_migrations").all<{ name: string }>()).results.map((r) => r.name));
  const done = await applied();
  for (const [name, sql] of MIGRATIONS) {
    if (done.has(name)) continue;
    try {
      // One transaction. The UNIQUE name goes in first, so if two instances start together, one wins.
      await db.batch([db.prepare("INSERT INTO d1_migrations (name) VALUES (?1)").bind(name), ...statements(sql).map((s) => db.prepare(s))]);
      console.log(`database: applied ${name}`);
    } catch (e) {
      if (!(await applied()).has(name)) throw e;
    }
  }
}

export function ensureDatabase(env: Env): Promise<void> {
  migrated ??= applyMigrations(env.DB).catch((e) => {
    migrated = null; // try again on the next request
    throw e;
  });
  return migrated;
}

// The public address of this install. ORIGIN wins when it is set. Otherwise a request uses the address it
// came in on, and background jobs (queue, cron) use the address saved when the owner set ChatOS up.
export async function withOrigin(env: Env, requestUrl?: URL): Promise<Env> {
  const origin = env.ORIGIN ? new URL(env.ORIGIN).origin : (requestUrl?.origin ?? (await getSetting(env, "origin")) ?? "");
  return { ...env, APP_NAME: env.APP_NAME || "ChatOS", GRAPH_VERSION: env.GRAPH_VERSION || "v27.0", ORIGIN: origin };
}

export async function rememberOrigin(env: Env): Promise<void> {
  if (env.ORIGIN && (await getSetting(env, "origin")) !== env.ORIGIN) await setSetting(env, "origin", env.ORIGIN);
}

// What still needs fixing on the server before the owner account can be created.
export function configProblem(env: Env): string | null {
  let key = 0;
  try {
    key = atob(env.ENCRYPTION_KEY ?? "").length;
  } catch {
    /* not base64 */
  }
  if (key !== 32) return "ENCRYPTION_KEY is missing or is not 32 bytes in base64. Run `npm run secrets`, or see docs/TROUBLESHOOTING.md.";
  if ((env.SETUP_TOKEN ?? "").length < 10) return "SETUP_TOKEN (your setup code) is missing or shorter than 10 characters. Run `npm run secrets`, or see docs/TROUBLESHOOTING.md.";
  return null;
}
