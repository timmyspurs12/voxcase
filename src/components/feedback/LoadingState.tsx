export function LoadingState({ rows = 4 }: { rows?: number }) {
  return (
    <div className="loading-state" aria-busy="true" aria-label="Loading">
      <div className="sk" style={{ height: 96 }} />
      {Array.from({ length: rows }).map((_, i) => (
        <div className="sk" key={i} />
      ))}
    </div>
  );
}
