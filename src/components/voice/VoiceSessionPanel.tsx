import { AudioWaveform } from "./AudioWaveform";
import { VoiceStateIndicator, VoiceStateLabel } from "./VoiceStateIndicator";
import { CallControls } from "./CallControls";
import { formatDuration, type VoiceState } from "../../hooks/useVoiceSession";

interface VoiceSessionPanelProps {
  state: VoiceState;
  muted: boolean;
  seconds: number;
  onStart: () => void;
  onToggleMute: () => void;
  onEnd: () => void;
}

export function VoiceSessionPanel({ state, muted, seconds, onStart, onToggleMute, onEnd }: VoiceSessionPanelProps) {
  return (
    <section className="voice-stage" aria-label="Simulated call">
      <div className="voice-stage-head">
        <span className="simulated-label">Simulated · no real call</span>
        <span className="voice-timer mono" role="timer" aria-label={`Call duration ${formatDuration(seconds)}`}>
          {formatDuration(seconds)}
        </span>
      </div>
      <VoiceStateIndicator state={state} />
      <VoiceStateLabel state={state} />
      <AudioWaveform state={state} />
      {state === "Reconnecting" ? (
        <p className="voice-alert" role="status">
          <b>Connection dropped.</b> Reconnecting automatically. Nothing said so far is lost.
        </p>
      ) : null}
      {state === "Failed" ? (
        <p className="voice-alert voice-alert-error" role="alert">
          <b>We could not connect.</b> Check the network, then try again.
        </p>
      ) : null}
      <CallControls state={state} muted={muted} onStart={onStart} onToggleMute={onToggleMute} onEnd={onEnd} />
    </section>
  );
}
