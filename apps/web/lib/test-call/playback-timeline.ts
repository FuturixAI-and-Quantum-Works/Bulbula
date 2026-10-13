/**
 * The clock bookkeeping behind playing the agent's audio, with no AudioContext in it.
 *
 * The engine streams audio in small pieces and expects two things back. Pieces must play
 * back to back with no gap, so each starts where the previous one ends. And a `mark` the
 * engine sends after some audio must be echoed once that audio has been heard, not when it
 * was received, because the engine uses the echo to know what the caller has actually
 * heard before an interruption. Both reduce to one number, the time the last scheduled
 * piece ends, and this class owns it. Times are in seconds on the AudioContext clock.
 */

export class PlaybackTimeline {
  private endsAt = 0;
  private readonly marks: { readonly name: string; readonly dueAt: number }[] = [];

  /**
   * @param leadSeconds how far ahead of now a piece starts when nothing is queued, so the
   *   first piece is not scheduled in the past by the time the audio thread sees it.
   */
  constructor(private readonly leadSeconds: number) {}

  /** Reserves a slot for a piece and returns when it should start. */
  schedule(now: number, durationSeconds: number): number {
    const startAt = Math.max(now + this.leadSeconds, this.endsAt);
    this.endsAt = startAt + durationSeconds;
    return startAt;
  }

  /** Records a mark that is reached when everything scheduled so far has played. */
  addMark(name: string): void {
    this.marks.push({ name, dueAt: this.endsAt });
  }

  /** Removes and returns the marks whose audio has finished, oldest first. */
  takeDueMarks(now: number): string[] {
    const due: string[] = [];
    while (this.marks[0] !== undefined && this.marks[0].dueAt <= now) {
      const mark = this.marks.shift();
      if (mark !== undefined) {
        due.push(mark.name);
      }
    }
    return due;
  }

  /** Whether any scheduled audio has yet to finish. */
  isPlaying(now: number): boolean {
    return this.endsAt > now;
  }

  /** Seconds of scheduled audio still to play. */
  remaining(now: number): number {
    return Math.max(0, this.endsAt - now);
  }

  /**
   * Forgets all scheduled audio and returns every pending mark, because the engine expects
   * a cleared mark to be echoed straight away rather than never.
   */
  clear(): string[] {
    this.endsAt = 0;
    return this.marks.splice(0).map((mark) => mark.name);
  }
}
