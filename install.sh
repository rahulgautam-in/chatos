#!/usr/bin/env bash
# ChatOS installer for a Linux server. Needs git and Docker with the compose plugin.
#   curl -fsSL https://raw.githubusercontent.com/rahulgautam-in/chatos/main/install.sh -o install.sh
#   bash install.sh chat.example.com
set -euo pipefail
domain="${1:-}"
if [ -z "$domain" ]; then read -rp "Domain that points to this server (e.g. chat.example.com): " domain; fi
[[ "$domain" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || { echo "That doesn't look like a domain: $domain"; exit 1; }
command -v git >/dev/null || { echo "Install git first."; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Install Docker first: https://docs.docker.com/engine/install/"; exit 1; }

dir="${CHATOS_DIR:-$HOME/chatos}"
if [ -d "$dir/.git" ]; then git -C "$dir" pull --ff-only; else git clone --depth 1 https://github.com/rahulgautam-in/chatos.git "$dir"; fi
cd "$dir"
if [ ! -f .env ]; then
  code="$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  (umask 077; printf 'DOMAIN=%s\nSETUP_TOKEN=%s\n' "$domain" "$code" > .env)
fi
docker compose up -d --build
echo
echo "ChatOS is starting at https://$(sed -n 's/^DOMAIN=//p' .env)"
echo "Setup code: $(sed -n 's/^SETUP_TOKEN=//p' .env)"
