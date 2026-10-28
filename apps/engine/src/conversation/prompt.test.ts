import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultAgentConfig, type AgentConfig, type CampaignBrief } from "@voxai/core";
import {
  agentTimeZone,
  buildMessages,
  campaignInstructions,
  currentDateLine,
  fillVariables,
  INTERRUPTED_MARKER,
  spokenPrefix,
  spokenStyleRules,
  systemPrompt,
  type Exchange,
} from "./prompt.js";

const config: AgentConfig = defaultAgentConfig;

// ------------------------------------------------------------------ today's date

test("the agent is told today's date in its own time zone", () => {
  // 01:30 on the 26th in Kolkata, still the 25th in UTC.
  const now = new Date("2026-10-25T20:00:00Z");
  assert.equal(
    currentDateLine("Asia/Kolkata", now),
    'Today is Monday, 26 October 2026 (Asia/Kolkata). Work out "today", "tomorrow" and weekdays from this date. This is for your reference: never say the date unless the caller asks for it or it is part of what you are arranging.',
  );
  assert.match(currentDateLine("UTC", now), /^Today is Sunday, 25 October 2026 \(UTC\)/);
});

test("the date's time zone is the calendar's, then the calls' fallback, then UTC", () => {
  assert.equal(agentTimeZone(config), "UTC");
  const guarded: AgentConfig = {
    ...config,
    guardrails: {
      callStartHour: 9,
      callEndHour: 21,
      fallbackTimezone: "Asia/Kolkata",
      enabled: true,
    },
  };
  assert.equal(agentTimeZone(guarded), "Asia/Kolkata");
  const withCalendar: AgentConfig = {
    ...guarded,
    calendar: { provider: "google-calendar", eventTypeId: "primary", timeZone: "Asia/Dubai" },
  };
  assert.equal(agentTimeZone(withCalendar), "Asia/Dubai");
});

// ------------------------------------------------------------------ variables

test("fills variables in a prompt", () => {
  assert.equal(
    fillVariables("Hello {firstName}, calling about order {orderId}.", {
      firstName: "Priya",
      orderId: "A-1234",
    }),
    "Hello Priya, calling about order A-1234.",
  );
});

test("an unknown variable is left standing rather than blanked", () => {
  // "Hello {firstName}" is obviously broken to whoever hears it; "Hello " sounds like a bug
  // we chose not to notice.
  assert.equal(fillVariables("Hello {firstName}.", {}), "Hello {firstName}.");
});

test("a variable's value cannot introduce another placeholder", () => {
  // Single-pass, same as the tool templater: a campaign CSV must not be able to reach a
  // variable it was not given.
  assert.equal(
    fillVariables("Note: {note}", { note: "{secret}", secret: "leaked" }),
    "Note: {secret}",
  );
});

// -------------------------------------------------------------- system prompt

test("the suffix is appended after the agent's own prompt", () => {
  // `systemPromptSuffix` is documented as extra instructions appended after the system
  // prompt. Its whole purpose is to override what came before, and an instruction that
  // precedes the thing it modifies is routinely ignored.
  const prompt = systemPrompt({
    basePrompt: "You are a support agent.",
    localizedPrompts: {},
    language: "en-US",
    config: {
      ...config,
      llm: { ...config.llm, systemPromptSuffix: "Keep replies to one sentence." },
    },
    variables: {},
  });

  assert.equal(prompt, "You are a support agent.\n\nKeep replies to one sentence.");
});

test("no suffix leaves the prompt untouched", () => {
  const prompt = systemPrompt({
    basePrompt: "You are a support agent.",
    localizedPrompts: {},
    language: "en-US",
    config,
    variables: {},
  });

  assert.equal(prompt, "You are a support agent.");
});

test("a call's variables the prompt does not use are given to the model as call details", () => {
  const prompt = systemPrompt({
    basePrompt: "You are calling about {product}.",
    localizedPrompts: {},
    language: "en-US",
    config,
    variables: { product: "solar panels", name: "Bulbula", empty: " " },
  });

  assert.equal(
    prompt,
    "You are calling about solar panels.\n\nDetails about this call, such as the name of the person you are speaking with. Use them naturally where they fit:\n- name: Bulbula",
  );
});

test("a localized prompt replaces the base for that language", () => {
  const prompt = systemPrompt({
    basePrompt: "You are a support agent.",
    localizedPrompts: { "hi-IN": "आप एक सहायक हैं।" },
    language: "hi-IN",
    config,
    variables: {},
  });

  assert.equal(prompt, "आप एक सहायक हैं।");
});

test("a bare-language override serves a regional variant", () => {
  // An agent with an `en` override should serve a caller detected as `en-IN`: the
  // alternative is falling back to a prompt in the wrong language entirely.
  const prompt = systemPrompt({
    basePrompt: "fallback",
    localizedPrompts: { en: "English prompt" },
    language: "en-IN",
    config,
    variables: {},
  });

  assert.equal(prompt, "English prompt");
});

