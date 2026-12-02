import { EVIDENCE_STATUS_LABELS, type EvidenceItem } from "../../types/case";
import { sortEvidence } from "../../selectors/evidence";

interface EvidenceChecklistProps {
  items: EvidenceItem[];
  /** Called with the new received state; the store decides the resulting status. */
  onChange?: (evidenceId: string, received: boolean) => void;
  readOnly?: boolean;
}

/**
 * Evidence list. Each status has its own treatment:
 *  - missing:   dashed outline marker + "Missing, not yet requested" (needs an action from the officer)
 *  - requested: brass marker + "Requested, waiting on customer"
 *  - received:  filled green check
 * Outstanding items are listed first.
 */
export function EvidenceChecklist({ items, onChange, readOnly }: EvidenceChecklistProps) {
  const sorted = sortEvidence(items);
  return (
    <ul className="evidence-list">
      {sorted.map((item) => (
        <li key={item.id} className={`evidence-item evidence-${item.status}`}>
          <label>
            <input
              type="checkbox"
              checked={item.status === "received"}
              disabled={readOnly}
              aria-describedby={`ev-${item.id}-status`}
              onChange={(e) => onChange?.(item.id, e.target.checked)}
            />
            <span className="evidence-text">
              <span className="evidence-label">{item.label}</span>
              {item.hint ? <small>{item.hint}</small> : null}
              {item.status === "received" && item.requestedFromCustomer ? <small>Requested earlier</small> : null}
            </span>
          </label>
          <span id={`ev-${item.id}-status`} className={`evidence-status evidence-status-${item.status}`}>
            {EVIDENCE_STATUS_LABELS[item.status]}
          </span>
        </li>
      ))}
    </ul>
  );
}
