import type { CaseRecord, CaseStatus } from "../types/case";
import type { PhoneCaseReview, StatusChangeError, StatusChangeReason, StatusChanges } from "../api/phoneCases";
import { PHONE_STATEMENT_VERSION } from "../features/documents/phoneStatementVersion";

/**
 * Phone case status wording and the status changes available from the
 * dashboard. Demonstration cases keep STATUS_LABELS and their own workflow;
 * nothing here applies to them.
 *
 * Versions:
 * - F: the statement version this dashboard build renders (PHONE_STATEMENT_VERSION);
 * - S: the statement version the server supports (GET /api/cases statementVersion);
 * - N: the version a case's draft was reviewed against.
 * A review is current only when N === S exactly, and only when F === S does
 * this dashboard show the same statement the server accepts reviews for.
 */

/** Phone labels for statuses other than Ready (Ready depends on versions; see phoneStatusLabel). */
export const PHONE_STATUS_LABELS: Readonly<Record<Exclude<CaseStatus, "Ready">, string>> = Object.freeze({
  Active: "Needs officer review",
  Awaiting: "Waiting for caller",
  Documented: "Caller reports sending",
});

export const READY_LABELS = Object.freeze({
  current: "Draft ready for caller",
  outdated: "Re-review needed",
  unconfirmed: "Review version unconfirmed",
});

export const PHONE_STATUS_DESCRIPTIONS: Readonly<Record<CaseStatus, string>> = Object.freeze({
  Active: "A case officer needs to review the confirmed phone intake and the draft statement.",
  Awaiting: "Waiting for the caller to get in touch. Nothing is needed from a case officer until they do.",
  Ready: "A case officer reviewed the draft statement. The caller decides whether to send it; VoxCase does not send it.",
  Documented:
    "The caller told us they sent the draft themselves. VoxCase did not send it and has not seen any reply.",
});

/** How this dashboard, the server and the case's review relate. */
export type VersionAlignment = "aligned" | "dashboard_outdated" | "server_older" | "unknown";

export interface PhoneReviewContext {
  /** S: from the server, null for an older server or before loading. */
  statementVersion: number | null;
  statusChanges: StatusChanges | null;
  review: Readonly<Record<string, PhoneCaseReview>>;
}

export function versionAlignment(statementVersion: number | null, frontendVersion = PHONE_STATEMENT_VERSION): VersionAlignment {
  if (statementVersion === null) return "unknown";
  if (frontendVersion === statementVersion) return "aligned";
  return frontendVersion < statementVersion ? "dashboard_outdated" : "server_older";
}

export type ReadyReviewState = "current" | "outdated" | "unconfirmed";

/** Whether a Ready case's review is current. Exact equality only: never "at least". */
export function readyReviewState(ctx: PhoneReviewContext, caseId: string, frontendVersion = PHONE_STATEMENT_VERSION): ReadyReviewState {
  const reviewed = ctx.review[caseId]?.reviewedStatementVersion ?? null;
  if (ctx.statusChanges === "server_outdated") return "unconfirmed";
  if (versionAlignment(ctx.statementVersion, frontendVersion) !== "aligned" || reviewed === null) return "unconfirmed";
  if (reviewed === ctx.statementVersion) return "current";
  if (ctx.statementVersion !== null && reviewed < ctx.statementVersion) return "outdated";
  return "unconfirmed";
}

/** The label for a phone case's status. */
export function phoneStatusLabel(caseRecord: Pick<CaseRecord, "id" | "status">, ctx: PhoneReviewContext, frontendVersion = PHONE_STATEMENT_VERSION): string {
  if (caseRecord.status !== "Ready") return PHONE_STATUS_LABELS[caseRecord.status];
  return READY_LABELS[readyReviewState(ctx, caseRecord.id, frontendVersion)];
}

/**
 * Why changes cannot be made from this dashboard right now, or null when
 * they can (apart from the review token, which is checked separately).
 * The wording does not always say "reload": only a reload or a dashboard
 * update fixes an outdated dashboard, and only a server update fixes the rest.
 */
