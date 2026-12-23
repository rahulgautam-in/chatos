// ChatOS on any server (VPS, Docker, home server): the same Worker code, on Node.
// Settings: ORIGIN (public https address), PORT, HOST, DATA_DIR, TRUST_PROXY=1 behind a reverse proxy.
import { serve } from "@hono/node-server";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../worker/index";
import type { Env, QueueJob } from "../worker/env";
import { ensureDatabase } from "../worker/runtime";
import { ABOUT } from "../shared/about";
import { createQueue, memoryCache, openDatabase, staticFiles } from "./platform";

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 8787);
const dataDir = resolve(process.env.DATA_DIR || join(here, "..", "data"));
const origin = new URL(process.env.ORIGIN || `http://localhost:${port}`).origin;
const local = ["localhost", "127.0.0.1"].includes(new URL(origin).hostname);
const trustProxy = process.env.TRUST_PROXY === "1";
if (!local && !origin.startsWith("https:")) {
  console.error("ORIGIN must start with https:// (Instagram and sign-in cookies need HTTPS).");
  process.exit(1);
}

mkdirSync(dataDir, { recursive: true });

// Secrets come from the environment, or are created once and kept in the data folder (owner-only file).
const secretsFile = join(dataDir, "secrets.json");
const saved: Record<string, string> = existsSync(secretsFile) ? JSON.parse(readFileSync(secretsFile, "utf8")) : {};
const secret = (name: string, make: () => string) => {
  if (process.env[name]) return process.env[name]!;
  if (!saved[name]) {
    saved[name] = make();
    writeFileSync(secretsFile, JSON.stringify(saved, null, 2), { mode: 0o600 });
  }
  return saved[name];
};

(globalThis as { caches?: unknown }).caches = { default: memoryCache() };
const { db, d1 } = openDatabase(join(dataDir, "chatos.db"));
const events = createQueue<QueueJob>(db, (batch) => worker.queue(batch, env));
const env: Env = {
  DB: d1,
  ASSETS: staticFiles(resolve(here, "..", "dist")),
  EVENTS: events.queue,
  APP_NAME: process.env.APP_NAME || "ChatOS",
  ORIGIN: origin,
  GRAPH_VERSION: process.env.GRAPH_VERSION || "v27.0",
  ENCRYPTION_KEY: secret("ENCRYPTION_KEY", () => randomBytes(32).toString("base64")),
  SETUP_TOKEN: secret("SETUP_TOKEN", () => randomBytes(12).toString("hex")),
  META_APP_SECRET: process.env.META_APP_SECRET || undefined,
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || undefined,
};

const ctx = { waitUntil: (p: Promise<unknown>) => void Promise.resolve(p).catch((e) => console.error("background task", e)), passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

await ensureDatabase(env);

const MAX_BODY = 2_000_000;
const server = serve(
  {
    port,
    hostname: process.env.HOST || "0.0.0.0",
    async fetch(req: Request, node: unknown) {
      const socketIp = (node as { incoming?: { socket?: { remoteAddress?: string } } }).incoming?.socket?.remoteAddress ?? "";
      if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return new Response("Too large", { status: 413 });
      const headers = new Headers(req.headers);
      // The address used for login limits must not be something a visitor can type in.
      const forwarded = trustProxy ? headers.get("x-forwarded-for")?.split(",").pop()?.trim() : "";
      headers.set("cf-connecting-ip", forwarded || socketIp);
      const u = new URL(req.url);
      const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
      if (body && body.byteLength > MAX_BODY) return new Response("Too large", { status: 413 });
      return worker.fetch(new Request(origin + u.pathname + u.search, { method: req.method, headers, body }), env, ctx);
    },
  },
  () => {
    console.log(`\n  ${ABOUT.name} ${ABOUT.version} · built by ${ABOUT.author}\n  Open: ${origin}`);
    const owner = db.prepare("SELECT 1 FROM users LIMIT 1").get();
    if (!owner) console.log(process.env.SETUP_TOKEN ? "  Setup code: the SETUP_TOKEN you set\n" : `  Setup code: ${env.SETUP_TOKEN}\n`);
  },
);

const queueTimer = setInterval(events.poll, 1000);
// Once a minute, on the minute, like the Cloudflare cron.
let cronTimer: NodeJS.Timeout;
const tick = () => {
  cronTimer = setTimeout(() => {
    const at = Math.round(Date.now() / 60_000) * 60_000;
    void worker.scheduled({ scheduledTime: at, cron: "* * * * *", noRetry() {} } as ScheduledController, env, ctx).catch((e) => console.error("cron", e));
    tick();
  }, 60_000 - (Date.now() % 60_000));
};
tick();

for (const s of ["SIGINT", "SIGTERM"] as const)
  process.on(s, () => {
    clearInterval(queueTimer);
    clearTimeout(cronTimer);
    server.close();
    void Promise.resolve(events.poll()).finally(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  });
