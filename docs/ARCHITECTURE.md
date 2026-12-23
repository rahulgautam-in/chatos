# How it works

```
Instagram ── signed webhook ──▶ worker/index.ts ──▶ queue ──▶ worker/process.ts ──▶ worker/engine.ts ──▶ Instagram
                                      │                                                   │
Dashboard (web/) ◀──── /api/* ────────┤                 SQLite (D1 or a local file) ◀─────┘
AI apps ◀──── /mcp ───────────────────┘
Every minute: delayed steps, scheduled broadcasts, token refresh, cleanup (worker/cron.ts)
```

The same code runs in two places:

| | Cloudflare | Your server |
| --- | --- | --- |
| Entry | `worker/index.ts` | `server/index.ts`, which calls the same Worker code |
| Database | D1 | `node:sqlite`, one file in `DATA_DIR` |
| Queue | Cloudflare Queues | A table in the same file |
| AI without a key | Workers AI | None |
| Secrets | Worker secrets | Environment, or `DATA_DIR/secrets.json` |

- `worker/runtime.ts`: creates and updates the database, and works out the public address.
- `worker/meta.ts`: every call to Instagram's API.
- `shared/flow.ts`: the automation format, used by the builder and the engine.
- `migrations/`: SQL files. To add one, create the next number and list it in `worker/runtime.ts`. Never edit one that has shipped.
