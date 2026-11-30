/**
 * A nudge, inside one tab, that the number of live calls has probably just changed.
 *
 * The sidebar's count polls every ten seconds, which is fine for calls placed somewhere
 * else and wrong for the one this tab placed: hanging up a test call left "1 live" beside
 * Calls for up to ten seconds, which reads as a call that did not end. The test call
 * knows the moment it starts and stops, so it says so here and the count asks at once
 * instead of waiting for its next tick.
 *
 * A DOM event rather than a React context, because the sidebar and the test call sit in
 * different parts of the tree and share nothing but the window.
 */

const EVENT_NAME = "bulbula:live-calls-changed";

/** Tells anything listening in this tab that a call just started or ended. */
export function announceLiveCallsChanged(): void {
  window.dispatchEvent(new Event(EVENT_NAME));
}

/** Calls `listener` whenever a call in this tab starts or ends. Returns the unsubscribe. */
export function onLiveCallsChanged(listener: () => void): () => void {
  window.addEventListener(EVENT_NAME, listener);
  return () => window.removeEventListener(EVENT_NAME, listener);
}
