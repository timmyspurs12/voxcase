import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "../../components/buttons/Button";
import { CaseStatusBadge } from "../../components/data-display/CaseStatusBadge";
import { ConfirmationDialog } from "../../components/feedback/ConfirmationDialog";
import { useCases } from "../../store/CaseStore";
import { useToast } from "../../hooks/useToast";
import { SavedNotReloadedNotice } from "../../components/feedback/PhoneIntakeStatus";
import type { CaseRecord } from "../../types/case";
import type { StatusChangeBody, StatusChangeError } from "../../api/phoneCases";
import {
  CALLER_REFERENCE_NOTE,
  CALLER_REFERENCE_WARNING,
  PHONE_STATUS_DESCRIPTIONS,
  phoneStatusActions,
  phoneStatusLabel,
  readyReviewState,
  SAVED_NOT_RELOADED,
  SAVED_RELOAD_PENDING,
  STATUS_CHANGE_ERROR_MESSAGES,
  statusChangeBlocker,
  statusChangesPausedNote,
  type PhoneStatusAction,
} from "../../selectors/phoneStatus";

/** Longest reference the server accepts. */
const MAX_REFERENCE_LENGTH = 32;

/** Identity of a saved-change notice, to tell one saved change from another. */
function savedKey(saved: { caseId: string; revision: number; recordedAt: string } | null): string | null {
  return saved ? `${saved.caseId}:${saved.revision}:${saved.recordedAt}` : null;
}

/**
 * Status of a phone intake case and the changes a case officer can record.
 *
 * Every change is confirmed in a dialog and sent to the server with the case
 * review token. Nothing is shown as saved until the server answers 200; the
 * case is then reloaded from the server, which is the only source of the new
 * status and history.
 */
