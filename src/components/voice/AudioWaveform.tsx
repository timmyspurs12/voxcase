import type { VoiceState } from "../../hooks/useVoiceSession";

export function AudioWaveform({ state }: { state: VoiceState }) {
  const cls = state.toLowerCase();
  return (
    <div className={`wave ${cls}`} aria-hidden="true">
      {Array.from({ length: 40 }).map((_, i) => (
        <i key={i} />
      ))}
    </div>
  );
}
