export function TranscriptMessage({
  speaker,
  children,
}: {
  speaker: "Agent" | "Caller";
  children: React.ReactNode;
}) {
  const cls = speaker === "Agent" ? "agent" : "caller";
  return (
    <div className={`transcript-msg ${cls}`}>
      <small>{speaker}</small>
      {children}
    </div>
  );
}
