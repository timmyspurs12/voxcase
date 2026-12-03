/**
 * Durable CaseRepository and CallOutcomeRepository on SQLite.
 *
 * Each write is one BEGIN IMMEDIATE transaction that looks for an existing
 * record first and returns it unchanged (idempotency), and only then validates
 * and inserts. Duplicates therefore never consume a case number, and the case
 * number comes from AUTOINCREMENT, so a number is never reused, even after the
 * highest case is deleted by hand.
 *
 * Case and outcome writes are separate transactions (see storage/types.ts):
 * a crash between them can leave a confirmed case without an outcome row.
 *
 * Methods are async to match the interfaces; the work inside is synchronous,
 * so two concurrent calls cannot interleave inside a transaction.
 */
import { FIELD_KEYS, type FieldKey } from "../../intake/fields.js";
import type {
  CallOutcome,
  CallOutcomeRepository,
  CaseRepository,
  ConfirmedField,
  CreateCaseResult,
  NewConfirmedCase,
  RecordOutcomeResult,
  StoredCase,
} from "../types.js";
import {
  assertOutcomeMatchesCase,
  caseReference,
  isValidCallSid,
  parseCaseReference,
  validateCallOutcome,
  validateNewConfirmedCase,
} from "../validation.js";
import type { PreparedStatement, SqliteConnection, SqlParameter, SqlRow } from "./database.js";

/** Field key to column name. Columns are listed statically in the SQL below. */
export const FIELD_COLUMNS: Readonly<Record<FieldKey, string>> = Object.freeze({
  category: "category",
  state: "state",
  area: "area",
  description: "description",
  discoAsReported: "disco_as_reported",
  relevantDates: "relevant_dates",
  previousComplaint: "previous_complaint",
  evidence: "evidence",
});

const CASE_COLUMNS =
  "case_number, call_sid, confirmed_version, confirmed_at, category, state, area, description, " +
  "disco_as_reported, relevant_dates, previous_complaint, evidence, confirmed_lines";

const OUTCOME_COLUMNS = "call_sid, outcome, last_active_state, draft_version, case_number, failure_reason, ended_at";

/** A stored row did not have the expected shape. The message never contains values. */
export class StoredDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoredDataError";
  }
}

function text(row: SqlRow, column: string): string {
  const value = row[column];
  if (typeof value !== "string") throw new StoredDataError(`Stored column ${column} is not text.`);
  return value;
}

function optionalText(row: SqlRow, column: string): string | null {
  const value = row[column];
  if (value === null) return null;
  if (typeof value !== "string") throw new StoredDataError(`Stored column ${column} is not text.`);
  return value;
}

function integer(row: SqlRow, column: string): number {
  const value = row[column];
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new StoredDataError(`Stored column ${column} is not an integer.`);
  return value;
}

function rowToCase(row: SqlRow): StoredCase {
  const fields: Partial<Record<FieldKey, ConfirmedField>> = {};
  for (const key of FIELD_KEYS) {
    const value = optionalText(row, FIELD_COLUMNS[key]);
    if (value !== null) fields[key] = { value, provenance: "confirmed" };
  }
  let lines: unknown;
  try {
    lines = JSON.parse(text(row, "confirmed_lines"));
  } catch {
    throw new StoredDataError("Stored confirmed lines are not valid JSON.");
  }
  if (!Array.isArray(lines) || !lines.every((line): line is string => typeof line === "string")) {
    throw new StoredDataError("Stored confirmed lines are not a list of text.");
  }
  return {
    id: caseReference(integer(row, "case_number")),
    callSid: text(row, "call_sid"),
    confirmedVersion: integer(row, "confirmed_version"),
    confirmedAt: text(row, "confirmed_at"),
    fields,
    confirmedLines: lines,
    verifiedFacts: [],
  };
}

function rowToOutcome(row: SqlRow): CallOutcome {
  const caseNumber = row.case_number === null ? null : integer(row, "case_number");
  return validateCallOutcome({
    callSid: text(row, "call_sid"),
    outcome: text(row, "outcome"),
    lastActiveState: text(row, "last_active_state"),
    draftVersion: integer(row, "draft_version"),
    caseId: caseNumber === null ? null : caseReference(caseNumber),
    failureReason: optionalText(row, "failure_reason"),
    endedAt: text(row, "ended_at"),
  });
}

interface Statements {
  readonly caseByCallSid: PreparedStatement;
  readonly caseByNumber: PreparedStatement;
  readonly listCases: PreparedStatement;
  readonly insertCase: PreparedStatement;
  readonly outcomeByCallSid: PreparedStatement;
  readonly insertOutcome: PreparedStatement;
}

