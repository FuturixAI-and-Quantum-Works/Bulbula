import { Stack, Text, TranscriptList, TranscriptTurn, VoiceOrb, type AgentState } from "@voxai/ui";

/**
 * A short sample call for the aura panel beside the sign-in and invitation forms.
 *
 * It is a picture of the product, not data from it: nobody has signed in yet, so there is
 * no call to show, and a fixed one is what lets the first screen say "this is what you
 * will build" before anyone has typed a character. The Hindi call is the default because
 * most of the platform's callers are Indian; the English one is for the invitation, where
 * the teammate is joining to work on exactly this kind of agent.
 */

type SampleTurn = {
  role: "agent" | "user";
  text: string;
  timestamp: string;
  /** The same words in English, under a turn in another language. */
  translation?: string;
};

type Sample = {
  /** The agent's name as it appears on the call, with its language. */
  agent: string;
  state: AgentState;
  /** How far into the call the sample is, as it would read on a live call. */
  elapsed: string;
  turns: readonly SampleTurn[];
};

type Samples = { clinic: Sample; lead: Sample };

const samples: Samples = {
  clinic: {
    agent: "Clinic reception, Hindi",
    state: "talking",
    elapsed: "0:14",
    turns: [
      { role: "agent", text: "नमस्ते, मैं आपकी कैसे मदद कर सकती हूँ?", timestamp: "0:02" },
      {
        role: "user",
        text: "मुझे गुरुवार की अपॉइंटमेंट बदलनी है।",
        translation: "I need to move my Thursday appointment.",
        timestamp: "0:08",
      },
      { role: "agent", text: "ज़रूर, शुक्रवार सुबह 11 बजे का समय खाली है।", timestamp: "0:14" },
    ],
  },
  lead: {
    agent: "Lead qualifier, English",
    state: "listening",
    elapsed: "0:09",
    turns: [
      {
        role: "agent",
        text: "Hi, this is Aanya from Sahayak Health. Is now a good time to talk about your lab booking?",
        timestamp: "0:02",
      },
      { role: "user", text: "Sure, go ahead.", timestamp: "0:08" },
    ],
  },
};

export type AuthSampleCallProps = {
  sample: keyof Samples;
};

export function AuthSampleCall({ sample }: AuthSampleCallProps) {
  const { agent, state, elapsed, turns } = samples[sample];

  return (
    <Stack gap="xl">
      <Stack gap="md" align="center">
        <VoiceOrb
          state={state}
          label={`${agent} is ${state === "talking" ? "talking" : "listening"}`}
        />
        <Text size="sm" tone="muted" className="text-center">
          Sample call, {agent},{" "}
          <Text as="span" mono>
            {elapsed}
          </Text>
        </Text>
      </Stack>

      <TranscriptList label="Sample call transcript">
        {turns.map((turn) => (
          <TranscriptTurn
            key={turn.timestamp}
            role={turn.role}
            speaker={turn.role === "agent" ? agent : "Caller"}
            text={turn.text}
            translation={turn.translation}
            timestamp={turn.timestamp}
          />
        ))}
      </TranscriptList>
    </Stack>
  );
}
