import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * One message in a chat-style conversation: the agent's on the left, the person's on
 * the right, each its own shape.
 *
 * Interaction design from ElevenLabs UI's `Message`: the two speakers are told apart
 * by alignment and fill before a word is read, and a `flat` variant drops the agent's
 * bubble entirely so long answers read as text rather than as a speech balloon. Built
 * with the transcript turn's colors, a saffron bubble for the agent and a grey one for
 * the person, so a message here and a turn there agree.
 *
 * For a short exchange, such as a test chat or a preview of a greeting. A full call
 * transcript, with latency and interruptions per turn, is `TranscriptView`.
 */

const bubble = cva(
  "flex flex-col gap-2 rounded-lg border text-body text-foreground break-words max-w-[80%] px-4 py-3",
  {
    variants: {
      role: {
        user: "border-border-default bg-speaker-user-subtle",
        agent: "border-voice-border bg-speaker-agent-subtle",
      },
      variant: {
        contained: "",
        // No bubble for the agent, which then runs the full width. Only the agent
        // has a flat form: the person's message stays a bubble.
        flat: "",
      },
    },
    compoundVariants: [
      {
        role: "agent",
        variant: "flat",
        className: "border-transparent bg-transparent px-0 py-0 max-w-full",
      },
    ],
    defaultVariants: { role: "agent", variant: "contained" },
  },
);

export type MessageRole = NonNullable<VariantProps<typeof bubble>["role"]>;

export type MessageBubbleProps = {
  role: MessageRole;
  variant?: "contained" | "flat";
  /** A glyph or initials beside the bubble, for the agent. Decorative. */
  avatar?: React.ReactNode;
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function MessageBubble({
  role,
  variant = "contained",
  avatar,
  children,
  className,
}: MessageBubbleProps) {
  return (
    <div
      className={cn(
        "flex w-full items-end gap-2",
        role === "user" ? "justify-end" : "justify-start",
        className,
      )}
    >
      {avatar === undefined || role === "user" ? null : (
        <span
          aria-hidden="true"
          className="inline-flex shrink-0 items-center justify-center size-8 rounded-full border border-voice-border bg-voice-subtle text-voice-foreground text-caption font-medium"
        >
          {avatar}
        </span>
      )}
      {/* Through `cn` so the flat variant's `px-0` and `border-transparent` replace the
          bubble's own instead of racing them in the stylesheet. */}
      <div className={cn(bubble({ role, variant }))}>{children}</div>
    </div>
  );
}
