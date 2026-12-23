import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { Tabs, useToast } from "./ui";

export function CopyLine({ value }: { value: string }) {
  const [ok, setOk] = useState(false);
  const toast = useToast();
  return (
    <div className="flex items-center gap-2 rounded-xl border border-line bg-panel-2 py-1.5 pl-3.5 pr-1.5">
      <code className="min-w-0 flex-1 truncate font-mono text-[12.5px]" title={value}>
        {value}
      </code>
      <button
        type="button"
        onClick={() =>
          navigator.clipboard
            .writeText(value)
            .then(() => (setOk(true), setTimeout(() => setOk(false), 1500)))
            .catch(() => toast("Select the text and copy it", "error"))
        }
        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-fg px-3 py-1.5 text-[12.5px] font-medium text-bg"
      >
        {ok ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        {ok ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

const ASK = ["How did my automations do this week?", "Make a comment automation: GUIDE sends my link", "Which chats need a reply?", "Add my new course price to the AI's facts"];

// How to connect an AI app to the ChatOS MCP server. Shown in AI Studio and Integrations.
export function McpConnect() {
  const url = `${window.location.origin}/mcp`;
  const [app, setApp] = useState<"claude" | "chatgpt" | "code" | "other">("claude");
  const steps = {
    claude: ["In Claude, open Settings, then Connectors.", "Choose Add custom connector and paste the address.", "Press Connect and approve it here."],
    chatgpt: ["In ChatGPT, open Settings, then Connectors, and turn on Developer mode under Advanced.", "Create a connector and paste the address.", "Sign in and approve it here."],
    code: ["Run this in your terminal.", "Type /mcp in Claude Code, pick chatos and sign in."],
    other: ["Add the address as a remote (Streamable HTTP) MCP server.", "Sign in when asked, or use an API key from Integrations as a Bearer token."],
  }[app];
  return (
    <div className="space-y-4">
      <Tabs value={app} onChange={setApp} items={[{ value: "claude", label: "Claude" }, { value: "chatgpt", label: "ChatGPT" }, { value: "code", label: "Claude Code" }, { value: "other", label: "Other" }]} />
      <CopyLine value={app === "code" ? `claude mcp add --transport http chatos ${url}` : url} />
      <ol className="space-y-2 text-[13px]">
        {steps.map((t, i) => (
          <li key={t} className="flex gap-2.5">
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-fg/10 text-[11px] font-semibold">{i + 1}</span>
            <span className="text-fg/85">{t}</span>
          </li>
        ))}
      </ol>
      <div>
        <div className="mb-1.5 text-[12.5px] text-muted">Then ask things like</div>
        <div className="flex flex-wrap gap-1.5">
          {ASK.map((a) => (
            <span key={a} className="rounded-lg bg-fg/[0.06] px-2.5 py-1 text-[12.5px] text-fg/85">
              {a}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