test("an exact tag beats the bare language", () => {
  const prompt = systemPrompt({
    basePrompt: "fallback",
    localizedPrompts: { en: "generic English", "en-IN": "Indian English" },
    language: "en-IN",
    config,
    variables: {},
  });

  assert.equal(prompt, "Indian English");
});

test("variables are filled in the system prompt too", () => {
  const prompt = systemPrompt({
    basePrompt: "You are calling {firstName} about {orderId}.",
    localizedPrompts: {},
    language: "en-US",
    config,
    variables: { firstName: "Priya", orderId: "A-1" },
  });

  assert.equal(prompt, "You are calling Priya about A-1.");
});

test("the phone-call rules match the agent's grammar to its voice", () => {
  assert.match(spokenStyleRules("hi-IN", "female"), /feminine forms.*मैं कर रही हूँ/);
  assert.match(spokenStyleRules("hi-IN", "male"), /masculine forms.*मैं कर रहा हूँ/);
  // A voice of unknown gender gets no rule, rather than a guess.
  assert.doesNotMatch(spokenStyleRules("hi-IN"), /feminine|masculine/);
  assert.doesNotMatch(spokenStyleRules("hi-IN", "neutral"), /feminine|masculine/);
});

test("the phone-call rules name the agent's language", () => {
  assert.match(spokenStyleRules("hi-IN"), /Speak Hindi unless/);
  assert.match(spokenStyleRules("ta-IN"), /Speak Tamil unless/);
});

// ------------------------------------------------------------------- messages

test("the system prompt is always exactly one leading message", () => {
  // Providers differ on whether they accept several, and the ones that do concatenate them
  // anyway, so one message is the only form that behaves identically everywhere.
  const messages = buildMessages({ systemPrompt: "You are an agent.", history: [] });

  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0], { role: "system", content: "You are an agent." });
});

test("history alternates into user and assistant messages", () => {
  const history: readonly Exchange[] = [
    { role: "user", text: "what are your hours?" },
    { role: "agent", text: "We're open nine to five.", interrupted: false },
    { role: "user", text: "and on Sunday?" },
  ];

  const messages = buildMessages({ systemPrompt: "sys", history });

  assert.deepEqual(messages, [
    { role: "system", content: "sys" },
    { role: "user", content: "what are your hours?" },
    { role: "assistant", content: "We're open nine to five." },
    { role: "user", content: "and on Sunday?" },
  ]);
});

test("an interrupted agent turn is marked so the model knows it was cut off", () => {
  // Without the marker the model sees a reply trailing off mid-sentence and often simply
  // continues it next turn, talking past whatever the caller interrupted to say.
  const messages = buildMessages({
    systemPrompt: "sys",
    history: [
      { role: "user", text: "tell me about your returns policy" },
      { role: "agent", text: "Of course, our policy is that", interrupted: true },
      { role: "user", text: "actually never mind" },
    ],
  });

  assert.equal(messages[2]?.role, "assistant");
  assert.equal(
    messages[2]?.role === "assistant" && messages[2].content,
    "Of course, our policy is that [interrupted]",
  );
});

test("the model is told what the interruption marker means and not to write it", () => {
  // A bare dash once read as the agent's own style: on a Hindi call it wrote its cut-off
  // "नमस्ते, मैं —" as eleven replies in a row.
  const rules = spokenStyleRules("hi-IN");
  assert.equal(rules.includes(INTERRUPTED_MARKER), true);
  assert.match(rules, /Never write \[interrupted\] yourself/);
});

test("an agent turn that produced no audio is dropped entirely", () => {
  // Several providers reject an empty assistant message, and it carries no information.
  const messages = buildMessages({
    systemPrompt: "sys",
    history: [
      { role: "user", text: "hello" },
      { role: "agent", text: "", interrupted: true },
      { role: "user", text: "are you there?" },
    ],
  });

  assert.deepEqual(messages, [
    { role: "system", content: "sys" },
    { role: "user", content: "hello" },
    { role: "user", content: "are you there?" },
  ]);
});

test("a tool call and its result round-trip into the history", () => {
  const messages = buildMessages({
    systemPrompt: "sys",
    history: [
      { role: "user", text: "where is order A-1?" },
      {
        role: "agent",
        text: "",
        interrupted: false,
        toolCalls: [{ id: "call_1", name: "lookup_order", argumentsJson: '{"orderId":"A-1"}' }],
      },
      {
        role: "tool",
        toolCallId: "call_1",
        toolName: "lookup_order",
        content: '{"status":"shipped"}',
      },
    ],
  });

  // An assistant turn carrying only tool calls keeps its empty content rather than being
  // dropped: the tool result that follows references its id, and removing the call would
  // leave an orphaned `tool` message that every provider rejects.
  assert.equal(messages[2]?.role, "assistant");
  assert.equal(
    messages[2]?.role === "assistant" && messages[2].toolCalls?.[0]?.name,
    "lookup_order",
  );
  assert.deepEqual(messages[3], {
    role: "tool",
    toolCallId: "call_1",
    toolName: "lookup_order",
    content: '{"status":"shipped"}',
  });
});

