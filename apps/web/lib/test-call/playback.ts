import { rmsLevel, WIRE_SAMPLE_RATE } from "./pcm";
import { PlaybackTimeline } from "./playback-timeline";

/**
 * Plays the agent's audio through an AudioContext.
 *
 * Each piece the engine sends becomes an `AudioBuffer` at the wire rate and is scheduled to
 * start exactly where the previous one ends. Scheduling ahead on the audio clock, rather
 * than playing each piece on arrival, is what keeps the voice free of gaps and clicks when
 * the network delivers unevenly. The bookkeeping is `PlaybackTimeline`; this class applies
 * it to real nodes, keeps the sources so `clear` can stop them, and echoes marks.
 */

/** A little ahead of now, so a piece is never scheduled in the past by the time it is heard. */
const LEAD_SECONDS = 0.05;
/** How often marks are checked against the audio clock. */
const MARK_POLL_MS = 40;
/** How long after the last sound the context is kept before closing. */
const TAIL_SECONDS = 0.1;

export class AgentPlayback {
  private readonly timeline = new PlaybackTimeline(LEAD_SECONDS);
  private readonly sources = new Set<AudioBufferSourceNode>();
  private readonly analyser: AnalyserNode;
  private readonly scratch: Float32Array<ArrayBuffer>;
  private readonly poll: ReturnType<typeof setInterval>;

  constructor(
    private readonly context: AudioContext,
    private readonly onMarkReached: (name: string) => void,
  ) {
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = 1024;
    this.scratch = new Float32Array(this.analyser.fftSize);
    this.analyser.connect(context.destination);
    this.poll = setInterval(() => {
      for (const name of this.timeline.takeDueMarks(this.context.currentTime)) {
        this.onMarkReached(name);
      }
    }, MARK_POLL_MS);
  }

  enqueue(samples: Float32Array<ArrayBuffer>): void {
    if (samples.length === 0) {
      return;
    }
    const buffer = this.context.createBuffer(1, samples.length, WIRE_SAMPLE_RATE);
    buffer.copyToChannel(samples, 0);

    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.analyser);
    source.addEventListener(
      "ended",
      () => {
        source.disconnect();
        this.sources.delete(source);
      },
      { once: true },
    );
    this.sources.add(source);
    source.start(this.timeline.schedule(this.context.currentTime, buffer.duration));
  }

  addMark(name: string): void {
    this.timeline.addMark(name);
  }

  /** Stops everything queued. Returns the marks the engine is still waiting to hear back. */
  clear(): string[] {
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        // Stopping a source that has not started yet can throw in some browsers, and the
        // disconnect below silences it either way.
      }
      source.disconnect();
    }
    this.sources.clear();
    return this.timeline.clear();
  }

  isPlaying(): boolean {
    return this.timeline.isPlaying(this.context.currentTime);
  }

  /** Output loudness, 0 to 1. */
  level(): number {
    this.analyser.getFloatTimeDomainData(this.scratch);
    return rmsLevel(this.scratch);
  }

  /** Milliseconds until everything scheduled has been heard, plus a short tail. */
  drainMs(): number {
    return (this.timeline.remaining(this.context.currentTime) + TAIL_SECONDS) * 1000;
  }

  /** Stops the mark clock. Scheduled audio keeps playing until it ends, or until `clear`. */
  stopMarks(): void {
    clearInterval(this.poll);
  }
}
