// npm run check:secrets: stops keys, tokens and private files from being published. Runs in CI.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
const RULES = [
  ["Anthropic key", /sk-ant-[A-Za-z0-9_-]{20,}/],
  ["Meta access token", /\b(EAA|IGAA|IGQV)[A-Za-z0-9]{40,}/],
  ["ChatOS token", /\bcos_[A-Za-z0-9_-]{30,}/],
  ["GitHub token", /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/],
  ["Private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Filled-in secret", /\b(ENCRYPTION_KEY|SETUP_TOKEN|META_APP_SECRET|ANTHROPIC_API_KEY)["']?\s*[:=]\s*["']?[A-Za-z0-9+/_-]{20,}={0,2}/],
  ["Cloudflare account id", /"account_id"\s*:\s*"[0-9a-f]{32}"/],
  ["Cloudflare database id", /"database_id"\s*:\s*"[0-9a-f-]{36}"/],
];
const PRIVATE = /(^|\/)(\.dev\.vars|\.env|secrets\.json|SETUP-NOTES\.md)$|\.(db|sqlite)(-wal|-shm)?$/;
const bad = [];
for (const f of files) {
  if (PRIVATE.test(f)) bad.push(`${f}: private file`);
  let text;
  try {
    text = readFileSync(f, "utf8");
  } catch {
    continue;
  }
  for (const [name, re] of RULES) if (re.test(text)) bad.push(`${f}: ${name}`);
}
if (bad.length) {
  console.error("Do not publish:\n" + bad.map((b) => `  ${b}`).join("\n"));
  process.exit(1);
}
console.log(`No secrets found in ${files.length} files.`);
