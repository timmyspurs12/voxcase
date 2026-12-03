import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useCases } from "../../store/CaseStore";
import { useToast } from "../../hooks/useToast";
import type { CaseRecord } from "../../types/case";
import { formatDateShort } from "../../utils/format";
import { customerLabel, isPhoneCase, ORIGIN_LABELS, placeLabel } from "../../selectors/origin";
import { Icon } from "../icons";
import { CaseStatusBadge } from "./CaseStatusBadge";
import { useStatusLabel } from "../../hooks/useStatusLabel";
import { EmptyState } from "../feedback/EmptyState";

function CaseActions({ caseRecord }: { caseRecord: CaseRecord }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const { updateStatus } = useCases();
  const { show } = useToast();

  useEffect(() => {
    if (!open) return;
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    ref.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  function closeMenu() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function copyRef() {
    navigator.clipboard?.writeText(caseRecord.id).catch(() => {});
    show(`Copied ${caseRecord.id}`);
    closeMenu();
  }

  function markReady() {
    updateStatus(caseRecord.id, "Ready");
    show(`${caseRecord.id} marked ready for review`);
    closeMenu();
  }

  return (
    <div
      className="menu-wrap"
      ref={ref}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          closeMenu();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="icon-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Actions for ${caseRecord.id}`}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="dots" size={18} width={3} />
      </button>
      <div className="menu" role="menu" aria-label={`Actions for ${caseRecord.id}`} hidden={!open}>
        <button type="button" role="menuitem" onClick={() => navigate(`/cases/${caseRecord.id}`)}>
          Open case
        </button>
        <button type="button" role="menuitem" onClick={copyRef}>
          Copy reference
        </button>
        {isPhoneCase(caseRecord) ? (
          <button type="button" role="menuitem" disabled aria-disabled="true">
            Status changes: open the case to record one
          </button>
        ) : caseRecord.status !== "Ready" && caseRecord.status !== "Documented" ? (
          <button type="button" role="menuitem" onClick={markReady}>
            Mark ready for review
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * One row. On wide containers it renders as a table row; on narrow containers
 * (≈1100px viewport and below, or a narrow column) CSS lays the same cells out
 * as a card. `data-label` supplies the visible field labels in card layout.
 */
export function CaseRow({ caseRecord }: { caseRecord: CaseRecord }) {
  const navigate = useNavigate();
  const statusLabel = useStatusLabel();

  return (
    <tr
      className={caseRecord.priority === "High" ? "is-urgent" : undefined}
      onClick={(e) => {
        // Links and buttons handle their own activation.
        if ((e.target as HTMLElement).closest("a, button")) return;
        navigate(`/cases/${caseRecord.id}`);
      }}
    >
      <td className="cell-ref">
        <Link to={`/cases/${caseRecord.id}`} className="case-link">
          {caseRecord.id}
        </Link>
      </td>
      <td className="cell-complaint">
        <b>{caseRecord.category}</b>
        {isPhoneCase(caseRecord) ? (
          <small>
            {ORIGIN_LABELS.phone} · {placeLabel(caseRecord)}
          </small>
        ) : (
          <small>
            {customerLabel(caseRecord)} · {caseRecord.location}
          </small>
        )}
      </td>
      <td className="cell-juris" data-label="Jurisdiction">
        {caseRecord.jurisdiction}
      </td>
      <td className="cell-updated" data-label="Updated">
        <time dateTime={caseRecord.updated}>{formatDateShort(caseRecord.updated)}</time>
        <small>Opened {formatDateShort(caseRecord.created)}</small>
      </td>
      <td className="cell-status">
        <CaseStatusBadge status={caseRecord.status} label={statusLabel(caseRecord)} />
      </td>
      <td className="cell-next" data-label="Next action">
        {caseRecord.nextAction}
      </td>
      <td className="cell-actions">
        <CaseActions caseRecord={caseRecord} />
      </td>
    </tr>
  );
}

interface CaseTableProps {
  cases: CaseRecord[];
  caption: string;
  emptyTitle?: string;
  emptyMessage?: string;
  emptyAction?: ReactNode;
}

export function CaseTable({
  cases,
  caption,
  emptyTitle = "No cases match",
  emptyMessage = "Try a different search or filter.",
  emptyAction,
}: CaseTableProps) {
  if (cases.length === 0) {
    return <EmptyState title={emptyTitle} message={emptyMessage} action={emptyAction} />;
  }

  return (
    <div className="case-list">
      <table className="case-table">
        <caption className="sr">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Reference</th>
            <th scope="col">Complaint</th>
            <th scope="col">Jurisdiction</th>
            <th scope="col">Updated</th>
            <th scope="col">Status</th>
            <th scope="col">Next action</th>
            <th scope="col">
              <span className="sr">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {cases.map((c) => (
            <CaseRow key={c.id} caseRecord={c} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
