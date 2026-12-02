import type { Priority } from "../../types/case";

export function PriorityIndicator({ priority }: { priority: Priority }) {
  return (
    <span
      className={`priority priority-${priority.toLowerCase()}`}
      role="img"
      aria-label={`${priority} priority`}
    >
      <i aria-hidden="true" />
      <i aria-hidden="true" />
      <i aria-hidden="true" />
    </span>
  );
}