export function statusChangeBlocker(ctx: PhoneReviewContext, frontendVersion = PHONE_STATEMENT_VERSION): string | null {
  switch (ctx.statusChanges) {
    case null:
      return "Phone intake cases are not loaded.";
    case "unsupported":
      return "This VoxCase server does not support phone case status changes. Update the server to a release that does.";
    case "not_configured":
      return "Status changes are not available: the VoxCase server has no case review token. A server administrator must set CASE_REVIEW_TOKEN and restart the server; a token entered in this browser cannot enable them.";
    case "server_outdated":
      return "Status changes are paused: the case records were reviewed against a newer statement version than this VoxCase server supports. A compatible server release is needed before any change can be recorded.";
    case "enabled":
      break;
  }
  switch (versionAlignment(ctx.statementVersion, frontendVersion)) {
    case "dashboard_outdated":
      return `Status changes are paused: this dashboard shows statement version ${frontendVersion} but the server uses version ${ctx.statementVersion}. Reload the page; if this message remains, the dashboard deployment needs updating.`;
    case "server_older":
      return `Status changes are paused: this dashboard shows statement version ${frontendVersion} but the server uses version ${ctx.statementVersion}. The VoxCase server needs updating.`;
    case "unknown":
      return "Status changes are paused: the server did not say which statement version it uses.";
    case "aligned":
      return null;
  }
}

/** One change a case officer can record. */
export interface PhoneStatusAction {
  reason: StatusChangeReason;
  toStatus: CaseStatus;
  label: string;
  dialogTitle: string;
  /** Plain description shown in the confirmation dialog. */
  dialogBody: string;
  confirmLabel: string;
  /** The officer must type the case reference the caller reads out. */
  needsCallerReference: boolean;
  /** Sent with draft_reviewed: S, the version the server supports. */
  statementVersion?: number;
}

/**
 * A status change the server saved (POST 200) whose follow-up reload failed.
 * The change is never reported as failed.
 */
export const SAVED_NOT_RELOADED = "Saved on the server, but the cases could not be reloaded.";

/**
 * A status change the server saved (POST 200) while its reload is still in
 * flight: nothing newer has been loaded yet, so success is not claimed.
 */
export const SAVED_RELOAD_PENDING = "Saved on the server. Reloading the cases…";

/**
 * Why status changes are paused in this tab: while a status change is being
 * processed, while the cases are loading, or while a change the server saved
 * has not been shown by a completed reload.
 * Changes resume after the next successful reload. Null when not paused.
 */
export function statusChangesPausedNote(phone: {
  status: string;
  savedNotReloaded: { caseId: string } | null;
  statusChangeInFlight?: { caseId: string } | null;
}): string | null {
  if (phone.savedNotReloaded !== null) {
    return `Status changes are paused until the latest case state has been reloaded from the VoxCase server. The change already saved for ${phone.savedNotReloaded.caseId} does not need to be recorded again.`;
  }
  if (phone.statusChangeInFlight) {
    return `A status change for ${phone.statusChangeInFlight.caseId} is already being processed. Status changes are paused until the server has answered and the latest case state has been reloaded.`;
  }
  if (phone.status !== "ready") {
    return "Status changes are paused until the latest case state has been reloaded from the VoxCase server.";
  }
  return null;
}

export const CALLER_REFERENCE_WARNING = "A case reference does not authorise sharing the draft or case details.";
export const CALLER_REFERENCE_NOTE =
  "Type the case reference the caller gives you. It is checked against this case by the server and then discarded; it is not stored and it does not identify or verify the caller.";
export const REOPEN_NOTE = "Use only to correct a record made in error.";

