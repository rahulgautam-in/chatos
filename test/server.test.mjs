// A brand-new install on the Node server, from the first screen to a comment that triggers a DM.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { CODE, client, freePort, start, until } from "./helpers.mjs";

const APP_SECRET = "0123456789abcdef".repeat(2);
const dir = mkdtempSync(join(tmpdir(), "chatos-test-"));
const log = join(dir, "calls.log");
const calls = () => readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
let base, api, proc, port;
const boot = async () => {
  proc = start(["--import", pathToFileURL("test/mock-instagram.mjs").href, "build/server.mjs"], { PORT: String(port), HOST: "127.0.0.1", ORIGIN: "", DATA_DIR: join(dir, "data"), SETUP_TOKEN: CODE, MOCK_LOG: log });
  await until(async () => (await fetch(`${base}/healthz`)).ok, "server start").catch((e) => { throw new Error(`${e.message}\n${proc.log}`); });
};
const signed = (payload, secret = APP_SECRET) => {
  const raw = JSON.stringify(payload);
  return fetch(`${base}/webhook/instagram`, { method: "POST", body: raw, headers: { "X-Hub-Signature-256": "sha256=" + createHmac("sha256", secret).update(raw).digest("hex") } });
};

before(async () => {
  port = await freePort();
  base = `http://localhost:${port}`;
  api = client(base);
  await boot();
});
after(async () => {
  await proc?.stop();
  rmSync(dir, { recursive: true, force: true });
});

test("first run: only the setup code creates the owner", async () => {
  const s = await api("/api/auth/state");
  assert.equal(s.data.setupNeeded, true);
  assert.equal(s.data.problem, null);
  const me = { email: "owner@example.com", name: "Owner", password: "a-long-test-password" };
  assert.equal((await api("/api/auth/setup", { ...me, token: "wrong-code-123" })).status, 403);
  assert.equal((await api("/api/auth/setup", { ...me, token: CODE }, { headers: { Origin: "https://evil.example" } })).status, 403);
  assert.equal((await api("/api/auth/setup", { ...me, token: CODE })).status, 200);
  assert.equal((await client(base)("/api/auth/setup", { ...me, email: "b@example.com", token: CODE })).status, 409);
  assert.equal((await api("/api/auth/state")).data.user.role, "owner");
});

test("private data needs a sign-in", async () => {
  for (const p of ["/api/contacts", "/api/settings/general", "/api/instagram/status"]) assert.equal((await client(base)(p)).status, 401, p);
});

test("privacy page shows this install's owner, not the author", async () => {
  const g = (await api("/api/settings/general")).data;
  assert.equal((await api("/api/settings/general", { ...g, businessName: "Sunny <Studio>", contactEmail: "hi@example.com" }, { method: "PUT" })).status, 200);
  const { text } = await api("/privacy");
  assert.match(text, /Sunny &lt;Studio&gt;/);
  assert.match(text, /hi@example\.com/);
  assert.doesNotMatch(text + (await api("/terms")).text, /rahul/i);
});

test("connect Instagram", async () => {
  assert.equal((await api("/api/instagram/meta-config", { appId: "1234567890", configId: "9876543210", appSecret: APP_SECRET })).status, 200);
  const { data } = await api("/api/instagram/status");
  assert.equal(data.meta.webhookUrl, `${base}/webhook/instagram`);
  assert.equal(JSON.stringify(data).includes(APP_SECRET), false);
  const verify = (t) => api(`/webhook/instagram?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=4242`);
  assert.equal((await verify(data.meta.verifyToken)).text, "4242");
  assert.equal((await verify("nope")).status, 403);
  const { url } = (await api("/api/instagram/connect", {})).data;
  const back = await api(`/auth/instagram/callback?code=abc&state=${new URL(url).searchParams.get("state")}`);
  assert.match(back.headers.get("location"), /connected=1/);
  assert.equal((await api("/api/instagram/accounts")).data.accounts[0].username, "sunny.studio");
});

test("a comment with the keyword gets a DM and a public reply", async () => {
  const { id } = (await api("/api/automations", { template: "comment_link" })).data;
  const pub = await api(`/api/automations/${id}/publish`, {});
  assert.equal(pub.status, 200, pub.text);
  const event = { object: "instagram", entry: [{ id: "17840000000000001", time: 1, changes: [{ field: "comments", value: { id: "555", text: "link please", from: { id: "9001", username: "maya" }, media: { id: "777" } } }] }] };
  assert.equal((await signed(event, "f".repeat(32))).status, 401);
  assert.equal((await signed(event)).status, 200);
  const dm = await until(() => calls().find((c) => c.path.endsWith("/messages") && c.body?.recipient?.comment_id === "555"), "the DM");
  const payload = dm.body.message.attachment.payload;
  assert.match(payload.text, /Maya/);
  await until(() => calls().find((c) => c.path === "/555/replies"), "the public reply");
  // The tracked link must use this install's address, even though a background job made it.
  const link = payload.buttons[0].url;
  assert.ok(link.startsWith(`${base}/l/`), link);
  assert.equal((await fetch(link, { redirect: "manual" })).headers.get("location"), "https://example.com");
  // Instagram often sends an event twice. The person must get one DM.
  await signed(event);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(calls().filter((c) => c.body?.recipient?.comment_id === "555").length, 1);
  assert.equal((await api("/api/contacts?sort=recent&page=0")).data.contacts[0].username, "maya");
});

test("dashboard pages load, and files outside dist don't", async () => {
  const home = await api("/");
  assert.match(home.headers.get("content-security-policy"), /script-src 'self'/);
  const js = /src="(\/assets\/[^"]+\.js)"/.exec(home.text)[1];
  assert.match((await api(js)).headers.get("cache-control"), /immutable/);
  assert.equal((await api("/assets/missing.js")).status, 404);
  for (const p of ["/..%2fdata%2fsecrets.json", "/%2e%2e/package.json", "/..%5cpackage.json"]) assert.match((await api(p)).text, /<div id="root">/, p);
  assert.equal((await api("/api/dashboard/overview?range=30d")).status, 200);
});

test("AI is optional", async () => {
  assert.equal((await api("/api/ai")).data.status.provider, "none");
});

test("data and sign-in survive a restart", async () => {
  await proc.stop();
  await boot();
  assert.equal((await api("/api/auth/state")).data.user.email, "owner@example.com");
  assert.equal((await api("/api/instagram/accounts")).data.accounts.length, 1);
});
