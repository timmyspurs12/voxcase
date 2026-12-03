import type { Priority } from "../../types/case";

/** Three-bar priority marker. With no priority set (phone intake) all bars stay empty. */
export function PriorityIndicator({ priority }: { priority?: Priority }) {
  return (
    <span
      className={priority ? `priority priority-${priority.toLowerCase()}` : "priority"}
      role="img"
      aria-label={priority ? `${priority} priority` : "Priority not set"}
    >
      <i aria-hidden="true" />
      <i aria-hidden="true" />
      <i aria-hidden="true" />
    </span>
  );
}
