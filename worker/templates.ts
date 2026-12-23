// Ready-made automations (the Manychat-style template gallery).
import type { Flow, FlowEdge, FlowNode, TriggerConfig, TriggerType } from "../shared/flow";

export interface Template {
  id: string;
  name: string;
  description: string;
  category: "Grow" | "Convert" | "Engage" | "AI";
  trigger_type: TriggerType;
  trigger_config: TriggerConfig;
  flow: Flow;
}

const X = 340;
const n = (id: string, type: FlowNode["type"], col: number, row: number, data: unknown): FlowNode => ({ id, type, position: { x: col * X, y: row * 180 }, data: data as never });
const e = (source: string, target: string, sourceHandle = "next"): FlowEdge => ({ id: `${source}-${sourceHandle}-${target}`, source, target, sourceHandle });
const LINK = "https://example.com";
const REPLIES = ["Sent you a DM 📩", "Check your DMs! 🙌", "Just sent it over ✨"];

export const TEMPLATES: Template[] = [
  {
    id: "comment_link",
    name: "Comment keyword → DM link",
    description: "Someone comments a keyword on your post or reel and instantly gets your link in DMs, plus a public reply.",
    category: "Grow",
    trigger_type: "comment",
    trigger_config: { postScope: "any", matchMode: "contains", keywords: ["LINK"], publicReplies: REPLIES, replyToComment: true },
    flow: {
      nodes: [
        n("trigger", "trigger", 0, 0, {}),
        n("m1", "message", 1, 0, { bubbles: [{ id: "b1", type: "text", text: "Hey {{first_name}}! 👋 Here's the link you asked for 👇", buttons: [{ id: "btn1", type: "url", title: "Open the link", url: LINK }] }] }),
      ],
      edges: [e("trigger", "m1")],
    },
  },
  {
    id: "comment_follow_gate",
    name: "Comment → Follow gate → Link",
    description: "Only sends the freebie to people who follow you. Non-followers are asked to follow first, then tap to get it.",
    category: "Grow",
    trigger_type: "comment",
    trigger_config: { postScope: "any", matchMode: "contains", keywords: ["GUIDE"], publicReplies: REPLIES, replyToComment: true },
    flow: {
      nodes: [
        n("trigger", "trigger", 0, 0, {}),
        n("m1", "message", 1, 0, { bubbles: [{ id: "b1", type: "text", text: "Hey {{first_name}}! Thanks for the comment 🙌 Tap below and I'll send the guide.", buttons: [{ id: "send", type: "postback", title: "Send me the guide" }] }] }),
        n("fg", "follow_gate", 2, 0, { askText: "Almost there! Follow the account first, then tap the button 👇", buttonTitle: "I followed ✅", notYetText: "Hmm, I can't see the follow yet 👀 Follow, then tap again." }),
        n("m2", "message", 3, 0, { bubbles: [{ id: "b2", type: "text", text: "Here it is 🎁 Enjoy!", buttons: [{ id: "btn2", type: "url", title: "Get the guide", url: LINK }] }] }),
        n("a1", "action", 4, 0, { actions: [{ type: "add_tag", value: "guide-lead" }] }),
      ],
      edges: [e("trigger", "m1"), e("m1", "fg", "send"), e("fg", "m2"), e("m2", "a1")],
    },
  },
  {
    id: "comment_email",
    name: "Lead magnet: collect email",
    description: "Comment → DM → ask for their email → save it to the contact → send the freebie. Builds your email list from Instagram.",
    category: "Convert",
    trigger_type: "comment",
    trigger_config: { postScope: "any", matchMode: "contains", keywords: ["FREE"], publicReplies: REPLIES, replyToComment: true },
    flow: {
      nodes: [
        n("trigger", "trigger", 0, 0, {}),
        n("m1", "message", 1, 0, { bubbles: [{ id: "b1", type: "text", text: "Hey {{first_name}}! Want me to send the free resource? 🎁", buttons: [{ id: "yes", type: "postback", title: "Yes please!" }] }] }),
        n("q1", "input", 2, 0, { question: "Awesome! What's the best email to send it to? 📧", fieldKey: "email", validation: "email", retryText: "That email doesn't look right, mind checking it? 🙏" }),
        n("a1", "action", 3, 0, { actions: [{ type: "add_tag", value: "email-lead" }] }),
        n("m2", "message", 4, 0, { bubbles: [{ id: "b2", type: "text", text: "Done! Sent to {{email}} ✅ You can also grab it right here:", buttons: [{ id: "btn", type: "url", title: "Download", url: LINK }] }] }),
      ],
      edges: [e("trigger", "m1"), e("m1", "q1", "yes"), e("q1", "a1"), e("a1", "m2")],
    },
  },
  {
    id: "story_reply",
    name: "Story reply → Thank you + link",
    description: "Anyone who replies to your story gets a thank-you DM with a link, and is tagged as a story engager.",
    category: "Engage",
    trigger_type: "story_reply",
    trigger_config: { storyScope: "any", matchMode: "any", keywords: [] },
    flow: {
      nodes: [
        n("trigger", "trigger", 0, 0, {}),
        n("m1", "message", 1, 0, { bubbles: [{ id: "b1", type: "text", text: "Thanks for replying to my story {{first_name}} 💜 Here's something you'll like:", buttons: [{ id: "btn", type: "url", title: "Check it out", url: LINK }] }] }),
        n("a1", "action", 2, 0, { actions: [{ type: "add_tag", value: "story-engager" }] }),
      ],
      edges: [e("trigger", "m1"), e("m1", "a1")],
    },
  },
  {
    id: "story_mention",
    name: "Story mention → Thank you",
    description: "Automatically thank people who mention you in their story.",
    category: "Engage",
    trigger_type: "story_mention",
    trigger_config: {},
    flow: {
      nodes: [
        n("trigger", "trigger", 0, 0, {}),
        n("m1", "message", 1, 0, { bubbles: [{ id: "b1", type: "text", text: "Thank you so much for the mention {{first_name}}! 🙏✨ It means a lot." }] }),
        n("a1", "action", 2, 0, { actions: [{ type: "add_tag", value: "mentioned-me" }] }),
      ],
      edges: [e("trigger", "m1"), e("m1", "a1")],
    },
  },
  {
    id: "welcome",
    name: "Welcome message with menu",
    description: "Greets first-time DMs and lets them pick what they need with quick replies.",
    category: "Engage",
    trigger_type: "welcome",
    trigger_config: {},
    flow: {
      nodes: [
        n("trigger", "trigger", 0, 0, {}),
        n("m1", "message", 1, 0, {
          bubbles: [{ id: "b1", type: "text", text: "Hey {{first_name}}! 👋 Thanks for reaching out. What can I help you with?" }],
          quickReplies: [
            { id: "q_free", title: "Free resources" },
            { id: "q_work", title: "Work with me" },
            { id: "q_other", title: "Something else" },
          ],
        }),
        n("m2", "message", 2, -1, { bubbles: [{ id: "b2", type: "text", text: "Here are my best free resources 👇", buttons: [{ id: "btn", type: "url", title: "Resources", url: `${LINK}/resources` }] }] }),
        n("m3", "message", 2, 0, { bubbles: [{ id: "b3", type: "text", text: "Love that! Tell me a bit about what you're working on and I'll get back to you personally 🙌" }] }),
        n("a3", "action", 3, 0, { actions: [{ type: "add_tag", value: "hot-lead" }, { type: "notify_team", text: "New 'work with me' lead" }] }),
        n("m4", "message", 2, 1, { bubbles: [{ id: "b4", type: "text", text: "Sure, just type your question and I'll reply as soon as I can 😊" }] }),
      ],
      edges: [e("trigger", "m1"), e("m1", "m2", "q_free"), e("m1", "m3", "q_work"), e("m3", "a3"), e("m1", "m4", "q_other")],
    },
  },
  {
    id: "dm_keyword",
    name: "DM keyword → Instant answer",
    description: "When someone DMs a keyword (e.g. PRICE), reply instantly with the answer and a button.",
    category: "Convert",
    trigger_type: "dm_keyword",
    trigger_config: { matchMode: "contains", keywords: ["price", "pricing", "cost"] },
    flow: {
      nodes: [
        n("trigger", "trigger", 0, 0, {}),
        n("m1", "message", 1, 0, { bubbles: [{ id: "b1", type: "text", text: "Great question! Here are all the details and pricing 👇", buttons: [{ id: "btn", type: "url", title: "See pricing", url: LINK }] }] }),
      ],
      edges: [e("trigger", "m1")],
    },
  },
  {
    id: "ai_default",
    name: "AI assistant for every other DM",
    description: "Any DM no other automation handles is answered by your AI assistant, using your knowledge base. Hands off to you when unsure.",
    category: "AI",
    trigger_type: "default",
    trigger_config: {},
    flow: {
      nodes: [
        n("trigger", "trigger", 0, 0, {}),
        n("ai1", "ai", 1, 0, { mode: "reply", instructions: "Answer the person's question helpfully using the knowledge base. If they seem interested in buying, share the main link.", useKnowledge: true }),
      ],
      edges: [e("trigger", "ai1")],
    },
  },
  {
    id: "ai_qualify",
    name: "AI lead qualifier",
    description: "AI reads the message, sorts people into 'ready to buy', 'has questions' or 'just browsing', and sends each the right reply.",
    category: "AI",
    trigger_type: "dm_keyword",
    trigger_config: { matchMode: "ai_intent", intent: "interested in buying, working together, or asking about a product or service", keywords: [] },
    flow: {
      nodes: [
        n("trigger", "trigger", 0, 0, {}),
        n("ai1", "ai", 1, 0, {
          mode: "classify",
          instructions: "Sort the lead",
          categories: [
            { id: "buy", label: "Ready to buy or wants to start" },
            { id: "questions", label: "Has questions before deciding" },
          ],
        }),
        n("m1", "message", 2, -1, { bubbles: [{ id: "b1", type: "text", text: "Amazing, let's get you started 🚀", buttons: [{ id: "btn", type: "url", title: "Start here", url: LINK }] }] }),
        n("a1", "action", 3, -1, { actions: [{ type: "add_tag", value: "hot-lead" }] }),
        n("ai2", "ai", 2, 0, { mode: "reply", instructions: "Answer their questions using the knowledge base, then ask if they'd like the link.", useKnowledge: true }),
        n("m3", "message", 2, 1, { bubbles: [{ id: "b3", type: "text", text: "No worries! Here's a free resource in the meantime 💜", buttons: [{ id: "btn3", type: "url", title: "Free resource", url: `${LINK}/resources` }] }] }),
      ],
      edges: [e("trigger", "ai1"), e("ai1", "m1", "buy"), e("m1", "a1"), e("ai1", "ai2", "questions"), e("ai1", "m3", "other")],
    },
  },
  {
    id: "ref_link",
    name: "ig.me link from your bio or ads",
    description: "Share ig.me/m/yourname?ref=start anywhere. Anyone who opens it gets this flow.",
    category: "Grow",
    trigger_type: "ref_url",
    trigger_config: { ref: "start" },
    flow: {
      nodes: [
        n("trigger", "trigger", 0, 0, {}),
        n("m1", "message", 1, 0, { bubbles: [{ id: "b1", type: "text", text: "Welcome! 🎉 You found the secret link. Here's your gift:", buttons: [{ id: "btn", type: "url", title: "Claim it", url: LINK }] }] }),
      ],
      edges: [e("trigger", "m1")],
    },
  },
];
