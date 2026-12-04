/**
 * Runtime validation shared by every repository (in-memory and SQLite), so
 * both accept and reject exactly the same input.
 *
 * TypeScript types are not enough: these checks run on every write and reject
 * anything outside the intake contract, including unknown keys. Error messages
 * name the problem and the field, never the value, so they are safe to log.
 *
 * Sources of truth: FIELD_KEYS, REQUIRED_FIELDS, MAX_FIELD_LENGTH and
 * containsSensitiveData (intake/fields.ts); INTAKE_STATES, isTerminal and
 * FailureReason (intake/machine.ts); buildReadback (intake/readback.ts).
 */
import {
  FIELD_KEYS,
  MAX_FIELD_LENGTH,
  REQUIRED_FIELDS,
  containsSensitiveData,
  isFieldKey,
  type FieldKey,
} from "../intake/fields.js";
import { INTAKE_STATES, isTerminal, type FailureReason, type IntakeState, type TerminalState } from "../intake/machine.js";
import { buildReadback } from "../intake/readback.js";
import type { Draft, DraftField } from "../intake/draft.js";
import type { CallOutcome, ConfirmedField, NewConfirmedCase, StoredCase } from "./types.js";
import { parseStatusChangeBody, type StatusChangeInput } from "../review/transitions.js";

/** Longest accepted Call SID. Twilio Call SIDs are 34 characters. */
export const MAX_CALL_SID_LENGTH = 64;
/** Printable ASCII without spaces. */
const CALL_SID_PATTERN = /^[\x21-\x7E]+$/;

/** Case references: "VC-" followed by the case number. */
export const CASE_REFERENCE_PREFIX = "VC-";
export const FIRST_CASE_NUMBER = 3001;
const CASE_REFERENCE_PATTERN = /^VC-([1-9][0-9]{3,14})$/;

/** Canonical UTC timestamp as produced by Date.prototype.toISOString(). */
const ISO_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Terminal outcomes, derived from the state machine. */
export const TERMINAL_STATES: readonly TerminalState[] = Object.freeze(INTAKE_STATES.filter(isTerminal));
/** States a call can be in before it ends: the only valid lastActiveState values. */
export const ACTIVE_STATES: readonly IntakeState[] = Object.freeze(INTAKE_STATES.filter((state) => !isTerminal(state)));

// A Record keyed by FailureReason fails to compile if a reason is added to
// machine.ts and not here, so this list cannot silently fall out of date.
const FAILURE_REASON_SET: Record<FailureReason, true> = { engine_error: true, storage_error: true };
export const FAILURE_REASONS: readonly FailureReason[] = Object.freeze(Object.keys(FAILURE_REASON_SET) as FailureReason[]);

/** Raised when a repository receives input outside the storage contract. The message never contains values. */
export class StorageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageValidationError";
  }
}

const NEW_CASE_KEYS = ["callSid", "confirmedVersion", "confirmedAt", "fields", "confirmedLines"] as const;
const FIELD_RECORD_KEYS = ["value", "provenance"] as const;
const OUTCOME_KEYS = ["callSid", "outcome", "lastActiveState", "draftVersion", "caseId", "failureReason", "endedAt"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function requireExactKeys(value: Record<string, unknown>, allowed: readonly string[], what: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new StorageValidationError(`${what} has an unknown property.`);
  }
  for (const key of allowed) {
    if (!Object.hasOwn(value, key)) throw new StorageValidationError(`${what} is missing ${key}.`);
  }
}

export function isValidCallSid(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_CALL_SID_LENGTH && CALL_SID_PATTERN.test(value);
}

function requireCallSid(value: unknown, what: string): string {
  if (!isValidCallSid(value)) {
    throw new StorageValidationError(`${what} needs a Call SID of 1 to ${MAX_CALL_SID_LENGTH} printable characters.`);
  }
  return value;
}

/** True for a timestamp exactly as Date.prototype.toISOString() writes it, e.g. 2026-12-02T09:30:00.000Z. */
export function isCanonicalUtcTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_UTC_PATTERN.test(value)) return false;
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value;
}

function isSafeInteger(value: unknown, minimum: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;
}

/** "VC-3001" for case number 3001. */
export function caseReference(caseNumber: number): string {
  return `${CASE_REFERENCE_PREFIX}${caseNumber}`;
}

