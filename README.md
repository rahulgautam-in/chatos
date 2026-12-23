![ChatOS: open-source Instagram DM automation. Built by Rahul Gautam](docs/images/banner.png)

# ChatOS

An open-source ManyChat alternative: Instagram DM automation that you own. Someone comments a keyword on your Reel, and ChatOS sends them your link in a DM. It runs on your own Cloudflare account or server, with no per-contact pricing.

**Built by [Rahul Gautam](https://github.com/rahulgautam-in)** · v1.0.1 · [MIT license](LICENSE)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/rahulgautam-in/chatos)

![ChatOS demo: a comment keyword automation, the DM it sends, and the results](docs/images/demo.gif)

## Install

| Where | How | Guide |
| --- | --- | --- |
| **Cloudflare** (easiest) | Click the button above, make up a setup code, deploy | [Cloudflare](docs/INSTALL-CLOUDFLARE.md) |
| **Your own server** | One script, with Docker and automatic HTTPS | [Server](docs/INSTALL-SERVER.md) |
| **With an AI agent** | Paste one prompt into Claude Code, Codex, Cursor or similar | [AI agent](docs/INSTALL-WITH-AI.md) |
| **On your computer** | `npm install`, then `npm run dev` | [Below](#try-it-on-your-computer) |

After installing:

1. Open your ChatOS address, enter your setup code and create your owner account.
2. Go to **Settings → Brands** and follow the seven steps to connect Instagram. They take about 15 minutes, once. ([Written version](docs/CONNECT-INSTAGRAM.md))
3. Go to **Automations → New**, choose "Comment keyword → DM link", add your link and publish.

Meta requires every install to have its own Meta app, so step 2 can't be skipped. You don't need App Review for your own accounts.

## What it does

![The automation builder](docs/images/builder.png)

- **Triggers:** comments on posts, Reels and Lives, DM keywords, story replies and mentions, first message, `ig.me` links, and conversation starters.
- **Visual builder:** messages, buttons, questions that save answers, conditions, delays, A/B splits, a follow gate, tags and webhooks. Ten templates to start from.
- **Live Chat:** every DM and comment in one inbox. The bot pauses when you reply yourself.
- **Contacts:** tags, custom fields, notes, filters and CSV export.
- **Broadcasts:** message everyone inside Instagram's 24-hour window.
- **AI replies (optional):** answers from facts you write, and hands over to you when unsure. Uses your Anthropic key, or Workers AI on Cloudflare.
- **Several accounts and a team:** each Instagram account keeps its own contacts and automations. Five team roles.
- **Works with AI apps:** a built-in MCP server lets Claude, ChatGPT and others run it, after you approve.

| Live Chat | Home |
| --- | --- |
| ![Live Chat](docs/images/inbox.png) | ![Home](docs/images/home.png) |

The demo and screenshots show made-up data.

## Try it on your computer

Needs [Node.js](https://nodejs.org) 22.13 or newer.

```bash
git clone https://github.com/rahulgautam-in/chatos.git
cd chatos
npm install
npm run dev
```

Open http://localhost:8787 and enter the setup code printed in the terminal. You can look around and build automations. Instagram itself only connects to a public https address.

## Security

- Instagram tokens, the Meta app secret and the AI key are encrypted (AES-256-GCM) and never sent to the browser.
- Webhooks are checked against Meta's signature. Passwords are hashed, sign-in attempts are limited, and 2FA is available.
- Your setup code stops anyone else from claiming a new install.
- ChatOS sends no analytics or data to its author.

Found a problem? See [SECURITY.md](SECURITY.md).

## Good to know

- Instagram allows automated DMs only within 24 hours of a person's last message, and one private reply per comment within 7 days. ChatOS follows these rules.
- No official tool can DM people just because they followed you. Instagram doesn't send that event.
- ChatOS isn't affiliated with or endorsed by Meta or Instagram.

## More

[Troubleshooting](docs/TROUBLESHOOTING.md) · [Updating and backups](docs/UPDATING.md) · [How it works](docs/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Images to share](docs/SHARE.md)

Inspired by ManyChat. If you fork ChatOS, please keep the "Built by Rahul Gautam" credit.
