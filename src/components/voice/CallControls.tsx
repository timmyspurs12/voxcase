import type { VoiceState } from "../../hooks/useVoiceSession";
import { ACTIVE_STATES } from "../../hooks/useVoiceSession";
import { Icon } from "../icons";

interface CallControlsProps {
  state: VoiceState;
  muted: boolean;
  onStart: () => void;
  onToggleMute: () => void;
  onEnd: () => void;
}

/**
 * Call controls on the dark voice panel. Only the action that is available
 * looks actionable: the primary button is chalk on green; unavailable
 * controls are outline-only and dimmed.
 */
export function CallControls({ state, muted, onStart, onToggleMute, onEnd }: CallControlsProps) {
  const live = ACTIVE_STATES.includes(state);
  const canStart = state === "Idle" || state === "Failed" || state === "Completed";
  const startLabel = state === "Idle" ? "Start call" : state === "Failed" ? "Try again" : "Start new call";

  return (
    <div className="call-controls noprint">
      {canStart ? (
        <button type="button" className="call-btn call-btn-primary" onClick={onStart}>
          <Icon name="mic" size={16} />
          {startLabel}
        </button>
      ) : null}
      <button
        type="button"
        className="call-btn call-btn-secondary"
        onClick={onToggleMute}
        aria-pressed={muted}
        disabled={!live}
      >
        {muted ? "Unmute" : "Mute"}
      </button>
      <button type="button" className="call-btn call-btn-danger" onClick={onEnd} disabled={!live}>
        End call
      </button>
    </div>
  );
}
