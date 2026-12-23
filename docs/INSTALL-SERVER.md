# Install on your own server

For any Linux server: Hetzner, DigitalOcean, AWS, Hostinger VPS or a home server. You need:

- a domain or subdomain pointing to the server (a DNS **A record**)
- ports **80** and **443** open
- `git` and [Docker](https://docs.docker.com/engine/install/)

## With the script

```bash
curl -fsSL https://raw.githubusercontent.com/rahulgautam-in/chatos/main/install.sh -o install.sh
bash install.sh chat.yourdomain.com
```

It downloads ChatOS to `~/chatos`, starts it with automatic HTTPS, and prints your setup code. Open your domain, enter the code, create your owner account and [connect Instagram](CONNECT-INSTAGRAM.md).

## With Docker Compose, by hand

```bash
git clone https://github.com/rahulgautam-in/chatos.git
cd chatos
cp .env.example .env    # set DOMAIN and SETUP_TOKEN
docker compose up -d --build
```

## Without Docker

Needs Node.js 22.13 or newer, and a reverse proxy that handles HTTPS (Caddy, nginx, Cloudflare Tunnel).

```bash
npm install
npm run build:server
ORIGIN=https://chat.yourdomain.com HOST=127.0.0.1 TRUST_PROXY=1 npm start
```

The proxy must send the visitor's address in `X-Forwarded-For`. Keep the process running with systemd or pm2.

| Setting | Meaning |
| --- | --- |
| `ORIGIN` | Your public address, starting with `https://`. Required unless you're only trying it on localhost |
| `SETUP_TOKEN` | Your setup code. If empty, one is created and printed at the first start |
| `DATA_DIR` | Where the database and encryption key live. Default `./data` (in Docker, the `chatos_data` volume) |
| `PORT`, `HOST` | Default `8787` and `0.0.0.0` |
| `TRUST_PROXY` | `1` only when a proxy sits in front. Otherwise visitors could fake their address |
| `ENCRYPTION_KEY` | Optional: 32 bytes in base64. If empty, one is created and saved in `DATA_DIR` |
| `META_APP_SECRET`, `ANTHROPIC_API_KEY` | Optional. You can save both in the dashboard instead |

Run only one copy of the server per data folder. AI replies on your own server need an Anthropic key.

**Shared hosting** (plain PHP or cPanel plans) can't run ChatOS. Use Cloudflare instead.
