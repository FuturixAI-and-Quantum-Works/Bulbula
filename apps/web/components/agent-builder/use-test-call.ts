"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { startTestCall } from "../../app/(dashboard)/agents/[agentId]/test-call-actions";
import { announceLiveCallsChanged } from "../../lib/live-call-signal";
import { initialTestCallState, isActive, reduceTestCall } from "../../lib/test-call/call-state";
import { silentLevels, TestCallConnection, type CallLevels } from "../../lib/test-call/connection";
import {
  deriveAgentState,
  initialTranscript,
  reduceTranscript,
  visibleTurns,
} from "../../lib/test-call/transcript";
import { phaseOf, type TestCallAvailability, type TestCallSession } from "./test-call";

/**
 * Runs a browser test call and returns what the "Talk to agent" panel draws.
 *
 * The call itself lives in `TestCallConnection`. This hook holds the two reducers it
 * reports into, starts a connection on Start, keeps the microphone's mute in step with the
 * call state, and tears the connection down when the panel goes away.
 */

const UNSUPPORTED: TestCallAvailability = {
  status: "unavailable",
  reason:
    "This browser cannot capture audio here. Test calls need HTTPS or localhost and a current browser.",
};

const AVAILABLE: TestCallAvailability = { status: "available" };

function subscribeToNothing(): () => void {
  return () => {};
}

function canCaptureAudio(): boolean {
  return (
    window.isSecureContext &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    "AudioContext" in window &&
    "AudioWorkletNode" in window
  );
}

/** Level changes smaller than this are not worth a re-render. */
const LEVEL_EPSILON = 0.02;

function isSimilar(a: CallLevels, b: CallLevels): boolean {
  return (
    a.isPlaying === b.isPlaying &&
    Math.abs(a.agent - b.agent) < LEVEL_EPSILON &&
    Math.abs(a.microphone - b.microphone) < LEVEL_EPSILON
  );
}

export function useTestCall({ agentId }: { agentId: string }): TestCallSession {
  const [call, dispatchCall] = useReducer(reduceTestCall, initialTestCallState);
  const [transcript, dispatchTranscript] = useReducer(reduceTranscript, initialTranscript);
  const [levels, setLevels] = useState<CallLevels>(silentLevels);
  const [microphone, setMicrophone] = useState<MediaStream | undefined>(undefined);
  const connectionRef = useRef<TestCallConnection | null>(null);

  const isSupported = useSyncExternalStore(subscribeToNothing, canCaptureAudio, () => true);

  const start = useCallback(() => {
    if (isActive(call)) {
      return;
    }
    connectionRef.current?.dispose();
    dispatchTranscript({ type: "reset" });
    dispatchCall({ type: "start_requested" });

    // Constructed here, inside the click, so the AudioContext is allowed to run.
    let connection: TestCallConnection;
    try {
      connection = new TestCallConnection({
        startCall: () => startTestCall(agentId),
        listener: {
          onCall: dispatchCall,
          onTranscript: dispatchTranscript,
          onMicrophone: setMicrophone,
          onLevels: (next) => setLevels((current) => (isSimilar(current, next) ? current : next)),
        },
      });
    } catch {
      // The browser refused an audio context, such as at its limit of open ones. Without
      // this the call would sit at "requesting microphone" with nothing to end.
      dispatchCall({
        type: "failed",
        failure: {
          kind: "engine_error",
          message:
            "This browser could not start audio for the call. Reload the page and try again.",
        },
      });
      return;
    }
    connectionRef.current = connection;
    void connection.run();
  }, [call, agentId]);

  const end = useCallback(() => {
    connectionRef.current?.hangUp();
  }, []);

  const toggleMute = useCallback(() => {
    dispatchCall({ type: "mute_toggled" });
  }, []);

  const isMuted = call.phase === "live" && call.isMuted;
  useEffect(() => {
    connectionRef.current?.setMuted(isMuted);
  }, [isMuted]);

  useEffect(
    () => () => {
      connectionRef.current?.dispose();
    },
    [],
  );

  const isCallActive = isActive(call);

  // The sidebar's live count otherwise learns of this call's start and end on its next
  // poll, which kept "1 live" up for several seconds after hanging up.
  const wasCallActive = useRef(isCallActive);
  useEffect(() => {
    if (wasCallActive.current === isCallActive) return;
    wasCallActive.current = isCallActive;
    announceLiveCallsChanged();
  }, [isCallActive]);

  const turns = useMemo(() => visibleTurns(transcript, isCallActive), [transcript, isCallActive]);

  return {
    availability: isSupported ? AVAILABLE : UNSUPPORTED,
    phase: phaseOf(call),
    call,
    agentState: deriveAgentState({
      isLive: call.phase === "live",
      isAwaitingAgent: transcript.isAwaitingAgent,
      isPlaying: levels.isPlaying,
    }),
    level: levels.agent,
    microphoneLevel: isMuted ? 0 : levels.microphone,
    microphone,
    turns,
    isMuted,
    start,
    end,
    toggleMute,
  };
}