/** The changes available from a status. The server enforces the same rules. */
export function phoneStatusActions(caseRecord: Pick<CaseRecord, "id" | "status">, ctx: PhoneReviewContext): PhoneStatusAction[] {
  const s = ctx.statementVersion;
  const reviewed = ctx.review[caseRecord.id]?.reviewedStatementVersion ?? null;
  const waiting: PhoneStatusAction = {
    reason: "caller_input_needed",
    toStatus: "Awaiting",
    label: "Mark waiting for caller",
    dialogTitle: "Mark as waiting for the caller?",
    dialogBody: "Use this when the case cannot move until the caller gets in touch. Nothing is sent to the caller.",
    confirmLabel: "Mark waiting",
    needsCallerReference: false,
  };
  switch (caseRecord.status) {
    case "Active":
      return [
        {
          reason: "draft_reviewed",
          toStatus: "Ready",
          label: "Record draft reviewed",
          dialogTitle: "Record that you reviewed the draft statement?",
          dialogBody: `Confirm that you have read the draft complaint statement for this case (statement version ${s ?? "unknown"}). This records the review only: nothing is sent, nothing is verified, and the regulatory route stays undetermined. The caller decides whether to send the draft.`,
          confirmLabel: "Record review",
          needsCallerReference: false,
          ...(s !== null ? { statementVersion: s } : {}),
        },
        waiting,
      ];
    case "Awaiting":
      return [
        {
          reason: "caller_got_in_touch",
          toStatus: "Active",
          label: "Caller got in touch",
          dialogTitle: "Record that the caller got in touch?",
          dialogBody: "The case returns to officer review. Nothing the caller confirmed is changed.",
          confirmLabel: "Record contact",
          needsCallerReference: true,
        },
      ];
    case "Ready":
      return [
        {
          reason: "caller_reported_sending",
          toStatus: "Documented",
          label: "Caller reports sending",
          dialogTitle: "Record that the caller reports sending the draft?",
          dialogBody: `Record only what the caller told you: that they sent the draft themselves. VoxCase did not send it, and this does not record any reply. The draft was reviewed against statement version ${reviewed ?? "unknown"}${
            s !== null && reviewed !== null && reviewed !== s ? `; the current statement version is ${s}` : ""
          }.`,
          confirmLabel: "Record sending",
          needsCallerReference: true,
        },
        { ...waiting, dialogBody: "Use this when the caller needs to provide something before deciding. Nothing is sent to the caller." },
        {
          reason: "returned_for_review",
          toStatus: "Active",
          label: "Return for officer review",
          dialogTitle: "Return the case for officer review?",
          dialogBody: "The recorded review stays in the case history. The draft must be reviewed again before it is ready for the caller.",
          confirmLabel: "Return for review",
          needsCallerReference: false,
        },
      ];
    case "Documented":
      return [
        {
          reason: "reopened",
          toStatus: "Active",
          label: "Reopen to correct an error",
          dialogTitle: "Reopen this case?",
          dialogBody: `${REOPEN_NOTE} The case returns to officer review and the earlier history is kept.`,
          confirmLabel: "Reopen",
          needsCallerReference: false,
        },
      ];
  }
}

// For network, unavailable and malformed: the browser never got a usable
// answer, so the POST may have reached the server and been saved. The store
// reloads after them; their messages never say "Not saved".
const UNCONFIRMED_ADVICE =
  "so the change may or may not have been saved. Do not record it again until the latest case state has been reloaded from the server and checked.";

/**
 * Messages for refused or unconfirmed changes. None claims the change was
 * saved. "Not saved." only where the server explicitly refused the request
 * (checked before anything is written); unconfirmed outcomes say so.
 */
export const STATUS_CHANGE_ERROR_MESSAGES: Readonly<Record<StatusChangeError, string>> = Object.freeze({
  server_outdated: "Not saved. The VoxCase server is paused for status changes until a compatible release runs.",
  not_found: "Not saved. The server no longer has this case. The case list has been reloaded.",
  revision_conflict: "Not saved. The case changed since it was loaded. Check the reloaded case and try again if still needed.",
  transition_not_permitted: "Not saved. This change is not allowed from the case's current status. The case has been reloaded.",
  statement_version_mismatch:
    "Not saved. The server uses a different statement version from the one reviewed here. The case list has been reloaded.",
  caller_reference_mismatch: "Not saved. The reference does not match this case. Check it with the caller.",
  unauthorized: "Not saved. The case review token was not accepted and has been forgotten. Enter it again in Settings.",
  bad_request: "Not saved. The server could not accept the request.",
  too_large: "Not saved. The server could not accept the request.",
  unsupported_media_type: "Not saved. The server could not accept the request.",
  unavailable: `The VoxCase server did not give a usable answer (status changes may be unavailable there), ${UNCONFIRMED_ADVICE}`,
  network: `The VoxCase server could not be reached or the connection failed before an answer arrived, ${UNCONFIRMED_ADVICE}`,
  malformed: `The server's reply could not be read, ${UNCONFIRMED_ADVICE}`,
});
