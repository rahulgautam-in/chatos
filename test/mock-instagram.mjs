// Loaded before the server in tests: answers every call to Instagram / Meta locally and records it.
import { appendFileSync } from "node:fs";
const real = globalThis.fetch;
const json = (x) => Response.json(x);
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : (input.url ?? input));
  if (!/(facebook|instagram)\.com$/.test(url.hostname)) {
    if (["localhost", "127.0.0.1"].includes(url.hostname)) return real(input, init);
    throw new Error(`blocked in tests: ${url.hostname}`);
  }
  const path = url.pathname.replace(/^\/v[\d.]+/, "");
  const method = init.method ?? "GET";
  appendFileSync(process.env.MOCK_LOG, JSON.stringify({ method, path, query: Object.fromEntries(url.searchParams), body: init.body ? JSON.parse(init.body) : null }) + "\n");
  if (path === "/oauth/access_token") return json({ access_token: "test-access-value" });
  if (path === "/me/assigned_instagram_accounts") return json({ data: [{ id: "17840000000000001", username: "sunny.studio" }] });
  if (path === "/17840000000000001") return json({ id: "17840000000000001", username: "sunny.studio", name: "Sunny Studio", followers_count: 1200 });
  if (path.endsWith("/messages")) return json({ message_id: `mid.${Date.now()}`, recipient_id: "9001" });
  if (path === "/9001") return json({ username: "maya", name: "Maya Lee", is_user_follow_business: true });
  return json({ success: true, data: [] });
};
