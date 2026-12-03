/**
 * In-memory repositories. Data is lost when the process stops. For tests and
 * local unit testing only; the server uses SqliteRepository.
 *
 * Input is checked by the same validators as SqliteRepository (validation.ts),
 * and both pass the same contract tests, so tests that use this class see the
 * same behaviour as the server.
 */
import type {
  CallOutcome,
  CallOutcomeRepository,
  CaseRepository,
  CaseReviewRepository,
  CreateCaseResult,
  DashboardSnapshot,
  NewConfirmedCase,
  RecordOutcomeResult,
  StoredCase,
} from "./types.js";
import {
  assertOutcomeMatchesCase,
  caseReference,
  FIRST_CASE_NUMBER,
  validateCallOutcome,
  validateNewConfirmedCase,
  validateStatusChangeInput,
} from "./validation.js";
import {
  decideStatusChange,
  reviewStateFrom,
  type CaseEvent,
  type CaseReviewState,
  type StatusChangeInput,
  type StatusChangeResult,
} from "../review/transitions.js";

export interface InMemoryRepositoryOptions {
  /** First case number; references are "VC-<n>". Defaults to 3001 (demo data uses VC-20xx). */
  firstCaseNumber?: number;
}

export class InMemoryRepository implements CaseRepository, CallOutcomeRepository, CaseReviewRepository {
  private readonly casesById = new Map<string, StoredCase>();
  /** Status change events per case, oldest first. Append-only. */
  private readonly events = new Map<string, CaseEvent[]>();
  private readonly caseIdByCallSid = new Map<string, string>();
  private readonly outcomes = new Map<string, CallOutcome>();
  private nextNumber: number;

  constructor(options: InMemoryRepositoryOptions = {}) {
    this.nextNumber = options.firstCaseNumber ?? FIRST_CASE_NUMBER;
  }

  async createConfirmedCase(input: NewConfirmedCase): Promise<CreateCaseResult> {
    // Check and insert synchronously (no await in between), so concurrent calls
    // for the same callSid cannot both create a case. An existing case is
    // returned before validation, exactly as SqliteRepository does.
    const existing = this.findByCallSid((input as { callSid?: unknown } | null)?.callSid);
    if (existing) return { case: structuredClone(existing), created: false };

    const valid = validateNewConfirmedCase(input);
    const id = caseReference(this.nextNumber);
    this.nextNumber += 1;
    const stored: StoredCase = {
      id,
      callSid: valid.callSid,
      confirmedVersion: valid.confirmedVersion,
      confirmedAt: valid.confirmedAt,
      fields: structuredClone(valid.fields),
      confirmedLines: [...valid.confirmedLines],
      verifiedFacts: [],
    };
    this.casesById.set(id, stored);
    this.caseIdByCallSid.set(valid.callSid, id);
    return { case: structuredClone(stored), created: true };
  }

  async getCase(id: string): Promise<StoredCase | undefined> {
    const found = this.casesById.get(id);
    return found ? structuredClone(found) : undefined;
  }

  async getCaseByCallSid(callSid: string): Promise<StoredCase | undefined> {
    const found = this.findByCallSid(callSid);
    return found ? structuredClone(found) : undefined;
  }

  async listCases(): Promise<StoredCase[]> {
    return [...this.casesById.values()].map((stored) => structuredClone(stored));
  }

  async recordOutcome(outcome: CallOutcome): Promise<RecordOutcomeResult> {
    const callSid = (outcome as { callSid?: unknown } | null)?.callSid;
    const existing = typeof callSid === "string" ? this.outcomes.get(callSid) : undefined;
    if (existing) return { outcome: structuredClone(existing), created: false };

    const valid = validateCallOutcome(outcome);
    assertOutcomeMatchesCase(valid, this.findByCallSid(valid.callSid));
    this.outcomes.set(valid.callSid, structuredClone(valid));
    return { outcome: structuredClone(valid), created: true };
  }

  async getOutcome(callSid: string): Promise<CallOutcome | undefined> {
    const found = this.outcomes.get(callSid);
    return found ? structuredClone(found) : undefined;
  }

  async dashboardSnapshot(): Promise<DashboardSnapshot> {
    const cases = await this.listCases();
    const review = new Map<string, CaseReviewState>();
    for (const c of cases) review.set(c.id, structuredClone(reviewStateFrom(this.events.get(c.id) ?? [])));
    return { cases, review, maxStatementVersion: this.maxStatementVersion() };
  }

  async recordStatusChange(input: StatusChangeInput): Promise<StatusChangeResult> {
    // Decide and append synchronously (no await in between), like a transaction.
    const valid = validateStatusChangeInput(input);
    const exists = this.casesById.has(valid.caseId);
    const decision = decideStatusChange(
      {
        maxStatementVersion: this.maxStatementVersion(),
        current: exists ? reviewStateFrom(this.events.get(valid.caseId) ?? []) : undefined,
      },
      valid,
    );
    if (!decision.ok) return decision;
    const list = this.events.get(valid.caseId) ?? [];
    list.push(decision.event);
    this.events.set(valid.caseId, list);
    return {
      ok: true,
      caseId: valid.caseId,
      revision: decision.event.revision,
      status: decision.event.toStatus,
      recordedAt: decision.event.recordedAt,
    };
  }

  private maxStatementVersion(): number | null {
    let max: number | null = null;
    for (const list of this.events.values()) {
      for (const event of list) {
        if (event.statementVersion !== null && (max === null || event.statementVersion > max)) max = event.statementVersion;
      }
    }
    return max;
  }

  private findByCallSid(callSid: unknown): StoredCase | undefined {
    if (typeof callSid !== "string") return undefined;
    const id = this.caseIdByCallSid.get(callSid);
    return id ? this.casesById.get(id) : undefined;
  }
}
