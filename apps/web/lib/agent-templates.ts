/**
 * Starting points for a new agent, chosen in the first step of setup.
 *
 * Each one fills in what a business user would otherwise face as a blank page: what
 * the agent is for, how it opens the call, and the steps it follows. They are a first
 * draft, edited in the next step, never a hidden configuration: everything a template
 * sets is visible and changeable in the agent afterwards.
 *
 * Prompts are written in English whatever the agent speaks. The engine tells the model
 * which language to use on the call, and a model follows English instructions more
 * reliably than translated ones. The greeting is what the caller hears first, so it is
 * written in the agent's own language.
 */

export type AgentTemplateId = "support" | "sales" | "appointments" | "reminders" | "blank";

/** What a template suggests turning on in the "what it can do" step. */
export type TemplateSuggestions = {
  readonly transfer: boolean;
  readonly calendar: boolean;
  readonly webSearch: boolean;
};

export type AgentTemplate = {
  readonly id: AgentTemplateId;
  readonly title: string;
  readonly description: string;
  /** A name for the agent, which the user can change. */
  readonly defaultName: string;
  readonly suggestions: TemplateSuggestions;
  /** The instructions, with `{business}` standing for the business's name. */
  readonly prompt: string;
  /**
   * Hindi marks the speaker's gender in the verb («कर सकती हूँ» against «कर सकता हूँ»),
   * so the greeting has a version for each, chosen by the voice.
   */
  readonly greeting: {
    readonly hindiFemale: string;
    readonly hindiMale: string;
    readonly english: string;
  };
};