export class SqliteRepository implements CaseRepository, CallOutcomeRepository {
  private readonly connection: SqliteConnection;
  private readonly statements: Statements;

  /** `connection` must already be migrated (see openStore in store.ts). */
  constructor(connection: SqliteConnection) {
    this.connection = connection;
    this.statements = {
      caseByCallSid: connection.prepare(`SELECT ${CASE_COLUMNS} FROM cases WHERE call_sid = ?`),
      caseByNumber: connection.prepare(`SELECT ${CASE_COLUMNS} FROM cases WHERE case_number = ?`),
      listCases: connection.prepare(`SELECT ${CASE_COLUMNS} FROM cases ORDER BY case_number`),
      insertCase: connection.prepare(
        `INSERT INTO cases (call_sid, confirmed_version, confirmed_at, category, state, area, description, ` +
          `disco_as_reported, relevant_dates, previous_complaint, evidence, confirmed_lines) ` +
          `VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING case_number`,
      ),
      outcomeByCallSid: connection.prepare(`SELECT ${OUTCOME_COLUMNS} FROM call_outcomes WHERE call_sid = ?`),
      insertOutcome: connection.prepare(
        `INSERT INTO call_outcomes (${OUTCOME_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ),
    };
  }

  async createConfirmedCase(input: NewConfirmedCase): Promise<CreateCaseResult> {
    return this.connection.immediate(() => {
      const callSid: unknown = (input as { callSid?: unknown } | null)?.callSid;
      if (isValidCallSid(callSid)) {
        const existing = this.statements.caseByCallSid.get(callSid);
        if (existing) return { case: rowToCase(existing), created: false };
      }

      const valid = validateNewConfirmedCase(input);
      const field = (key: FieldKey): SqlParameter => valid.fields[key]?.value ?? null;
      const inserted = this.statements.insertCase.get(
        valid.callSid,
        valid.confirmedVersion,
        valid.confirmedAt,
        field("category"),
        field("state"),
        field("area"),
        field("description"),
        field("discoAsReported"),
        field("relevantDates"),
        field("previousComplaint"),
        field("evidence"),
        JSON.stringify(valid.confirmedLines),
      );
      if (!inserted) throw new StoredDataError("The new case number was not returned.");
      const stored: StoredCase = {
        id: caseReference(integer(inserted, "case_number")),
        callSid: valid.callSid,
        confirmedVersion: valid.confirmedVersion,
        confirmedAt: valid.confirmedAt,
        fields: valid.fields,
        confirmedLines: valid.confirmedLines,
        verifiedFacts: [],
      };
      return { case: stored, created: true };
    });
  }

  async getCase(id: string): Promise<StoredCase | undefined> {
    const caseNumber = parseCaseReference(id);
    if (caseNumber === undefined) return undefined;
    const row = this.statements.caseByNumber.get(caseNumber);
    return row ? rowToCase(row) : undefined;
  }

  async getCaseByCallSid(callSid: string): Promise<StoredCase | undefined> {
    if (!isValidCallSid(callSid)) return undefined;
    const row = this.statements.caseByCallSid.get(callSid);
    return row ? rowToCase(row) : undefined;
  }

  async listCases(): Promise<StoredCase[]> {
    return this.statements.listCases.all().map(rowToCase);
  }

  async recordOutcome(outcome: CallOutcome): Promise<RecordOutcomeResult> {
    return this.connection.immediate(() => {
      const callSid: unknown = (outcome as { callSid?: unknown } | null)?.callSid;
      if (isValidCallSid(callSid)) {
        const existing = this.statements.outcomeByCallSid.get(callSid);
        if (existing) return { outcome: rowToOutcome(existing), created: false };
      }

      const valid = validateCallOutcome(outcome);
      const caseRow = this.statements.caseByCallSid.get(valid.callSid);
      assertOutcomeMatchesCase(valid, caseRow ? rowToCase(caseRow) : undefined);
      this.statements.insertOutcome.run(
        valid.callSid,
        valid.outcome,
        valid.lastActiveState,
        valid.draftVersion,
        valid.caseId === null ? null : (parseCaseReference(valid.caseId) ?? null),
        valid.failureReason,
        valid.endedAt,
      );
      return { outcome: valid, created: true };
    });
  }

  async getOutcome(callSid: string): Promise<CallOutcome | undefined> {
    if (!isValidCallSid(callSid)) return undefined;
    const row = this.statements.outcomeByCallSid.get(callSid);
    return row ? rowToOutcome(row) : undefined;
  }
}
