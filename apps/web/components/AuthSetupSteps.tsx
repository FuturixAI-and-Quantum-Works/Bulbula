import { Stack, StepList, Text, VoiceOrb } from "@voxai/ui";

/**
 * The three steps from a new account to a first call, for the aura panel beside the
 * sign-up form.
 *
 * Someone about to hand over an email address wants to know what they are signing up
 * for, and "three steps, the first one is this form" answers it better than a feature
 * list. The orb listens rather than talks: nothing has been said yet.
 */

const steps = [
  { title: "Create your account", description: "Your name, an email and a password." },
  { title: "Name a workspace", description: "It holds your agents, numbers and calls." },
  {
    title: "Connect providers, then call",
    description: "Add your own speech and language keys, then place a first test call.",
  },
];

export function AuthSetupSteps() {
  return (
    <Stack gap="xl">
      <Stack gap="md" align="center">
        <VoiceOrb state="listening" label="Listening" />
        <Text size="sm" tone="muted" className="text-center">
          Your first agent is listening in three steps
        </Text>
      </Stack>

      <StepList steps={steps} currentIndex={0} label="Setup steps" />
    </Stack>
  );
}