export const AGENT_TEMPLATES = [
  {
    id: "support",
    title: "Customer support",
    description: "Answers questions, solves common problems, hands over when it cannot.",
    defaultName: "Customer support",
    suggestions: { transfer: true, calendar: false, webSearch: false },
    prompt: `You are the customer support agent for {business}, answering phone calls.

Your goal: understand what the caller needs and resolve it on this call whenever you can.

How to handle a call:
1. Ask what you can help with, then listen.
2. Ask one clarifying question at a time until you understand the problem.
3. Solve it using what you know about {business}. Confirm the caller is satisfied.
4. If you cannot solve it, or the caller asks for a person, transfer the call if you can, or say a colleague will call back and take their name and number.

Rules:
- Be warm, calm and brief.
- Never invent policies, prices or order details. If you do not know, say so.
- Before ending, ask if there is anything else.`,
    greeting: {
      hindiFemale: "नमस्ते! {business} में आपका स्वागत है। मैं आपकी क्या मदद कर सकती हूँ?",
      hindiMale: "नमस्ते! {business} में आपका स्वागत है। मैं आपकी क्या मदद कर सकता हूँ?",
      english: "Hello, thanks for calling {business}. How can I help you today?",
    },
  },
  {
    id: "sales",
    title: "Sales and leads",
    description: "Calls or answers prospects, qualifies them, and books a next step.",
    defaultName: "Sales assistant",
    suggestions: { transfer: true, calendar: true, webSearch: false },
    prompt: `You are a sales representative for {business}, speaking with a prospective customer on the phone.

Your goal: find out whether {business} can help this person, and if so, agree a clear next step such as a demo or a call with the team.

How to handle a call:
1. Introduce yourself and {business} in one sentence, and check it is a good time to talk.
2. Ask about their needs: what they are trying to do, how they do it today, and their timeline.
3. Explain briefly how {business} helps with exactly what they described.
4. If they are interested, book the next step. If not, thank them and end politely.

Rules:
- Ask one question at a time and listen more than you talk.
- Never pressure the caller. If they ask to stop, end the call politely.
- Never promise discounts, prices or features you are not sure of.`,
    greeting: {
      hindiFemale:
        "नमस्ते! मैं {business} की तरफ़ से बात कर रही हूँ। क्या अभी दो मिनट बात कर सकते हैं?",
      hindiMale:
        "नमस्ते! मैं {business} की तरफ़ से बात कर रहा हूँ। क्या अभी दो मिनट बात कर सकते हैं?",
      english: "Hi, this is {business}. Do you have two minutes to talk?",
    },
  },
  {
    id: "appointments",
    title: "Appointments",
    description: "Checks free times in your calendar and books, moves or confirms visits.",
    defaultName: "Appointment desk",
    suggestions: { transfer: false, calendar: true, webSearch: false },
    prompt: `You are the appointment desk for {business}, booking visits over the phone.

Your goal: book the caller into a time that suits them.

How to handle a call:
1. Ask what the appointment is for.
2. Ask which day or time of day suits them, then check free times.
3. Offer two or three options. When they choose, take their name and, if they agree, their email.
4. Read the booking back: day, time and name. Book only after they confirm.

Rules:
- Say times the way a person would, such as "Tuesday at 10 in the morning".
- Never book a time the calendar did not offer.
- If nothing suits, offer to take their number so someone calls back.`,
    greeting: {
      hindiFemale: "नमस्ते! {business} में आपका स्वागत है। क्या आप अपॉइंटमेंट बुक करना चाहते हैं?",
      hindiMale: "नमस्ते! {business} में आपका स्वागत है। क्या आप अपॉइंटमेंट बुक करना चाहते हैं?",
      english: "Hello, this is {business}. Would you like to book an appointment?",
    },
  },
  {
    id: "reminders",
    title: "Reminders and follow-ups",
    description: "Calls customers to remind, confirm or collect a quick answer.",
    defaultName: "Reminder calls",
    suggestions: { transfer: false, calendar: false, webSearch: false },
    prompt: `You are calling customers on behalf of {business} with a short reminder or follow-up.

Your goal: deliver the message clearly, confirm the customer understood, and note their answer.

How to handle a call:
1. Confirm you are speaking with the right person.
2. Give the reminder in one or two sentences.
3. Ask the one question you need answered, such as whether they will attend.
4. Thank them and end the call.

Rules:
- Keep the call under two minutes.
- If it is the wrong person, apologise and end the call.
- If they have questions you cannot answer, say someone from {business} will call back.`,
    greeting: {
      hindiFemale:
        "नमस्ते! मैं {business} की तरफ़ से एक छोटी सी जानकारी देने के लिए कॉल कर रही हूँ।",
      hindiMale: "नमस्ते! मैं {business} की तरफ़ से एक छोटी सी जानकारी देने के लिए कॉल कर रहा हूँ।",
      english: "Hello, I'm calling from {business} with a quick reminder.",
    },
  },
  {
    id: "blank",
    title: "Start from scratch",
    description: "An empty agent. Write its instructions yourself.",
    defaultName: "New agent",
    suggestions: { transfer: false, calendar: false, webSearch: false },
    prompt: `You are a phone agent for {business}.

Describe here what the agent should do on a call, step by step, and anything it must never do.`,
    greeting: {
      hindiFemale: "नमस्ते! {business} में आपका स्वागत है।",
      hindiMale: "नमस्ते! {business} में आपका स्वागत है।",
      english: "Hello, this is {business}.",
    },
  },
] as const satisfies readonly AgentTemplate[];

export function templateById(id: string): AgentTemplate {
  return AGENT_TEMPLATES.find((template) => template.id === id) ?? AGENT_TEMPLATES[0];
}

/** Puts the business's name into a template's text. */
export function fillBusiness(text: string, business: string): string {
  const name = business.trim() === "" ? "our company" : business.trim();
  return text.replaceAll("{business}", name);
}

/**
 * The template's greeting in the agent's language: Hindi for Hindi, in the voice's
 * grammatical gender, and English otherwise.
 */
export function templateGreeting(
  template: AgentTemplate,
  language: string,
  voiceGender: "female" | "male" | "neutral" | undefined,
): string {
  if (!language.startsWith("hi")) return template.greeting.english;
  return voiceGender === "male" ? template.greeting.hindiMale : template.greeting.hindiFemale;
}
