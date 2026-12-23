import { spawn } from "node:child_process";
import { createServer } from "node:net";
export const CODE = "test-setup-code-1";
export const freePort = () => new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
export async function until(f, label, ms = 40_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve().then(f).catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${label}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
export function start(args, env) {
  const p = spawn(process.execPath, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  p.log = "";
  p.stdout.on("data", (d) => (p.log += d));
  p.stderr.on("data", (d) => (p.log += d));
  p.stop = () => new Promise((ok) => (p.exitCode !== null ? ok() : (p.once("exit", ok), p.kill())));
  return p;
}
export function client(base) {
  let cookie = "";
  return async (path, body, { method, headers } = {}) => {
    const res = await fetch(base + path, {
      method: method ?? (body === undefined ? "GET" : "POST"), redirect: "manual",
      headers: { Origin: base, "X-ChatOS": "1", ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie?.().find((c) => c.startsWith("__Host-"));
    if (set) cookie = set.split(";")[0];
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, headers: res.headers, text, data };
  };
}
