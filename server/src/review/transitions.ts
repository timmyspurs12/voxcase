/**
 * Phone case review: the seven permitted status changes, their fixed reason
 * codes, request-body validation and caller-reference matching.
 *
 * This module is pure (no storage, no I/O). The repositories (memory and
 * SQLite) call decideStatusChange() inside their write transaction, and the
 * SQLite schema enforces the same rules again with CHECK constraints and
 * triggers (storage/sqlite/migrations.ts), so a bug here cannot write an
 * event the database would not accept.
 *
 * What a status change is and is not:
 * - It is a record that someone holding CASE_REVIEW_TOKEN made the change.
 *   The token is shared, so the record does not say who; it is not an
 *   individually attributable audit trail.
 * - It never changes what the caller confirmed, never records evidence as
 *   received, never determines a regulatory route and never sends anything.
 * - `reopened` is only for an officer correcting a record made in error. A
 *   caller saying they did not send the draft has no reason code yet (deferred
 *   until there is a product rule), and neither do unreviewed sending or
 *   closure reasons.
 */
import { PHONE_STATEMENT_VERSION } from "../../../src/features/documents/phoneStatementVersion.js";

export { PHONE_STATEMENT_VERSION };

export const PHONE_STATUSES = ["Active", "Awaiting", "Ready", "Documented"] as const;
export type PhoneStatus = (typeof PHONE_STATUSES)[number];

export const REASONS = [
  "draft_reviewed",
  "caller_input_needed",
  "caller_got_in_touch",
  "returned_for_review",
  "caller_reported_sending",
  "reopened",
] as const;
export type Reason = (typeof REASONS)[number];

/** The extra request field a reason requires. Every other reason forbids it. */
export type ExtraField = "statementVersion" | "callerReference" | null;

export const REASON_EXTRA_FIELD: Readonly<Record<Reason, ExtraField>> = Object.freeze({
  draft_reviewed: "statementVersion",
  caller_input_needed: null,
  caller_got_in_touch: "callerReference",
  returned_for_review: null,
  caller_reported_sending: "callerReference",
  reopened: null,
});

export interface TransitionRule {
  readonly from: PhoneStatus;
  readonly to: PhoneStatus;
  readonly reason: Reason;
}

/** The only permitted status changes. Written out again in the SQL CHECK constraint (tests compare them). */
export const TRANSITIONS: readonly TransitionRule[] = Object.freeze([
  { from: "Active", to: "Ready", reason: "draft_reviewed" },
  { from: "Active", to: "Awaiting", reason: "caller_input_needed" },
  { from: "Ready", to: "Awaiting", reason: "caller_input_needed" },
  { from: "Awaiting", to: "Active", reason: "caller_got_in_touch" },
  { from: "Ready", to: "Active", reason: "returned_for_review" },
  { from: "Ready", to: "Documented", reason: "caller_reported_sending" },
  { from: "Documented", to: "Active", reason: "reopened" },
] as const);

export function findTransition(from: PhoneStatus, to: PhoneStatus, reason: Reason): TransitionRule | undefined {
  return TRANSITIONS.find((rule) => rule.from === from && rule.to === to && rule.reason === reason);
}

/** Who made a change. Only one value exists: the shared review token. */
export const EVENT_AUTHORITY = "case_review_token";

export const MAX_CALLER_REFERENCE_LENGTH = 32;

/**
 * Normalise a case reference as read out by a caller: trim, remove whitespace
 * and hyphen/dash/minus characters (U+002D, U+2010 to U+2015, U+2212), and
 * convert to upper case. "vc 3001", "VC–3001" and "VC-3001" all become
 * "VC3001". There is no numeric conversion: "3001" stays "3001".
 */
export function normaliseCaseReference(value: string): string {
  return value
    .trim()
    .replace(/[\s\u002D\u2010-\u2015\u2212]/gu, "")
    .toUpperCase();
}

/**
 * True when the reference the officer typed identifies this case. This only
 * identifies the case; it does not identify or verify the person, and it
 * does not authorise sharing the draft or case details.
 */
export function callerReferenceMatches(callerReference: string, caseId: string): boolean {
  const presented = normaliseCaseReference(callerReference);
  return presented !== "" && presented === normaliseCaseReference(caseId);
}

export interface StatusChangeRequest {
  readonly expectedRevision: number;
  readonly toStatus: PhoneStatus;
  readonly reason: Reason;
  /** Present only for draft_reviewed. */
  readonly statementVersion: number | null;
  /** Present only for caller_got_in_touch and caller_reported_sending. Transient: never stored, logged or returned. */
  readonly callerReference: string | null;
}

