/**
 * Storage interfaces, implemented by SqliteRepository (durable; used by the
 * server) and InMemoryRepository (tests and local unit testing). Both run the
 * same runtime validation (validation.ts) and the same contract tests.
 *
 * Nothing here stores transcripts, recordings or the caller's phone number.
 *
 * The intake controller creates a confirmed case and then records the call
 * outcome as two separate operations. Each operation is atomic on its own,
 * but the pair is not one transaction: if the process stops between them, a
 * valid confirmed case can exist without its bookkeeping outcome.
 */
import type { FieldKey } from "../intake/fields.js";
import type { IntakeState, TerminalState, FailureReason } from "../intake/machine.js";
import type { CaseReviewState, StatusChangeInput, StatusChangeResult } from "../review/transitions.js";

export interface ConfirmedField {
  readonly value: string;
  readonly provenance: "confirmed";
}

/** A complaint the caller explicitly confirmed on a call. */
export interface StoredCase {
  /** Server-assigned reference, e.g. "VC-3001". */
  readonly id: string;
  readonly callSid: string;
  readonly confirmedVersion: number;
  /** ISO 8601 timestamp (UTC) of the caller's confirmation. */
  readonly confirmedAt: string;
  readonly fields: Readonly<Partial<Record<FieldKey, ConfirmedField>>>;
  /** The readback lines the caller confirmed, in order. */
  readonly confirmedLines: readonly string[];
  /** Always empty: nothing collected on a call is independently verified. */
  readonly verifiedFacts: readonly [];
}

export interface NewConfirmedCase {
  readonly callSid: string;
  readonly confirmedVersion: number;
  readonly confirmedAt: string;
  readonly fields: Readonly<Partial<Record<FieldKey, ConfirmedField>>>;
  readonly confirmedLines: readonly string[];
}

export interface CreateCaseResult {
  readonly case: StoredCase;
  /** False when a case already existed for this call; no duplicate is created. */
  readonly created: boolean;
}

export interface CaseRepository {
  /** Idempotent per callSid: a second call returns the existing case with created=false. */
  createConfirmedCase(input: NewConfirmedCase): Promise<CreateCaseResult>;
  getCase(id: string): Promise<StoredCase | undefined>;
  getCaseByCallSid(callSid: string): Promise<StoredCase | undefined>;
  listCases(): Promise<StoredCase[]>;
}

export interface CallOutcome {
  readonly callSid: string;
  readonly outcome: TerminalState;
  /** State the call was in when it ended (useful for Abandoned calls). */
  readonly lastActiveState: IntakeState;
  readonly draftVersion: number;
  readonly caseId: string | null;
  readonly failureReason: FailureReason | null;
  readonly endedAt: string;
}

export interface RecordOutcomeResult {
  readonly outcome: CallOutcome;
  /** False when an outcome was already recorded; the first terminal outcome wins. */
  readonly created: boolean;
}

export interface CallOutcomeRepository {
  recordOutcome(outcome: CallOutcome): Promise<RecordOutcomeResult>;
  getOutcome(callSid: string): Promise<CallOutcome | undefined>;
}

/** Cases with their review state, read together so they are consistent. */
export interface DashboardSnapshot {
  readonly cases: StoredCase[];
  /** Keyed by case reference. Every listed case has an entry. */
  readonly review: ReadonlyMap<string, CaseReviewState>;
  /** Highest statement version recorded for any case, or null when none. */
  readonly maxStatementVersion: number | null;
}

/**
 * Phone case review (status changes). Events are append-only: a change is a
 * new event, never an edit. Each change is decided and inserted in one
 * transaction (see review/transitions.ts for the order of checks).
 */
export interface CaseReviewRepository {
  dashboardSnapshot(): Promise<DashboardSnapshot>;
  recordStatusChange(input: StatusChangeInput): Promise<StatusChangeResult>;
}