export function PhoneStatusPanel({ caseRecord }: { caseRecord: CaseRecord }) {
  const { phone, phoneReview, changePhoneStatus } = useCases();
  const { show } = useToast();
  const [action, setAction] = useState<PhoneStatusAction | null>(null);
  const [reference, setReference] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<StatusChangeError | null>(null);
  // The saved-change notice as it was when this request was sent, so an
  // earlier saved change is never taken for this request's 200.
  const [savedBefore, setSavedBefore] = useState<string | null>(null);
  // This panel's own request, checked synchronously (a second click can
  // arrive before React re-renders the disabled button).
  const ownCallRef = useRef(false);
  // Whether this panel is still shown: a request outlives navigation to
  // another case, and its result must still reach the officer.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const review = phoneReview.review[caseRecord.id];
  const blocker = statusChangeBlocker(phoneReview);
  // Paused in this whole tab while the cases are loading or a saved change
  // awaits a completed reload: the case data shown may be stale, and only one
  // unresolved saved change is ever tracked.
  const paused = statusChangesPausedNote(phone);
  const canChange = blocker === null && paused === null && phone.reviewTokenHeld && review !== undefined;
  const actions = phoneStatusActions(caseRecord, phoneReview);
  const label = phoneStatusLabel(caseRecord, phoneReview);
  const ready = caseRecord.status === "Ready" ? readyReviewState(phoneReview, caseRecord.id) : null;
  const reviewed = review?.reviewedStatementVersion ?? null;
  // A change to this case the server saved that no completed reload shows yet.
  const savedHere = phone.savedNotReloaded?.caseId === caseRecord.id;
  const savedThisRequest = saving && savedHere && savedKey(phone.savedNotReloaded) !== savedBefore;

  function open(next: PhoneStatusAction) {
    setAction(next);
    setReference("");
    setError(null);
  }

  function close() {
    if (saving) return;
    setAction(null);
    setReference("");
    setError(null);
  }

  async function confirm() {
    if (!action || !review || saving || !canChange || ownCallRef.current) return;
    if (action.needsCallerReference && reference.trim() === "") return;
    ownCallRef.current = true;
    const body: StatusChangeBody = {
      expectedRevision: review.revision,
      toStatus: action.toStatus,
      reason: action.reason,
      ...(action.statementVersion !== undefined ? { statementVersion: action.statementVersion } : {}),
      ...(action.needsCallerReference ? { callerReference: reference.trim() } : {}),
    };
    setSavedBefore(savedKey(phone.savedNotReloaded));
    setSaving(true);
    setError(null);
    const result = await changePhoneStatus(caseRecord.id, body);
    ownCallRef.current = false;
    setSaving(false);
    // The typed reference is not kept after the request.
    setReference("");
    if (result.ok) {
      setAction(null);
      // Saved whatever happened to the reload. Only a completed reload is
      // reported as done; a failed or still-pending one is said plainly.
      show(
        result.reload === "loaded"
          ? `Saved on the server: ${caseRecord.id} ${action.label.toLowerCase()}`
          : result.reload === "failed"
            ? SAVED_NOT_RELOADED
            : SAVED_RELOAD_PENDING,
      );
      return;
    }
    if (result.error === "in_progress") {
      // Another status change in this tab is unresolved: nothing was sent.
      setAction(null);
      show("Another status change is already being processed. Nothing was sent.");
      return;
    }
    if (!mountedRef.current || result.reload === "failed") {
      // The officer moved on, or the reload failed and this case is no longer
      // shown: report the outcome against the case it was for.
      setAction(null);
      show(`${caseRecord.id}: ${STATUS_CHANGE_ERROR_MESSAGES[result.error]}`);
      return;
    }
    setError(result.error);
  }

  return (
    <section className="table-panel settings-panel phone-status-panel" aria-labelledby="phone-status-heading">
      <h2 id="phone-status-heading" className="section-title">
        Phone case status
      </h2>
      <p>
        <CaseStatusBadge status={caseRecord.status} label={label} />
      </p>
      <p>{PHONE_STATUS_DESCRIPTIONS[caseRecord.status]}</p>
      {caseRecord.status === "Ready" && reviewed !== null ? (
        <p className="muted small">
          The draft was reviewed against statement version {reviewed}.
          {ready === "outdated" && phoneReview.statementVersion !== null
            ? ` The statement has changed since then (current version ${phoneReview.statementVersion}): return the case for officer review and record a new review before the caller relies on it.`
            : ""}
        </p>
      ) : null}
      {blocker ? (
        <p className="muted small" id="phone-status-blocked">
          {blocker}
        </p>
      ) : paused ? (
        <p className="muted small" id="phone-status-blocked">
          {paused}
        </p>
      ) : !phone.reviewTokenHeld ? (
        <p className="muted small" id="phone-status-blocked">
          To record a change, enter the case review token in <Link to="/settings">Settings</Link>.
        </p>
      ) : null}
      {savedHere && action === null ? <SavedNotReloadedNotice /> : null}
      <div className="phone-status-actions">
        {actions.map((a) => (
          <Button
            key={a.reason}
            variant="alt"
            size="sm"
            disabled={!canChange}
            aria-describedby={canChange ? undefined : "phone-status-blocked"}
            onClick={() => open(a)}
          >
            {a.label}
          </Button>
        ))}
      </div>

      <ConfirmationDialog
        open={action !== null}
        title={action?.dialogTitle ?? ""}
        body={
          action ? (
            <>
              <p>{action.dialogBody}</p>
              {action.needsCallerReference ? (
                <div className="dialog-field">
                  <label htmlFor="caller-reference">Case reference given by the caller</label>
                  <input
                    id="caller-reference"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={MAX_REFERENCE_LENGTH}
                    aria-describedby="caller-reference-note"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  />
                  <small id="caller-reference-note" className="muted">
                    {CALLER_REFERENCE_NOTE} <b>{CALLER_REFERENCE_WARNING}</b>
                  </small>
                </div>
              ) : null}
              {savedThisRequest ? <SavedNotReloadedNotice /> : null}
              {error ? (
                <p className="dialog-error" role="alert">
                  {STATUS_CHANGE_ERROR_MESSAGES[error]}
                </p>
              ) : null}
            </>
          ) : null
        }
        confirmLabel={saving ? (savedThisRequest ? "Saved" : "Saving…") : (action?.confirmLabel ?? "Confirm")}
        confirmDisabled={saving || !canChange || (action?.needsCallerReference === true && reference.trim() === "")}
        onConfirm={() => void confirm()}
        onCancel={close}
      />
    </section>
  );
}