// -------------------------------------------------------------- spoken prefix

test("a reply cut off early reports only what was heard", () => {
  const text = "We are open from nine in the morning until five in the afternoon.";
  // Roughly a second of speech at a natural pace.
  const heard = spokenPrefix({ text, spokenMs: 1_000, speed: 1 });

  assert.equal(text.startsWith(heard), true);
  assert.equal(heard.length < text.length, true);
  assert.equal(heard.length > 0, true);
});

test("a reply that finished reports the whole text", () => {
  const text = "We're open nine to five.";
  assert.equal(spokenPrefix({ text, spokenMs: 30_000, speed: 1 }), text);
});

test("nothing spoken reports nothing heard", () => {
  // The caller interrupted before any audio reached them, so the model must not be told it
  // said anything — otherwise it believes it already answered and will not repeat itself.
  assert.equal(spokenPrefix({ text: "We're open nine to five.", spokenMs: 0, speed: 1 }), "");
});

test("the prefix is cut at a word boundary", () => {
  const text = "We are open from nine until five";
  const heard = spokenPrefix({ text, spokenMs: 900, speed: 1 });

  // Mid-word truncation reads to the model as a typo and occasionally provokes it to
  // "correct" the word on its next turn.
  assert.equal(heard.endsWith(" "), false);
  assert.equal(text.startsWith(heard), true);
  const nextCharacter = text.slice(heard.length, heard.length + 1);
  assert.equal(nextCharacter === "" || nextCharacter === " ", true);
});

test("a Hindi reply is measured in letters, not code units", () => {
  // The call that found this: about two seconds of speech was recorded as only «नमस्ते, मैं»,
  // because each Devanagari syllable is several UTF-16 code units.
  const text = "नमस्ते, मैं FuturixAI से बात कर रही हूँ। बताइए, मैं आपकी क्या मदद कर सकती हूँ?";
  const heard = spokenPrefix({ text, spokenMs: 2_000, speed: 1 });

  assert.equal(text.startsWith(heard), true);
  assert.equal(heard.startsWith("नमस्ते, मैं FuturixAI से"), true);
  assert.equal(heard.length < text.length, true);
});

test("a faster speaking rate means more was heard in the same time", () => {
  const text = "We are open from nine in the morning until five in the afternoon.";
  const normal = spokenPrefix({ text, spokenMs: 1_000, speed: 1 });
  const fast = spokenPrefix({ text, spokenMs: 1_000, speed: 1.5 });

  assert.equal(fast.length > normal.length, true);
});

// ------------------------------------------------------------------- campaign

const debtBrief: CampaignBrief = {
  goal: "Remind {name} that their EMI of {amount_due} is overdue and agree a date to pay.",
  fields: [
    {
      key: "promised_to_pay",
      label: "Promised to pay",
      description: "Whether they agree to pay.",
      type: "yes_no",
      required: true,
      options: [],
    },
    {
      key: "payment_mode",
      label: "Payment mode",
      description: "",
      type: "choice",
      required: false,
      options: ["UPI", "Card", "Branch"],
    },
  ],
  outcomes: [],
};

test("a campaign's goal and fields come last in the prompt, with the contact filled in", () => {
  const prompt = systemPrompt({
    basePrompt: "You are Aarti from Acme Finance.",
    localizedPrompts: {},
    language: "hi-IN",
    config,
    variables: { name: "Ravi", amount_due: "₹4,500" },
    campaign: debtBrief,
  });

  assert.ok(prompt.startsWith("You are Aarti from Acme Finance."));
  assert.match(prompt, /Remind Ravi that their EMI of ₹4,500 is overdue/);
  assert.match(
    prompt,
    /- Promised to pay: yes or no\. Whether they agree to pay\. This one is needed/,
  );
  assert.match(prompt, /- Payment mode: one of a few answers \(one of: UPI, Card, Branch\)\./);
  // The variables used by the goal are not listed again as unused details.
  assert.doesNotMatch(prompt, /- name: Ravi/);
});

test("a call with no campaign, or an empty brief, gets no campaign section", () => {
  const plain = systemPrompt({
    basePrompt: "You are Aarti.",
    localizedPrompts: {},
    language: "en-US",
    config,
    variables: {},
  });
  assert.equal(plain, "You are Aarti.");
  assert.equal(campaignInstructions({ goal: "", fields: [], outcomes: [] }), "");
});
