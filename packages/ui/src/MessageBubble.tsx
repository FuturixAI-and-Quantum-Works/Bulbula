import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * One message in a chat-style conversation: the agent's on the left, the person's on
 * the right, each its own shape.
 *
 * Interaction design from ElevenLabs UI's `Message`: the two speakers are told apart
 * by alignment and fill before a word is read, the person's bubble is the strong
 * one, and a `flat` variant drops the agent's bubble entirely so long answers read
 * as text rather than as a speech balloon. Rebuilt on tokens, with the speaker colors
 * the voice screens already use, so a message here and a transcript turn there agree.
 *
 * For a short exchange, such as a test chat or a preview of a greeting. A full call
 * transcript, with latency and interruptions per turn, is `TranscriptView`.
 */

const bubble = cva(
  "flex flex-col gap-2 rounded-lg text-sm leading-normal break-words max-w-[80%] px-4 py-3",
  {
    variants: {
      role: {
        user: "bg-accent-solid text-on-accent",
        agent: "bg-surface-hover text-foreground",
      },
      variant: {
        contained: "",
        // No bubble for the agent, which then runs the full width.
        flat: "",
      },
    },
    compoundVariants: [
      { role: "agent", variant: "flat", className: "bg-transparent px-0 py-0 max-w-full" },
      { role: "user", variant: "flat", className: "bg-surface-hover text-foreground" },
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
          className="inline-flex shrink-0 items-center justify-center size-8 rounded-full bg-voice-subtle text-voice-foreground text-xs font-medium"
        >
          {avatar}
        </span>
      )}
      <div className={bubble({ role, variant })}>{children}</div>
    </div>
  );
}
