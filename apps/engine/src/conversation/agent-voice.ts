/**
 * The agent's voice on a live call: what it says, and the turn an interruption abandons.
 *
 * Session starts turns here, and the model and tools hold the turn's own signal, so an
 * interruption stops them at the provider.
 */

/**
 * A turn's abort controller and generation number.
 *
 * The generation number is what makes cancellation reliable. An `AbortSignal` stops new
 * work but cannot un-schedule a microtask that has already resolved, so a synthesis chunk
 * can arrive *after* the abort and still be written to the caller. Every write checks its
 * generation against the current one, which turns that race into a dropped chunk instead of
 * the agent talking over an interruption.
 */
type Turn = {
  readonly generation: number;
  readonly controller: AbortController;
};

/** One model reply: the unit an interruption abandons. */
export type VoiceTurn = {
  readonly generation: number;
  /** Given to the model and to tools, so an interruption stops them at the provider. */
  readonly signal: AbortSignal;
  readonly isStale: () => boolean;
};

export class AgentVoice {
  private turn: Turn = { generation: 0, controller: new AbortController() };

  /** Starts a new turn, invalidating anything still in flight from the last one. */
  beginTurn(): VoiceTurn {
    this.turn.controller.abort();
    const generation = this.turn.generation + 1;
    const controller = new AbortController();
    this.turn = { generation, controller };
    return {
      generation,
      signal: controller.signal,
      isStale: () => this.turn.generation !== generation,
    };
  }

  /**
   * Abandons the current turn.
   *
   * Bumps the generation *before* aborting, and both synchronously. An `AbortSignal` stops
   * new work but cannot un-schedule an already-resolved microtask, so the generation check
   * is what actually prevents a stale chunk reaching the caller.
   *
   * Temporary: private once Step 3 moves barge-in here.
   */
  abandonTurn(): void {
    const controller = this.turn.controller;
    this.turn = { generation: this.turn.generation + 1, controller: new AbortController() };
    controller.abort();
  }

  /** Temporary: private once Step 3 moves barge-in here. */
  currentGeneration(): number {
    return this.turn.generation;
  }

  /** Aborts the current turn, so nothing the model or a tool is doing outlives the call. */
  async close(): Promise<void> {
    this.turn.controller.abort();
  }
}