/** 3001 for "VC-3001"; undefined for anything that is not a well-formed reference. */
export function parseCaseReference(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const match = CASE_REFERENCE_PATTERN.exec(value);
  if (!match?.[1]) return undefined;
  const caseNumber = Number(match[1]);
  return Number.isSafeInteger(caseNumber) ? caseNumber : undefined;
}

/** The readback lines a caller hears for these fields, from the same function the controller uses. */
export function expectedConfirmedLines(
  confirmedVersion: number,
  fields: Readonly<Partial<Record<FieldKey, ConfirmedField>>>,
): readonly string[] {
  const draftFields: Partial<Record<FieldKey, DraftField>> = {};
  for (const key of FIELD_KEYS) {
    const field = fields[key];
    if (field) draftFields[key] = { value: field.value, provenance: "confirmed", changedInVersion: confirmedVersion };
  }
  const draft: Draft = { version: confirmedVersion, fields: draftFields };
  return buildReadback(draft).lines;
}

/**
 * Validate a confirmed case before it is stored. Returns a fresh copy holding
 * only the contract's properties, in FIELD_KEYS order.
 */
export function validateNewConfirmedCase(input: unknown): NewConfirmedCase {
  if (!isPlainObject(input)) throw new StorageValidationError("A confirmed case must be an object.");
  requireExactKeys(input, NEW_CASE_KEYS, "A confirmed case");

  const callSid = requireCallSid(input.callSid, "A confirmed case");
  if (!isSafeInteger(input.confirmedVersion, 1)) {
    throw new StorageValidationError("A confirmed case needs a positive integer confirmed version.");
  }
  const confirmedVersion = input.confirmedVersion;
  if (!isCanonicalUtcTimestamp(input.confirmedAt)) {
    throw new StorageValidationError("A confirmed case needs a canonical UTC confirmation time.");
  }
  const confirmedAt = input.confirmedAt;

  const rawFields = input.fields;
  if (!isPlainObject(rawFields)) throw new StorageValidationError("A confirmed case needs a fields object.");
  for (const key of Object.keys(rawFields)) {
    if (!isFieldKey(key)) throw new StorageValidationError("A confirmed case has an unknown field.");
  }
  // Provenance first: an unconfirmed detail is the most important thing to refuse.
  for (const key of FIELD_KEYS) {
    const field = rawFields[key];
    if (field === undefined) continue;
    if (!isPlainObject(field) || field.provenance !== "confirmed") {
      throw new StorageValidationError("Only confirmed details can be stored as a case.");
    }
  }

  const fields: Partial<Record<FieldKey, ConfirmedField>> = {};
  for (const key of FIELD_KEYS) {
    const field = rawFields[key];
    if (field === undefined) continue;
    if (!isPlainObject(field)) throw new StorageValidationError(`Field ${key} is malformed.`);
    requireExactKeys(field, FIELD_RECORD_KEYS, `Field ${key}`);
    const value = field.value;
    if (typeof value !== "string" || value.trim() === "") {
      throw new StorageValidationError(`Field ${key} must be a non-empty string.`);
    }
    if (value.length > MAX_FIELD_LENGTH[key]) {
      throw new StorageValidationError(`Field ${key} is longer than ${MAX_FIELD_LENGTH[key]} characters.`);
    }
    // Second layer: the interpretation step already refuses these values.
    if (containsSensitiveData(value)) {
      throw new StorageValidationError(`Field ${key} contains data VoxCase must not store.`);
    }
    fields[key] = { value, provenance: "confirmed" };
  }
  for (const key of REQUIRED_FIELDS) {
    if (!fields[key]) throw new StorageValidationError(`A confirmed case is missing the required field ${key}.`);
  }

  const lines = input.confirmedLines;
  if (!Array.isArray(lines) || !lines.every((line): line is string => typeof line === "string")) {
    throw new StorageValidationError("A confirmed case needs its confirmed readback lines as strings.");
  }
  const expected = expectedConfirmedLines(confirmedVersion, fields);
  if (lines.length !== expected.length) {
    throw new StorageValidationError(`A confirmed case needs exactly one readback line per field (${expected.length}).`);
  }
  // The lines must be exactly what the caller heard for these fields, so no
  // other text can be stored alongside a case.
  for (let index = 0; index < expected.length; index += 1) {
    if (lines[index] !== expected[index]) {
      throw new StorageValidationError(`Confirmed readback line ${index + 1} does not match the confirmed fields.`);
    }
  }

  return { callSid, confirmedVersion, confirmedAt, fields, confirmedLines: [...lines] };
}

