import { useCallback, useEffect, useRef, useState } from "react";

export type VoiceState =
  | "Idle"
  | "Connecting"
  | "Listening"
  | "Processing"
  | "Speaking"
  | "Interrupted"
  | "Reconnecting"
  | "Completed"
  | "Failed";

export const VOICE_STATE_META: Record<VoiceState, { title: string; description: string }> = {
  Idle: { title: "Agent ready", description: "Press Start call to begin a simulated intake. No real call is placed." },
  Connecting: { title: "Connecting…", description: "Setting up a simulated secure line." },
  Listening: { title: "Listening", description: "The caller is speaking." },
  Processing: { title: "Checking details", description: "Looking up the route. This takes a moment." },
  Speaking: { title: "Speaking", description: "The agent is replying. The caller can interrupt." },
  Interrupted: { title: "Caller interrupted", description: "The agent stopped mid-sentence and is listening." },
  Reconnecting: {
    title: "Reconnecting…",
    description: "Simulated connection drop. The facts gathered so far stay on this screen.",
  },
  Completed: {
    title: "Call complete",
    description: "No call audio was recorded. The facts gathered stay on this screen for review.",
  },
  Failed: { title: "Call failed", description: "The line could not connect." },
};

export const ACTIVE_STATES: VoiceState[] = ["Listening", "Processing", "Speaking", "Interrupted"];

/** The main call sequence, shown as a progress stepper. */
export const MAIN_SEQUENCE: VoiceState[] = ["Idle", "Connecting", "Listening", "Processing", "Speaking"];

/** States outside the main sequence, shown as a flagged exception. */
export const EXCEPTION_STATES: VoiceState[] = ["Interrupted", "Reconnecting", "Completed", "Failed"];

export function formatDuration(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * Simulated voice-session state machine.
 * IDLE → CONNECTING → LISTENING → PROCESSING → SPEAKING
 * with INTERRUPTED / RECONNECTING / COMPLETED / FAILED branches.
 * The timer only runs during an active session.
 */
export function useVoiceSession() {
  const [state, setState] = useState<VoiceState>("Idle");
  const [muted, setMuted] = useState(false);
  const [seconds, setSeconds] = useState(0);
  /** True once the simulated caller has been connected in this session. */
  const [connected, setConnected] = useState(false);
  const timers = useRef<number[]>([]);

  const clearTimers = useCallback(() => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  }, []);

  const later = useCallback(
    (fn: () => void, ms: number) => {
      const id = window.setTimeout(fn, ms);
      timers.current.push(id);
    },
    [],
  );

  useEffect(() => () => clearTimers(), [clearTimers]);

  // Timer runs only while the session is active.
  useEffect(() => {
    if (!ACTIVE_STATES.includes(state)) return;
    const id = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [state]);

  const start = useCallback(() => {
    clearTimers();
    setSeconds(0);
    setMuted(false);
    setConnected(false);
    setState("Connecting");
    later(() => {
      setConnected(true);
      setState("Listening");
    }, 1400);
  }, [clearTimers, later]);

  const interrupt = useCallback(() => {
    if (state === "Speaking" || state === "Listening") {
      setState("Interrupted");
      later(() => setState("Listening"), 1200);
    }
  }, [state, later]);

  const simulateProcessing = useCallback(() => {
    if (state !== "Listening") return;
    setState("Processing");
    later(() => setState("Speaking"), 1800);
  }, [state, later]);

  const simulateDrop = useCallback(() => {
    if (!ACTIVE_STATES.includes(state)) return;
    clearTimers();
    setState("Reconnecting");
    later(() => setState("Listening"), 2200);
  }, [state, clearTimers, later]);

  const simulateFailure = useCallback(() => {
    clearTimers();
    setState("Failed");
  }, [clearTimers]);

  const end = useCallback(() => {
    clearTimers();
    setState("Completed");
  }, [clearTimers]);

  const reset = useCallback(() => {
    clearTimers();
    setSeconds(0);
    setMuted(false);
    setConnected(false);
    setState("Idle");
  }, [clearTimers]);

  const toggleMute = useCallback(() => setMuted((m) => !m), []);

  return {
    state,
    muted,
    seconds,
    connected,
    isActive: ACTIVE_STATES.includes(state),
    start,
    interrupt,
    simulateProcessing,
    simulateDrop,
    simulateFailure,
    end,
    reset,
    toggleMute,
  };
}
