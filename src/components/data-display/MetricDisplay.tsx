interface MetricDisplayProps {
  value: number;
  label: string;
  hint: string;
  dotClass?: string;
}

export function MetricDisplay({ value, label, hint, dotClass }: MetricDisplayProps) {
  return (
    <div>
      <b className="metric-figure">{value}</b>
      <span className="metric-label">
        {dotClass ? <i className={`dot ${dotClass}`} aria-hidden="true" /> : null}
        {label}
      </span>
      <small className="metric-hint">{hint}</small>
    </div>
  );
}
