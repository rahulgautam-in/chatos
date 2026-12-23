# Troubleshooting

## Installing

| Problem | Fix |
| --- | --- |
| Deploy button: "There was a problem parsing the Wrangler configuration file" | Your network is probably blocking `raw.githubusercontent.com`, which Cloudflare's page needs. Check whether [this file](https://raw.githubusercontent.com/rahulgautam-in/chatos/main/wrangler.jsonc) opens. If not, switch to another network such as a phone hotspot, or [install from a terminal](INSTALL-CLOUDFLARE.md#from-a-terminal) |
| "SETUP_TOKEN is missing" on the first screen | Cloudflare: your Worker → **Settings → Variables and Secrets** → add a secret named `SETUP_TOKEN`, at least 10 characters. Or run `npm run secrets` |
| "ENCRYPTION_KEY is missing" | Run `npm run secrets`. Or create one with `openssl rand -base64 32` and add it as a secret in the same place. Don't change it later |
| I lost my setup code | Before the owner account exists, set a new `SETUP_TOKEN`. Afterwards you don't need it |
| "That setup code is wrong", then "Too many attempts" | Wait 15 minutes and try again |
| Cloudflare error 1102 | The free plan's processing limit. Switch to Workers Paid |
| "Not found" on every page | `ORIGIN` is set to a different address from the one you opened |
| "Bad request origin" when signing in | Open ChatOS at exactly the address in `ORIGIN` |
| Server: the certificate doesn't work | Check that the domain points to the server and that ports 80 and 443 are open. See `docker compose logs caddy` |

## Connecting Instagram

| Problem | Fix |
| --- | --- |
| "Verify and save" fails in Meta | Copy the verify token again. Check that `YOUR-ADDRESS/healthz` shows `{"ok":true}` in a private window |
| The redirect URL isn't allowed | It must match exactly, including `https://`, with no slash at the end |
| No "API setup with Unified login" page | The Meta app needs a business portfolio |
| No Instagram option in the login window | Create a new configuration. Older ones may not be compatible with Instagram login |
| "No Instagram account was shared" | Log in again and tick your Instagram account |

## Automations

| Problem | Fix |
| --- | --- |
| Nothing arrives | Check that the Meta app is **Live** and the webhook fields are subscribed, then use **Re-subscribe** in Settings → Brands. That page also shows the last event received |
| Comments work, DMs don't | Turn on **Allow access to messages** in the Instagram app. If it still fails, try linking a Facebook Page to the account and reconnecting |
| It worked once, then stopped for one person | Comment automations run once per person by default. Change this in the automation |
| Buttons don't show | Instagram shows them in the phone app, not on the web |
| My own comments do nothing | ChatOS ignores your own account. Test from another one |
| The AI doesn't answer | Turn it on in AI Studio. On your own server it needs an Anthropic key |

## Logs

- Cloudflare: `npx wrangler tail`
- Docker: `docker compose logs -f chatos`

Still stuck? [Open an issue](https://github.com/rahulgautam-in/chatos/issues). Remove tokens, secrets and people's messages first.
