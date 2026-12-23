# Updating and backups

Database changes are applied automatically when the new version starts. Make a backup first.

## Update

**Cloudflare, installed with the button.** Your GitHub has its own copy. In a clone of that copy:

```bash
git remote add upstream https://github.com/rahulgautam-in/chatos.git
git fetch upstream
git merge upstream/main --allow-unrelated-histories
git push
```

If `wrangler.jsonc` has a conflict, keep **your** `database_id`. Cloudflare deploys after the push.

**Cloudflare, from a terminal:** `git pull`, `npm install`, `npm run deploy`.

**Server:** `cd ~/chatos && git pull && docker compose up -d --build`.

## Back up

**Cloudflare**

```bash
npx wrangler d1 export DB --remote --output chatos-backup.sql
```

**Docker**

```bash
docker compose stop chatos
docker compose cp chatos:/data ./chatos-backup
docker compose start chatos
```

The backup contains people's messages, and on a server also your encryption key. Keep it private. If the encryption key is ever lost, contacts and automations are fine, but you must reconnect Instagram, save your keys again and set up 2FA again.

## Remove

Disconnect Instagram in **Settings → Brands** first. Then delete the Worker, D1 database and queue in Cloudflare, or run `docker compose down` on a server. Adding `-v` to that command also deletes all data permanently.
