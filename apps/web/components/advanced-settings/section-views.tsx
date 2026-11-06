import {
  AudioWave01Icon,
  Clock01Icon,
  Message01Icon,
  Mic01Icon,
  SmartPhone01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { Icon } from "@voxai/ui";
import type { AdvancedSectionId } from "../../lib/advanced-settings";
import { CallLimitsSection } from "./CallLimitsSection";
import { ListeningSection } from "./ListeningSection";
import { PhoneBehaviourSection } from "./PhoneBehaviourSection";
import { RepliesSection } from "./RepliesSection";
import type { AdvancedSectionProps } from "./section-types";
import { TurnTakingSection } from "./TurnTakingSection";
import { VoiceTuningSection } from "./VoiceTuningSection";

/**
 * What the sheet shows for each section id: the glyph on its card and the list of controls
 * inside it.
 *
 * Typed against the id union, so a section added to the registry without a view here is a
 * compile error rather than a card that never renders.
 */

export type SectionView = {
  icon: React.ReactNode;
  Body: (props: AdvancedSectionProps) => React.JSX.Element;
};

export const SECTION_VIEWS = {
  listening: { icon: <Icon icon={Mic01Icon} size="sm" />, Body: ListeningSection },
  replies: { icon: <Icon icon={Message01Icon} size="sm" />, Body: RepliesSection },
  "voice-tuning": { icon: <Icon icon={AudioWave01Icon} size="sm" />, Body: VoiceTuningSection },
  "turn-taking": { icon: <Icon icon={UserGroupIcon} size="sm" />, Body: TurnTakingSection },
  "call-limits": { icon: <Icon icon={Clock01Icon} size="sm" />, Body: CallLimitsSection },
  "phone-behaviour": {
    icon: <Icon icon={SmartPhone01Icon} size="sm" />,
    Body: PhoneBehaviourSection,
  },
} satisfies Record<AdvancedSectionId, SectionView>;
