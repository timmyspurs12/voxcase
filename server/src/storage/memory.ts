/**
 * In-memory repositories. Data is lost when the process stops. For tests and
 * local development only; replace with a durable implementation before any
 * real complaint is taken.
 */
import type {
  CallOutcome,
  CallOutcomeRepository,
  CaseRepository,
  CreateCaseResult,
  NewConfirmedCase,
  RecordOutcomeResult,
  StoredCase,
} from "./types.js";

export interface InMemoryRepositoryOptions {
  /** First case number; references are "VC-<n>". Defaults to 3001 (demo data uses VC-20xx). */
  firstCaseNumber?: number;
}

export class InMemoryRepository implements CaseRepository, CallOutcomeRepository {
  private readonly casesById = new Map<string, StoredCase>();
  private readonly caseIdByCallSid = new Map<string, string>();
  private readonly outcomes = new Map<string, CallOutcome>();
  private nextNumber: number;

  constructor(options: InMemoryRepositoryOptions = {}) {
    this.nextNumber = options.firstCaseNumber ?? 3001;
  }

  async createConfirmedCase(input: NewConfirmedCase): Promise<CreateCaseResult> {
    // Check and insert synchronously (no await in between), so concurrent calls
    // for the same callSid cannot both create a case.
    const existingId = this.caseIdByCallSid.get(input.callSid);
    if (existingId) {
      const existing = this.casesById.get(existingId);
      if (existing) return { case: structuredClone(existing), created: false };
    }
    for (const field of Object.values(input.fields)) {
      if (field?.provenance !== "confirmed") {
        throw new Error("Only confirmed details can be stored as a case.");
      }
    }
    const id = `VC-${this.nextNumber}`;
    this.nextNumber += 1;
    const stored: StoredCase = {
      id,
      callSid: input.callSid,
      confirmedVersion: input.confirmedVersion,
      confirmedAt: input.confirmedAt,
      fields: structuredClone(input.fields),
      confirmedLines: [...input.confirmedLines],
      verifiedFacts: [],
    };
    this.casesById.set(id, stored);
    this.caseIdByCallSid.set(input.callSid, id);
    return { case: structuredClone(stored), created: true };
  }

  async getCase(id: string): Promise<StoredCase | undefined> {
    const found = this.casesById.get(id);
    return found ? structuredClone(found) : undefined;
  }

  async getCaseByCallSid(callSid: string): Promise<StoredCase | undefined> {
    const id = this.caseIdByCallSid.get(callSid);
    return id ? this.getCase(id) : undefined;
  }

  async listCases(): Promise<StoredCase[]> {
    return [...this.casesById.values()].map((stored) => structuredClone(stored));
  }

  async recordOutcome(outcome: CallOutcome): Promise<RecordOutcomeResult> {
    const existing = this.outcomes.get(outcome.callSid);
    if (existing) return { outcome: structuredClone(existing), created: false };
    this.outcomes.set(outcome.callSid, structuredClone(outcome));
    return { outcome: structuredClone(outcome), created: true };
  }

  async getOutcome(callSid: string): Promise<CallOutcome | undefined> {
    const found = this.outcomes.get(callSid);
    return found ? structuredClone(found) : undefined;
  }
}
