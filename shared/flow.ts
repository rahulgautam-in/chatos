// The automation model, shared by the Worker (runtime) and the dashboard (builder).

export type TriggerType =
  | "comment"
  | "live_comment"
  | "dm_keyword"
  | "story_reply"
  | "story_mention"
  | "welcome"
  | "default"
  | "ref_url"
  | "ice_breaker"
  | "none";

export type MatchMode = "contains" | "exact" | "any" | "ai_intent";

export interface TriggerConfig {
  // comment / live_comment
  postScope?: "any" | "specific" | "next";
  mediaIds?: string[];
  nextPostAfter?: number; // "next post": the first post published after this time gets bound
  publicReplies?: string[]; // one is picked at random and posted under the comment
  replyToComment?: boolean;
  hideComment?: boolean;
  // keywords (comment, dm_keyword, story_reply)
  matchMode?: MatchMode;
  keywords?: string[];
  excludeKeywords?: string[];
  intent?: string; // ai_intent: describe what the person wants, e.g. "asking about pricing"
  // story_reply
  storyScope?: "any" | "specific";
  storyIds?: string[];
  // ref_url
  ref?: string;
  // ice_breaker
  question?: string;
  // Advanced rules, checked before every run (any trigger)
  followersOnly?: boolean; // only people who follow you
  cooldownHours?: number; // when it can run again for the same person (if not "once per person")
  schedule?: { enabled: boolean; days: number[]; start: string; end: string; tz?: string }; // active hours, days 0=Sun
  activeUntil?: number | null; // stop triggering after this time (ms)
  excludeTags?: string[]; // skip people with any of these tags
}

export interface Button {
  id: string;
  title: string;
  type: "url" | "postback";
  url?: string;
}

export interface QuickReply {
  id: string;
  title: string;
}

export type Bubble =
  | { id: string; type: "text"; text: string; buttons?: Button[] }
  | { id: string; type: "image"; url: string }
  | { id: string; type: "video"; url: string }
  | { id: string; type: "card"; title: string; subtitle?: string; image?: string; url?: string; buttons?: Button[] };

export interface MessageData {
  bubbles: Bubble[];
  quickReplies?: QuickReply[];
  typing?: boolean; // show typing dots before each bubble
  waitForReply?: boolean; // treat any reply as continuing to the "next" port
}

export interface ConditionRule {
  field: "tag" | "follows" | "custom_field" | "email" | "phone" | "last_text" | "message_count" | "source" | "verified";
  op: "has" | "not_has" | "eq" | "neq" | "contains" | "gt" | "lt" | "set" | "unset" | "true" | "false";
  key?: string; // custom field key
  value?: string;
}

export type ActionItem =
  | { type: "add_tag"; value: string }
  | { type: "remove_tag"; value: string }
  | { type: "set_field"; key: string; value: string }
  | { type: "clear_field"; key: string }
  | { type: "subscribe" }
  | { type: "unsubscribe" }
  | { type: "pause_automations"; hours: number }
  | { type: "enable_ai" }
  | { type: "disable_ai" }
  | { type: "notify_team"; text: string }
  | { type: "assign"; userId: number | null }
  | { type: "mark_done" }
  | { type: "start_automation"; automationId: number }
  | { type: "webhook"; url: string };

export interface NodeDataMap {
  trigger: { label?: string };
  message: MessageData;
  delay: { amount: number; unit: "seconds" | "minutes" | "hours" | "days" };
  condition: { match: "all" | "any"; rules: ConditionRule[] };
  action: { actions: ActionItem[] };
  randomizer: { branches: { id: string; label: string; weight: number }[] };
  input: {
    question: string;
    fieldKey: string;
    validation: "text" | "email" | "phone" | "number" | "url";
    retryText?: string;
    quickReplies?: QuickReply[];
    timeoutHours?: number;
  };
  ai: {
    mode: "reply" | "classify" | "extract";
    instructions: string;
    categories?: { id: string; label: string }[]; // classify: one port per category + "other"
    fieldKey?: string; // extract: save the extracted value to this field
    useKnowledge?: boolean;
  };
  follow_gate: { askText: string; buttonTitle: string; notYetText?: string };
  goto: { automationId: number };
}

