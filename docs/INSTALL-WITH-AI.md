# Install with an AI agent

Works with Claude Code, Codex, Cursor, Gemini CLI, or any agent that can run commands on your computer.

## Copy this prompt

```text
Install ChatOS for me from https://github.com/rahulgautam-in/chatos

Clone the repo, read AGENTS.md, and follow "Installing for a user".
Ask me first whether I want Cloudflare or my own server.
When it is online, give me the address and tell me how to get my setup code.
Then guide me through docs/CONNECT-INSTAGRAM.md one step at a time.
Never ask me to paste passwords or the Meta app secret into this chat.
I will type those into the ChatOS dashboard myself.
```

You still do three things yourself: sign in to Cloudflare when the browser opens, create your owner account, and click through Meta's app setup.

## Run ChatOS from an AI app afterwards

Open **Integrations** in ChatOS and copy your MCP address, `https://your-address/mcp`. Add it as a connector in Claude or ChatGPT, or in Claude Code:

```bash
claude mcp add --transport http chatos https://your-address/mcp
```

Sign in and approve. Then ask things like "Make a comment automation: GUIDE sends my link". You can revoke access at any time in **Integrations**.
