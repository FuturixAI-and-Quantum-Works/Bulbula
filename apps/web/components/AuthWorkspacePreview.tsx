import {
  ArrowDown01Icon,
  Call02Icon,
  Robot01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons";
import { Avatar, Card, FeatureList, Icon, Row, Stack, Text, VoiceOrb } from "@voxai/ui";

/**
 * What a workspace is, for the aura panel beside the onboarding form: how its name will
 * look in the sidebar, as it is typed, and what it will hold.
 *
 * The switcher is a picture, not a control, so it is a card with an image role rather
 * than the real `WorkspaceSwitcher`, which opens a menu and talks to the session. Before
 * a name is typed it shows a placeholder in the muted tone, so the empty form does not
 * put a made-up company in the sidebar.
 */

const holds = [
  { icon: Robot01Icon, title: "Agents", description: "The phone agents you build and test." },
  {
    icon: SmartPhone01Icon,
    title: "Phone numbers",
    description: "The numbers calls come in on and go out from.",
  },
  {
    icon: Call02Icon,
    title: "Calls",
    description: "Every call, with its transcript and recording.",
  },
];

export type AuthWorkspacePreviewProps = {
  /** What the user has typed so far. */
  name: string;
};

export function AuthWorkspacePreview({ name }: AuthWorkspacePreviewProps) {
  const trimmed = name.trim();
  const shown = trimmed === "" ? "Your workspace" : trimmed;

  return (
    <Stack gap="xl">
      <Row justify="center">
        <VoiceOrb state="idle" label="Idle" />
      </Row>

      <Stack gap="md">
        <Text size="xs" eyebrow tone="subtle">
          In your sidebar
        </Text>
        <Card
          padding="sm"
          role="img"
          aria-label={`Workspace switcher showing ${shown}`}
          className="flex items-center gap-2"
        >
          <Avatar subject="workspace" size="sm" name={trimmed} decorative />
          <Text
            as="span"
            weight="medium"
            tone={trimmed === "" ? "subtle" : "default"}
            truncate
            className="min-w-0 grow"
          >
            {shown}
          </Text>
          <Row as="span" gap="none" className="text-subtle-foreground">
            <Icon icon={ArrowDown01Icon} size="sm" />
          </Row>
        </Card>
      </Stack>

      <FeatureList items={holds} label="A workspace holds" />
    </Stack>
  );
}
