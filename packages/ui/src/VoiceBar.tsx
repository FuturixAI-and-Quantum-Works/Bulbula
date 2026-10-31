"use client";

import { useId, useState } from "react";
import {
  ArrowDown01Icon,
  ArrowUp02Icon,
  Call02Icon,
  CallEnd01Icon,
  KeyboardIcon,
  Mic01Icon,
  MicOff01Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "./cn";
import { Divider } from "./Divider";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import { ShimmeringText } from "./ShimmeringText";
import { Textarea } from "./Textarea";
import { LiveWaveform } from "./voice/LiveWaveform";

/**
 * A single floating control for talking to an agent: a waveform pill that shows the
 * agent's name until the call is live and the microphone after, mute, a keyboard
 * toggle that opens a text box, and the call button.
 *
 * Interaction design from ElevenLabs UI's `ConversationBar`, rebuilt on this
 * system's tokens and primitives, with none of its code:
 *
 * - The pill is one place for the call's state. Idle it names the agent, connecting
 *   it shimmers "Connecting", live it is the live waveform, so a person reads the
 *   state from the bar they are about to press.
 * - The keyboard button and the chevron swap in place: one scales and fades out as
 *   the other scales and fades in, the second a beat later with a small overshoot,
 *   so the control reads as one thing turning over rather than two icons popping.
 * - The text box grows out of the bar by animating its row from zero to its natural
 *   height, instead of a fixed pixel maximum, so a different font size cannot clip it.
 * - Mute and the keyboard are disabled until the call is live, since neither means
 *   anything before then.
 *
 * Controlled throughout: the bar owns only whether the text box is open and what is
 * typed. The call itself lives in the caller, which is where the microphone stream and
 * the session are.
 */

export type VoiceBarPhase = "idle" | "connecting" | "live";

export type VoiceBarProps = {
  phase: VoiceBarPhase;
  /** Shown in the pill while no call is live, usually the agent's name. */
  label: string;
  /** The microphone, for the live waveform. */
  stream?: MediaStream;
  isMuted: boolean;
  onToggleMute: () => void;
  /** Starts a call when idle, ends or cancels it otherwise. */
  onToggleCall: () => void;
  /** When present, the bar offers a text box and sends what is typed. */
  onSendText?: (text: string) => void;
  /** Starting is not possible, for example when the agent has no voice yet. */
  startDisabled?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

const iconSwap = "col-start-1 row-start-1 transform-gpu transition-[opacity,transform]";

export function VoiceBar({
  phase,
  label,
  stream,
  isMuted,
  onToggleMute,
  onToggleCall,
  onSendText,
  startDisabled = false,
  className,
}: VoiceBarProps) {
  const [isTyping, setIsTyping] = useState(false);
  const [text, setText] = useState("");
  const textId = useId();
  const isLive = phase === "live";
  const isInCall = phase !== "idle";

  const send = () => {
    const trimmed = text.trim();
    if (trimmed === "" || onSendText === undefined) return;
    onSendText(trimmed);
    setText("");
  };

  return (
    <div
      className={cn(
        // A hairline card. The pill inside is `rounded-lg` and the padding is 8px, so
        // the outer corner is the 24px of `rounded-xl` and the two stay concentric.
        "flex flex-col-reverse w-full overflow-hidden rounded-xl border border-border-default bg-surface",
        className,
      )}
    >
      <div className="flex items-center gap-2 p-2">
        <div
          className={cn(
            "relative flex flex-1 min-w-0 h-control-lg items-center justify-center overflow-hidden rounded-lg",
            "bg-background-sunken transition-colors duration-normal ease-out",
            isLive && !isMuted && "bg-voice-subtle",
          )}
        >
          {isLive ? (
            <LiveWaveform
              tone="user"
              label="Your microphone level"
              paused={isMuted}
              {...(stream === undefined ? {} : { stream })}
              className="size-full animate-in fade-in duration-normal"
            />
          ) : (
            <span className="px-3 text-body-dense font-medium text-muted-foreground truncate animate-in fade-in duration-normal">
              {phase === "connecting" ? <ShimmeringText>Connecting…</ShimmeringText> : label}
            </span>
          )}
        </div>

        <IconButton
          label={isMuted ? "Unmute microphone" : "Mute microphone"}
          icon={<Icon icon={isMuted ? MicOff01Icon : Mic01Icon} size="md" />}
          variant="ghost"
          aria-pressed={isMuted}
          disabled={!isLive}
          onClick={onToggleMute}
        />

        {onSendText === undefined ? null : (
          <IconButton
            label={isTyping ? "Hide text box" : "Type a message"}
            variant="ghost"
            aria-pressed={isTyping}
            aria-expanded={isTyping}
            aria-controls={textId}
            disabled={!isLive}
            onClick={() => setIsTyping((open) => !open)}
            icon={
              <span className="grid place-items-center">
                <span
                  className={cn(
                    iconSwap,
                    "duration-normal ease-out",
                    isTyping ? "scale-75 opacity-0" : "scale-100 opacity-100",
                  )}
                >
                  <Icon icon={KeyboardIcon} size="md" />
                </span>
                <span
                  className={cn(
                    iconSwap,
                    // A beat later and with the overshoot curve, so it arrives as the
                    // keyboard leaves rather than at the same instant.
                    "duration-normal ease-spring delay-75",
                    isTyping ? "scale-100 opacity-100" : "scale-75 opacity-0",
                  )}
                >
                  <Icon icon={ArrowDown01Icon} size="md" />
                </span>
              </span>
            }
          />
        )}

        <Divider orientation="vertical" className="h-control-sm" />

        <IconButton
          label={isInCall ? (isLive ? "End call" : "Cancel call") : "Start call"}
          icon={<Icon icon={isInCall ? CallEnd01Icon : Call02Icon} size="md" />}
          variant={isInCall ? "danger" : "primary"}
          disabled={!isInCall && startDisabled}
          onClick={onToggleCall}
        />
      </div>

      {onSendText === undefined ? null : (
        // Reversed in the column so the box opens upward from the bar. The row grows
        // from zero to its natural height rather than to a fixed maximum.
        <div
          id={textId}
          className={cn(
            "grid transition-[grid-template-rows] duration-slow ease-out",
            isTyping && isLive ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
          )}
        >
          <div className="overflow-hidden min-h-0">
            <div className="relative p-2 border-b border-b-border-subtle">
              <Textarea
                aria-label="Message to the agent"
                rows={3}
                resize="none"
                placeholder="Type a message…"
                value={text}
                tabIndex={isTyping && isLive ? 0 : -1}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    send();
                  }
                }}
              />
              <IconButton
                label="Send message"
                icon={<Icon icon={ArrowUp02Icon} size="sm" />}
                size="sm"
                variant="secondary"
                disabled={text.trim() === ""}
                onClick={send}
                className="absolute end-4 bottom-4"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
