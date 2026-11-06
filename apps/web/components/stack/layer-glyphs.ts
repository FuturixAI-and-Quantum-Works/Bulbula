import { Mic01Icon, SparklesIcon, VolumeHighIcon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@voxai/ui";
import type { StackKind } from "../../lib/stack-layers";

/** The glyph for each layer of the stack, so a row, a button and a sheet say the same thing. */
export const LAYER_GLYPH = {
  stt: Mic01Icon,
  llm: SparklesIcon,
  tts: VolumeHighIcon,
} satisfies Record<StackKind, IconSvgElement>;
