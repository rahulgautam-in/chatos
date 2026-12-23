# Install on Cloudflare

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and a GitHub account.

## With the button

1. Click **[Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/rahulgautam-in/chatos)** and sign in. Cloudflare makes your own copy of the code in your GitHub.
2. At **SETUP_TOKEN**, make up a setup code of at least 10 characters. Write it down.
3. Leave everything else as it is, and deploy. Cloudflare creates the database and the queue.
4. Open the `https://chatos.….workers.dev` address it shows. Enter your setup code and create your owner account.
5. [Connect Instagram](CONNECT-INSTAGRAM.md).

If the button says there was a problem parsing the configuration file, your network is probably blocking a GitHub address. Try a phone hotspot, or install from a terminal.

## From a terminal

```bash
git clone https://github.com/rahulgautam-in/chatos.git
cd chatos
npm install
npx wrangler login
npm run deploy
```

At the end it prints your address and a setup code. Running `npm run deploy` again later is safe. It never replaces existing secrets.

## Use your own domain (optional)

Do this **before** connecting Instagram, because Meta stores your address. The domain must be on Cloudflare.

1. In `wrangler.jsonc`, uncomment `routes` and `ORIGIN`, and put your domain in both, for example `chat.yourdomain.com` and `https://chat.yourdomain.com`.
2. Run `npm run deploy`, or push the change to GitHub.

With `ORIGIN` set, ChatOS answers only on that address. If you change the address after connecting, update the redirect URL and the webhook URL in your Meta app too.

## Cost

ChatOS uses Workers, D1, Queues and, optionally, Workers AI. All have free allowances. The free plan allows 10 ms of processing time per request and 10,000 queue operations a day (about 3,300 Instagram events). If you see "exceeded CPU time" (error 1102), or your account is busy, switch to the Workers Paid plan. See [Cloudflare's pricing](https://developers.cloudflare.com/workers/platform/pricing/).
