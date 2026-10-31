import {
  Calendar01Icon,
  Database01Icon,
  Globe02Icon,
  Mic01Icon,
  SparklesIcon,
  TelephoneIcon,
  VolumeHighIcon,
} from "@hugeicons/core-free-icons";
import { Icon, IconCircle, type IconCircleTone } from "@voxai/ui";
import type { ProviderKind } from "@voxai/core";

/** The glyph for each job a provider can do, so a tile and its card say the same thing. */
const GLYPH = {
  llm: SparklesIcon,
  stt: Mic01Icon,
  tts: VolumeHighIcon,
  telephony: TelephoneIcon,
  knowledge: Database01Icon,
  search: Globe02Icon,
  calendar: Calendar01Icon,
} satisfies Record<ProviderKind, typeof SparklesIcon>;

export type ConnectionLayerIconProps = {
  kind: ProviderKind;
  /** `warning` marks the one job that has no provider yet. */
  tone?: IconCircleTone;
};

export function ConnectionLayerIcon({ kind, tone }: ConnectionLayerIconProps) {
  return (
    <IconCircle icon={<Icon icon={GLYPH[kind]} />} {...(tone === undefined ? {} : { tone })} />
  );
}