export type NodeType = keyof NodeDataMap;

export interface FlowNode<T extends NodeType = NodeType> {
  id: string;
  type: T;
  position: { x: number; y: number };
  data: NodeDataMap[T];
}

export interface FlowEdge {
  id: string;
  source: string;
  sourceHandle?: string | null; // "next" | button id | quick reply id | "yes"/"no" | branch id | category id
  target: string;
}

export interface Flow {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export const TRIGGER_LABELS: Record<TriggerType, string> = {
  comment: "Post or Reel comments",
  live_comment: "Live comments",
  dm_keyword: "DM keyword",
  story_reply: "Story reply",
  story_mention: "Story mention",
  welcome: "First message (welcome)",
  default: "Default reply",
  ref_url: "ig.me ref link",
  ice_breaker: "Conversation starter",
  none: "Started by another automation",
};

export const LIMITS = {
  textLength: 1000,
  buttonTitle: 20,
  quickReplyTitle: 20,
  buttonsPerMessage: 3,
  quickReplies: 13,
  cardTitle: 80,
};

export function delayMs(d: NodeDataMap["delay"]): number {
  const m = { seconds: 1000, minutes: 60_000, hours: 3_600_000, days: 86_400_000 }[d.unit] ?? 1000;
  return Math.max(0, Math.min(d.amount, 10_000)) * m;
}

// Validates a flow before publishing. Returns human-readable problems.
export function validateFlow(flow: Flow): string[] {
  const errs: string[] = [];
  const ids = new Set(flow.nodes.map((n) => n.id));
  const trigger = flow.nodes.filter((n) => n.type === "trigger");
  if (trigger.length !== 1) errs.push("The automation needs exactly one trigger step.");
  if (flow.nodes.length < 2) errs.push("Add at least one step after the trigger.");
  for (const e of flow.edges) if (!ids.has(e.source) || !ids.has(e.target)) errs.push("A connection points to a step that no longer exists.");
  for (const n of flow.nodes) {
    if (n.type === "message") {
      const d = n.data as MessageData;
      if (!d.bubbles?.length) errs.push("A message step has no content.");
      for (const b of d.bubbles ?? []) {
        if (b.type === "text" && !b.text.trim()) errs.push("A text message is empty.");
        if (b.type === "text" && b.text.length > LIMITS.textLength) errs.push(`A text message is longer than ${LIMITS.textLength} characters.`);
        const buttons = "buttons" in b ? (b.buttons ?? []) : [];
        if (buttons.length > LIMITS.buttonsPerMessage) errs.push("A message has more than 3 buttons.");
        for (const btn of buttons) {
          if (!btn.title.trim()) errs.push("A button has no title.");
          if (btn.title.length > LIMITS.buttonTitle) errs.push(`Button "${btn.title}" is longer than ${LIMITS.buttonTitle} characters.`);
          if (btn.type === "url" && !/^https:\/\/\S+$/i.test(btn.url ?? "")) errs.push(`Button "${btn.title}" needs an https:// link.`);
        }
        if ((b.type === "image" || b.type === "video") && !/^https:\/\/\S+$/i.test(b.url)) errs.push("A media message needs an https:// URL.");
        if (b.type === "card" && !b.title.trim()) errs.push("A card needs a title.");
      }
      if ((d.quickReplies?.length ?? 0) > LIMITS.quickReplies) errs.push("A message has more than 13 quick replies.");
    }
    if (n.type === "input" && !(n.data as NodeDataMap["input"]).question?.trim()) errs.push("A question step has no question.");
    if (n.type === "input" && !(n.data as NodeDataMap["input"]).fieldKey?.trim()) errs.push("A question step needs a field to save the answer to.");
    if (n.type === "ai" && !(n.data as NodeDataMap["ai"]).instructions?.trim()) errs.push("An AI step has no instructions.");
  }
  return [...new Set(errs)];
}

export function emptyFlow(): Flow {
  return { nodes: [{ id: "trigger", type: "trigger", position: { x: 0, y: 0 }, data: {} }], edges: [] };
}
