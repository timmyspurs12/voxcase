import { STATUS_LABELS, STATUS_ORDER, type CaseStatus } from "../../types/case";

export type StatusFilter = CaseStatus | "All";

interface CaseFiltersProps {
  value: StatusFilter;
  onChange: (value: StatusFilter) => void;
  counts: Record<CaseStatus, number>;
  total: number;
}

/** Segmented status filter with per-status counts derived from the store. */
export function CaseFilters({ value, onChange, counts, total }: CaseFiltersProps) {
  const options: StatusFilter[] = ["All", ...STATUS_ORDER];
  return (
    <div className="segmented" role="group" aria-label="Filter by status">
      {options.map((s) => (
        <button key={s} type="button" aria-pressed={value === s} onClick={() => onChange(s)}>
          <span>{s === "All" ? "All" : STATUS_LABELS[s]}</span>
          <em aria-hidden="true">{s === "All" ? total : counts[s]}</em>
        </button>
      ))}
    </div>
  );
}
