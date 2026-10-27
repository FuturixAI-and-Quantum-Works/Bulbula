/**
 * Voice-specific primitives.
 *
 * These are still primitives in the sense AGENTS.md means: they know about
 * audio, speech, and call state, which are domain-neutral concepts, but nothing
 * about Bulbula's agents, campaigns, or telephony providers. A transcript turn
 * takes a role and a string; it never learns what an agent is.
 *
 * Re-exported by the package barrel rather than imported directly, so callers
 * keep using `@voxai/ui`.
 */

export {
  AgentStateIndicator,
  type AgentStateIndicatorProps,
  type AgentState,
} from "./AgentStateIndicator";

export { LiveWaveform, type LiveWaveformProps, type LiveWaveformTone } from "./LiveWaveform";

export { WaveformScrubber, type WaveformScrubberProps } from "./WaveformScrubber";

export {
  AudioLevelMeter,
  type AudioLevelMeterProps,
  type AudioLevelMeterOrientation,
} from "./AudioLevelMeter";

export { CallStatusDot, type CallStatusDotProps, type CallStatus } from "./CallStatusDot";

export { TranscriptTurn, type TranscriptTurnProps, type TranscriptRole } from "./TranscriptTurn";

export { TranscriptView, type TranscriptViewProps } from "./TranscriptView";

export { TranscriptList, type TranscriptListProps } from "./TranscriptList";

export { DtmfKeypad, type DtmfKeypadProps, type DtmfKey } from "./DtmfKeypad";

export { VoiceOrb, type VoiceOrbProps, type VoiceOrbSize } from "./VoiceOrb";