/** Validate a terminal call outcome before it is stored. Returns a fresh copy. */
export function validateCallOutcome(input: unknown): CallOutcome {
  if (!isPlainObject(input)) throw new StorageValidationError("A call outcome must be an object.");
  requireExactKeys(input, OUTCOME_KEYS, "A call outcome");

  const callSid = requireCallSid(input.callSid, "A call outcome");
  const outcome = input.outcome;
  if (!(TERMINAL_STATES as readonly unknown[]).includes(outcome)) {
    throw new StorageValidationError("A call outcome must be a terminal state.");
  }
  const lastActiveState = input.lastActiveState;
  if (!(ACTIVE_STATES as readonly unknown[]).includes(lastActiveState)) {
    throw new StorageValidationError("A call outcome's last active state must be a non-terminal intake state.");
  }
  if (!isSafeInteger(input.draftVersion, 0)) {
    throw new StorageValidationError("A call outcome needs a non-negative integer draft version.");
  }
  if (!isCanonicalUtcTimestamp(input.endedAt)) {
    throw new StorageValidationError("A call outcome needs a canonical UTC end time.");
  }

  const caseId = input.caseId;
  if (caseId !== null && parseCaseReference(caseId) === undefined) {
    throw new StorageValidationError("A call outcome's case reference is malformed.");
  }
  if ((outcome === "Confirmed") !== (caseId !== null)) {
    throw new StorageValidationError("Only a Confirmed outcome refers to a case, and it must.");
  }
  const failureReason = input.failureReason;
  if (failureReason !== null && !(FAILURE_REASONS as readonly unknown[]).includes(failureReason)) {
    throw new StorageValidationError("A call outcome's failure reason is not recognised.");
  }
  if ((outcome === "Failed") !== (failureReason !== null)) {
    throw new StorageValidationError("Only a Failed outcome has a failure reason, and it must.");
  }

  return {
    callSid,
    outcome: outcome as TerminalState,
    lastActiveState: lastActiveState as IntakeState,
    draftVersion: input.draftVersion,
    caseId: caseId as string | null,
    failureReason: failureReason as FailureReason | null,
    endedAt: input.endedAt,
  };
}

/** A Confirmed outcome must refer to the case created for the same call. */
export function assertOutcomeMatchesCase(outcome: CallOutcome, caseForCall: StoredCase | undefined): void {
  if (outcome.outcome !== "Confirmed") return;
  if (!caseForCall || caseForCall.id !== outcome.caseId || caseForCall.callSid !== outcome.callSid) {
    throw new StorageValidationError("A Confirmed outcome must refer to the case created for the same call.");
  }
}

/**
 * Check a status change before any repository looks at it: a canonical
 * server timestamp, a positive supported version, and a request that passes
 * the same validation as the HTTP body (review/transitions.ts). The route
 * already validated it; this keeps the repositories safe on their own.
 */
export function validateStatusChangeInput(input: unknown): StatusChangeInput {
  if (typeof input !== "object" || input === null) throw new StorageValidationError("Status change is not an object.");
  const { caseId, request, supportedStatementVersion, recordedAt } = input as Record<string, unknown>;
  if (typeof caseId !== "string") throw new StorageValidationError("Status change has no case reference.");
  if (!isCanonicalUtcTimestamp(recordedAt)) throw new StorageValidationError("Status change has an invalid timestamp.");
  if (typeof supportedStatementVersion !== "number" || !Number.isSafeInteger(supportedStatementVersion) || supportedStatementVersion < 1) {
    throw new StorageValidationError("Status change has an invalid supported statement version.");
  }
  if (typeof request !== "object" || request === null) throw new StorageValidationError("Status change has no request.");
  const r = request as Record<string, unknown>;
  const body: Record<string, unknown> = { expectedRevision: r.expectedRevision, toStatus: r.toStatus, reason: r.reason };
  if (r.statementVersion !== null && r.statementVersion !== undefined) body.statementVersion = r.statementVersion;
  if (r.callerReference !== null && r.callerReference !== undefined) body.callerReference = r.callerReference;
  const parsed = parseStatusChangeBody(body);
  if (!parsed) throw new StorageValidationError("Status change request is not valid.");
  return { caseId, request: parsed, supportedStatementVersion, recordedAt };
}
