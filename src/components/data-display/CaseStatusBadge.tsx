import { STATUS_LABELS, type CaseStatus } from "../../types/case";

/** The one status badge. `label` replaces the demonstration label (phone cases use their own wording; see useStatusLabel). */
export function CaseStatusBadge({ status, label }: { status: CaseStatus; label?: string }) {
  const cls = `status status-${status.toLowerCase()}`;
  return (
    <span className={cls}>
      <i aria-hidden="true" />
      {label ?? STATUS_LABELS[status]}
    </span>
  );
}
