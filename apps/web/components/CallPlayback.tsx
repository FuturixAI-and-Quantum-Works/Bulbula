"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";

/**
 * The link between a call's recording and its transcript.
 *
 * The recording player and the transcript are siblings on the page, and they have to
 * talk: the player says where it is so the turn being heard can be marked, and a turn
 * says "play from here" so the player can seek. This is the shared state, and nothing
 * else — it plays no audio itself.
 *
 * ## Why a store and not React state
 *
 * The playhead moves sixty times a second. Held in context state, every turn in a
 * two-hundred-turn transcript would re-render on every frame to learn that nothing
 * changed for it. As a small external store, each turn subscribes to one question —
 * "is the playhead inside me?" — and `useSyncExternalStore` re-renders it only when
 * that answer flips, which is twice per turn.
 *
 * Absent when the call has no stored recording, and `useCallPlayback` then returns
 * null, so the transcript simply has no play controls rather than ones that do nothing.
 */

type PlaybackStore = {
  /** The playhead, in seconds. */
  getTime: () => number;
  setTime: (seconds: number) => void;
  subscribe: (listener: () => void) => () => void;
  /** The player registers how to seek it; a turn calls this to move it. */
  seek: (seconds: number) => void;
  registerSeek: (handler: (seconds: number) => void) => () => void;
};

const PlaybackContext = createContext<PlaybackStore | null>(null);

export function CallPlaybackProvider({
  enabled,
  children,
}: {
  /** False when the call has no stored recording: children render with no store. */
  enabled: boolean;
  children: React.ReactNode;
}) {
  const time = useRef(0);
  const listeners = useRef(new Set<() => void>());
  const seekHandler = useRef<((seconds: number) => void) | null>(null);

  const getTime = useCallback(() => time.current, []);

  const setTime = useCallback((seconds: number) => {
    time.current = seconds;
    for (const listener of listeners.current) listener();
  }, []);

  const subscribe = useCallback((listener: () => void) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  const seek = useCallback((seconds: number) => {
    seekHandler.current?.(seconds);
  }, []);

  const registerSeek = useCallback((handler: (seconds: number) => void) => {
    seekHandler.current = handler;
    return () => {
      if (seekHandler.current === handler) seekHandler.current = null;
    };
  }, []);

  const store = useMemo<PlaybackStore>(
    () => ({ getTime, setTime, subscribe, seek, registerSeek }),
    [getTime, setTime, subscribe, seek, registerSeek],
  );

  return enabled ? <PlaybackContext value={store}>{children}</PlaybackContext> : children;
}

/** The store, or null when this call has no recording to follow. */
export function useCallPlayback(): PlaybackStore | null {
  return useContext(PlaybackContext);
}

/**
 * Whether the playhead is inside `[startMs, endMs)`.
 *
 * The snapshot is a boolean, so the component re-renders only when the playhead
 * enters or leaves the range, not on every frame between.
 *
 * A playhead at zero is a recording that has not been played, and nothing is being heard
 * there. Without that exception the turn that starts at 0:00 (usually the system line that
 * the call connected) is ringed the moment the page loads.
 */
export function useIsPlayheadWithin(
  store: PlaybackStore | null,
  startMs: number,
  endMs: number,
): boolean {
  const subscribe = store?.subscribe ?? NO_SUBSCRIPTION;
  const getSnapshot = useCallback(() => {
    if (store === null) return false;
    const ms = store.getTime() * 1000;
    return ms > 0 && ms >= startMs && ms < endMs;
  }, [store, startMs, endMs]);

  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

const NO_SUBSCRIPTION = () => () => {};
