// The Cloudflare services ChatOS uses, rebuilt on plain Node: D1 on SQLite, a queue stored in the same
// database file, static files from dist/, and a small in-memory cache. No native modules.
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";

// ---- D1 ----
const toSql = (v: unknown): SQLInputValue => {
  if (v === undefined) throw new Error("undefined can't be stored in the database");
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  return v as SQLInputValue;
};

class Statement {
  constructor(
    private db: DatabaseSync,
    private sql: string,
    private args: unknown[] = [],
  ) {}
  bind(...args: unknown[]) {
    return new Statement(this.db, this.sql, args);
  }
  exec() {
    const st = this.db.prepare(this.sql);
    const args = this.args.map(toSql);
    if (!st.columns().length) {
      const r = st.run(...args);
      return { success: true, results: [] as unknown[], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    }
    const results = st.all(...args) as unknown[];
    const writes = !/^\s*(select|with|pragma)\b/i.test(this.sql); // INSERT/UPDATE/DELETE … RETURNING
    return { success: true, results, meta: { changes: writes ? results.length : 0, last_row_id: 0 } };
  }
  async all() {
    return this.exec();
  }
  async run() {
    return this.exec();
  }
  async first(column?: string) {
    const row = (this.exec().results[0] as Record<string, unknown> | undefined) ?? null;
    return column && row ? row[column] : row;
  }
}

export function openDatabase(file: string) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  const d1 = {
    prepare: (sql: string) => new Statement(db, sql),
    // Synchronous from BEGIN to COMMIT, so no other request can slip into the transaction.
    async batch(list: Statement[]) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const out = list.map((s) => s.exec());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    withSession: () => d1,
    getBookmark: () => null,
  };
  return { db, d1: d1 as unknown as D1Database };
}

// ---- Queue: stored on disk, so a restart never loses an event ----
const MAX_ATTEMPTS = 6; // first try + 5 retries, like the Cloudflare setup

export function createQueue<T>(db: DatabaseSync, handle: (batch: MessageBatch<T>) => Promise<void>) {
  db.exec("CREATE TABLE IF NOT EXISTS _queue (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL, run_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0)");
  const add = db.prepare("INSERT INTO _queue (body, run_at) VALUES (?, ?)");
  const due = db.prepare("SELECT id, body, attempts FROM _queue WHERE run_at <= ? ORDER BY run_at, id LIMIT 10");
  const done = db.prepare("DELETE FROM _queue WHERE id = ?");
  const later = db.prepare("UPDATE _queue SET attempts = attempts + 1, run_at = ? WHERE id = ?");
  let running: Promise<void> | null = null;

  async function drain() {
    for (;;) {
      const rows = due.all(Date.now()) as { id: number; body: string; attempts: number }[];
      if (!rows.length) return;
      for (const r of rows) {
        let outcome: "ack" | "retry" | null = null;
        let wait = 30;
        const msg = {
          id: String(r.id),
          timestamp: new Date(),
          attempts: r.attempts + 1,
          body: JSON.parse(r.body) as T,
          ack: () => void (outcome ??= "ack"),
          retry: (o?: { delaySeconds?: number }) => {
            outcome ??= "retry";
            wait = o?.delaySeconds ?? wait;
          },
        };
        try {
          await handle({ queue: "events", messages: [msg], ackAll: msg.ack, retryAll: msg.retry } as unknown as MessageBatch<T>);
          outcome ??= "ack";
        } catch (e) {
          console.error("queue job failed", e);
          outcome = "retry";
        }
        if (outcome === "ack") done.run(r.id);
        else if (r.attempts + 1 >= MAX_ATTEMPTS) {
          console.error(`queue job ${r.id} dropped after ${MAX_ATTEMPTS} attempts`);
          done.run(r.id);
        } else later.run(Date.now() + wait * 1000, r.id);
      }
    }
  }
  const poll = () => (running ??= drain().catch((e) => console.error("queue", e)).finally(() => (running = null)));
  return {
    poll,
    queue: {
      async send(body: T, o?: { delaySeconds?: number }) {
        add.run(JSON.stringify(body), Date.now() + (o?.delaySeconds ?? 0) * 1000);
        setImmediate(poll);
      },
    } as unknown as Queue<T>,
  };
}

// ---- Static files ----
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json", ".zip": "application/zip", ".webp": "image/webp",
};
export function staticFiles(root: string) {
  return {
    async fetch(input: Request | string) {
      let path = "/";
      try {
        path = decodeURIComponent(new URL(typeof input === "string" ? input : input.url).pathname);
      } catch {
        /* bad escape: serve the app shell */
      }
      const file = normalize(join(root, path));
      const hidden = path.includes("\0") || /^\/_headers$/i.test(path);
      if (!hidden && file.startsWith(root + sep) && extname(file)) {
        const body = await readFile(file).catch(() => null);
        if (body)
          return new Response(new Uint8Array(body), {
            headers: { "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream", "Cache-Control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" },
          });
      }
      return new Response(new Uint8Array(await readFile(join(root, "index.html"))), { headers: { "Content-Type": TYPES[".html"] } });
    },
  } as unknown as Fetcher;
}

// ---- caches.default (profile pictures only) ----
export function memoryCache(max = 100) {
  const m = new Map<string, { body: ArrayBuffer; headers: [string, string][]; until: number }>();
  const key = (r: Request | string) => (typeof r === "string" ? r : r.url);
  return {
    async match(r: Request | string) {
      const hit = m.get(key(r));
      return hit && hit.until > Date.now() ? new Response(hit.body, { headers: hit.headers }) : undefined;
    },
    async put(r: Request | string, res: Response) {
      const age = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") ?? "")?.[1] ?? 0);
      if (m.size >= max) m.delete(m.keys().next().value!);
      m.set(key(r), { body: await res.arrayBuffer(), headers: [...res.headers], until: Date.now() + age * 1000 });
    },
  };
}
