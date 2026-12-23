// The same first run inside Cloudflare's own runtime (wrangler dev, local only: nothing is deployed).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { CODE, client, freePort, start, until } from "./helpers.mjs";

const dir = mkdtempSync(join(tmpdir(), "chatos-worker-"));
let proc, api, base;
before(async () => {
  const port = await freePort();
  base = `http://localhost:${port}`;
  api = client(base);
  const vars = join(dir, "vars");
  writeFileSync(vars, `SETUP_TOKEN=${CODE}\nENCRYPTION_KEY=${Buffer.alloc(32, 7).toString("base64")}\n`);
  proc = start(["node_modules/wrangler/bin/wrangler.js", "dev", "--local", "--port", String(port), "--persist-to", dir, "--env-file", vars, "--show-interactive-dev-session=false"], { CI: "1", WRANGLER_SEND_METRICS: "false" });
  await until(async () => (await fetch(`${base}/healthz`)).ok, "wrangler dev", 50_000).catch((e) => { throw new Error(`${e.message}\n${proc.log}`); });
});
after(async () => {
  await proc?.stop();
  await new Promise((r) => setTimeout(r, 500));
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
});

test("creates its own database and owner account", async () => {
  const s = await api("/api/auth/state");
  assert.equal(s.status, 200, s.text);
  assert.deepEqual([s.data.setupNeeded, s.data.problem], [true, null]);
  const r = await api("/api/auth/setup", { token: CODE, email: "owner@example.com", name: "Owner", password: "a-long-test-password" });
  assert.equal(r.status, 200, r.text);
  assert.equal((await api("/api/auth/state")).data.user.role, "owner");
});

test("dashboard, automations and webhook check work", async () => {
  assert.match((await api("/")).text, /<div id="root">/);
  assert.equal((await api("/api/automations", { template: "comment_link" })).status, 200);
  assert.equal((await api("/api/automations")).status, 200);
  assert.equal((await api("/webhook/instagram", "{}")).status, 401);
  const { meta } = (await api("/api/instagram/status")).data;
  assert.equal((await api(`/webhook/instagram?hub.mode=subscribe&hub.verify_token=${meta.verifyToken}&hub.challenge=7`)).text, "7");
});
