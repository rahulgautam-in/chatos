// npm run deploy: builds the dashboard, deploys to Cloudflare, then adds any missing secret.
// Used by the Deploy to Cloudflare button too. Safe to run again: existing secrets are never changed.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = join(root, "node_modules", "wrangler", "bin", "wrangler.js");
const secretsOnly = process.argv.includes("--secrets-only");
const ci = Boolean(process.env.CI || process.env.WORKERS_CI);
const fail = (msg) => {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
};
if (!existsSync(wrangler)) fail("Dependencies are missing. Run: npm install");

const run = (args, opts = {}) => spawnSync(process.execPath, [wrangler, ...args], { cwd: root, encoding: "utf8", stdio: "inherit", ...opts });

let url = "";
if (!secretsOnly) {
  if (!ci || !existsSync(join(root, "dist", "index.html"))) {
    console.log("▸ Building the dashboard");
    const vite = spawnSync(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "build"], { cwd: root, stdio: "inherit" });
    if (vite.status !== 0) fail("The build failed. The message above says why.");
  }
  // The queue has to exist before the deploy. "Already exists" is fine; the deploy reports real problems.
  console.log("▸ Preparing the queue");
  run(["queues", "create", "chatos-events"], { stdio: "pipe" });
  console.log("▸ Deploying to Cloudflare");
  const d = run(["deploy", "--keep-vars"], { stdio: ["inherit", "pipe", "inherit"] });
  process.stdout.write(d.stdout ?? "");
  if (d.status !== 0) fail("The deploy failed. The message above says why. See docs/TROUBLESHOOTING.md.");
  url = /https:\/\/[^\s]+\.workers\.dev/.exec(d.stdout ?? "")?.[0] ?? "";
}

// Only after a successful deploy, so "not in the list" really means "never set". Guessing here could
// replace the key that unlocks an existing install.
const list = run(["secret", "list", "--format", "json"], { stdio: ["inherit", "pipe", "inherit"] });
let names;
try {
  names = new Set(JSON.parse(list.stdout.slice(list.stdout.indexOf("["))).map((s) => s.name));
} catch {
  fail("Couldn't read the list of secrets, so none were changed. Run: npm run secrets");
}
const put = (name, value) => {
  const r = run(["secret", "put", name], { input: value, stdio: ["pipe", "ignore", "inherit"] });
  if (r.status !== 0) fail(`Couldn't save ${name}. Run: npm run secrets`);
};
if (!names.has("ENCRYPTION_KEY")) {
  put("ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  console.log("▸ Created ENCRYPTION_KEY");
}
let code = "";
if (!names.has("SETUP_TOKEN")) {
  // A build log can be read by others, so automated builds never print a code.
  if (ci) console.log("▸ SETUP_TOKEN is not set yet. Add it in the Cloudflare dashboard: your Worker → Settings → Variables and Secrets.");
  else {
    code = randomBytes(12).toString("hex");
    put("SETUP_TOKEN", code);
  }
}
console.log(`\n✔ ChatOS is ready${url ? `: ${url}` : ""}`);
if (code) console.log(`  Setup code: ${code}\n  Open the address, enter the code and create your owner account.`);
console.log("  Next: connect Instagram in Settings → Brands. Guide: docs/CONNECT-INSTAGRAM.md\n");