const BODY_KEYS = ["expectedRevision", "toStatus", "reason", "statementVersion", "callerReference"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Validate a POST body. Returns null for anything outside the contract:
 * unknown keys, wrong types, a reason's required field missing, or a field
 * present for a reason that forbids it. The caller answers with a generic 400.
 */
export function parseStatusChangeBody(body: unknown): StatusChangeRequest | null {
  if (!isPlainObject(body)) return null;
  for (const key of Object.keys(body)) {
    if (!(BODY_KEYS as readonly string[]).includes(key)) return null;
  }
  const { expectedRevision, toStatus, reason } = body;
  if (!isNonNegativeInteger(expectedRevision)) return null;
  if (typeof toStatus !== "string" || !(PHONE_STATUSES as readonly string[]).includes(toStatus)) return null;
  if (typeof reason !== "string" || !(REASONS as readonly string[]).includes(reason)) return null;
  const extra = REASON_EXTRA_FIELD[reason as Reason];

  const hasVersion = Object.hasOwn(body, "statementVersion");
  const hasReference = Object.hasOwn(body, "callerReference");
  if (hasVersion !== (extra === "statementVersion")) return null;
  if (hasReference !== (extra === "callerReference")) return null;

  let statementVersion: number | null = null;
  if (hasVersion) {
    const v = body.statementVersion;
    if (!isNonNegativeInteger(v) || v < 1) return null;
    statementVersion = v;
  }
  let callerReference: string | null = null;
  if (hasReference) {
    const r = body.callerReference;
    if (typeof r !== "string" || r.length < 1 || r.length > MAX_CALLER_REFERENCE_LENGTH) return null;
    callerReference = r;
  }
  return { expectedRevision, toStatus: toStatus as PhoneStatus, reason: reason as Reason, statementVersion, callerReference };
}

/** One recorded status change, as stored. */
export interface CaseEvent {
  readonly revision: number;
  readonly fromStatus: PhoneStatus;
  readonly toStatus: PhoneStatus;
  readonly reason: Reason;
  readonly statementVersion: number | null;
  /** ISO 8601 UTC timestamp from the server clock. */
  readonly recordedAt: string;
}

/** A case's review position, derived from its events. */
export interface CaseReviewState {
  /** Number of recorded status changes (0 when none). */
  readonly revision: number;
  readonly status: PhoneStatus;
  /** The statement version the draft was reviewed against; non-null exactly when status is Ready. */
  readonly reviewedStatementVersion: number | null;
  /** Oldest first. */
  readonly events: readonly CaseEvent[];
}

export const NO_REVIEW: CaseReviewState = Object.freeze({ revision: 0, status: "Active", reviewedStatementVersion: null, events: [] });

/** Derive the review state from a case's events (oldest first). */
export function reviewStateFrom(events: readonly CaseEvent[]): CaseReviewState {
  const last = events.at(-1);
  if (!last) return NO_REVIEW;
  return {
    revision: last.revision,
    status: last.toStatus,
    reviewedStatementVersion: last.toStatus === "Ready" ? last.statementVersion : null,
    events: [...events],
  };
}

export type StatusChangeError =
  | "server_outdated"
  | "not_found"
  | "revision_conflict"
  | "transition_not_permitted"
  | "statement_version_mismatch"
  | "caller_reference_mismatch";

export interface StatusChangeInput {
  readonly caseId: string;
  readonly request: StatusChangeRequest;
  /** The statement version this server release supports (PHONE_STATEMENT_VERSION unless a test overrides it). */
  readonly supportedStatementVersion: number;
  /** Server clock, ISO 8601 UTC. */
  readonly recordedAt: string;
}

export type StatusChangeResult =
  | { readonly ok: true; readonly caseId: string; readonly revision: number; readonly status: PhoneStatus; readonly recordedAt: string }
  | { readonly ok: false; readonly error: StatusChangeError };

/** What a repository knows inside its write transaction. */
export interface DecisionContext {
  /** Highest statement version recorded for any case, or null. */
  readonly maxStatementVersion: number | null;
  /** The case's current state, or undefined when no such case exists. */
  readonly current: CaseReviewState | undefined;
}

/**
 * Decide a status change, checking in the documented order: server too old
 * for the stored data, case exists, expected revision, permitted transition,
 * then the reason's extra field. Returns the event to insert or the error.
 */
export function decideStatusChange(
  context: DecisionContext,
  input: StatusChangeInput,
): { readonly ok: true; readonly event: CaseEvent } | { readonly ok: false; readonly error: StatusChangeError } {
  const { request } = input;
  if (context.maxStatementVersion !== null && context.maxStatementVersion > input.supportedStatementVersion) {
    return { ok: false, error: "server_outdated" };
  }
  const current = context.current;
  if (!current) return { ok: false, error: "not_found" };
  if (request.expectedRevision !== current.revision) return { ok: false, error: "revision_conflict" };
  if (!findTransition(current.status, request.toStatus, request.reason)) return { ok: false, error: "transition_not_permitted" };
  const extra = REASON_EXTRA_FIELD[request.reason];
  if (extra === "statementVersion" && request.statementVersion !== input.supportedStatementVersion) {
    return { ok: false, error: "statement_version_mismatch" };
  }
  if (extra === "callerReference" && (request.callerReference === null || !callerReferenceMatches(request.callerReference, input.caseId))) {
    return { ok: false, error: "caller_reference_mismatch" };
  }
  return {
    ok: true,
    event: {
      revision: current.revision + 1,
      fromStatus: current.status,
      toStatus: request.toStatus,
      reason: request.reason,
      statementVersion: extra === "statementVersion" ? request.statementVersion : null,
      recordedAt: input.recordedAt,
    },
  };
}
