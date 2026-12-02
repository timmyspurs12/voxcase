import { STATUS_LABELS, type CaseStatus } from "../../types/case";

export function CaseStatusBadge({ status }: { status: CaseStatus }) {
  const cls = `status status-${status.toLowerCase()}`;
  return (
    <span className={cls}>
      <i aria-hidden="true" />
      {STATUS_LABELS[status]}
    </span>
  );
}
