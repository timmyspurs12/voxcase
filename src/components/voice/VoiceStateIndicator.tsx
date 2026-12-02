import { EXCEPTION_STATES, MAIN_SEQUENCE, VOICE_STATE_META, type VoiceState } from "../../hooks/useVoiceSession";

/**
 * Read-only progress indicator for the call. It is not interactive: the
 * states are display only. Simulation lives in the clearly labelled
 * "Simulation controls" panel on the page.
 */
export function VoiceStateIndicator({ state }: { state: VoiceState }) {
  const currentIndex = MAIN_SEQUENCE.indexOf(state);
  const exception = EXCEPTION_STATES.includes(state) ? state : null;

  return (
    <div className="voice-progress">
      <ol aria-label="Call progress">
        {MAIN_SEQUENCE.map((s, i) => {
          const status = i === currentIndex ? "current" : currentIndex > i ? "done" : "todo";
          return (
            <li key={s} className={`step step-${status}`} aria-current={status === "current" ? "step" : undefined}>
              <i aria-hidden="true" />
              <span>{s}</span>
            </li>
          );
        })}
      </ol>
      {exception ? (
        <p className={`voice-exception voice-exception-${exception.toLowerCase()}`}>
          <span className="sr">Current state: </span>
          {exception}
        </p>
      ) : null}
    </div>
  );
}

export function VoiceStateLabel({ state }: { state: VoiceState }) {
  const meta = VOICE_STATE_META[state];
  return (
    <div className="voice-status" aria-live="polite">
      <h2 className="voice-title">{meta.title}</h2>
      <p className="voice-desc">{meta.description}</p>
    </div>
  );
}
