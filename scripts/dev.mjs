// npm run dev: build and run ChatOS on this computer at http://localhost:8787 (data in ./data).
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const b = spawnSync("npm run build:server", { cwd: root, stdio: "inherit", shell: true });
if (b.status !== 0) process.exit(b.status ?? 1);
await import("../build/server.mjs");
